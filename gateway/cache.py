"""Semantic cache with a slot guard.

Plain semantic caching returns a stored answer when a new question is "similar enough".
Danger: "What is the price of the Pro plan?" and "...of the Team plan?" are ~90% similar,
and "cancel my subscription" vs "pause my subscription instead of cancelling" too.
The slot guard only allows a hit when the *key details* match exactly:
plan names, numbers, and intent words (cancel/pause/refund/...).
"""

from __future__ import annotations

import re
from collections.abc import Collection
from typing import Any

import numpy as np

from .text import tokens

PLANS: list[str] = ["free", "starter", "pro", "team", "enterprise"]
_PLAN_ALT = "|".join(PLANS)
_FROM_RE = re.compile(rf"\bfrom\s+({_PLAN_ALT})\b")
_TO_RE = re.compile(rf"\bto\s+({_PLAN_ALT})\b")
_PAIR_TO_RE = re.compile(rf"\b({_PLAN_ALT})\s+to\s+({_PLAN_ALT})\b")
_NUM_UNIT_RE = re.compile(r"(?:(\$)\s*)?\b(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*-\s*|\s*)([a-z]+)?\b")

UNIT_ALIASES: dict[str, str] = {
    "user": "",
    "users": "",
    "seat": "",
    "seats": "",
    "people": "",
    "person": "",
    "employee": "",
    "employees": "",
    "dollar": "usd",
    "dollars": "usd",
    "usd": "usd",
    "byte": "b",
    "bytes": "b",
    "kb": "kb",
    "mb": "mb",
    "gb": "gb",
    "tb": "tb",
    "ms": "ms",
    "sec": "s",
    "second": "s",
    "seconds": "s",
    "min": "min",
    "minute": "min",
    "minutes": "min",
    "hr": "h",
    "hour": "h",
    "hours": "h",
    "day": "day",
    "days": "day",
    "month": "month",
    "months": "month",
    "year": "year",
    "years": "year",
}

FILLER_WORDS: set[str] = {
    "hi",
    "hello",
    "hey",
    "greetings",
    "morning",
    "afternoon",
    "evening",
    "good",
    "quick",
    "one",
    "please",
    "pls",
    "thanks",
    "thank",
    "thx",
    "ty",
    "urgent",
    "asap",
    "asking",
    "manager",
    "sorry",
    "fyi",
    "just",
}

# intent words; explicit word forms map to canonical intents (no prefix matching)
INTENTS: dict[str, str] = {
    "cancel": "cancel",
    "cancels": "cancel",
    "canceled": "cancel",
    "cancelled": "cancel",
    "canceling": "cancel",
    "cancelling": "cancel",
    "cancellation": "cancel",
    "pause": "pause",
    "pauses": "pause",
    "paused": "pause",
    "pausing": "pause",
    "refund": "refund",
    "refunds": "refund",
    "refunded": "refund",
    "refunding": "refund",
    "export": "export",
    "exports": "export",
    "exported": "export",
    "exporting": "export",
    "upgrade": "upgrade",
    "upgrades": "upgrade",
    "upgraded": "upgrade",
    "upgrading": "upgrade",
    "downgrade": "downgrade",
    "downgrades": "downgrade",
    "downgraded": "downgrade",
    "downgrading": "downgrade",
    "price": "price",
    "prices": "price",
    "pricing": "price",
    "cost": "price",
    "costs": "price",
    "storage": "storage",
    "gb": "storage",
    "tb": "storage",
    "sso": "sso",
    "single": "sso",
    "api": "api",
    "apis": "api",
    "not": "not",
    "without": "not",
    "instead": "instead",
}

Slots = tuple[
    frozenset[str],
    frozenset[tuple[str, str]],
    frozenset[str],
    frozenset[tuple[str, str]],
    frozenset[str],
]


def slots(text: str, vocab: Collection[str] | None = None) -> Slots:
    low = text.lower()
    ws = set(re.findall(r"[a-z]+", low))
    numbers: set[tuple[str, str]] = set()
    for cur, num, raw_unit in _NUM_UNIT_RE.findall(low):
        clean_num = num.replace(",", "")
        unit = "usd" if cur else UNIT_ALIASES.get(raw_unit, "")
        numbers.add((clean_num, unit))
    dirs: set[tuple[str, str]] = set()
    for p in _FROM_RE.findall(low):
        dirs.add(("from", p))
    for p in _TO_RE.findall(low):
        dirs.add(("to", p))
    for p1, p2 in _PAIR_TO_RE.findall(low):
        dirs.add(("from", p1))
        dirs.add(("to", p2))
    oov: frozenset[str] = frozenset()
    if vocab is not None:
        oov = frozenset(
            t for t in tokens(text) if t not in vocab and t not in FILLER_WORDS and not t.isdigit() and len(t) > 1
        )
    return (
        frozenset(p for p in PLANS if p in ws),
        frozenset(numbers),
        frozenset(INTENTS[w] for w in ws if w in INTENTS),
        frozenset(dirs),
        oov,
    )


def slots_compatible(a: Slots, b: Slots) -> bool:
    """Plans, numbers+units, intents, from/to direction, and meaningful OOV words must match."""
    return a == b


class SemanticCache:
    def __init__(self, threshold: float = 0.8, guard: bool = True, vocab: Collection[str] | None = None) -> None:
        self.threshold, self.guard = threshold, guard
        self.vocab: set[str] | None = set(vocab) if vocab is not None else None
        self.keys: list[str] = []
        self.vecs: list[np.ndarray] = []
        self.vals: list[dict[str, Any]] = []
        self.slot_list: list[Slots] = []
        self.context_keys: list[Any] = []

    def lookup(
        self,
        text: str,
        vec: np.ndarray,
        context_key: Any = None,
    ) -> tuple[dict[str, Any] | None, float, str]:
        """Returns (value, similarity, reason). value is None on a miss."""
        if not self.vecs:
            return None, 0.0, "empty"
        if vec.size == 0:
            sims = np.array([1.0 if k == text else 0.0 for k in self.keys])
        else:
            sims = np.array(self.vecs) @ vec
        order = np.argsort(-sims)
        if sims[order[0]] < self.threshold:
            return None, float(sims[order[0]]), "below threshold"
        s = slots(text, self.vocab)
        context_mismatch = False
        for i in order:
            if sims[i] < self.threshold:
                break
            if self.context_keys[i] != context_key:
                context_mismatch = True
                continue
            if not self.guard or slots_compatible(s, self.slot_list[i]):
                return self.vals[i], float(sims[i]), "hit"
        reason = "blocked by slot guard" if not context_mismatch else "context mismatch"
        return None, float(sims[order[0]]), reason

    def store(self, text: str, vec: np.ndarray, value: dict[str, Any], context_key: Any = None) -> None:
        self.keys.append(text)
        self.vecs.append(vec)
        self.vals.append(value)
        self.slot_list.append(slots(text, self.vocab))
        self.context_keys.append(context_key)

    def clear(self) -> None:
        self.__init__(self.threshold, self.guard, self.vocab)
