"""The gateway: cache -> router -> model, with per-request cost/latency accounting."""
import json
import time
from pathlib import Path

from .cache import SemanticCache
from .providers import SimulatedModel
from .router import Router
from .text import Embedder, normalise  # noqa: F401  (re-exported)

ROOT = Path(__file__).resolve().parent.parent


def load_questions():
    return json.loads((ROOT / "data" / "questions.json").read_text())


class Gateway:
    def __init__(self, questions=None, config=None, router=None, use_cache=True, guard=True, policy="router"):
        self.cfg = config or json.loads((ROOT / "config.json").read_text())
        self.questions = questions or load_questions()
        # phrase -> question (simulation ground truth); wrong answer = gold answer of a sibling question
        self.lookup = {}
        for i, q in enumerate(self.questions):
            sib = next(o for o in self.questions[i + 1:] + self.questions[:i] if o["type"] == q["type"])
            q.setdefault("wrong", sib["gold"])
            for t in q["train_variants"] + q["test_variants"]:
                self.lookup[normalise(t)] = q
        self.embedder = Embedder().fit([t for q in self.questions for t in q["train_variants"] + q["test_variants"]])
        self.models = {n: SimulatedModel(n, c, self.cfg, lambda t: self.lookup.get(normalise(t))) for n, c in self.cfg["models"].items()}
        self.router = router
        if self.router is None and (ROOT / "models" / "router.json").exists():
            self.router = Router.load(ROOT / "models" / "router.json")
        self.policy = policy                      # "router" | "small" | "large" | "oracle"
        self.cache = SemanticCache(self.cfg["cache"]["threshold"], guard) if use_cache else None
        self.log = []

    def choose(self, text):
        if self.policy in ("small", "large"):
            return self.policy, None
        if self.policy == "oracle":
            q = self.lookup.get(normalise(text))
            return ("large" if q and q["difficulty"] == "hard" else "small"), None
        return self.router.route(text)

    def ask(self, text):
        t0 = time.perf_counter()
        truth = self.lookup.get(normalise(text))
        vec = self.embedder.embed(text)
        rec = dict(question=text, qid=truth["id"] if truth else None, difficulty=truth["difficulty"] if truth else None, ts=time.time())
        diff = rec["difficulty"] or "hard"
        from .text import approx_tokens
        rec["baseline_cost_usd"] = self.models["large"].cost(self.cfg["prompt_overhead_tokens"] + approx_tokens(text), self.cfg["output_tokens"][diff])
        if self.cache is not None:
            hit, sim, reason = self.cache.lookup(text, vec)
            rec.update(cache_similarity=round(sim, 3), cache_reason=reason)
            if hit is not None:
                correct = hit["correct"] and truth is not None and hit["qid"] == truth["id"]
                rec.update(model="cache", answer=hit["answer"], correct=correct, cost_usd=0.0,
                           latency_ms=self.cfg["cache"]["lookup_ms"] + (time.perf_counter() - t0) * 1000,
                           cache_hit=True, cached_from=hit["question"], wrong_cache_hit=hit["qid"] != rec["qid"])
                self.log.append(rec)
                return rec
        model, p_hard = self.choose(text)
        out = self.models[model].complete(text)
        cost = self.models[model].cost(out["input_tokens"], out["output_tokens"])
        rec.update(model=model, p_hard=None if p_hard is None else round(p_hard, 3), answer=out["answer"], correct=out["correct"],
                   cost_usd=cost, latency_ms=out["latency_ms"], input_tokens=out["input_tokens"], output_tokens=out["output_tokens"],
                   cache_hit=False, wrong_cache_hit=False)
        if self.cache is not None:
            self.cache.store(text, vec, dict(answer=out["answer"], correct=out["correct"], qid=rec["qid"], question=text))
        self.log.append(rec)
        return rec
