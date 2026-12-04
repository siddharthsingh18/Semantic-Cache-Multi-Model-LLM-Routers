"""Cost-aware router: a logistic-regression classifier (from scratch) that predicts
P(question is "hard"). Easy questions go to the cheap model, hard ones to the large model.
"""

from __future__ import annotations

import json
import re
import zlib
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

from .providers import token_cost
from .text import approx_tokens, words

if TYPE_CHECKING:
    import random

DIM: int = 2048
CUES: list[str] = [
    "compare",
    "difference",
    "more",
    "which",
    "why",
    "explain",
    "recommend",
    "cheapest",
    "calculate",
    "per year",
    "annual",
    "yearly",
    "how much more",
    "and why",
    "step by step",
    "justify",
    "fix",
    "cause",
    "between",
    "if we",
    "help me choose",
    " or ",
]


def features(text: str, use_length: bool = False) -> np.ndarray:
    """Hashed unigrams + bigrams, plus structural signals: how many plans and numbers are mentioned.
    use_length=True adds length/cue-count features (version 1). They turned out to be a shortcut:
    the model learned "long question = hard" and failed on chatty easy questions."""
    x = np.zeros(DIM + 6)
    ws = words(text)
    for g in ws + [a + "_" + b for a, b in zip(ws, ws[1:])]:
        x[zlib.crc32(g.encode()) % DIM] += 1
    low = " " + text.lower() + " "
    plans = sum(p in low for p in [" free ", " starter ", " pro ", " team ", " enterprise "])
    x[DIM:] = [
        len(ws) / 20 if use_length else 0,
        len(re.findall(r"\d+", text)) / 2,
        plans / 2,
        sum(c in low for c in CUES) / 3 if use_length else 0,
        text.count(",") / 2 if use_length else 0,
        1.0,
    ]
    n = np.linalg.norm(x[:DIM])
    if n:
        x[:DIM] /= n
    return x


FILLERS_PRE: list[str] = [
    "Hello there, hope you are doing well.",
    "Sorry to bother you again, I have a small question.",
    "Good morning from the operations team.",
    "My manager asked me to double check something for our records.",
    "Thanks in advance for the help.",
]
FILLERS_POST: list[str] = [
    "Thanks a lot!",
    "Appreciate it, have a great day.",
    "No rush on this one.",
    "Let me know if you need any more details from our side.",
]


def augment(
    texts: Sequence[str],
    labels: Sequence[bool],
    rng: random.Random,
) -> tuple[list[str], list[bool]]:
    """Length-invariance augmentation: pad copies of each training phrasing with polite filler,
    and add terse versions, so length stops being a usable shortcut. (Fillers differ from the test set.)"""
    out_t, out_y = list(texts), list(labels)
    for t, y in zip(texts, labels):
        out_t.append(f"{rng.choice(FILLERS_PRE)} {t} {rng.choice(FILLERS_POST)}")
        out_y.append(y)
        short = " ".join(
            w
            for w in t.rstrip("?.").split()
            if w.lower() not in {"the", "a", "of", "do", "does", "i", "we", "is", "what", "plan", "please"}
        )
        out_t.append(short + "?")
        out_y.append(y)
    return out_t, out_y


def _sigmoid(z: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(z, -30.0, 30.0)))


def brier_score(probs: Sequence[float] | np.ndarray, labels: Sequence[bool | int | float] | np.ndarray) -> float:
    """Mean squared probability error mean((p - y)^2)."""
    p = np.asarray(probs, dtype=float)
    y = np.asarray(labels, dtype=float)
    return float(np.mean((p - y) ** 2))


def reliability_bins(
    probs: Sequence[float] | np.ndarray,
    labels: Sequence[bool | int | float] | np.ndarray,
    n_bins: int = 10,
) -> list[dict[str, float | int]]:
    """Bin predicted probabilities into equal-width [0, 1] buckets for calibration plots."""
    p = np.asarray(probs, dtype=float)
    y = np.asarray(labels, dtype=float)
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    out: list[dict[str, float | int]] = []
    for idx in range(n_bins):
        lo, hi = float(edges[idx]), float(edges[idx + 1])
        mask = (p >= lo) & (p <= hi if idx == n_bins - 1 else p < hi)
        cnt = int(np.sum(mask))
        if cnt == 0:
            continue
        out.append(
            {
                "lower": round(lo, 4),
                "upper": round(hi, 4),
                "count": cnt,
                "mean_pred": float(np.mean(p[mask])),
                "frac_pos": float(np.mean(y[mask])),
            }
        )
    return out


