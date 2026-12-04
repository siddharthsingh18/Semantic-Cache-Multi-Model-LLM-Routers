"""The gateway: cache -> router -> provider, with per-request cost/latency accounting."""

from __future__ import annotations

import asyncio
import json
import threading
import time
from collections import deque
from collections.abc import AsyncIterator, Mapping
from pathlib import Path
from typing import Any

from .cache import SemanticCache
from .providers import Completion, Provider, StreamEvent, token_cost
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

    def choose(self, text: str, requested_model: str = "auto") -> tuple[str, float | None]:
        if requested_model != "auto":
            if requested_model not in self.models:
                raise ValueError(f"Unknown model: {requested_model}")
            return requested_model, None
        if self.policy in ("small", "large"):
            return self.policy, None
        assert self.router is not None
        return self.router.route(text)

    @staticmethod
    def _extract_user_text(messages: list[dict[str, Any]]) -> str:
        for m in reversed(messages):
            if m.get("role") == "user" and m.get("content") is not None:
                return str(m["content"])
        return str(messages[-1].get("content") or "")

    @staticmethod
    def _is_single_turn_cacheable(messages: list[dict[str, Any]], params: dict[str, Any] | None) -> bool:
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
        temp = (params or {}).get("temperature")
        return isinstance(temp, (int, float)) and not isinstance(temp, bool) and temp == 0

    @staticmethod
    def _context_key(messages: list[dict[str, Any]], requested_model: str, params: dict[str, Any] | None) -> str:
        return json.dumps(
            {"messages": messages[:-1], "model": requested_model, "params": params or {}},
            sort_keys=True,
            default=str,
        )

    def _coalesce_key(
        self,
        text: str,
        resolved_model: str,
        context_key: Any,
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
            context_key,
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
    ) -> dict[str, Any]:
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
            tokens_estimated=bool(hit.get("tokens_estimated", False)),
            latency_ms=self.cfg["cache"]["lookup_ms"] + (time.perf_counter() - t0) * 1000,
            input_tokens=in_tok,
            output_tokens=out_tok,
            cache_hit=True,
            cached_from=hit["question"],
            wrong_cache_hit=None,
        )
        if cache_reason is not None:
            rec["cache_reason"] = cache_reason
        return rec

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
            tokens_estimated=completion.tokens_estimated,
            latency_ms=completion.latency_ms,
            input_tokens=completion.input_tokens,
            output_tokens=completion.output_tokens,
            cache_hit=False,
            wrong_cache_hit=None,
        )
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

    async def ask(self, text: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        messages = [{"role": "user", "content": text}]
        context_key = self._context_key(messages, "auto", params) if params else None
        return await self._execute(
            messages=messages,
            requested_model="auto",
            params=params,
            cache_eligible=self.cache is not None,
            context_key=context_key,
        )

    async def chat_completions(
        self,
        messages: list[dict[str, Any]],
        model: str = "auto",
        params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        cache_eligible = (self.cache is not None) and self._is_single_turn_cacheable(messages, params)
        context_key = self._context_key(messages, model, params) if cache_eligible else None
        return await self._execute(
            messages=messages,
            requested_model=model,
            params=params,
            cache_eligible=cache_eligible,
            context_key=context_key,
        )

    async def stream_chat_completions(
        self,
        messages: list[dict[str, Any]],
        model: str = "auto",
        params: dict[str, Any] | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        t0 = time.perf_counter()
        text = self._extract_user_text(messages)
        vec = self.embedder.embed(text)
        rec: dict[str, Any] = dict(question=text, qid=None, difficulty=None, ts=time.time())
        cache_eligible = (self.cache is not None) and self._is_single_turn_cacheable(messages, params)
        context_key = self._context_key(messages, model, params) if cache_eligible else None

        if cache_eligible and self.cache is not None:
            with self._cache_lock:
                hit, sim, reason = self.cache.lookup(text, vec, context_key=context_key)
            rec.update(cache_similarity=round(sim, 3), cache_reason=reason)
            if hit is not None:
                self._record_hit(rec, hit, t0)
                with self._log_lock:
                    self.log.append(rec)
                if rec["answer"]:
                    yield {"type": "delta", "delta": rec["answer"]}
                yield {"type": "done", "record": rec}
                return
        elif self.cache is not None:
            rec.update(cache_similarity=None, cache_reason="cache skipped")

        resolved_model, p_hard = self.choose(text, requested_model=model)
        completion: Completion | None = None
        async for ev in self._stream_model(resolved_model, messages, params):
            if ev.delta:
                yield {"type": "delta", "delta": ev.delta}
            if ev.completion is not None:
                completion = ev.completion

        if completion is None:
            raise RuntimeError("Provider stream ended without final completion metadata")

        if cache_eligible and self.cache is not None and completion.finish_reason != "tool_calls":
            with self._cache_lock:
                self.cache.store(text, vec, self._cache_payload(text, completion), context_key=context_key)

        self._record_miss(rec, resolved_model, p_hard, completion)
        with self._log_lock:
            self.log.append(rec)
        yield {"type": "done", "record": rec}

    async def _execute(
        self,
        messages: list[dict[str, Any]],
        requested_model: str,
        params: dict[str, Any] | None,
        cache_eligible: bool,
        context_key: Any,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        text = self._extract_user_text(messages)
        vec = self.embedder.embed(text)
        rec: dict[str, Any] = dict(question=text, qid=None, difficulty=None, ts=time.time())
        if cache_eligible and self.cache is not None:
            with self._cache_lock:
                hit, sim, reason = self.cache.lookup(text, vec, context_key=context_key)
            rec.update(cache_similarity=round(sim, 3), cache_reason=reason)
            if hit is not None:
                self._record_hit(rec, hit, t0)
                with self._log_lock:
                    self.log.append(rec)
                return rec
        elif self.cache is not None:
            rec.update(cache_similarity=None, cache_reason="cache skipped")

        resolved_model, p_hard = self.choose(text, requested_model=requested_model)
        if not cache_eligible or self.cache is None:
            completion = await self._call_model(resolved_model, messages, params)
            self._record_miss(rec, resolved_model, p_hard, completion)
            with self._log_lock:
                self.log.append(rec)
            return rec

        key = self._coalesce_key(text, resolved_model, context_key, params)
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
            self._record_hit(rec, self._cache_payload(text, completion), t0, cache_reason="coalesced")
            with self._log_lock:
                self.log.append(rec)
            return rec

        try:
            completion = await self._call_model(resolved_model, messages, params)
            if completion.finish_reason != "tool_calls":
                with self._cache_lock:
                    self.cache.store(text, vec, self._cache_payload(text, completion), context_key=context_key)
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
                fut.set_result((completion, resolved_model, p_hard))

        self._record_miss(rec, resolved_model, p_hard, completion)
        with self._log_lock:
            self.log.append(rec)
        return rec
