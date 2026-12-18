"""Dataset loading and simulated correctness scoring (kept separate from Gateway)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .gateway import Gateway
from .providers import SimulatedModel, token_cost
from .router import Router
from .text import approx_tokens, build_embedder_from_config, normalise, verify_embedder_startup

ROOT = Path(__file__).resolve().parent.parent


def load_questions() -> list[dict[str, Any]]:
    return json.loads((ROOT / "data" / "questions.json").read_text())


class OracleRouter:
    """Upper-bound router using ground-truth difficulty labels."""

    def __init__(self, lookup: dict[str, dict[str, Any]]) -> None:
        self.lookup = lookup

    def route(self, text: str) -> tuple[str, float | None]:
        q = self.lookup.get(normalise(text))
        return ("large" if q and q["difficulty"] == "hard" else "small"), None


class SimulatedEvaluator:
    """Wires SimulatedModel providers + ground-truth scoring for eval and dashboard simulation."""

    def __init__(
        self,
        questions: list[dict[str, Any]] | None = None,
        config: dict[str, Any] | None = None,
    ) -> None:
        self.cfg: dict[str, Any] = config or json.loads((ROOT / "config.json").read_text())
        self.questions: list[dict[str, Any]] = questions or load_questions()
        self.lookup: dict[str, dict[str, Any]] = {}
        for i, q in enumerate(self.questions):
            sib = next(o for o in self.questions[i + 1 :] + self.questions[:i] if o["type"] == q["type"])
            q.setdefault("wrong", sib["gold"])
            for t in q["train_variants"] + q["test_variants"]:
                self.lookup[normalise(t)] = q
        corpus = [t for q in self.questions for t in q["train_variants"] + q["test_variants"]]
        self.embedder = build_embedder_from_config(self.cfg, corpus=corpus, mode="simulated")
        verify_embedder_startup(self.embedder)
        self.providers: dict[str, SimulatedModel] = {
            n: SimulatedModel(n, c, self.cfg, lambda t: self.lookup.get(normalise(t)))
            for n, c in self.cfg["models"].items()
        }

    def build_gateway(
        self,
        router: Router | OracleRouter | None = None,
        use_cache: bool = True,
        guard: bool = True,
        policy: str = "router",
        max_log: int = 10_000,
    ) -> Gateway:
        effective_router: Any = router
        effective_policy = policy
        if policy == "oracle":
            effective_router = OracleRouter(self.lookup)
            effective_policy = "router"
        return Gateway(
            providers=self.providers,
            embedder=self.embedder,
            config=self.cfg,
            router=effective_router,
            use_cache=use_cache,
            guard=guard,
            policy=effective_policy,
            max_log=max_log,
            persist_logs=False,
        )

    def score(self, rec: dict[str, Any]) -> dict[str, Any]:
        """Populate ground-truth qid, difficulty, simulated baseline cost, correctness, and wrong_cache_hit."""
        truth = self.lookup.get(normalise(rec["question"]))
        rec["qid"] = truth["id"] if truth else None
        rec["difficulty"] = truth["difficulty"] if truth else None
        diff = rec["difficulty"] or "hard"
        rec["baseline_cost_usd"] = token_cost(
            self.cfg["models"]["large"],
            self.cfg["prompt_overhead_tokens"] + approx_tokens(rec["question"]),
            self.cfg["output_tokens"][diff],
        )
        rec["baseline_cost_estimated"] = False
        if rec.get("cache_hit"):
            cached_truth = self.lookup.get(normalise(rec["cached_from"]))
            cached_qid = cached_truth["id"] if cached_truth else None
            cached_correct = cached_truth is not None and rec["answer"] == cached_truth["gold"]
            rec["correct"] = cached_correct and truth is not None and cached_qid == truth["id"]
            rec["wrong_cache_hit"] = cached_qid != rec["qid"]
        else:
            rec["correct"] = truth is not None and rec["answer"] == truth["gold"]
            rec["wrong_cache_hit"] = False
        return rec

    async def ask(
        self,
        gw: Gateway,
        text: str,
        params: dict[str, Any] | None = None,
        tenant_id: str = "default",
    ) -> dict[str, Any]:
        rec = await gw.ask(text, params=params, tenant_id=tenant_id)
        with gw._log_lock:
            self.score(rec)
        return rec