class PlattCalibrator:
    """Platt scaling: fits a 2-parameter sigmoid on validation log-odds."""

    def __init__(self, coef: float = 1.0, intercept: float = 0.0) -> None:
        self.coef = float(coef)
        self.intercept = float(intercept)

    @classmethod
    def fit(
        cls,
        probs: Sequence[float] | np.ndarray,
        labels: Sequence[bool | int | float] | np.ndarray,
        lr: float = 0.25,
        epochs: int = 600,
        l2: float = 1e-4,
    ) -> PlattCalibrator:
        p_clip = np.clip(np.asarray(probs, dtype=float), 1e-6, 1.0 - 1e-6)
        logits = np.log(p_clip / (1.0 - p_clip))
        y = np.asarray(labels, dtype=float)
        a, b = 1.0, 0.0
        n = float(len(y))
        for _ in range(epochs):
            pred = _sigmoid(a * logits + b)
            err = pred - y
            a -= lr * (float(np.dot(err, logits)) / n + l2 * a)
            b -= lr * (float(np.sum(err)) / n)
        return cls(coef=a, intercept=b)

    def predict(self, probs: Sequence[float] | np.ndarray | float) -> Any:
        arr = np.asarray(probs, dtype=float)
        p_clip = np.clip(arr, 1e-6, 1.0 - 1e-6)
        logits = np.log(p_clip / (1.0 - p_clip))
        out = _sigmoid(self.coef * logits + self.intercept)
        return float(out) if np.ndim(probs) == 0 else out

    def to_dict(self) -> dict[str, Any]:
        return {"type": "platt", "coef": self.coef, "intercept": self.intercept}


class IsotonicCalibrator:
    """Non-parametric monotonic calibration via Pool Adjacent Violators Algorithm (PAVA)."""

    def __init__(self, x_knots: np.ndarray, y_vals: np.ndarray) -> None:
        self.x_knots = np.asarray(x_knots, dtype=float)
        self.y_vals = np.asarray(y_vals, dtype=float)

    @classmethod
    def fit(
        cls,
        probs: Sequence[float] | np.ndarray,
        labels: Sequence[bool | int | float] | np.ndarray,
    ) -> IsotonicCalibrator:
        p = np.asarray(probs, dtype=float)
        y = np.asarray(labels, dtype=float)
        order = np.argsort(p, kind="mergesort")
        p_sorted = p[order]
        y_sorted = y[order]

        # PAVA blocks: [sum_y, count, max_x]
        blocks: list[list[float]] = []
        for xi, yi in zip(p_sorted, y_sorted):
            if blocks and blocks[-1][2] == float(xi):
                blocks[-1][0] += float(yi)
                blocks[-1][1] += 1.0
            else:
                blocks.append([float(yi), 1.0, float(xi)])
            while len(blocks) >= 2 and (blocks[-2][0] / blocks[-2][1]) > (blocks[-1][0] / blocks[-1][1]):
                right = blocks.pop()
                blocks[-1][0] += right[0]
                blocks[-1][1] += right[1]
                blocks[-1][2] = right[2]

        x_knots = np.array([blk[2] for blk in blocks], dtype=float)
        y_vals = np.clip(np.array([blk[0] / blk[1] for blk in blocks], dtype=float), 1e-6, 1.0 - 1e-6)
        return cls(x_knots=x_knots, y_vals=y_vals)

    def predict(self, probs: Sequence[float] | np.ndarray | float) -> Any:
        arr = np.asarray(probs, dtype=float)
        out = np.interp(arr, self.x_knots, self.y_vals)
        return float(out) if np.ndim(probs) == 0 else out


