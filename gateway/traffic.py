"""Synthetic traffic generator with realistic user phrasing noise."""

from __future__ import annotations

import random
from typing import Any

import numpy as np

PRE: list[str] = ["", "", "", "hi, ", "Hello! ", "hey team, ", "Quick one: ", "Good morning. "]
POST: list[str] = ["", "", "", " thanks", " Thank you!", " thx", " (asking for my manager)", " - urgent"]


def noisy(t: str, rng: random.Random) -> str:
    """Real users add greetings, sign-offs, lowercase and drop punctuation. The ground truth is unchanged."""
    t = rng.choice(PRE) + t + rng.choice(POST)
    if rng.random() < 0.3:
        t = t.lower()
    if rng.random() < 0.3:
        t = t.replace("?", "")
    return t


def make_traffic(qs: list[dict[str, Any]], n: int = 3000, seed: int = 1) -> list[str]:
    """Generate skewed Zipf-like traffic across questions with random phrasing variants."""
    rng = random.Random(seed)
    order = list(range(len(qs)))
    rng.shuffle(order)
    w = np.zeros(len(qs))
    for rank, i in enumerate(order):
        w[i] = (1 / (rank + 1) ** 1.05) * (3 if qs[i]["difficulty"] == "easy" else 1)
    w /= w.sum()
    idx = np.random.default_rng(seed).choice(len(qs), n, p=w)
    return [noisy(rng.choice(qs[i]["train_variants"] + qs[i]["test_variants"]), rng) for i in idx]
