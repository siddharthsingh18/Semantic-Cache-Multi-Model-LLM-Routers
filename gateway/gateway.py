"""The gateway: cache -> router -> fault-tolerant provider calls, with per-attempt accounting."""

from __future__ import annotations

import asyncio
import concurrent.futures
import copy
import json
import logging
import random
import threading
import time
import uuid
import warnings
import weakref
from collections import OrderedDict, deque
from collections.abc import AsyncIterator, Callable, Mapping, Sequence
from pathlib import Path
from typing import Any

import numpy as np

from .cache import CacheStore, SemanticCache, build_cache_store_from_config, build_namespace
from .log_store import AsyncLogStore, build_log_store_from_config, wilson_ci
from .privacy import (
    PiiBlockedError,
    PrivacyPolicy,
    inspect_pii,
    messages_contain_pii,
    redact_messages,
    redact_pii,
)
from .providers import Completion, Provider, StreamEvent, token_cost
from .resilience import (
    CircuitBreaker,
    CircuitOpenError,
    CircuitState,
    DeadlineExceededError,
    classify_completion,
    compute_backoff,
    is_retryable_error,
    is_timeout_error,
    parse_retry_after,
)
from .slots import SlotExtractor, resolve_slots_path
from .state_store import (
    InMemoryQuarantineStore,
    QuarantineStore,
    RedisQuarantineStore,
    resolve_redis_client,
)
from .telemetry import GatewayMetrics, GatewayTracer
from .text import (
    Embedder,
    HashingEmbedder,
    TFIDFEmbedder,
    approx_tokens,
    build_embedder_from_config,
    embedder_identity,
    resolve_cache_threshold,
    verify_embedder_startup,
)

ROOT = Path(__file__).resolve().parent.parent


def _load_experimental_router() -> tuple[Any, Any, Any]:
    try:
        from experimental.router import Router, UtilityRouter, load_domain_router_plugin

        return Router, UtilityRouter, load_domain_router_plugin
    except ImportError as exc:
        raise RuntimeError(
            "Experimental learned routing is not installed in the default 'gateway' package; "
            "see experimental/README.md or use policy='large'."
        ) from exc


def _load_experimental_heuristic_verifier() -> Any:
    try:
        from experimental.verifier import HeuristicVerifier

        return HeuristicVerifier
    except ImportError as exc:
        raise RuntimeError(
            "Experimental cascade verifier is not installed in the default 'gateway' package; "
            "see experimental/README.md and keep router.cascade.enabled=false."
        ) from exc


def _ordered_tier_names(cfg: dict[str, Any], tier_names: Sequence[str]) -> list[str]:
    models_cfg = cfg.get("models", {})
    names = list(tier_names)

    def _key(name: str) -> tuple[float, float, str]:
        spec = models_cfg.get(name, {}) if isinstance(models_cfg, dict) else {}
        unit_price = float(spec.get("usd_per_m_input", 0.5)) + float(spec.get("usd_per_m_output", 1.5))
        lat = float(spec.get("base_latency_ms", 200.0))
        return (unit_price, lat, name)

    return sorted(names, key=_key)


class OverloadedError(RuntimeError):
    """Raised when the bounded CPU queue rejects work because the worker pool is saturated."""


def _shutdown_executors(*pools: concurrent.futures.ThreadPoolExecutor) -> None:
    for pool in pools:
        try:
            pool.shutdown(wait=False, cancel_futures=True)
        except Exception:
            pass


