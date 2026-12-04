"""Cost-aware router: a logistic-regression classifier (from scratch) that predicts
P(question is "hard"). Easy questions go to the cheap model, hard ones to the large model.
"""

from __future__ import annotations

import json
import re
import zlib
from collections.abc import Sequence
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

from .text import words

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


class Router:
    def __init__(self, threshold: float = 0.5, use_length: bool = False) -> None:
        self.w: np.ndarray = np.zeros(DIM + 6)
        self.threshold, self.use_length = threshold, use_length

    def p_hard(self, text: str) -> float:
        return float(1 / (1 + np.exp(-features(text, self.use_length) @ self.w)))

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
            p = 1 / (1 + np.exp(-X @ self.w))
            grad = X.T @ (p - y) / len(y) + l2 * self.w
            self.w -= lr * grad
            if ep % 5 == 0 or ep == epochs - 1:
                loss = -np.mean(y * np.log(p + 1e-9) + (1 - y) * np.log(1 - p + 1e-9))
                row: dict[str, Any] = dict(epoch=ep, loss=float(loss), train_acc=float(np.mean((p >= 0.5) == y)))
                if val:
                    Xv = np.array([features(t, self.use_length) for t in val[0]])
                    pv = 1 / (1 + np.exp(-Xv @ self.w))
                    row["val_acc"] = float(np.mean((pv >= 0.5) == np.array(val[1])))
                history.append(row)
        return history

    def save(self, path: str | Path) -> None:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(dict(w=self.w.round(6).tolist(), threshold=self.threshold, use_length=self.use_length), f)

    @classmethod
    def load(cls, path: str | Path) -> Router:
        with open(path, "r", encoding="utf-8") as f:
            d = json.load(f)
        r = cls(d["threshold"], d.get("use_length", False))
        r.w = np.array(d["w"])
        return r