class Router:
    def __init__(
        self,
        threshold: float = 0.5,
        use_length: bool = False,
        calibrator: PlattCalibrator | IsotonicCalibrator | None = None,
    ) -> None:
        self.w: np.ndarray = np.zeros(DIM + 6)
        self.threshold, self.use_length = threshold, use_length
        self.calibrator = calibrator

    def raw_p_hard(self, text: str) -> float:
        return float(_sigmoid(features(text, self.use_length) @ self.w))

    def p_hard(self, text: str) -> float:
        raw = self.raw_p_hard(text)
        return float(self.calibrator.predict(raw)) if self.calibrator is not None else raw

    def route(self, text: str) -> tuple[str, float]:
        p = self.p_hard(text)
        return ("large" if p >= self.threshold else "small"), p

    def fit(
        self,
        texts: Sequence[str],
        labels: Sequence[bool | int | float],
        epochs: int = 300,
        lr: float = 0.5,
        l2: float = 1e-3,
        val: tuple[Sequence[str], Sequence[bool | int | float]] | None = None,
    ) -> list[dict[str, Any]]:
        X = np.array([features(t, self.use_length) for t in texts])
        y = np.array(labels, float)
        history: list[dict[str, Any]] = []
        for ep in range(epochs):
            p = _sigmoid(X @ self.w)
            grad = X.T @ (p - y) / len(y) + l2 * self.w
            self.w -= lr * grad
            if ep % 5 == 0 or ep == epochs - 1:
                loss = -np.mean(y * np.log(p + 1e-9) + (1 - y) * np.log(1 - p + 1e-9))
                row: dict[str, Any] = dict(epoch=ep, loss=float(loss), train_acc=float(np.mean((p >= 0.5) == y)))
                if val:
                    Xv = np.array([features(t, self.use_length) for t in val[0]])
                    pv = _sigmoid(Xv @ self.w)
                    row["val_acc"] = float(np.mean((pv >= 0.5) == np.array(val[1])))
                history.append(row)
        return history

    def save(self, path: str | Path) -> None:
        payload: dict[str, Any] = dict(
            w=self.w.round(6).tolist(),
            threshold=self.threshold,
            use_length=self.use_length,
        )
        if isinstance(self.calibrator, PlattCalibrator):
            payload["calibrator"] = self.calibrator.to_dict()
        with open(path, "w", encoding="utf-8") as f:
            json.dump(payload, f)

    @classmethod
    def load(cls, path: str | Path) -> Router:
        with open(path, "r", encoding="utf-8") as f:
            d = json.load(f)
        cal_cfg = d.get("calibrator")
        cal = (
            PlattCalibrator(coef=cal_cfg["coef"], intercept=cal_cfg["intercept"])
            if isinstance(cal_cfg, dict) and cal_cfg.get("type") == "platt"
            else None
        )
        r = cls(d["threshold"], d.get("use_length", False), calibrator=cal)
        r.w = np.array(d["w"])
        return r


class EmbeddingRouter:
    """Logistic regression classifier over dense or sparse Embedder vectors + bias."""

    def __init__(
        self,
        embedder: Any,
        threshold: float = 0.5,
        calibrator: PlattCalibrator | IsotonicCalibrator | None = None,
    ) -> None:
        self.embedder = embedder
        self.threshold = threshold
        self.calibrator = calibrator
        self.w: np.ndarray | None = None

    def _encode_matrix(self, texts: Sequence[str]) -> np.ndarray:
        vecs = [np.asarray(self.embedder.embed(t), dtype=float) for t in texts]
        mat = np.vstack(vecs)
        return np.hstack([mat, np.ones((len(texts), 1), dtype=float)])

    def fit(
        self,
        texts: Sequence[str],
        labels: Sequence[bool | int | float],
        epochs: int = 400,
        lr: float = 0.8,
        l2: float = 1e-3,
        X_precomputed: np.ndarray | None = None,
    ) -> None:
        X = (
            np.hstack([X_precomputed, np.ones((X_precomputed.shape[0], 1), dtype=float)])
            if X_precomputed is not None
            else self._encode_matrix(texts)
        )
        y = np.asarray(labels, dtype=float)
        w = np.zeros(X.shape[1], dtype=float)
        for _ in range(epochs):
            p = _sigmoid(X @ w)
            reg = l2 * np.r_[w[:-1], 0.0]
            grad = X.T @ (p - y) / len(y) + reg
            w -= lr * grad
        self.w = w

    def raw_p_hard(self, text: str, vec: np.ndarray | None = None) -> float:
        assert self.w is not None, "EmbeddingRouter must be fit before predicting"
        v = np.asarray(vec if vec is not None else self.embedder.embed(text), dtype=float)
        x = np.r_[v, 1.0]
        return float(_sigmoid(x @ self.w))

    def p_hard(self, text: str, vec: np.ndarray | None = None) -> float:
        raw = self.raw_p_hard(text, vec=vec)
        return float(self.calibrator.predict(raw)) if self.calibrator is not None else raw

    def route(self, text: str) -> tuple[str, float]:
        p = self.p_hard(text)
        return ("large" if p >= self.threshold else "small"), p


