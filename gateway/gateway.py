"""The gateway: cache -> router -> model, with per-request cost/latency accounting."""

from __future__ import annotations

import asyncio
import inspect
import json
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any

from .cache import SemanticCache
from .providers import SimulatedModel
from .router import Router
from .text import Embedder, approx_tokens, normalise  # noqa: F401  (re-exported)

ROOT = Path(__file__).resolve().parent.parent


def load_questions() -> list[dict[str, Any]]:
    return json.loads((ROOT / "data" / "questions.json").read_text())


class Gateway:
    def __init__(
        self,
        questions: list[dict[str, Any]] | None = None,
        config: dict[str, Any] | None = None,
        router: Router | None = None,
        use_cache: bool = True,
        guard: bool = True,
        policy: str = "router",
        max_log: int = 10_000,
    ) -> None:
        self.cfg: dict[str, Any] = config or json.loads((ROOT / "config.json").read_text())
        self.questions: list[dict[str, Any]] = questions or load_questions()
        # phrase -> question (simulation ground truth); wrong answer = gold answer of a sibling question
        self.lookup: dict[str, dict[str, Any]] = {}
        for i, q in enumerate(self.questions):
            sib = next(o for o in self.questions[i + 1 :] + self.questions[:i] if o["type"] == q["type"])
            q.setdefault("wrong", sib["gold"])
            for t in q["train_variants"] + q["test_variants"]:
                self.lookup[normalise(t)] = q
        self.embedder = Embedder().fit([t for q in self.questions for t in q["train_variants"] + q["test_variants"]])
        self.models: dict[str, Any] = {
            n: SimulatedModel(n, c, self.cfg, lambda t: self.lookup.get(normalise(t)))
            for n, c in self.cfg["models"].items()
        }
        self.router: Router | None = router
        if self.router is None and (ROOT / "models" / "router.json").exists():
            self.router = Router.load(ROOT / "models" / "router.json")
        self.policy = policy  # "router" | "small" | "large" | "oracle"
        self.cache: SemanticCache | None = (
            SemanticCache(self.cfg["cache"]["threshold"], guard, vocab=self.embedder.index) if use_cache else None
        )
        self.log: deque[dict[str, Any]] = deque(maxlen=max_log)
        self._cache_lock = threading.Lock()
        self._log_lock = threading.Lock()
        self._inflight_lock = threading.Lock()
        self._inflight: dict[
            tuple[Any, ...],
            tuple[asyncio.Future[tuple[dict[str, Any], str, float | None]], list[bool]],
        ] = {}

    def choose(self, text: str) -> tuple[str, float | None]:
        if self.policy in ("small", "large"):
            return self.policy, None
        if self.policy == "oracle":
            q = self.lookup.get(normalise(text))
            return ("large" if q and q["difficulty"] == "hard" else "small"), None
        assert self.router is not None
        return self.router.route(text)

    def _coalesce_key(self, text: str, model: str) -> tuple[Any, ...]:
        assert self.cache is not None
        return (text, model, self.policy, self.cache.guard, self.cache.threshold)

    async def _call_model(self, model: str, text: str) -> dict[str, Any]:
        provider = self.models[model]
        if inspect.iscoroutinefunction(provider.complete):
            return await provider.complete(text)
        if isinstance(provider, SimulatedModel):
            out = provider.complete(text)
        else:
            out = await asyncio.to_thread(provider.complete, text)
        if inspect.isawaitable(out):
            return await out
        return out

    async def ask(self, text: str) -> dict[str, Any]:
        t0 = time.perf_counter()
        truth = self.lookup.get(normalise(text))
        vec = self.embedder.embed(text)
        rec: dict[str, Any] = dict(
            question=text,
            qid=truth["id"] if truth else None,
            difficulty=truth["difficulty"] if truth else None,
            ts=time.time(),
        )
        diff = rec["difficulty"] or "hard"
        rec["baseline_cost_usd"] = self.models["large"].cost(
            self.cfg["prompt_overhead_tokens"] + approx_tokens(text),
            self.cfg["output_tokens"][diff],
        )
        if self.cache is not None:
            with self._cache_lock:
                hit, sim, reason = self.cache.lookup(text, vec)
            rec.update(cache_similarity=round(sim, 3), cache_reason=reason)
            if hit is not None:
                correct = hit["correct"] and truth is not None and hit["qid"] == truth["id"]
                rec.update(
                    model="cache",
                    answer=hit["answer"],
                    correct=correct,
                    cost_usd=0.0,
                    latency_ms=self.cfg["cache"]["lookup_ms"] + (time.perf_counter() - t0) * 1000,
                    cache_hit=True,
                    cached_from=hit["question"],
                    wrong_cache_hit=hit["qid"] != rec["qid"],
                )
                with self._log_lock:
                    self.log.append(rec)
                return rec
        model, p_hard = self.choose(text)
        if self.cache is None:
            out = await self._call_model(model, text)
            cost = self.models[model].cost(out["input_tokens"], out["output_tokens"])
            rec.update(
                model=model,
                p_hard=None if p_hard is None else round(p_hard, 3),
                answer=out["answer"],
                correct=out["correct"],
                cost_usd=cost,
                latency_ms=out["latency_ms"],
                input_tokens=out["input_tokens"],
                output_tokens=out["output_tokens"],
                cache_hit=False,
                wrong_cache_hit=False,
            )
            with self._log_lock:
                self.log.append(rec)
            return rec

        key = self._coalesce_key(text, model)
        loop = asyncio.get_running_loop()
        is_leader = False
        with self._inflight_lock:
            entry = self._inflight.get(key)
            if entry is None:
                fut: asyncio.Future[tuple[dict[str, Any], str, float | None]] = loop.create_future()
                entry = (fut, [False])
                self._inflight[key] = entry
                is_leader = True
            else:
                fut = entry[0]
                entry[1][0] = True

        if not is_leader:
            out, _, _ = await fut
            correct = out["correct"] and truth is not None
            rec.update(
                model="cache",
                answer=out["answer"],
                correct=correct,
                cost_usd=0.0,
                latency_ms=self.cfg["cache"]["lookup_ms"] + (time.perf_counter() - t0) * 1000,
                cache_hit=True,
                cached_from=text,
                cache_reason="coalesced",
                wrong_cache_hit=False,
            )
            with self._log_lock:
                self.log.append(rec)
            return rec

        try:
            out = await self._call_model(model, text)
            cost = self.models[model].cost(out["input_tokens"], out["output_tokens"])
            with self._cache_lock:
                self.cache.store(
                    text, vec, dict(answer=out["answer"], correct=out["correct"], qid=rec["qid"], question=text)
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
                fut.set_result((out, model, p_hard))

        rec.update(
            model=model,
            p_hard=None if p_hard is None else round(p_hard, 3),
            answer=out["answer"],
            correct=out["correct"],
            cost_usd=cost,
            latency_ms=out["latency_ms"],
            input_tokens=out["input_tokens"],
            output_tokens=out["output_tokens"],
            cache_hit=False,
            wrong_cache_hit=False,
        )
        with self._log_lock:
            self.log.append(rec)
        return rec
