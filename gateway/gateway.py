"""The gateway: cache -> router -> fault-tolerant provider calls, with per-attempt accounting."""

from __future__ import annotations

import asyncio
import json
import logging
import random
import threading
import time
import uuid
import warnings
from collections import OrderedDict, deque
from collections.abc import AsyncIterator, Callable, Mapping
from pathlib import Path
from typing import Any

from .cache import CacheStore, SemanticCache, build_cache_store_from_config, build_namespace
from .log_store import AsyncLogStore, build_log_store_from_config
from .privacy import contains_pii, messages_contain_pii, redact_pii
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
from .router import Router, UtilityRouter, load_domain_router_plugin
from .slots import SlotExtractor, resolve_slots_path
from .telemetry import GatewayMetrics, GatewayTracer
from .text import (
    Embedder,
    HashingEmbedder,
    TFIDFEmbedder,
    build_embedder_from_config,
    embedder_identity,
    resolve_cache_threshold,
    verify_embedder_startup,
)
from .verifier import AnswerVerifier, HeuristicVerifier

ROOT = Path(__file__).resolve().parent.parent


class Gateway:
    def __init__(
        self,
        providers: Mapping[str, Provider],
        embedder: Embedder | None = None,
        config: dict[str, Any] | None = None,
        router: Any = None,
        use_cache: bool = True,
        guard: bool = True,
        policy: str = "router",
        max_log: int = 10_000,
        clock: Callable[[], float] = time.monotonic,
        rng: random.Random | None = None,
        cache_store: CacheStore | None = None,
        slots_path: str | Path | None = None,
        slot_extractor: SlotExtractor | None = None,
        verifier: AnswerVerifier | None = None,
        log_store: AsyncLogStore | None = None,
        persist_logs: bool = True,
        metrics: GatewayMetrics | None = None,
        tracer: GatewayTracer | None = None,
    ) -> None:
        self.cfg: dict[str, Any] = config or json.loads((ROOT / "config.json").read_text())
        self.models: dict[str, Provider] = dict(providers)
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
        self.router_threshold_warning: str | None = None
        self.router: Any = router
        if self.router is None and policy == "router" and (ROOT / "models" / "router.json").exists():
            self.router = Router.load(ROOT / "models" / "router.json")
        if self.router is not None and not getattr(self.router, "domain_keywords", ()):
            plugin_ref = r_cfg.get("domain_plugin")
            if plugin_ref:
                try:
                    p_name, p_kws = load_domain_router_plugin(plugin_ref)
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
        self.policy = policy  # "router" or any explicit tier name in self.models
        self.utility_router = UtilityRouter.from_config(
            self.cfg,
            base_router=self.router,
            tier_names=list(self.models.keys()),
        )
        self._use_utility_routing: bool = (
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
        self.verifier: AnswerVerifier = verifier or HeuristicVerifier()
        vocab = getattr(self.embedder, "index", None) or None
        c_cfg = self.cfg.get("cache", {})
        resolved_slots_ref = slots_path if slots_path is not None else c_cfg.get("slots_path") or c_cfg.get("domain")
        self.slot_extractor: SlotExtractor = (
            slot_extractor
            if slot_extractor is not None
            else SlotExtractor.from_yaml(resolve_slots_path(resolved_slots_ref))
        )
        resolved_threshold = resolve_cache_threshold(self.cfg, self.embedder)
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
            )
            if use_cache
            else None
        )
        self.log: deque[dict[str, Any]] = deque(maxlen=max_log)
        self.log_store: AsyncLogStore | None = (
            log_store if log_store is not None else (build_log_store_from_config(self.cfg) if persist_logs else None)
        )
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
        return self.utility_router.next_tier(tier)

    def _baseline_tier_cfg(self) -> dict[str, Any]:
        models = self.cfg.get("models", {})
        base_name = self.utility_router.baseline_tier()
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
        if self._use_utility_routing:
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
    ) -> None:
        with self._responses_lock:
            self._responses[response_id] = {
                "cache_entry_id": cache_entry_id,
                "tenant_id": tenant_id,
                "namespace": namespace,
            }
            self._responses.move_to_end(response_id)
            while len(self._responses) > self._max_responses:
                self._responses.popitem(last=False)

    def get_response_meta(self, response_id: str) -> dict[str, Any] | None:
        with self._responses_lock:
            meta = self._responses.get(response_id)
            return dict(meta) if meta is not None else None

    def quarantine_entry(self, entry_id: str) -> bool:
        if self.cache is None:
            return False
        with self._cache_lock:
            return self.cache.quarantine(entry_id)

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

    @staticmethod
    def _redact_log_record(rec: dict[str, Any]) -> dict[str, Any]:
        changed = False
        updates: dict[str, Any] = {}
        for field in ("question", "answer", "cached_from", "error"):
            val = rec.get(field)
            if isinstance(val, str):
                redacted, hit = redact_pii(val)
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
                    red_err, hit = redact_pii(err)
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
        copy_rec = dict(rec)
        copy_rec.update(updates)
        return copy_rec

    def _append_log(self, rec: dict[str, Any], tenant_id: str = "default") -> None:
        log_rec = self._redact_log_record(rec)
        if "tenant_id" not in log_rec:
            log_rec["tenant_id"] = tenant_id
        with self._log_lock:
            self.log.append(log_rec)
        if self.log_store is not None:
            self.log_store.enqueue(log_rec)

    def flush_logs(self, timeout: float = 2.0) -> bool:
        if self.log_store is not None:
            return self.log_store.flush(timeout=timeout)
        return True

    def close(self) -> None:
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
        profile = self.utility_router.by_name.get(tier) or self.utility_router.tiers[-1]
        est = self.utility_router.estimate_cost(profile, text, eff_p)
        return est * 1.25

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
    ) -> tuple[bool, str | None]:
        if self.cache is None:
            return False, None
        if messages_contain_pii(messages):
            return False, "pii detected"
        if not self._is_deterministic_params(params, require_explicit_temp=require_explicit_temp):
            return False, "non-deterministic"
        if require_explicit_temp and not self._is_single_turn_cacheable(messages, params):
            return False, "cache skipped"
        return True, None

    async def ask(
        self,
        text: str,
        params: dict[str, Any] | None = None,
        tenant_id: str = "default",
    ) -> dict[str, Any]:
        messages = [{"role": "user", "content": text}]
        cache_eligible, skip_reason = self._cache_eligibility(messages, params, require_explicit_temp=False)
        namespace = self._namespace_for(messages, "auto", params, tenant_id)
        return await self._execute(
            messages=messages,
            requested_model="auto",
            params=params,
            cache_eligible=cache_eligible,
            namespace=namespace,
            tenant_id=tenant_id,
            cache_skip_reason=skip_reason,
        )

    async def chat_completions(
        self,
        messages: list[dict[str, Any]],
        model: str = "auto",
        params: dict[str, Any] | None = None,
        tenant_id: str = "default",
    ) -> dict[str, Any]:
        cache_eligible, skip_reason = self._cache_eligibility(messages, params, require_explicit_temp=True)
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
    ) -> AsyncIterator[dict[str, Any]]:
        t0 = time.perf_counter()
        response_id = uuid.uuid4().hex
        text = self._extract_user_text(messages)
        vec = self.embedder.embed(text)
        rec: dict[str, Any] = dict(
            question=text,
            qid=None,
            difficulty=None,
            ts=time.time(),
            response_id=response_id,
            cache_entry_id=None,
            tenant_id=tenant_id,
        )
        cache_eligible, skip_reason = self._cache_eligibility(messages, params, require_explicit_temp=True)
        namespace = self._namespace_for(messages, model, params, tenant_id)

        with self.tracer.span("gateway.request", {"gateway.stream": True}) as req_span:
            with self.tracer.span("cache", {"cache.eligible": cache_eligible}) as c_span:
                if cache_eligible and self.cache is not None:
                    with self._cache_lock:
                        hit, sim, reason, hit_entry_id = self.cache.lookup_entry(text, vec, namespace=namespace)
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
                        self._register_response(response_id, hit_entry_id, tenant_id, namespace)
                        self._append_log(rec, tenant_id=tenant_id)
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
                        ait = self._stream_model(tier, messages, params)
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
                                self._append_log(rec, tenant_id=tenant_id)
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
                            has_resp_pii = contains_pii(completion.text)
                            if has_resp_pii and self.cache is not None:
                                rec["cache_reason"] = "pii detected"
                            elif (
                                issue is None
                                and cache_eligible
                                and self.cache is not None
                                and completion.finish_reason != "tool_calls"
                            ):
                                with self._cache_lock:
                                    stored_entry_id = self.cache.store(
                                        text, vec, self._cache_payload(text, completion), namespace=namespace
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
                            self._register_response(response_id, stored_entry_id, tenant_id, namespace)
                            self._append_log(rec, tenant_id=tenant_id)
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
                        if contains_pii(last_completion.text) and self.cache is not None:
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
                        self._append_log(rec, tenant_id=tenant_id)
                        yield {"type": "done", "record": rec}
                        return

                    assert last_exc is not None
                    self._record_failure(rec, tier, p_hard, attempts, total_cost, last_exc, t0, response_id=response_id)
                    self._record_upstream_metrics(resolved_model, tier, attempts, rec)
                    self._register_response(response_id, None, tenant_id, namespace)
                    self._append_log(rec, tenant_id=tenant_id)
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
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        response_id = uuid.uuid4().hex
        text = self._extract_user_text(messages)
        vec = self.embedder.embed(text)
        rec: dict[str, Any] = dict(
            question=text,
            qid=None,
            difficulty=None,
            ts=time.time(),
            response_id=response_id,
            cache_entry_id=None,
            tenant_id=tenant_id,
        )
        with self.tracer.span("gateway.request", {"gateway.stream": False}) as req_span:
            with self.tracer.span("cache", {"cache.eligible": cache_eligible}) as c_span:
                if cache_eligible and self.cache is not None:
                    with self._cache_lock:
                        hit, sim, reason, hit_entry_id = self.cache.lookup_entry(text, vec, namespace=namespace)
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
                        self._register_response(response_id, hit_entry_id, tenant_id, namespace)
                        self._append_log(rec, tenant_id=tenant_id)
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
                            messages,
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
                        self._append_log(rec, tenant_id=tenant_id)
                        raise err.cause
                    p_span.set_attribute("provider.final_tier", final_tier)
                if self.cache is not None and contains_pii(completion.text):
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
                self._register_response(response_id, None, tenant_id, namespace)
                self._append_log(rec, tenant_id=tenant_id)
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
                reason = "pii detected" if contains_pii(completion.text) else "coalesced"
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
                self._register_response(response_id, entry_id, tenant_id, namespace)
                self._append_log(rec, tenant_id=tenant_id)
                return rec

            stored_entry_id: str | None = None
            with self.tracer.span("provider", {"provider.initial_tier": resolved_model}) as p_span:
                try:
                    final_tier, completion, attempts, total_cost = await self._call_with_resilience(
                        resolved_model,
                        messages,
                        params,
                        p_hard=p_hard,
                        allow_cascade=allow_cascade,
                    )
                    issue = classify_completion(completion)
                    if contains_pii(completion.text):
                        rec["cache_reason"] = "pii detected"
                    elif issue is None and completion.finish_reason != "tool_calls":
                        with self._cache_lock:
                            stored_entry_id = self.cache.store(
                                text, vec, self._cache_payload(text, completion), namespace=namespace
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
                    self._append_log(rec, tenant_id=tenant_id)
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
            self._register_response(response_id, stored_entry_id, tenant_id, namespace)
            self._append_log(rec, tenant_id=tenant_id)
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