@dataclass(frozen=True)
class TierProfile:
    name: str
    usd_per_m_input: float
    usd_per_m_output: float
    base_latency_ms: float
    ms_per_output_token: float
    q_easy: float
    q_hard: float
    est_output_tokens: float | None = None

    @property
    def unit_price_weight(self) -> float:
        return self.usd_per_m_input + self.usd_per_m_output


class UtilityRouter:
    """N-tier cost/latency-aware router choosing argmax_t [predicted_quality(t) - lambda * cost(t)]."""

    def __init__(
        self,
        tiers: Sequence[TierProfile],
        base_router: Any = None,
        lambda_cost: float = 60.0,
        prompt_overhead_tokens: int = 650,
        output_tokens_easy: int = 60,
        output_tokens_hard: int = 220,
        max_latency_ms: float | None = None,
        max_cost_usd: float | None = None,
    ) -> None:
        if not tiers:
            raise ValueError("UtilityRouter requires at least one tier")
        self.tiers: list[TierProfile] = sorted(
            tiers,
            key=lambda t: (t.unit_price_weight, t.base_latency_ms, t.q_hard, t.name),
        )
        self.by_name: dict[str, TierProfile] = {t.name: t for t in self.tiers}
        self.base_router = base_router
        self.lambda_cost = float(lambda_cost)
        self.prompt_overhead_tokens = int(prompt_overhead_tokens)
        self.output_tokens_easy = int(output_tokens_easy)
        self.output_tokens_hard = int(output_tokens_hard)
        self.max_latency_ms = max_latency_ms
        self.max_cost_usd = max_cost_usd

    @classmethod
    def from_config(
        cls,
        cfg: dict[str, Any],
        base_router: Any = None,
        tier_names: Sequence[str] | None = None,
    ) -> UtilityRouter:
        models_cfg = cfg.get("models", {})
        names = list(tier_names) if tier_names is not None else list(models_cfg.keys())
        profiles: list[TierProfile] = []
        n = max(1, len(names) - 1)
        for idx, name in enumerate(names):
            m = models_cfg.get(name, {})
            pc = m.get("p_correct", {})
            # Fallback monotonic quality priors if a model tier omits p_correct
            default_easy = 0.90 + 0.08 * (idx / n) if n else 0.95
            default_hard = 0.30 + 0.62 * (idx / n) if n else 0.90
            profiles.append(
                TierProfile(
                    name=name,
                    usd_per_m_input=float(m.get("usd_per_m_input", 0.5 * (idx + 1))),
                    usd_per_m_output=float(m.get("usd_per_m_output", 1.5 * (idx + 1))),
                    base_latency_ms=float(m.get("base_latency_ms", 200.0 * (idx + 1))),
                    ms_per_output_token=float(m.get("ms_per_output_token", 8.0 * (idx + 1))),
                    q_easy=float(pc.get("easy", m.get("q_easy", default_easy))),
                    q_hard=float(pc.get("hard", m.get("q_hard", default_hard))),
                    est_output_tokens=float(m["est_output_tokens"]) if "est_output_tokens" in m else None,
                )
            )
        r_cfg = cfg.get("router", {})
        out_cfg = cfg.get("output_tokens", {})
        return cls(
            tiers=profiles,
            base_router=base_router,
            lambda_cost=float(r_cfg.get("lambda_cost", 60.0)),
            prompt_overhead_tokens=int(cfg.get("prompt_overhead_tokens", 650)),
            output_tokens_easy=int(out_cfg.get("easy", 60)),
            output_tokens_hard=int(out_cfg.get("hard", 220)),
            max_latency_ms=float(r_cfg["max_latency_ms"]) if r_cfg.get("max_latency_ms") is not None else None,
            max_cost_usd=float(r_cfg["max_cost_usd"]) if r_cfg.get("max_cost_usd") is not None else None,
        )

    def ordered_tiers(self) -> list[str]:
        return [t.name for t in self.tiers]

    def next_tier(self, tier: str) -> str | None:
        names = self.ordered_tiers()
        if tier not in names:
            return None
        idx = names.index(tier)
        return names[idx + 1] if idx + 1 < len(names) else None

    def baseline_tier(self) -> str:
        return "large" if "large" in self.by_name else self.tiers[-1].name

    def predicted_quality(self, tier: TierProfile, p_hard: float) -> float:
        return (1.0 - p_hard) * tier.q_easy + p_hard * tier.q_hard

    def estimate_tokens(self, tier: TierProfile, text: str, p_hard: float) -> tuple[int, int]:
        in_tok = self.prompt_overhead_tokens + approx_tokens(text)
        if tier.est_output_tokens is not None:
            out_tok = int(round(tier.est_output_tokens))
        else:
            out_tok = int(round((1.0 - p_hard) * self.output_tokens_easy + p_hard * self.output_tokens_hard))
        return in_tok, max(1, out_tok)

    def estimate_cost(self, tier: TierProfile, text: str, p_hard: float) -> float:
        in_tok, out_tok = self.estimate_tokens(tier, text, p_hard)
        return token_cost(
            {"usd_per_m_input": tier.usd_per_m_input, "usd_per_m_output": tier.usd_per_m_output},
            in_tok,
            out_tok,
        )

    def estimate_latency_ms(self, tier: TierProfile, p_hard: float) -> float:
        out_tok = (
            tier.est_output_tokens
            if tier.est_output_tokens is not None
            else ((1.0 - p_hard) * self.output_tokens_easy + p_hard * self.output_tokens_hard)
        )
        return tier.base_latency_ms + tier.ms_per_output_token * out_tok

    def select_tier(
        self,
        text: str,
        p_hard: float | None = None,
        remaining_budget_usd: float | None = None,
    ) -> tuple[str, float, dict[str, Any]]:
        if p_hard is None:
            p_hard = float(self.base_router.p_hard(text)) if self.base_router is not None else 0.5
        scored: list[dict[str, Any]] = []
        feasible: list[dict[str, Any]] = []
        for t in self.tiers:
            qual = self.predicted_quality(t, p_hard)
            cost = self.estimate_cost(t, text, p_hard)
            lat = self.estimate_latency_ms(t, p_hard)
            util = qual - self.lambda_cost * cost
            row = {
                "tier": t.name,
                "utility": util,
                "pred_quality": qual,
                "est_cost_usd": cost,
                "est_latency_ms": lat,
            }
            scored.append(row)
            ok_lat = self.max_latency_ms is None or lat <= self.max_latency_ms
            ok_cost = self.max_cost_usd is None or cost <= self.max_cost_usd
            ok_bud = remaining_budget_usd is None or cost <= remaining_budget_usd
            if ok_lat and ok_cost and ok_bud:
                feasible.append(row)

        if feasible:
            chosen = max(feasible, key=lambda r: (r["utility"], r["pred_quality"]))
            return str(chosen["tier"]), float(p_hard), {"feasible": True, "candidates": scored}
        # Constraint fallback: pick lowest-cost (or lowest-latency if max_latency_ms set) tier
        if self.max_latency_ms is not None and remaining_budget_usd is None and self.max_cost_usd is None:
            chosen = min(scored, key=lambda r: (r["est_latency_ms"], r["est_cost_usd"]))
        else:
            chosen = min(scored, key=lambda r: (r["est_cost_usd"], r["est_latency_ms"]))
        return str(chosen["tier"]), float(p_hard), {"feasible": False, "candidates": scored}