class Gateway:
    def __init__(
        self,
        providers: Mapping[str, Provider],
        embedder: Embedder | None = None,
        config: dict[str, Any] | None = None,
        router: Any = None,
        use_cache: bool = True,
        guard: bool = True,
        policy: str | None = None,
        max_log: int = 10_000,
        clock: Callable[[], float] = time.monotonic,
        rng: random.Random | None = None,
        cache_store: CacheStore | None = None,
        slots_path: str | Path | None = None,
        slot_extractor: SlotExtractor | None = None,
        verifier: Any = None,
        log_store: AsyncLogStore | None = None,
        persist_logs: bool = True,
        metrics: GatewayMetrics | None = None,
        tracer: GatewayTracer | None = None,
        quarantine_store: QuarantineStore | None = None,
        cpu_workers: int | None = None,
        cpu_queue_limit: int | None = None,
        embed_batch_max: int | None = None,
        privacy_policy: PrivacyPolicy | dict[str, Any] | None = None,
    ) -> None:
        self.cfg: dict[str, Any] = config or json.loads((ROOT / "config.json").read_text())
        self.models: dict[str, Provider] = dict(providers)
        self.privacy_policy: PrivacyPolicy = (
            privacy_policy
            if isinstance(privacy_policy, PrivacyPolicy)
            else PrivacyPolicy.from_dict(
                privacy_policy if isinstance(privacy_policy, dict) else self.cfg.get("privacy")
            )
        )
        eff_mode = str(self.cfg.get("mode", "simulated")).strip().lower()
        if embedder is not None:
            self.embedder: Embedder = embedder
        elif use_cache:
            self.embedder = build_embedder_from_config(self.cfg, mode="live")
        else:
            self.embedder = HashingEmbedder()

        if use_cache and isinstance(self.embedder, TFIDFEmbedder) and not self.embedder.is_fitted:
            raise RuntimeError(
                "Gateway cannot start with cache enabled using an unfitted TFIDFEmbedder; "
                "fit on a corpus, supply embedder.vocab_path, or use 'sentence-transformer' / 'hashing'."
            )
        if use_cache and eff_mode == "live" and embedder is None:
            verify_embedder_startup(self.embedder)

        self.embedder_name, self.embedder_version = embedder_identity(self.embedder)
        r_cfg = self.cfg.get("router", {})
        resolved_policy = (
            policy
            if policy is not None
            else ("router" if router is not None else str(r_cfg.get("default_live_policy") or "large"))
        )
        self.policy = resolved_policy  # explicit tier (default 'large') or experimental 'router'
        self.router_threshold_warning: str | None = None
        self.router: Any = router
        self.utility_router: Any = None
        self._use_utility_routing: bool = False
        if self.policy == "router" or self.router is not None:
            router_cls, utility_cls, load_plugin_fn = _load_experimental_router()
            if self.router is None and (ROOT / "models" / "router.json").exists():
                self.router = router_cls.load(ROOT / "models" / "router.json")
            if self.router is not None and not getattr(self.router, "domain_keywords", ()):
                plugin_ref = r_cfg.get("domain_plugin")
                if plugin_ref:
                    try:
                        p_name, p_kws = load_plugin_fn(plugin_ref)
                        if hasattr(self.router, "domain_keywords"):
                            self.router.domain_keywords = p_kws
                        if hasattr(self.router, "domain_plugin"):
                            self.router.domain_plugin = p_name
                    except FileNotFoundError:
                        pass
            if self.router is not None and "threshold" in r_cfg and r_cfg["threshold"] is not None:
                cfg_th = float(r_cfg["threshold"])
                saved_th = float(getattr(self.router, "threshold", cfg_th))
                if abs(cfg_th - saved_th) > 1e-6:
                    msg = (
                        f"Configured router.threshold={cfg_th:.4f} differs from saved router threshold="
                        f"{saved_th:.4f}; using saved threshold."
                    )
                    self.router_threshold_warning = msg
                    logging.getLogger("gateway").warning(msg)
                    warnings.warn(msg, UserWarning, stacklevel=2)
            self.utility_router = utility_cls.from_config(
                self.cfg,
                base_router=self.router,
                tier_names=list(self.models.keys()),
            )
            self._use_utility_routing = (
                len(self.models) > 2
                or r_cfg.get("mode") == "utility"
                or any(k in r_cfg for k in ("lambda_cost", "max_latency_ms", "max_cost_usd", "budget_usd"))
            )
        self.budget_usd: float | None = float(r_cfg["budget_usd"]) if r_cfg.get("budget_usd") is not None else None
        self._spent_budget_usd: float = 0.0
        self._budget_lock = threading.Lock()
        casc = r_cfg.get("cascade", {})
        self.cascade_enabled: bool = bool(casc.get("enabled", False))
        self.cascade_band_low: float = float(casc.get("band_low", 0.35))
        self.cascade_band_high: float = float(casc.get("band_high", 0.65))
        self.verifier: Any = verifier
        if self.verifier is None and self.cascade_enabled:
            hv_cls = _load_experimental_heuristic_verifier()
            self.verifier = hv_cls()
        self.log: deque[dict[str, Any]] = deque(maxlen=max_log)
        self.log_store: AsyncLogStore | None = (
            log_store if log_store is not None else (build_log_store_from_config(self.cfg) if persist_logs else None)
        )
        if quarantine_store is not None:
            self.quarantine_store: QuarantineStore = quarantine_store
        else:
            redis_cli = resolve_redis_client(self.cfg) if (use_cache and cache_store is None) else None
            self.quarantine_store = (
                RedisQuarantineStore(redis_cli, log_store=self.log_store)
                if redis_cli is not None
                else InMemoryQuarantineStore(log_store=self.log_store)
            )
        vocab = getattr(self.embedder, "index", None) or None
        c_cfg = self.cfg.get("cache", {})
        resolved_slots_ref = slots_path if slots_path is not None else c_cfg.get("slots_path") or c_cfg.get("domain")
        self.slot_extractor: SlotExtractor = (
            slot_extractor
            if slot_extractor is not None
            else SlotExtractor.from_yaml(resolve_slots_path(resolved_slots_ref))
        )
        dom_policy = self.slot_extractor.config.cache_policy
        explicit_enabled = c_cfg.get("enabled")
        semantic_disabled = bool(c_cfg.get("semantic_cache_disabled", False))
        if semantic_disabled or explicit_enabled is False:
            cache_enabled = False
        elif explicit_enabled is True:
            cache_enabled = bool(use_cache)
        else:
            cache_enabled = bool(use_cache and dom_policy.recommended_enabled)
        self.domain_cache_warning: str | None = (
            dom_policy.safety_warning or None if not dom_policy.production_validated else None
        )
        if self.domain_cache_warning and (cache_enabled or not dom_policy.recommended_enabled):
            logging.getLogger("gateway").warning(self.domain_cache_warning)
        resolved_threshold = resolve_cache_threshold(self.cfg, self.embedder)
        strict_domain_policy = bool(c_cfg.get("strict_domain_policy", True))
        self.cache: SemanticCache | None = (
            SemanticCache(
                resolved_threshold,
                guard,
                vocab=vocab,
                store=cache_store or build_cache_store_from_config(self.cfg, clock=clock),
                top_k=int(c_cfg.get("top_k", 5)),
                slot_extractor=self.slot_extractor,
                embedder_name=self.embedder_name,
                embedder_version=self.embedder_version,
                grey_zone_delta=float(c_cfg.get("grey_zone_delta", 0.25)),
                verifier_enabled=bool(c_cfg.get("verifier_enabled", True)),
                verifier_kind=str(c_cfg.get("guard_verifier", c_cfg.get("verifier_kind", "lexical"))),
                verifier_model=c_cfg.get("verifier_model"),
                verifier_budget_ms=float(c_cfg.get("verifier_budget_ms", 25.0)),
                quarantine_store=self.quarantine_store,
                strict_domain_policy=strict_domain_policy,
            )
            if cache_enabled
            else None
        )
        srv_cfg = self.cfg.get("server", {})
        self.cpu_workers = max(1, int(cpu_workers if cpu_workers is not None else srv_cfg.get("cpu_workers", 4)))
        self.cpu_queue_limit = max(
            1, int(cpu_queue_limit if cpu_queue_limit is not None else srv_cfg.get("cpu_queue_limit", 256))
        )
        self.embed_batch_max = max(
            1, int(embed_batch_max if embed_batch_max is not None else srv_cfg.get("embed_batch_max", 32))
        )
        self._cpu_executor = concurrent.futures.ThreadPoolExecutor(
            max_workers=self.cpu_workers,
            thread_name_prefix="gw-cpu",
        )
        self._embed_executor = concurrent.futures.ThreadPoolExecutor(
            max_workers=1,
            thread_name_prefix="gw-embed",
        )
        self._cpu_finalizer = weakref.finalize(self, _shutdown_executors, self._cpu_executor, self._embed_executor)
        self._cpu_pending_lock = threading.Lock()
        self._cpu_pending: int = 0
        self._embed_batches: dict[int, tuple[list[tuple[str, asyncio.Future[np.ndarray]]], list[bool]]] = {}

        sh_cfg = self.cfg.get("shadow_eval", {})
        self.shadow_eval_enabled: bool = bool(sh_cfg.get("enabled", False))
        self.shadow_sample_rate: float = float(sh_cfg.get("sample_rate", 0.02))
        self.shadow_daily_spend_cap_usd: float = float(sh_cfg.get("daily_spend_cap_usd", 1.0))
        self.shadow_judge_tier: str | None = sh_cfg.get("judge_tier")
        self._shadow_tasks: set[asyncio.Task[Any]] = set()
        self._shadow_lock = threading.Lock()
        self._shadow_outcomes: deque[dict[str, Any]] = deque(maxlen=max_log)
        self._review_outcomes: deque[dict[str, Any]] = deque(maxlen=max_log)
        self._shadow_daily_spend: dict[str, float] = {}
        self._event_sink: Callable[[str, dict[str, Any], str | None], None] | None = None
        self.metrics: GatewayMetrics = metrics or GatewayMetrics()
        self.tracer: GatewayTracer = tracer or GatewayTracer()
        self._clock = clock
        self._rng = rng or random.Random()
        ft = self.cfg.get("fault_tolerance", {})
        self.call_timeout_s = float(ft.get("call_timeout_s", 10.0))
        self.request_deadline_s = float(ft.get("request_deadline_s", 25.0))
        self.max_retries = int(ft.get("max_retries", 2))
        self.backoff_base_s = float(ft.get("backoff_base_s", 0.25))
        self.backoff_max_s = float(ft.get("backoff_max_s", 5.0))
        self.cb_failure_threshold = int(ft.get("cb_failure_threshold", 3))
        self.cb_recovery_timeout_s = float(ft.get("cb_recovery_timeout_s", 30.0))
        self._breakers: dict[str, CircuitBreaker] = {}
        self._cache_lock = threading.Lock()
        self._log_lock = threading.Lock()
        self._responses_lock = threading.Lock()
        self._responses: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self._max_responses = max(max_log, 10_000)
        self._inflight_lock = threading.Lock()
        self._inflight: dict[
            tuple[Any, ...],
            tuple[
                asyncio.Future[tuple[Completion, str, float | None, list[dict[str, Any]], float, str | None]],
                list[bool],
            ],
        ] = {}

    def _provider_key(self, tier: str) -> str:
        return str(self.cfg.get("models", {}).get(tier, {}).get("provider", tier))

    def _breaker_for(self, tier: str) -> CircuitBreaker:
        key = self._provider_key(tier)
        breaker = self._breakers.get(key)
        if breaker is None:
            breaker = CircuitBreaker(
                failure_threshold=self.cb_failure_threshold,
                recovery_timeout_s=self.cb_recovery_timeout_s,
                clock=self._clock,
            )
            self._breakers[key] = breaker
        return breaker

    def circuit_state(self, tier: str) -> CircuitState:
        return self._breaker_for(tier).state

    def _next_tier(self, tier: str) -> str | None:
        if self.utility_router is not None:
            return self.utility_router.next_tier(tier)
        ordered = _ordered_tier_names(self.cfg, list(self.models.keys()))
        if tier not in ordered:
            return None
        idx = ordered.index(tier)
        return ordered[idx + 1] if idx + 1 < len(ordered) else None

    def _baseline_tier_cfg(self) -> dict[str, Any]:
        models = self.cfg.get("models", {})
        if self.utility_router is not None:
            base_name = self.utility_router.baseline_tier()
        else:
            ordered = _ordered_tier_names(self.cfg, list(self.models.keys()))
            base_name = "large" if "large" in models else (ordered[-1] if ordered else "large")
        if base_name in models:
            return models[base_name]
        return next(iter(models.values()))

    def _remaining_budget(self) -> float | None:
        if self.budget_usd is None:
            return None
        with self._budget_lock:
            return max(0.0, self.budget_usd - self._spent_budget_usd)

    def _record_spend(self, cost: float) -> None:
        if self.budget_usd is None or cost <= 0.0:
            return
        with self._budget_lock:
            self._spent_budget_usd += cost

    def choose(self, text: str, requested_model: str = "auto") -> tuple[str, float | None]:
        if requested_model != "auto":
            if requested_model not in self.models:
                raise ValueError(f"Unknown model: {requested_model}")
            return requested_model, None
        if self.policy != "router":
            if self.policy not in self.models:
                raise ValueError(f"Unknown policy/tier: {self.policy}")
            return self.policy, None
        assert self.router is not None
        if self.utility_router is None:
            _, utility_cls, _ = _load_experimental_router()
            r_cfg = self.cfg.get("router", {})
            self.utility_router = utility_cls.from_config(
                self.cfg,
                base_router=self.router,
                tier_names=list(self.models.keys()),
            )
            self._use_utility_routing = (
                len(self.models) > 2
                or r_cfg.get("mode") == "utility"
                or any(k in r_cfg for k in ("lambda_cost", "max_latency_ms", "max_cost_usd", "budget_usd"))
            )
        if self._use_utility_routing and hasattr(self.router, "p_hard"):
            self.utility_router.base_router = self.router
            tier, p_hard, _ = self.utility_router.select_tier(
                text,
                remaining_budget_usd=self._remaining_budget(),
            )
            return tier, p_hard
        return self.router.route(text)

    @staticmethod
    def _extract_user_text(messages: list[dict[str, Any]]) -> str:
        for m in reversed(messages):
            if m.get("role") == "user" and m.get("content") is not None:
                return str(m["content"])
        return str(messages[-1].get("content") or "")

    @staticmethod
    def _is_deterministic_params(params: dict[str, Any] | None, *, require_explicit_temp: bool) -> bool:
        p = params or {}
        n = p.get("n")
        if n is not None and (isinstance(n, bool) or not isinstance(n, int) or n != 1):
            return False
        temp = p.get("temperature")
        if require_explicit_temp:
            return isinstance(temp, (int, float)) and not isinstance(temp, bool) and temp == 0
        if "temperature" in p and temp is not None:
            return isinstance(temp, (int, float)) and not isinstance(temp, bool) and temp == 0
        top_p = p.get("top_p")
        if top_p is not None and top_p != 1 and top_p != 1.0:
            return False
        return True

    @classmethod
    def _is_single_turn_cacheable(cls, messages: list[dict[str, Any]], params: dict[str, Any] | None) -> bool:
        if any(m.get("role") == "tool" or m.get("tool_calls") for m in messages):
            return False
        if len(messages) == 1:
            single_turn = messages[0].get("role") == "user"
        elif len(messages) == 2:
            single_turn = messages[0].get("role") == "system" and messages[1].get("role") == "user"
        else:
            single_turn = False
        if not single_turn:
            return False
        return cls._is_deterministic_params(params, require_explicit_temp=True)

    def _register_response(
        self,
        response_id: str,
        cache_entry_id: str | None,
        tenant_id: str,
        namespace: str,
        rec: dict[str, Any] | None = None,
    ) -> None:
        with self._responses_lock:
            self._responses[response_id] = {
                "cache_entry_id": cache_entry_id,
                "tenant_id": tenant_id,
                "namespace": namespace,
                "question": rec.get("question") if rec else None,
                "answer": rec.get("answer") if rec else None,
                "model": rec.get("model") if rec else None,
                "cache_hit": bool(rec.get("cache_hit")) if rec else False,
                "cached_from": rec.get("cached_from") if rec else None,
                "p_hard": rec.get("p_hard") if rec else None,
            }
            self._responses.move_to_end(response_id)
            while len(self._responses) > self._max_responses:
                self._responses.popitem(last=False)

    def get_response_meta(self, response_id: str) -> dict[str, Any] | None:
        with self._responses_lock:
            meta = self._responses.get(response_id)
            return dict(meta) if meta is not None else None

    def quarantine_entry(self, entry_id: str, reason: str = "feedback", tenant_id: str = "default") -> bool:
        if not entry_id:
            return False
        if self.cache is not None:
            with self._cache_lock:
                return self.cache.quarantine(entry_id, reason=reason, tenant_id=tenant_id)
        return self.quarantine_store.quarantine(entry_id, reason=reason, tenant_id=tenant_id)

    def unquarantine_entry(self, entry_id: str) -> bool:
        if not entry_id:
            return False
        if self.cache is not None:
            with self._cache_lock:
                return self.cache.unquarantine(entry_id)
        return self.quarantine_store.unquarantine(entry_id)

    def get_review_queue(self, *, limit: int = 50, tenant_id: str | None = None) -> list[dict[str, Any]]:
        """List quarantined cache entries enriched with feedback, log context, and judge verdicts."""
        if self.log_store is not None:
            self.log_store.flush()
            return self.log_store.list_review_queue(limit=limit, tenant_id=tenant_id)
        q_ids = self.quarantine_store.list_quarantined()
        with self._log_lock:
            logs_list = list(self.log)
        with self._shadow_lock:
            reviews_by_entry = {r.get("cache_entry_id"): r for r in self._review_outcomes if r.get("cache_entry_id")}
            shadows_by_req = {r.get("request_id"): r for r in self._shadow_outcomes if r.get("request_id")}
        items: list[dict[str, Any]] = []
        for eid in sorted(q_ids):
            rec = next((r for r in reversed(logs_list) if r.get("cache_entry_id") == eid), None)
            if tenant_id is not None and rec and rec.get("tenant_id") != tenant_id:
                continue
            resp_id = rec.get("response_id") if rec else None
            sh = shadows_by_req.get(resp_id) if resp_id else None
            rv = reviews_by_entry.get(eid)
            if rv is not None and ((rec and (rec.get("ts") or 0.0) <= (rv.get("ts") or 0.0)) or not rec):
                continue
            items.append(
                {
                    "cache_entry_id": eid,
                    "response_id": resp_id,
                    "tenant_id": rec.get("tenant_id", "default") if rec else "default",
                    "quarantined_at": rec.get("ts") if rec else None,
                    "reason": "feedback",
                    "question": rec.get("question") if rec else None,
                    "cached_from": rec.get("cached_from") if rec else None,
                    "answer": rec.get("answer") if rec else None,
                    "model": rec.get("model") if rec else None,
                    "cache_similarity": rec.get("cache_similarity") if rec else None,
                    "cache_reason": rec.get("cache_reason") if rec else None,
                    "judge_verdict": sh.get("judge_verdict") if sh else None,
                    "shadow_served_ok": sh.get("served_ok") if sh else None,
                    "latest_verdict": rv.get("verdict") if rv else None,
                    "reviewed_at": rv.get("ts") if rv else None,
                    "review_notes": rv.get("notes") if rv else None,
                }
            )
            if len(items) >= limit:
                break
        return items

    def get_review_history(self, *, limit: int = 50, tenant_id: str | None = None) -> list[dict[str, Any]]:
        if self.log_store is not None:
            self.log_store.flush()
            return self.log_store.list_review_history(limit=limit, tenant_id=tenant_id)
        with self._shadow_lock:
            rows = list(reversed(self._review_outcomes))
        if tenant_id is not None:
            rows = [r for r in rows if r.get("tenant_id") == tenant_id]
        return rows[:limit]

    def submit_review(
        self,
        *,
        verdict: str,
        cache_entry_id: str | None = None,
        response_id: str | None = None,
        tenant_id: str = "default",
        reviewer: str = "operator",
        notes: str = "",
        unquarantine: bool = False,
        purge: bool = False,
    ) -> dict[str, Any]:
        """Record an operator review label, optionally unquarantining or purging the entry."""
        verdict_map: dict[str, bool | None] = {
            "valid_hit": True,
            "small_ok": True,
            "wrong_hit": False,
            "needs_large": False,
            "dismiss": None,
        }
        if verdict not in verdict_map:
            raise ValueError(f"Unsupported review verdict: {verdict!r}")
        served_ok = verdict_map[verdict]

        meta = self.get_response_meta(response_id) if response_id else None
        eff_entry = cache_entry_id or (meta.get("cache_entry_id") if meta else None)
        eff_tenant = (meta.get("tenant_id") if meta else None) or tenant_id
        question = meta.get("question") if meta else None
        cached_from = meta.get("cached_from") if meta else None
        if (question is None or cached_from is None) and eff_entry:
            with self._log_lock:
                rec = next((r for r in reversed(self.log) if r.get("cache_entry_id") == eff_entry), None)
            if rec is not None:
                question = question or rec.get("question")
                cached_from = cached_from or rec.get("cached_from")
                response_id = response_id or rec.get("response_id")

        with self._shadow_lock:
            sh = next(
                (r for r in reversed(self._shadow_outcomes) if response_id and r.get("request_id") == response_id),
                None,
            )

        unquarantined = False
        purged = False
        if eff_entry:
            if unquarantine:
                unquarantined = self.unquarantine_entry(eff_entry)
            if purge:
                purged = self.purge_entry(eff_entry)

        event = {
            "ts": time.time(),
            "response_id": response_id,
            "cache_entry_id": eff_entry,
            "tenant_id": eff_tenant,
            "verdict": verdict,
            "served_ok": served_ok,
            "judge_verdict": sh.get("judge_verdict") if sh else None,
            "shadow_served_ok": sh.get("served_ok") if sh else None,
            "reviewer": reviewer,
            "notes": notes,
            "question": question,
            "cached_from": cached_from,
        }
        if self.log_store is not None:
            saved = self.log_store.record_review(event)
        else:
            with self._shadow_lock:
                self._review_outcomes.append(dict(event))
            saved = dict(event)
        saved["unquarantined"] = unquarantined
        saved["purged"] = purged
        return saved

    def record_feedback(
        self,
        response_id: str,
        thumbs_down: bool,
        *,
        cache_entry_id: str | None = None,
        tenant_id: str = "default",
    ) -> dict[str, Any]:
        """Persist thumbs feedback, quarantine bad cache hits, and store labelled example."""
        meta = self.get_response_meta(response_id)
        eff_entry = cache_entry_id if cache_entry_id is not None else (meta["cache_entry_id"] if meta else None)
        eff_tenant = meta["tenant_id"] if meta else tenant_id
        quarantined = bool(
            thumbs_down and eff_entry and self.quarantine_entry(eff_entry, reason="feedback", tenant_id=eff_tenant)
        )
        if self.log_store is not None:
            self.log_store.record_feedback(
                {
                    "ts": time.time(),
                    "response_id": response_id,
                    "cache_entry_id": eff_entry,
                    "tenant_id": eff_tenant,
                    "thumbs_down": bool(thumbs_down),
                    "question": meta.get("question") if meta else None,
                    "answer": meta.get("answer") if meta else None,
                    "model": meta.get("model") if meta else None,
                    "cache_hit": bool(meta.get("cache_hit")) if meta else False,
                    "cached_from": meta.get("cached_from") if meta else None,
                    "p_hard": meta.get("p_hard") if meta else None,
                }
            )
        return {"quarantined": quarantined, "cache_entry_id": eff_entry}

    async def _run_cpu(self, fn: Callable[..., Any], *args: Any) -> Any:
        with self._cpu_pending_lock:
            if self._cpu_pending >= self.cpu_queue_limit:
                raise OverloadedError("CPU worker queue overloaded")
            self._cpu_pending += 1
        loop = asyncio.get_running_loop()
        try:
            return await loop.run_in_executor(self._cpu_executor, fn, *args)
        finally:
            with self._cpu_pending_lock:
                self._cpu_pending -= 1

    async def _embed_async(self, text: str) -> np.ndarray:
        loop = asyncio.get_running_loop()
        loop_key = id(loop)
        with self._cpu_pending_lock:
            if self._cpu_pending >= self.cpu_queue_limit:
                raise OverloadedError("CPU worker queue overloaded")
            self._cpu_pending += 1
            bucket = self._embed_batches.get(loop_key)
            if bucket is None:
                bucket = ([], [False])
                self._embed_batches[loop_key] = bucket
            waiters, scheduled = bucket
            fut: asyncio.Future[np.ndarray] = loop.create_future()
            waiters.append((text, fut))
            should_schedule = not scheduled[0]
            if should_schedule:
                scheduled[0] = True

        if should_schedule:

            def _dispatch() -> None:
                asyncio.ensure_future(self._flush_embed_batch(loop_key), loop=loop)

            loop.call_soon(_dispatch)

        try:
            return await fut
        finally:
            with self._cpu_pending_lock:
                self._cpu_pending -= 1

    async def _flush_embed_batch(self, loop_key: int) -> None:
        loop = asyncio.get_running_loop()
        while True:
            with self._cpu_pending_lock:
                bucket = self._embed_batches.get(loop_key)
                if bucket is None or not bucket[0]:
                    if bucket is not None:
                        bucket[1][0] = False
                    return
                waiters, _ = bucket
                batch = waiters[: self.embed_batch_max]
                del waiters[: self.embed_batch_max]

            texts = [t for t, _ in batch]
            try:
                batch_fn = getattr(self.embedder, "embed_batch", None)
                if callable(batch_fn) and len(texts) > 1:
                    vecs = await loop.run_in_executor(self._embed_executor, batch_fn, texts)
                elif len(texts) > 1:
                    vecs = await loop.run_in_executor(
                        self._embed_executor,
                        lambda ts: [self.embedder.embed(x) for x in ts],
                        texts,
                    )
                else:
                    vecs = [await loop.run_in_executor(self._embed_executor, self.embedder.embed, texts[0])]
            except BaseException as exc:
                for _, fut in batch:
                    if not fut.done():
                        fut.set_exception(exc)
            else:
                for (_, fut), vec in zip(batch, vecs):
                    if not fut.done():
                        fut.set_result(vec)

            with self._cpu_pending_lock:
                bucket = self._embed_batches.get(loop_key)
                if bucket is None or not bucket[0]:
                    if bucket is not None:
                        bucket[1][0] = False
                    return

    def _locked_cache_lookup(
        self,
        text: str,
        vec: np.ndarray,
        namespace: str,
    ) -> tuple[dict[str, Any] | None, float, str, str | None]:
        assert self.cache is not None
        with self._cache_lock:
            return self.cache.lookup_entry(text, vec, namespace=namespace)

    def _locked_cache_store(
        self,
        text: str,
        vec: np.ndarray,
        payload: dict[str, Any],
        namespace: str,
    ) -> str | None:
        assert self.cache is not None
        with self._cache_lock:
            return self.cache.store(text, vec, payload, namespace=namespace)

    def _shadow_other_tier(self, served_tier: str) -> str | None:
        names = list(self.models.keys())
        if not names:
            return None
        if served_tier == "cache":
            return "large" if "large" in self.models else names[-1]
        if served_tier != "large" and "large" in self.models:
            return "large"
        if served_tier == "large" and "small" in self.models:
            return "small"
        others = [n for n in names if n != served_tier]
        return others[0] if others else None

    def get_shadow_summary(self) -> dict[str, Any]:
        if self.log_store is not None:
            try:
                return self.log_store.get_shadow_summary()
            except Exception:
                pass
        with self._shadow_lock:
            rows = list(self._shadow_outcomes)
            reviews = list(self._review_outcomes)
            today = time.strftime("%Y-%m-%d", time.gmtime())
            daily_spend = float(self._shadow_daily_spend.get(today, 0.0))

        h_scored = [r for r in reviews if r.get("served_ok") is not None]
        if h_scored:
            h_ok = sum(1 for r in h_scored if r.get("served_ok"))
            h_lo, h_hi = wilson_ci(h_ok, len(h_scored))
            human_labelled: dict[str, Any] = {
                "accuracy": round(h_ok / len(h_scored), 4),
                "sample_size": len(h_scored),
                "ci95": [round(h_lo, 4), round(h_hi, 4)],
                "label": "Human-labelled",
            }
        else:
            human_labelled = {"accuracy": None, "sample_size": 0, "ci95": None, "label": "Human-labelled"}

        matched = [r for r in h_scored if r.get("shadow_served_ok") is not None]
        if matched:
            m_ok = sum(1 for r in matched if bool(r["served_ok"]) == bool(r["shadow_served_ok"]))
            a_lo, a_hi = wilson_ci(m_ok, len(matched))
            agreement: dict[str, Any] = {
                "matched_samples": len(matched),
                "agreement_rate": round(m_ok / len(matched), 4),
                "ci95": [round(a_lo, 4), round(a_hi, 4)],
                "label": "Judge vs human agreement",
            }
        else:
            agreement = {
                "matched_samples": 0,
                "agreement_rate": None,
                "ci95": None,
                "label": "Judge vs human agreement",
            }

        n = len(rows)
        if n == 0:
            return {
                "estimate": None,
                "sample_size": 0,
                "ci95": None,
                "estimated": True,
                "daily_spend_usd": round(daily_spend, 6),
                "label": "Judge estimate from sampled shadow evaluation (no samples yet)",
                "judge_label": "Judge estimate",
                "human_labelled": human_labelled,
                "agreement": agreement,
            }
        n_ok = sum(1 for r in rows if r.get("served_ok"))
        lo, hi = wilson_ci(n_ok, n)
        return {
            "estimate": round(n_ok / n, 4),
            "sample_size": n,
            "ci95": [round(lo, 4), round(hi, 4)],
            "estimated": True,
            "daily_spend_usd": round(daily_spend, 6),
            "label": "Judge estimate from sampled shadow evaluation",
            "judge_label": "Judge estimate",
            "human_labelled": human_labelled,
            "agreement": agreement,
        }

    async def drain_shadow_tasks(self, timeout: float = 5.0) -> None:
        with self._shadow_lock:
            tasks = list(self._shadow_tasks)
        if tasks:
            await asyncio.wait(tasks, timeout=timeout)

    def _maybe_schedule_shadow_eval(
        self,
        *,
        messages: list[dict[str, Any]],
        rec: dict[str, Any],
        has_pii: bool,
        tenant_id: str,
    ) -> None:
        if not self.shadow_eval_enabled or has_pii or rec.get("error"):
            return
        if self._rng.random() >= self.shadow_sample_rate:
            return
        served_tier = str(rec.get("model") or "")
        other_tier = self._shadow_other_tier(served_tier)
        if other_tier is None or other_tier not in self.models:
            return
        today = time.strftime("%Y-%m-%d", time.gmtime())
        text = str(rec.get("question") or "")
        p_hard = rec.get("p_hard")
        est_cost = self.estimate_request_cost(text, requested_model=other_tier, p_hard=p_hard)
        db_spent = self.log_store.get_daily_shadow_spend(today) if self.log_store is not None else 0.0
        with self._shadow_lock:
            mem_spent = self._shadow_daily_spend.get(today, 0.0)
            current_spent = max(db_spent, mem_spent)
            if current_spent + est_cost > self.shadow_daily_spend_cap_usd + 1e-12:
                return
            self._shadow_daily_spend[today] = current_spent + est_cost

        loop = asyncio.get_running_loop()
        task = loop.create_task(
            self._run_shadow_eval(
                request_id=str(rec.get("response_id") or uuid.uuid4().hex),
                tenant_id=tenant_id,
                messages=list(messages),
                question=text,
                served_tier=served_tier,
                served_answer=str(rec.get("answer") or ""),
                other_tier=other_tier,
                p_hard=p_hard,
                reserved_cost=est_cost,
                day_key=today,
            )
        )
        with self._shadow_lock:
            self._shadow_tasks.add(task)
        task.add_done_callback(lambda t: self._discard_shadow_task(t))

    def _discard_shadow_task(self, task: asyncio.Task[Any]) -> None:
        with self._shadow_lock:
            self._shadow_tasks.discard(task)

    async def _run_shadow_eval(
        self,
        *,
        request_id: str,
        tenant_id: str,
        messages: list[dict[str, Any]],
        question: str,
        served_tier: str,
        served_answer: str,
        other_tier: str,
        p_hard: float | None,
        reserved_cost: float,
        day_key: str,
    ) -> None:
        prov = self.models[other_tier]
        m_cfg = self.cfg.get("models", {}).get(other_tier, {})
        shadow_cost = 0.0
        try:
            comp = await asyncio.wait_for(prov.complete(messages, {"temperature": 0}), timeout=self.call_timeout_s)
            shadow_cost += token_cost(m_cfg, comp.input_tokens, comp.output_tokens)
            shadow_answer = comp.text
            verdict = "reference_free_agree"
            served_ok = True

            if self.shadow_judge_tier and self.shadow_judge_tier in self.models:
                j_tier = self.shadow_judge_tier
                j_prov = self.models[j_tier]
                j_cfg = self.cfg.get("models", {}).get(j_tier, {})
                judge_prompt = (
                    "Compare Response A (served) and Response B (shadow reference) for correctness "
                    "and completeness. Reply with PASS if Response A is accurate/equivalent, or FAIL "
                    "if Response A is wrong or incomplete.\n\n"
                    f"Question: {question}\nResponse A: {served_answer}\nResponse B: {shadow_answer}"
                )
                j_comp = await asyncio.wait_for(
                    j_prov.complete([{"role": "user", "content": judge_prompt}], {"temperature": 0, "max_tokens": 32}),
                    timeout=self.call_timeout_s,
                )
                shadow_cost += token_cost(j_cfg, j_comp.input_tokens, j_comp.output_tokens)
                up = j_comp.text.strip().upper()
                served_ok = not ("FAIL" in up and "PASS" not in up)
                verdict = "judge_pass" if served_ok else "judge_fail"
            else:
                # Reference-free comparison: check truncation/refusal + semantic agreement between answers
                issue = classify_completion(
                    Completion(
                        text=served_answer,
                        input_tokens=1,
                        output_tokens=max(1, len(served_answer.split())),
                        latency_ms=1.0,
                    )
                )
                if issue is not None:
                    served_ok = False
                    verdict = f"served_{issue}"
                elif served_answer.strip().lower() == shadow_answer.strip().lower():
                    served_ok = True
                    verdict = "exact_agree"
                else:
                    v_a = await self._run_cpu(self.embedder.embed, served_answer)
                    v_b = await self._run_cpu(self.embedder.embed, shadow_answer)
                    if v_a.size and v_b.size and float(v_a @ v_b) < 0.55:
                        if other_tier == "large" and served_tier != "large":
                            served_ok = False
                            verdict = "shadow_large_diverged"
                        else:
                            verdict = "diverged_large_served"
                    else:
                        verdict = "semantic_agree"

            outcome = {
                "ts": time.time(),
                "day_key": day_key,
                "request_id": request_id,
                "tenant_id": tenant_id,
                "served_tier": served_tier,
                "shadow_tier": other_tier,
                "judge_verdict": verdict,
                "served_ok": bool(served_ok),
                "cost_usd": round(shadow_cost, 8),
                "question": redact_pii(question, policy=self.privacy_policy)[0],
                "served_answer": redact_pii(served_answer, policy=self.privacy_policy)[0],
                "shadow_answer": redact_pii(shadow_answer, policy=self.privacy_policy)[0],
                "p_hard": p_hard,
            }
            with self._shadow_lock:
                self._shadow_outcomes.append(outcome)
                self._shadow_daily_spend[day_key] = max(
                    0.0, self._shadow_daily_spend.get(day_key, 0.0) - reserved_cost + shadow_cost
                )
            if self.log_store is not None:
                self.log_store.enqueue_shadow_outcome(outcome)
        except Exception:
            with self._shadow_lock:
                self._shadow_daily_spend[day_key] = max(0.0, self._shadow_daily_spend.get(day_key, 0.0) - reserved_cost)

    def purge_entry(self, entry_id: str) -> bool:
        if self.cache is None:
            return False
        with self._cache_lock:
            return self.cache.purge_entry(entry_id)

    def purge_namespace(self, namespace: str) -> int:
        if self.cache is None:
            return 0
        with self._cache_lock:
            return self.cache.purge_namespace(namespace)

    def _redact_log_record(
        self,
        rec: dict[str, Any],
        *,
        prechecked_question: tuple[str, bool] | None = None,
        prechecked_answer: tuple[str, bool] | None = None,
    ) -> dict[str, Any]:
        if not self.privacy_policy.redact_logs:
            return rec
        changed = False
        updates: dict[str, Any] = {}
        prechecked = {"question": prechecked_question, "answer": prechecked_answer}
        for field in ("question", "answer", "cached_from", "error"):
            val = rec.get(field)
            if isinstance(val, str):
                cached_res = prechecked.get(field)
                if cached_res is not None:
                    redacted, hit = cached_res
                else:
                    redacted, hit = redact_pii(val, policy=self.privacy_policy)
                if hit:
                    changed = True
                    updates[field] = redacted
        attempts = rec.get("attempts")
        if isinstance(attempts, list) and attempts:
            new_attempts: list[dict[str, Any]] = []
            att_changed = False
            for att in attempts:
                err = att.get("error")
                if isinstance(err, str):
                    red_err, hit = redact_pii(err, policy=self.privacy_policy)
                    if hit:
                        att_changed = True
                        new_att = dict(att)
                        new_att["error"] = red_err
                        new_attempts.append(new_att)
                        continue
                new_attempts.append(att)
            if att_changed:
                changed = True
                updates["attempts"] = new_attempts
        if not changed:
            return rec
        copy_rec = copy.deepcopy(rec)
        copy_rec.update(updates)
        return copy_rec

    def set_event_sink(self, sink: Callable[[str, dict[str, Any], str | None], None] | None) -> None:
        """Attach a non-blocking telemetry event listener (e.g. SSE stream hub)."""
        self._event_sink = sink

    def _emit_event(self, event_type: str, payload: dict[str, Any], tenant_id: str | None = None) -> None:
        sink = self._event_sink
        if sink is None:
            return
        try:
            sink(event_type, payload, tenant_id)
        except Exception:
            pass

    def _append_log(
        self,
        rec: dict[str, Any],
        tenant_id: str = "default",
        *,
        prechecked_question: tuple[str, bool] | None = None,
        prechecked_answer: tuple[str, bool] | None = None,
    ) -> None:
        log_rec = self._redact_log_record(
            rec,
            prechecked_question=prechecked_question,
            prechecked_answer=prechecked_answer,
        )
        if "tenant_id" not in log_rec:
            log_rec["tenant_id"] = tenant_id
        with self._log_lock:
            self.log.append(log_rec)
        if self.log_store is not None:
            self.log_store.enqueue(log_rec)
        self._emit_event(
            "log",
            {
                "response_id": log_rec.get("response_id"),
                "model": log_rec.get("model"),
                "cache_hit": bool(log_rec.get("cache_hit")),
                "latency_ms": log_rec.get("latency_ms"),
                "ts": log_rec.get("ts"),
            },
            str(log_rec.get("tenant_id") or tenant_id),
        )

    def flush_logs(self, timeout: float = 2.0) -> bool:
        if self.log_store is not None:
            return self.log_store.flush(timeout=timeout)
        return True

    def close(self) -> None:
        with self._shadow_lock:
            for t in list(self._shadow_tasks):
                if not t.done():
                    t.cancel()
            self._shadow_tasks.clear()
        self._cpu_finalizer.detach()
        _shutdown_executors(self._cpu_executor, self._embed_executor)
        if self.log_store is not None:
            self.log_store.close()
        if self.cache is not None:
            close_fn = getattr(self.cache.store_backend, "close", None)
            if callable(close_fn):
                close_fn()

    def estimate_request_cost(self, text: str, requested_model: str = "auto", p_hard: float | None = None) -> float:
        tier, chosen_p = self.choose(text, requested_model=requested_model)
        eff_p = 0.5 if (p_hard is None and chosen_p is None) else (chosen_p if chosen_p is not None else p_hard)
        assert eff_p is not None
        if self.utility_router is not None:
            profile = self.utility_router.by_name.get(tier) or self.utility_router.tiers[-1]
            est = self.utility_router.estimate_cost(profile, text, eff_p)
            return est * 1.25
        models = self.cfg.get("models", {})
        m_cfg = models.get(tier) or self._baseline_tier_cfg()
        out_cfg = self.cfg.get("output_tokens", {})
        out_easy = int(out_cfg.get("easy", 60))
        out_hard = int(out_cfg.get("hard", 220))
        est_out = (
            int(m_cfg["est_output_tokens"])
            if "est_output_tokens" in m_cfg
            else round((1.0 - eff_p) * out_easy + eff_p * out_hard)
        )
        in_tok = int(self.cfg.get("prompt_overhead_tokens", 650)) + approx_tokens(text)
        return token_cost(m_cfg, in_tok, max(1, est_out)) * 1.25

    def _namespace_for(
        self,
        messages: list[dict[str, Any]],
        requested_model: str,
        params: dict[str, Any] | None,
        tenant_id: str,
    ) -> str:
        system_prompt = "\n".join(str(m.get("content") or "") for m in messages[:-1] if m.get("role") == "system")
        prior_turns = [m for m in messages[:-1] if m.get("role") != "system"]
        norm_params: dict[str, Any] = dict(params or {})
        if prior_turns:
            norm_params["_prior"] = prior_turns
        emb_name = getattr(self.embedder, "name", self.embedder_name)
        emb_ver = getattr(self.embedder, "version", self.embedder_version)
        return build_namespace(
            tenant_id=tenant_id,
            system_prompt=system_prompt,
            model_policy=f"{self.policy}:{requested_model}",
            params=norm_params,
            embedder_version=str(emb_ver),
            embedder_name=str(emb_name),
        )

    def _coalesce_key(
        self,
        text: str,
        resolved_model: str,
        namespace: str,
        params: dict[str, Any] | None,
    ) -> tuple[Any, ...]:
        assert self.cache is not None
        params_key = json.dumps(params, sort_keys=True, default=str) if params else None
        return (
            text,
            resolved_model,
            self.policy,
            self.cache.guard,
            self.cache.threshold,
            namespace,
            params_key,
        )

    async def _call_model(
        self,
        model: str,
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None,
    ) -> Completion:
        return await self.models[model].complete(messages, params)

    async def _stream_model(
        self,
        model: str,
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None,
    ) -> AsyncIterator[StreamEvent]:
        provider = self.models[model]
        stream_fn = getattr(provider, "stream", None)
        if callable(stream_fn):
            async for ev in stream_fn(messages, params):
                yield ev
            return
        comp = await provider.complete(messages, params)
        if comp.text:
            yield StreamEvent(delta=comp.text)
        yield StreamEvent(completion=comp)

    def _record_hit(
        self,
        rec: dict[str, Any],
        hit: dict[str, Any],
        t0: float,
        cache_reason: str | None = None,
        response_id: str | None = None,
        cache_entry_id: str | None = None,
    ) -> dict[str, Any]:
        in_tok = int(hit["input_tokens"])
        out_tok = int(hit["output_tokens"])
        base_cost = token_cost(self._baseline_tier_cfg(), in_tok, out_tok)
        rec.update(
            model="cache",
            provider_model=hit["provider_model"],
            finish_reason=hit["finish_reason"],
            answer=hit["answer"],
            correct=None,
            cost_usd=0.0,
            baseline_cost_usd=base_cost,
            baseline_cost_estimated=True,
            tokens_estimated=bool(hit.get("tokens_estimated", False)),
            latency_ms=self.cfg["cache"]["lookup_ms"] + (time.perf_counter() - t0) * 1000,
            input_tokens=in_tok,
            output_tokens=out_tok,
            cache_hit=True,
            cached_from=hit["question"],
            wrong_cache_hit=None,
            attempts=[],
            cache_entry_id=cache_entry_id,
        )
        if response_id is not None:
            rec["response_id"] = response_id
        if cache_reason is not None:
            rec["cache_reason"] = cache_reason
        return rec

    def _record_miss(
        self,
        rec: dict[str, Any],
        model: str,
        p_hard: float | None,
        completion: Completion,
        attempts: list[dict[str, Any]],
        total_cost: float,
        response_id: str | None = None,
        cache_entry_id: str | None = None,
    ) -> dict[str, Any]:
        base_cost = token_cost(self._baseline_tier_cfg(), completion.input_tokens, completion.output_tokens)
        total_lat = (
            sum(float(a.get("latency_ms", 0.0)) for a in attempts) if len(attempts) > 1 else completion.latency_ms
        )
        rec.update(
            model=model,
            provider_model=completion.model,
            finish_reason=completion.finish_reason,
            p_hard=None if p_hard is None else round(p_hard, 3),
            answer=completion.text,
            correct=None,
            cost_usd=total_cost,
            baseline_cost_usd=base_cost,
            baseline_cost_estimated=True,
            tokens_estimated=completion.tokens_estimated,
            latency_ms=total_lat,
            input_tokens=completion.input_tokens,
            output_tokens=completion.output_tokens,
            cache_hit=False,
            wrong_cache_hit=None,
            attempts=attempts,
            cache_entry_id=cache_entry_id,
        )
        if response_id is not None:
            rec["response_id"] = response_id
        return rec

    def _record_failure(
        self,
        rec: dict[str, Any],
        model: str,
        p_hard: float | None,
        attempts: list[dict[str, Any]],
        total_cost: float,
        error: BaseException,
        t0: float,
        response_id: str | None = None,
    ) -> dict[str, Any]:
        rec.update(
            model=model,
            provider_model=None,
            finish_reason="error",
            p_hard=None if p_hard is None else round(p_hard, 3),
            answer=None,
            correct=None,
            cost_usd=total_cost,
            baseline_cost_usd=0.0,
            baseline_cost_estimated=True,
            tokens_estimated=False,
            latency_ms=(time.perf_counter() - t0) * 1000,
            input_tokens=0,
            output_tokens=0,
            cache_hit=False,
            wrong_cache_hit=None,
            attempts=attempts,
            error=str(error),
            cache_entry_id=None,
        )
        if response_id is not None:
            rec["response_id"] = response_id
        return rec

    def _cache_payload(self, text: str, completion: Completion) -> dict[str, Any]:
        return dict(
            answer=completion.text,
            question=text,
            input_tokens=completion.input_tokens,
            output_tokens=completion.output_tokens,
            provider_model=completion.model,
            finish_reason=completion.finish_reason,
            tokens_estimated=completion.tokens_estimated,
        )

    def _can_sleep_retry(self, exc: BaseException | None, attempt_idx: int, deadline: float) -> float | None:
        if attempt_idx >= self.max_retries:
            return None
        if exc is not None and not is_retryable_error(exc):
            return None
        sleep_s = parse_retry_after(exc) if exc is not None else None
        if sleep_s is None:
            sleep_s = compute_backoff(attempt_idx, self.backoff_base_s, self.backoff_max_s, self._rng)
        remaining = deadline - self._clock()
        if remaining <= 0 or sleep_s >= remaining:
            return None
        return sleep_s

    async def _call_with_resilience(
        self,
        initial_tier: str,
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None,
        p_hard: float | None = None,
        allow_cascade: bool = False,
    ) -> tuple[str, Completion, list[dict[str, Any]], float]:
        deadline = self._clock() + self.request_deadline_s
        attempts: list[dict[str, Any]] = []
        total_cost = 0.0
        tier = initial_tier
        escalated = False
        last_exc: BaseException | None = None
        last_completion: Completion | None = None
        last_tier = initial_tier
        in_borderline = (
            allow_cascade
            and self.cascade_enabled
            and p_hard is not None
            and self.cascade_band_low <= p_hard <= self.cascade_band_high
        )

        while True:
            breaker = self._breaker_for(tier)
            tier_done = False

            for attempt_idx in range(self.max_retries + 1):
                if not breaker.allow_request():
                    err = CircuitOpenError(f"Circuit breaker open for provider '{self._provider_key(tier)}'")
                    attempts.append(
                        dict(
                            tier=tier,
                            provider_model=None,
                            status="circuit_open",
                            error=str(err),
                            input_tokens=0,
                            output_tokens=0,
                            cost_usd=0.0,
                            latency_ms=0.0,
                            finish_reason=None,
                        )
                    )
                    last_exc = err
                    break

                remaining = deadline - self._clock()
                if remaining <= 0:
                    err = DeadlineExceededError("Request deadline exceeded")
                    attempts.append(
                        dict(
                            tier=tier,
                            provider_model=None,
                            status="timeout",
                            error=str(err),
                            input_tokens=0,
                            output_tokens=0,
                            cost_usd=0.0,
                            latency_ms=0.0,
                            finish_reason=None,
                        )
                    )
                    last_exc = err
                    break

                t_att = time.perf_counter()
                timeout = min(self.call_timeout_s, remaining)
                try:
                    completion = await asyncio.wait_for(self._call_model(tier, messages, params), timeout=timeout)
                except BaseException as exc:
                    breaker.record_failure()
                    timed_out = is_timeout_error(exc)
                    if timed_out and remaining <= self.call_timeout_s:
                        exc = DeadlineExceededError("Request deadline exceeded")
                    attempts.append(
                        dict(
                            tier=tier,
                            provider_model=None,
                            status="timeout" if timed_out else "error",
                            error=str(exc) or type(exc).__name__,
                            input_tokens=0,
                            output_tokens=0,
                            cost_usd=0.0,
                            latency_ms=(time.perf_counter() - t_att) * 1000,
                            finish_reason=None,
                        )
                    )
                    last_exc = exc
                    sleep_s = self._can_sleep_retry(exc, attempt_idx, deadline)
                    if sleep_s is not None:
                        await asyncio.sleep(sleep_s)
                        continue
                    break

                breaker.record_success()
                cost = token_cost(self.cfg["models"][tier], completion.input_tokens, completion.output_tokens)
                total_cost += cost
                issue = classify_completion(completion)
                attempts.append(
                    dict(
                        tier=tier,
                        provider_model=completion.model,
                        status=issue or "ok",
                        error=None,
                        input_tokens=completion.input_tokens,
                        output_tokens=completion.output_tokens,
                        cost_usd=cost,
                        latency_ms=completion.latency_ms,
                        finish_reason=completion.finish_reason,
                    )
                )
                last_completion = completion
                last_tier = tier
                if issue is None:
                    next_t = self._next_tier(tier)
                    if in_borderline and not escalated and next_t is not None and (deadline - self._clock()) > 0:
                        if self.verifier is None:
                            self.verifier = _load_experimental_heuristic_verifier()()
                        vres = await self.verifier.verify(messages, completion, tier)
                        total_cost += vres.cost_usd
                        attempts.append(
                            dict(
                                tier="verifier",
                                provider_model=vres.verifier_model,
                                status="pass" if vres.confident else f"uncertain:{vres.reason}",
                                error=None,
                                input_tokens=vres.input_tokens,
                                output_tokens=vres.output_tokens,
                                cost_usd=vres.cost_usd,
                                latency_ms=vres.latency_ms,
                                finish_reason=None,
                            )
                        )
                        if not vres.confident and (deadline - self._clock()) > 0:
                            last_exc = None
                            tier_done = True
                            break
                    self._record_spend(total_cost)
                    return tier, completion, attempts, total_cost
                # Quality issue (empty/refusal/truncated): do not retry same tier, escalate once
                last_exc = None
                tier_done = True
                break

            next_t = self._next_tier(tier)
            if not escalated and next_t is not None and (deadline - self._clock()) > 0:
                escalated = True
                tier = next_t
                continue
            self._record_spend(total_cost)
            if last_completion is not None and (tier_done or last_exc is None):
                return last_tier, last_completion, attempts, total_cost
            assert last_exc is not None
            raise _ExecutionError(last_exc, last_tier, attempts, total_cost)

    def _cache_eligibility(
        self,
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None,
        *,
        require_explicit_temp: bool,
        check_pii: bool = True,
    ) -> tuple[bool, str | None]:
        if self.cache is None:
            return False, None
        if check_pii and messages_contain_pii(messages, policy=self.privacy_policy):
            return False, "pii detected"
        if not self._is_deterministic_params(params, require_explicit_temp=require_explicit_temp):
            return False, "non-deterministic"
        if require_explicit_temp and not self._is_single_turn_cacheable(messages, params):
            return False, "cache skipped"
        return True, None

    async def prepare_input_privacy(
        self,
        messages: list[dict[str, Any]],
        *,
        tenant_id: str = "default",
        t0: float | None = None,
        response_id: str | None = None,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], bool, list[str], bool]:
        """Inspect messages for PII on the CPU pool; raise PiiBlockedError or mask if configured."""
        t_start = time.perf_counter() if t0 is None else t0
        resp_id = response_id or uuid.uuid4().hex
        text = self._extract_user_text(messages)
        masked_msgs, has_msg_pii, msg_entities, timed_out = await self._run_cpu(
            redact_messages,
            messages,
            self.privacy_policy,
        )
        if has_msg_pii and self.privacy_policy.block_before_provider:
            rec: dict[str, Any] = {
                "question": text,
                "qid": None,
                "difficulty": None,
                "ts": time.time(),
                "response_id": resp_id,
                "cache_entry_id": None,
                "tenant_id": tenant_id,
                "model": self.policy if self.policy in self.models else "blocked",
                "provider_model": None,
                "finish_reason": "content_filter",
                "p_hard": None,
                "answer": None,
                "correct": None,
                "cost_usd": 0.0,
                "baseline_cost_usd": 0.0,
                "baseline_cost_estimated": str(self.cfg.get("mode", "simulated")).lower() == "live",
                "tokens_estimated": False,
                "latency_ms": round((time.perf_counter() - t_start) * 1000.0, 2),
                "input_tokens": 0,
                "output_tokens": 0,
                "cache_hit": False,
                "wrong_cache_hit": None,
                "attempts": [],
                "cache_similarity": None,
                "cache_reason": "pii blocked",
                "pii_entities": list(msg_entities),
                "error": f"Request blocked by privacy policy ({', '.join(msg_entities)})",
            }
            self._append_log(
                rec,
                tenant_id=tenant_id,
                prechecked_question=(self._extract_user_text(masked_msgs), True),
            )
            raise PiiBlockedError(msg_entities)
        upstream_msgs = masked_msgs if (has_msg_pii and self.privacy_policy.mask_before_provider) else messages
        return upstream_msgs, masked_msgs, has_msg_pii, msg_entities, timed_out

    async def ask(
        self,
        text: str,
        params: dict[str, Any] | None = None,
        tenant_id: str = "default",
        scorer: Callable[[dict[str, Any]], Any] | None = None,
    ) -> dict[str, Any]:
        messages = [{"role": "user", "content": text}]
        cache_eligible, skip_reason = self._cache_eligibility(
            messages, params, require_explicit_temp=False, check_pii=False
        )
        namespace = self._namespace_for(messages, "auto", params, tenant_id)
        return await self._execute(
            messages=messages,
            requested_model="auto",
            params=params,
            cache_eligible=cache_eligible,
            namespace=namespace,
            tenant_id=tenant_id,
            cache_skip_reason=skip_reason,
            scorer=scorer,
        )

    async def chat_completions(
        self,
        messages: list[dict[str, Any]],
        model: str = "auto",
        params: dict[str, Any] | None = None,
        tenant_id: str = "default",
    ) -> dict[str, Any]:
        cache_eligible, skip_reason = self._cache_eligibility(
            messages, params, require_explicit_temp=True, check_pii=False
        )
        namespace = self._namespace_for(messages, model, params, tenant_id)
        return await self._execute(
            messages=messages,
            requested_model=model,
            params=params,
            cache_eligible=cache_eligible,
            namespace=namespace,
            tenant_id=tenant_id,
            cache_skip_reason=skip_reason,
        )

    def _record_upstream_metrics(
        self,
        initial_tier: str,
        final_tier: str,
        attempts: list[dict[str, Any]],
        rec: dict[str, Any],
    ) -> None:
        for att in attempts:
            if att.get("status") in ("error", "timeout", "circuit_open"):
                self.metrics.inc_error("provider")
        model_attempts = [a for a in attempts if a.get("tier") != "verifier"]
        if final_tier != initial_tier or len(model_attempts) > 1:
            self.metrics.inc_fallback()
        self.metrics.observe_upstream_latency(float(rec.get("latency_ms", 0.0)))
        self.metrics.add_cost(float(rec.get("cost_usd", 0.0)), float(rec.get("baseline_cost_usd", 0.0)))

    async def stream_chat_completions(
        self,
        messages: list[dict[str, Any]],
        model: str = "auto",
        params: dict[str, Any] | None = None,
        tenant_id: str = "default",
        prepared_privacy: tuple[list[dict[str, Any]], list[dict[str, Any]], bool, list[str], bool] | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        t0 = time.perf_counter()
        response_id = uuid.uuid4().hex
        text = self._extract_user_text(messages)
        if prepared_privacy is None:
            upstream_msgs, masked_msgs, has_msg_pii, msg_entities, _ = await self.prepare_input_privacy(
                messages, tenant_id=tenant_id, t0=t0, response_id=response_id
            )
        else:
            upstream_msgs, masked_msgs, has_msg_pii, msg_entities, _ = prepared_privacy
        pre_q = (self._extract_user_text(masked_msgs), has_msg_pii)
        cache_eligible, skip_reason = self._cache_eligibility(
            messages, params, require_explicit_temp=True, check_pii=False
        )
        if has_msg_pii and self.cache is not None:
            cache_eligible = False
            skip_reason = "pii detected"
        vec = await self._embed_async(text) if not has_msg_pii else np.zeros(0, dtype=np.float32)
        rec: dict[str, Any] = dict(
            question=text,
            qid=None,
            difficulty=None,
            ts=time.time(),
            response_id=response_id,
            cache_entry_id=None,
            tenant_id=tenant_id,
            pii_entities=list(msg_entities),
        )
        if has_msg_pii and self.privacy_policy.mask_before_provider:
            rec["pii_masked"] = True
        namespace = self._namespace_for(messages, model, params, tenant_id)

        with self.tracer.span("gateway.request", {"gateway.stream": True}) as req_span:
            with self.tracer.span("cache", {"cache.eligible": cache_eligible}) as c_span:
                if cache_eligible and self.cache is not None:
                    hit, sim, reason, hit_entry_id = await self._run_cpu(
                        self._locked_cache_lookup, text, vec, namespace
                    )
                    rec.update(cache_similarity=round(sim, 3), cache_reason=reason)
                    c_span.set_attribute("cache.hit", hit is not None)
                    c_span.set_attribute("cache.reason", reason)
                    if reason == "cache error":
                        self.metrics.inc_error("cache")
                    if reason in ("hit", "blocked by slot guard"):
                        blocked = reason == "blocked by slot guard"
                        with self.tracer.span("guard", {"guard.enabled": self.cache.guard, "guard.blocked": blocked}):
                            pass
                        if blocked:
                            self.metrics.inc_guard_block()
                    if hit is not None:
                        self._record_hit(rec, hit, t0, response_id=response_id, cache_entry_id=hit_entry_id)
                        self.metrics.inc_cache_hit()
                        self.metrics.inc_router_decision("cache")
                        self.metrics.add_cost(0.0, float(rec.get("baseline_cost_usd", 0.0)))
                        req_span.set_attribute("gateway.tier", "cache")
                        self._register_response(response_id, hit_entry_id, tenant_id, namespace, rec=rec)
                        self._append_log(rec, tenant_id=tenant_id)
                        self._maybe_schedule_shadow_eval(
                            messages=messages, rec=rec, has_pii=has_msg_pii, tenant_id=tenant_id
                        )
                        if rec["answer"]:
                            yield {"type": "delta", "delta": rec["answer"]}
                        yield {"type": "done", "record": rec}
                        return
                elif self.cache is not None:
                    c_span.set_attribute("cache.hit", False)
                    c_span.set_attribute("cache.reason", skip_reason or "cache skipped")
                    rec.update(cache_similarity=None, cache_reason=skip_reason or "cache skipped")

            with self.tracer.span("router", {"router.policy": self.policy}) as r_span:
                resolved_model, p_hard = self.choose(text, requested_model=model)
                r_span.set_attribute("router.tier", resolved_model)
                self.metrics.inc_router_decision(resolved_model)

            deadline = self._clock() + self.request_deadline_s
            attempts: list[dict[str, Any]] = []
            total_cost = 0.0
            tier = resolved_model
            escalated = False
            sent_tokens = False
            last_exc: BaseException | None = None
            last_completion: Completion | None = None
            last_tier = resolved_model

            with self.tracer.span("provider", {"provider.initial_tier": resolved_model}) as p_span:
                while True:
                    breaker = self._breaker_for(tier)
                    for attempt_idx in range(self.max_retries + 1):
                        if not breaker.allow_request():
                            err = CircuitOpenError(f"Circuit breaker open for provider '{self._provider_key(tier)}'")
                            attempts.append(
                                dict(
                                    tier=tier,
                                    provider_model=None,
                                    status="circuit_open",
                                    error=str(err),
                                    input_tokens=0,
                                    output_tokens=0,
                                    cost_usd=0.0,
                                    latency_ms=0.0,
                                    finish_reason=None,
                                )
                            )
                            last_exc = err
                            break

                        remaining = deadline - self._clock()
                        if remaining <= 0:
                            err = DeadlineExceededError("Request deadline exceeded")
                            attempts.append(
                                dict(
                                    tier=tier,
                                    provider_model=None,
                                    status="timeout",
                                    error=str(err),
                                    input_tokens=0,
                                    output_tokens=0,
                                    cost_usd=0.0,
                                    latency_ms=0.0,
                                    finish_reason=None,
                                )
                            )
                            last_exc = err
                            break

                        t_att = time.perf_counter()
                        completion: Completion | None = None
                        ait = self._stream_model(tier, upstream_msgs, params)
                        try:
                            while True:
                                rem = deadline - self._clock()
                                if rem <= 0:
                                    raise DeadlineExceededError("Request deadline exceeded")
                                step_timeout = min(self.call_timeout_s, rem)
                                try:
                                    ev = await asyncio.wait_for(ait.__anext__(), timeout=step_timeout)
                                except StopAsyncIteration:
                                    break
                                if ev.delta:
                                    sent_tokens = True
                                    yield {"type": "delta", "delta": ev.delta}
                                if ev.completion is not None:
                                    completion = ev.completion
                            if completion is None:
                                raise RuntimeError("Provider stream ended without final completion metadata")
                        except BaseException as exc:
                            breaker.record_failure()
                            timed_out = is_timeout_error(exc)
                            if timed_out and (deadline - self._clock()) <= 0:
                                exc = DeadlineExceededError("Request deadline exceeded")
                            attempts.append(
                                dict(
                                    tier=tier,
                                    provider_model=None,
                                    status="timeout" if timed_out else "error",
                                    error=str(exc) or type(exc).__name__,
                                    input_tokens=0,
                                    output_tokens=0,
                                    cost_usd=0.0,
                                    latency_ms=(time.perf_counter() - t_att) * 1000,
                                    finish_reason=None,
                                )
                            )
                            last_exc = exc
                            if sent_tokens:
                                self._record_failure(
                                    rec, tier, p_hard, attempts, total_cost, exc, t0, response_id=response_id
                                )
                                self._record_upstream_metrics(resolved_model, tier, attempts, rec)
                                self._register_response(response_id, None, tenant_id, namespace)
                                self._append_log(rec, tenant_id=tenant_id, prechecked_question=pre_q)
                                raise
                            sleep_s = self._can_sleep_retry(exc, attempt_idx, deadline)
                            if sleep_s is not None:
                                await asyncio.sleep(sleep_s)
                                continue
                            break
                        finally:
                            aclose = getattr(ait, "aclose", None)
                            if callable(aclose):
                                await aclose()

                        breaker.record_success()
                        cost = token_cost(self.cfg["models"][tier], completion.input_tokens, completion.output_tokens)
                        total_cost += cost
                        issue = classify_completion(completion)
                        attempts.append(
                            dict(
                                tier=tier,
                                provider_model=completion.model,
                                status=issue or "ok",
                                error=None,
                                input_tokens=completion.input_tokens,
                                output_tokens=completion.output_tokens,
                                cost_usd=cost,
                                latency_ms=completion.latency_ms,
                                finish_reason=completion.finish_reason,
                            )
                        )
                        last_completion = completion
                        last_tier = tier

                        if sent_tokens or issue is None:
                            stored_entry_id: str | None = None
                            resp_ins = await self._run_cpu(inspect_pii, completion.text, self.privacy_policy)
                            has_resp_pii = resp_ins.has_pii
                            if resp_ins.entities:
                                rec["pii_entities"] = sorted(set(msg_entities) | set(resp_ins.entities))
                            if has_resp_pii and self.cache is not None:
                                rec["cache_reason"] = "pii detected"
                            elif (
                                issue is None
                                and cache_eligible
                                and self.cache is not None
                                and completion.finish_reason != "tool_calls"
                            ):
                                stored_entry_id = await self._run_cpu(
                                    self._locked_cache_store,
                                    text,
                                    vec,
                                    self._cache_payload(text, completion),
                                    namespace,
                                )
                            elif issue is not None and self.cache is not None:
                                rec["cache_reason"] = issue
                            self._record_miss(
                                rec,
                                tier,
                                p_hard,
                                completion,
                                attempts,
                                total_cost,
                                response_id=response_id,
                                cache_entry_id=stored_entry_id,
                            )
                            p_span.set_attribute("provider.final_tier", tier)
                            self._record_upstream_metrics(resolved_model, tier, attempts, rec)
                            self._register_response(response_id, stored_entry_id, tenant_id, namespace, rec=rec)
                            self._append_log(
                                rec,
                                tenant_id=tenant_id,
                                prechecked_question=pre_q,
                                prechecked_answer=(resp_ins.redacted_text, has_resp_pii),
                            )
                            self._maybe_schedule_shadow_eval(
                                messages=messages,
                                rec=rec,
                                has_pii=has_msg_pii or has_resp_pii,
                                tenant_id=tenant_id,
                            )
                            yield {"type": "done", "record": rec}
                            return
                        last_exc = None
                        break

                    next_t = self._next_tier(tier)
                    if not sent_tokens and not escalated and next_t is not None and (deadline - self._clock()) > 0:
                        escalated = True
                        tier = next_t
                        continue

                    if last_completion is not None:
                        if not sent_tokens and last_completion.text:
                            yield {"type": "delta", "delta": last_completion.text}
                        resp_ins = await self._run_cpu(inspect_pii, last_completion.text, self.privacy_policy)
                        if resp_ins.entities:
                            rec["pii_entities"] = sorted(set(msg_entities) | set(resp_ins.entities))
                        if resp_ins.has_pii and self.cache is not None:
                            rec["cache_reason"] = "pii detected"
                        elif self.cache is not None:
                            rec["cache_reason"] = classify_completion(last_completion) or rec.get("cache_reason")
                        self._record_miss(
                            rec,
                            last_tier,
                            p_hard,
                            last_completion,
                            attempts,
                            total_cost,
                            response_id=response_id,
                            cache_entry_id=None,
                        )
                        p_span.set_attribute("provider.final_tier", last_tier)
                        self._record_upstream_metrics(resolved_model, last_tier, attempts, rec)
                        self._register_response(response_id, None, tenant_id, namespace)
                        self._append_log(
                            rec,
                            tenant_id=tenant_id,
                            prechecked_question=pre_q,
                            prechecked_answer=(resp_ins.redacted_text, resp_ins.has_pii),
                        )
                        yield {"type": "done", "record": rec}
                        return

                    assert last_exc is not None
                    self._record_failure(rec, tier, p_hard, attempts, total_cost, last_exc, t0, response_id=response_id)
                    self._record_upstream_metrics(resolved_model, tier, attempts, rec)
                    self._register_response(response_id, None, tenant_id, namespace)
                    self._append_log(rec, tenant_id=tenant_id, prechecked_question=pre_q)
                    raise last_exc

    async def _execute(
        self,
        messages: list[dict[str, Any]],
        requested_model: str,
        params: dict[str, Any] | None,
        cache_eligible: bool,
        namespace: str,
        tenant_id: str = "default",
        cache_skip_reason: str | None = None,
        scorer: Callable[[dict[str, Any]], Any] | None = None,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        response_id = uuid.uuid4().hex
        text = self._extract_user_text(messages)
        upstream_msgs, masked_msgs, has_msg_pii, msg_entities, _ = await self.prepare_input_privacy(
            messages, tenant_id=tenant_id, t0=t0, response_id=response_id
        )
        pre_q = (self._extract_user_text(masked_msgs), has_msg_pii)
        if has_msg_pii and self.cache is not None:
            cache_eligible = False
            cache_skip_reason = "pii detected"
        vec = await self._embed_async(text) if not has_msg_pii else np.zeros(0, dtype=np.float32)
        rec: dict[str, Any] = dict(
            question=text,
            qid=None,
            difficulty=None,
            ts=time.time(),
            response_id=response_id,
            cache_entry_id=None,
            tenant_id=tenant_id,
            pii_entities=list(msg_entities),
        )
        if has_msg_pii and self.privacy_policy.mask_before_provider:
            rec["pii_masked"] = True
        with self.tracer.span("gateway.request", {"gateway.stream": False}) as req_span:
            with self.tracer.span("cache", {"cache.eligible": cache_eligible}) as c_span:
                if cache_eligible and self.cache is not None:
                    hit, sim, reason, hit_entry_id = await self._run_cpu(
                        self._locked_cache_lookup, text, vec, namespace
                    )
                    rec.update(cache_similarity=round(sim, 3), cache_reason=reason)
                    c_span.set_attribute("cache.hit", hit is not None)
                    c_span.set_attribute("cache.reason", reason)
                    if reason == "cache error":
                        self.metrics.inc_error("cache")
                    if reason in ("hit", "blocked by slot guard"):
                        blocked = reason == "blocked by slot guard"
                        with self.tracer.span("guard", {"guard.enabled": self.cache.guard, "guard.blocked": blocked}):
                            pass
                        if blocked:
                            self.metrics.inc_guard_block()
                    if hit is not None:
                        self._record_hit(rec, hit, t0, response_id=response_id, cache_entry_id=hit_entry_id)
                        self.metrics.inc_cache_hit()
                        self.metrics.inc_router_decision("cache")
                        self.metrics.add_cost(0.0, float(rec.get("baseline_cost_usd", 0.0)))
                        req_span.set_attribute("gateway.tier", "cache")
                        if scorer is not None:
                            scorer(rec)
                        self._register_response(response_id, hit_entry_id, tenant_id, namespace, rec=rec)
                        self._append_log(rec, tenant_id=tenant_id)
                        self._maybe_schedule_shadow_eval(
                            messages=messages, rec=rec, has_pii=has_msg_pii, tenant_id=tenant_id
                        )
                        return rec
                elif self.cache is not None:
                    c_span.set_attribute("cache.hit", False)
                    c_span.set_attribute("cache.reason", cache_skip_reason or "cache skipped")
                    rec.update(cache_similarity=None, cache_reason=cache_skip_reason or "cache skipped")

            with self.tracer.span("router", {"router.policy": self.policy}) as r_span:
                resolved_model, p_hard = self.choose(text, requested_model=requested_model)
                r_span.set_attribute("router.tier", resolved_model)
                self.metrics.inc_router_decision(resolved_model)

            allow_cascade = requested_model == "auto" and self.policy == "router"
            if not cache_eligible or self.cache is None:
                with self.tracer.span("provider", {"provider.initial_tier": resolved_model}) as p_span:
                    try:
                        final_tier, completion, attempts, total_cost = await self._call_with_resilience(
                            resolved_model,
                            upstream_msgs,
                            params,
                            p_hard=p_hard,
                            allow_cascade=allow_cascade,
                        )
                    except _ExecutionError as err:
                        self._record_failure(
                            rec, err.tier, p_hard, err.attempts, err.total_cost, err.cause, t0, response_id=response_id
                        )
                        self._record_upstream_metrics(resolved_model, err.tier, err.attempts, rec)
                        self._register_response(response_id, None, tenant_id, namespace)
                        self._append_log(rec, tenant_id=tenant_id, prechecked_question=pre_q)
                        raise err.cause
                    p_span.set_attribute("provider.final_tier", final_tier)
                resp_ins = await self._run_cpu(inspect_pii, completion.text, self.privacy_policy)
                has_resp_pii = resp_ins.has_pii
                if resp_ins.entities:
                    rec["pii_entities"] = sorted(set(msg_entities) | set(resp_ins.entities))
                if self.cache is not None and has_resp_pii:
                    rec["cache_reason"] = "pii detected"
                self._record_miss(
                    rec,
                    final_tier,
                    p_hard,
                    completion,
                    attempts,
                    total_cost,
                    response_id=response_id,
                    cache_entry_id=None,
                )
                self._record_upstream_metrics(resolved_model, final_tier, attempts, rec)
                req_span.set_attribute("gateway.tier", final_tier)
                if scorer is not None:
                    scorer(rec)
                self._register_response(response_id, None, tenant_id, namespace, rec=rec)
                self._append_log(
                    rec,
                    tenant_id=tenant_id,
                    prechecked_question=pre_q,
                    prechecked_answer=(resp_ins.redacted_text, has_resp_pii),
                )
                self._maybe_schedule_shadow_eval(
                    messages=messages,
                    rec=rec,
                    has_pii=has_msg_pii or has_resp_pii,
                    tenant_id=tenant_id,
                )
                return rec

            key = self._coalesce_key(text, resolved_model, namespace, params)
            loop = asyncio.get_running_loop()
            is_leader = False
            with self._inflight_lock:
                entry = self._inflight.get(key)
                if entry is None:
                    fut: asyncio.Future[
                        tuple[Completion, str, float | None, list[dict[str, Any]], float, str | None]
                    ] = loop.create_future()
                    entry = (fut, [False])
                    self._inflight[key] = entry
                    is_leader = True
                else:
                    fut = entry[0]
                    entry[1][0] = True

            if not is_leader:
                completion, final_tier, _, _, _, entry_id = await fut
                resp_ins = await self._run_cpu(inspect_pii, completion.text, self.privacy_policy)
                has_resp_pii = resp_ins.has_pii
                if resp_ins.entities:
                    rec["pii_entities"] = sorted(set(msg_entities) | set(resp_ins.entities))
                reason = "pii detected" if has_resp_pii else "coalesced"
                self._record_hit(
                    rec,
                    self._cache_payload(text, completion),
                    t0,
                    cache_reason=reason,
                    response_id=response_id,
                    cache_entry_id=entry_id,
                )
                self.metrics.inc_cache_hit()
                self.metrics.add_cost(0.0, float(rec.get("baseline_cost_usd", 0.0)))
                if scorer is not None:
                    scorer(rec)
                self._register_response(response_id, entry_id, tenant_id, namespace, rec=rec)
                self._append_log(
                    rec,
                    tenant_id=tenant_id,
                    prechecked_question=pre_q,
                    prechecked_answer=(resp_ins.redacted_text, has_resp_pii),
                )
                self._maybe_schedule_shadow_eval(
                    messages=messages,
                    rec=rec,
                    has_pii=has_msg_pii or has_resp_pii,
                    tenant_id=tenant_id,
                )
                return rec

            stored_entry_id: str | None = None
            has_leader_resp_pii = False
            resp_redacted_pair: tuple[str, bool] | None = None
            with self.tracer.span("provider", {"provider.initial_tier": resolved_model}) as p_span:
                try:
                    final_tier, completion, attempts, total_cost = await self._call_with_resilience(
                        resolved_model,
                        upstream_msgs,
                        params,
                        p_hard=p_hard,
                        allow_cascade=allow_cascade,
                    )
                    issue = classify_completion(completion)
                    resp_ins = await self._run_cpu(inspect_pii, completion.text, self.privacy_policy)
                    has_leader_resp_pii = resp_ins.has_pii
                    resp_redacted_pair = (resp_ins.redacted_text, has_leader_resp_pii)
                    if resp_ins.entities:
                        rec["pii_entities"] = sorted(set(msg_entities) | set(resp_ins.entities))
                    if has_leader_resp_pii:
                        rec["cache_reason"] = "pii detected"
                    elif issue is None and completion.finish_reason != "tool_calls":
                        stored_entry_id = await self._run_cpu(
                            self._locked_cache_store,
                            text,
                            vec,
                            self._cache_payload(text, completion),
                            namespace,
                        )
                    elif issue is not None:
                        rec["cache_reason"] = issue
                except _ExecutionError as err:
                    with self._inflight_lock:
                        self._inflight.pop(key, None)
                        has_waiters = entry[1][0]
                    self._record_failure(
                        rec, err.tier, p_hard, err.attempts, err.total_cost, err.cause, t0, response_id=response_id
                    )
                    self._record_upstream_metrics(resolved_model, err.tier, err.attempts, rec)
                    self._register_response(response_id, None, tenant_id, namespace)
                    self._append_log(rec, tenant_id=tenant_id, prechecked_question=pre_q)
                    if not fut.done():
                        if has_waiters:
                            fut.set_exception(err.cause)
                        else:
                            fut.cancel()
                    raise err.cause
                except BaseException as exc:
                    with self._inflight_lock:
                        self._inflight.pop(key, None)
                        has_waiters = entry[1][0]
                    if not fut.done():
                        if has_waiters:
                            fut.set_exception(exc)
                        else:
                            fut.cancel()
                    raise
                else:
                    with self._inflight_lock:
                        self._inflight.pop(key, None)
                    if not fut.done():
                        fut.set_result((completion, final_tier, p_hard, attempts, total_cost, stored_entry_id))
                p_span.set_attribute("provider.final_tier", final_tier)

            self._record_miss(
                rec,
                final_tier,
                p_hard,
                completion,
                attempts,
                total_cost,
                response_id=response_id,
                cache_entry_id=stored_entry_id,
            )
            self._record_upstream_metrics(resolved_model, final_tier, attempts, rec)
            req_span.set_attribute("gateway.tier", final_tier)
            if scorer is not None:
                scorer(rec)
            self._register_response(response_id, stored_entry_id, tenant_id, namespace, rec=rec)
            self._append_log(
                rec,
                tenant_id=tenant_id,
                prechecked_question=pre_q,
                prechecked_answer=resp_redacted_pair,
            )
            self._maybe_schedule_shadow_eval(
                messages=messages,
                rec=rec,
                has_pii=has_msg_pii or has_leader_resp_pii,
                tenant_id=tenant_id,
            )
            return rec


class _ExecutionError(Exception):
    def __init__(
        self,
        cause: BaseException,
        tier: str,
        attempts: list[dict[str, Any]],
        total_cost: float,
    ) -> None:
        super().__init__(str(cause))
        self.cause = cause
        self.tier = tier
        self.attempts = attempts
        self.total_cost = total_cost
