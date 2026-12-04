"""The gateway: cache -> router -> provider, with per-request cost/latency accounting."""

from __future__ import annotations

import asyncio
import json
import threading
import time
from collections import deque
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from .cache import SemanticCache
from .providers import Completion, Provider, token_cost
from .router import Router
from .text import Embedder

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
    ) -> None:
        self.cfg: dict[str, Any] = config or json.loads((ROOT / "config.json").read_text())
        self.models: dict[str, Provider] = dict(providers)
        self.embedder: Embedder = embedder or Embedder()
        self.router: Any = router
        if self.router is None and policy == "router" and (ROOT / "models" / "router.json").exists():
            self.router = Router.load(ROOT / "models" / "router.json")
        self.policy = policy  # "router" | "small" | "large"
        vocab = self.embedder.index or None
        self.cache: SemanticCache | None = (
            SemanticCache(self.cfg["cache"]["threshold"], guard, vocab=vocab) if use_cache else None
        )
        self.log: deque[dict[str, Any]] = deque(maxlen=max_log)
        self._cache_lock = threading.Lock()
        self._log_lock = threading.Lock()
        self._inflight_lock = threading.Lock()
        self._inflight: dict[
            tuple[Any, ...],
            tuple[asyncio.Future[tuple[Completion, str, float | None]], list[bool]],
        ] = {}

    def choose(self, text: str) -> tuple[str, float | None]:
        if self.policy in ("small", "large"):
            return self.policy, None
        assert self.router is not None
        return self.router.route(text)

    def _coalesce_key(self, text: str, model: str, params: dict[str, Any] | None) -> tuple[Any, ...]:
        assert self.cache is not None
        params_key = json.dumps(params, sort_keys=True, default=str) if params else None
        return (text, model, self.policy, self.cache.guard, self.cache.threshold, params_key)

    async def _call_model(
        self,
        model: str,
        messages: list[dict[str, str]],
        params: dict[str, Any] | None,
    ) -> Completion:
        return await self.models[model].complete(messages, params)

    def _record_miss(
        self,
        rec: dict[str, Any],
        model: str,
        p_hard: float | None,
        completion: Completion,
    ) -> dict[str, Any]:
        cost = token_cost(self.cfg["models"][model], completion.input_tokens, completion.output_tokens)
        base_cost = token_cost(self.cfg["models"]["large"], completion.input_tokens, completion.output_tokens)
        rec.update(
            model=model,
            provider_model=completion.model,
            finish_reason=completion.finish_reason,
            p_hard=None if p_hard is None else round(p_hard, 3),
            answer=completion.text,
            correct=None,
            cost_usd=cost,
            baseline_cost_usd=base_cost,
            baseline_cost_estimated=True,
            latency_ms=completion.latency_ms,
            input_tokens=completion.input_tokens,
            output_tokens=completion.output_tokens,
            cache_hit=False,
            wrong_cache_hit=None,
        )
        return rec

    async def ask(self, text: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        t0 = time.perf_counter()
        vec = self.embedder.embed(text)
        rec: dict[str, Any] = dict(question=text, qid=None, difficulty=None, ts=time.time())
        if self.cache is not None:
            with self._cache_lock:
                hit, sim, reason = self.cache.lookup(text, vec)
            rec.update(cache_similarity=round(sim, 3), cache_reason=reason)
            if hit is not None:
                in_tok = int(hit["input_tokens"])
                out_tok = int(hit["output_tokens"])
                base_cost = token_cost(self.cfg["models"]["large"], in_tok, out_tok)
                rec.update(
                    model="cache",
                    provider_model=hit["provider_model"],
                    finish_reason=hit["finish_reason"],
                    answer=hit["answer"],
                    correct=None,
                    cost_usd=0.0,
                    baseline_cost_usd=base_cost,
                    baseline_cost_estimated=True,
                    latency_ms=self.cfg["cache"]["lookup_ms"] + (time.perf_counter() - t0) * 1000,
                    input_tokens=in_tok,
                    output_tokens=out_tok,
                    cache_hit=True,
                    cached_from=hit["question"],
                    wrong_cache_hit=None,
                )
                with self._log_lock:
                    self.log.append(rec)
                return rec

        model, p_hard = self.choose(text)
        messages = [{"role": "user", "content": text}]

        if self.cache is None:
            completion = await self._call_model(model, messages, params)
            self._record_miss(rec, model, p_hard, completion)
            with self._log_lock:
                self.log.append(rec)
            return rec

        key = self._coalesce_key(text, model, params)
        loop = asyncio.get_running_loop()
        is_leader = False
        with self._inflight_lock:
            entry = self._inflight.get(key)
            if entry is None:
                fut: asyncio.Future[tuple[Completion, str, float | None]] = loop.create_future()
                entry = (fut, [False])
                self._inflight[key] = entry
                is_leader = True
            else:
                fut = entry[0]
                entry[1][0] = True

        if not is_leader:
            completion, _, _ = await fut
            base_cost = token_cost(
                self.cfg["models"]["large"],
                completion.input_tokens,
                completion.output_tokens,
            )
            rec.update(
                model="cache",
                provider_model=completion.model,
                finish_reason=completion.finish_reason,
                answer=completion.text,
                correct=None,
                cost_usd=0.0,
                baseline_cost_usd=base_cost,
                baseline_cost_estimated=True,
                latency_ms=self.cfg["cache"]["lookup_ms"] + (time.perf_counter() - t0) * 1000,
                input_tokens=completion.input_tokens,
                output_tokens=completion.output_tokens,
                cache_hit=True,
                cached_from=text,
                cache_reason="coalesced",
                wrong_cache_hit=None,
            )
            with self._log_lock:
                self.log.append(rec)
            return rec

        try:
            completion = await self._call_model(model, messages, params)
            with self._cache_lock:
                self.cache.store(
                    text,
                    vec,
                    dict(
                        answer=completion.text,
                        question=text,
                        input_tokens=completion.input_tokens,
                        output_tokens=completion.output_tokens,
                        provider_model=completion.model,
                        finish_reason=completion.finish_reason,
                    ),
                )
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
                fut.set_result((completion, model, p_hard))

        self._record_miss(rec, model, p_hard, completion)
        with self._log_lock:
            self.log.append(rec)
        return rec
