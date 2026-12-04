"""Semantic cache with a slot guard.

Plain semantic caching returns a stored answer when a new question is "similar enough".
Danger: "What is the price of the Pro plan?" and "...of the Team plan?" are ~90% similar,
and "cancel my subscription" vs "pause my subscription instead of cancelling" too.
The slot guard only allows a hit when the *key details* match exactly:
plan names, numbers, and intent words (cancel/pause/refund/...).
"""

from __future__ import annotations

import re
from typing import Any

import numpy as np

PLANS: list[str] = ["free", "starter", "pro", "team", "enterprise"]
# intent words; synonyms map to one canonical intent so "cost" and "price" don't block each other
INTENTS: dict[str, str] = {
    "cancel": "cancel",
    "pause": "pause",
    "refund": "refund",
    "export": "export",
    "upgrad": "upgrade",
    "downgrad": "downgrade",
    "price": "price",
    "cost": "price",
    "storage": "storage",
    "gb": "storage",
    "sso": "sso",
    "single": "sso",
    "api": "api",
    "not": "not",
    "without": "not",
    "instead": "instead",
}

Slots = tuple[frozenset[str], frozenset[str], frozenset[str]]


def slots(text: str) -> Slots:
    low = text.lower()
    ws = set(re.findall(r"[a-z]+", low))
    return (
        frozenset(p for p in PLANS if p in ws),
        frozenset(re.findall(r"\d+", low)),
        frozenset(v for k, v in INTENTS.items() if any(w.startswith(k) for w in ws)),
    )


def slots_compatible(a: Slots, b: Slots) -> bool:
    """Plans and numbers must match exactly; intents must match too (catches cancel vs pause)."""
    return a == b


class SemanticCache:
    def __init__(self, threshold: float = 0.8, guard: bool = True) -> None:
        self.threshold, self.guard = threshold, guard
        self.keys: list[str] = []
        self.vecs: list[np.ndarray] = []
        self.vals: list[dict[str, Any]] = []
        self.slot_list: list[Slots] = []

    def lookup(self, text: str, vec: np.ndarray) -> tuple[dict[str, Any] | None, float, str]:
        """Returns (value, similarity, reason). value is None on a miss."""
        if not self.vecs:
            return None, 0.0, "empty"
        sims = np.array(self.vecs) @ vec
        order = np.argsort(-sims)
        if sims[order[0]] < self.threshold:
            return None, float(sims[order[0]]), "below threshold"
        s = slots(text)
        for i in order:
            if sims[i] < self.threshold:
                break
            if not self.guard or slots_compatible(s, self.slot_list[i]):
                return self.vals[i], float(sims[i]), "hit"
        return None, float(sims[order[0]]), "blocked by slot guard"

    def store(self, text: str, vec: np.ndarray, value: dict[str, Any]) -> None:
        self.keys.append(text)
        self.vecs.append(vec)
        self.vals.append(value)
        self.slot_list.append(slots(text))

    def clear(self) -> None:
        self.__init__(self.threshold, self.guard)
