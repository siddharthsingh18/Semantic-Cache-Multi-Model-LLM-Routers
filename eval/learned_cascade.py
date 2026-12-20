"""Learned non-gold cascade verifier & hybrid reward features (fit on train/val only)."""

from __future__ import annotations

import math
import re
from collections.abc import Sequence
from typing import Any

import numpy as np

from experimental.verifier import VerificationResult
from gateway.providers import Completion

_MATH_SYM_RE = re.compile(r"[=+\-*/^%$]")


def structural_prompt_features(prompts: Sequence[str]) -> np.ndarray:
    """Zero-keyword structural difficulty features for routing and reward models."""
    rows: list[list[float]] = []
    for text in prompts:
        s = str(text)
        wc = max(1, len(s.split()))
        digits = len(re.findall(r"\d+(?:\.\d+)?", s))
        syms = len(_MATH_SYM_RE.findall(s))
        choices = sum(1 for tok in ("(A)", "(B)", "(C)", "(D)", "A.", "B.", "C.", "D.") if tok in s)
        rows.append(
            [
                math.log1p(wc) / 5.0,
                min(1.0, digits / 8.0),
                min(1.0, syms / 10.0),
                min(1.0, choices / 4.0),
                1.0 if "?" in s else 0.0,
            ]
        )
    return np.asarray(rows, dtype=float)


def verifier_feature_matrix(
    rows: Sequence[dict[str, Any]],
    q_vecs: np.ndarray,
    a_vecs: np.ndarray,
) -> np.ndarray:
    """Build non-gold verification features from prompt, small completion, and logprobs."""
    cos_qa = np.sum(q_vecs * a_vecs, axis=1, keepdims=True)
    # Use compressed top-64 semantic dims of answer + question diff plus explicit runtime telemetry
    feats: list[list[float]] = []
    for i, r in enumerate(rows):
        sm = r["small"]
        out_tok = int(sm.get("output_tokens") or 0)
        in_tok = max(1, int(sm.get("input_tokens") or 1))
        mlp = sm.get("mean_logprob")
        lp_val = float(mlp) if mlp is not None else -1.0
        prob_val = math.exp(min(0.0, lp_val)) if mlp is not None else 0.35
        has_pred = 1.0 if sm.get("parsed_pred") is not None else 0.0
        truncated = 1.0 if out_tok >= 500 else 0.0
        feats.append(
            [
                float(cos_qa[i, 0]),
                prob_val,
                max(-5.0, lp_val) / 5.0,
                math.log1p(out_tok) / 6.0,
                min(3.0, out_tok / in_tok) / 3.0,
                has_pred,
                truncated,
                1.0,
            ]
        )
    base = np.asarray(feats, dtype=float)
    # Concatenate low-dimensional PCA-free orthogonal slices of embeddings (first 48 dims each)
    k = min(48, q_vecs.shape[1])
    return np.hstack([base, q_vecs[:, :k] - a_vecs[:, :k]])


class LearnedAnswerVerifier:
    """Logistic probability predictor for P(small completion is correct)."""

    def __init__(self, confidence_threshold: float = 0.65) -> None:
        self.confidence_threshold = float(confidence_threshold)
        self.w: np.ndarray | None = None

    def fit(
        self, X: np.ndarray, small_correct: np.ndarray, epochs: int = 500, lr: float = 0.4, l2: float = 1e-2
    ) -> None:
        y = np.asarray(small_correct, dtype=float)
        w = np.zeros(X.shape[1], dtype=float)
        for _ in range(epochs):
            z = np.clip(X @ w, -30.0, 30.0)
            p = 1.0 / (1.0 + np.exp(-z))
            reg = l2 * np.r_[w[:-1], 0.0]
            w -= lr * (X.T @ (p - y) / max(1, len(y)) + reg)
        self.w = w

    def predict_correct_proba(self, X: np.ndarray) -> np.ndarray:
        assert self.w is not None
        z = np.clip(X @ self.w, -30.0, 30.0)
        return 1.0 / (1.0 + np.exp(-z))

    def to_verification_map(
        self,
        rows: Sequence[dict[str, Any]],
        X: np.ndarray,
    ) -> dict[str, VerificationResult]:
        probs = self.predict_correct_proba(X)
        out: dict[str, VerificationResult] = {}
        for row, p in zip(rows, probs):
            ok = float(p) >= self.confidence_threshold
            out[str(row["id"])] = VerificationResult(
                confident=ok,
                reason=f"learned_verifier_p={p:.3f}>={self.confidence_threshold:.2f}"
                if ok
                else "learned_verifier_uncertain",
                cost_usd=0.0,
                latency_ms=0.25,
                verifier_model="learned_logreg_v1",
            )
        return out


__all__ = [
    "Completion",
    "LearnedAnswerVerifier",
    "structural_prompt_features",
    "verifier_feature_matrix",
]
