"""Exact and fuzzy cross-split duplicate detection utilities for benchmark datasets."""

from __future__ import annotations

import hashlib
import re
from collections import defaultdict
from collections.abc import Sequence
from typing import Any

_NON_ALNUM_RE = re.compile(r"[^a-z0-9\s]+")
_WS_RE = re.compile(r"\s+")


def normalize_prompt_stem(raw_question: str) -> str:
    """Strip MCQ choice suffixes so stem duplicates across choice shuffles are caught."""
    stem = str(raw_question).split(" (A) ")[0]
    cleaned = _NON_ALNUM_RE.sub(" ", stem.lower())
    return _WS_RE.sub(" ", cleaned).strip()


def _word_tokens(text: str) -> set[str]:
    return {tok for tok in text.split() if tok}


def _char_ngrams(text: str, n: int = 4) -> set[str]:
    compact = f" {text} "
    if len(compact) < n:
        return {compact}
    return {compact[i : i + n] for i in range(len(compact) - n + 1)}


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    if inter == 0:
        return 0.0
    return inter / float(len(a | b))


class IncrementalNearDupIndex:
    """Fast inverted-index fuzzy matcher catching exact and >= threshold near-duplicates."""

    def __init__(self, word_jaccard_th: float = 0.80, char_jaccard_th: float = 0.85) -> None:
        self.word_jaccard_th = word_jaccard_th
        self.char_jaccard_th = char_jaccard_th
        self._stems_hash: set[str] = set()
        self._items: list[tuple[str, set[str], set[str]]] = []
        self._posting: dict[str, list[int]] = defaultdict(list)

    def add(self, text: str, tag: str) -> None:
        norm = normalize_prompt_stem(text)
        digest = hashlib.sha1(norm.encode("utf-8")).hexdigest()
        self._stems_hash.add(digest)
        tokens = _word_tokens(norm)
        grams = _char_ngrams(norm, 4)
        idx = len(self._items)
        self._items.append((tag, tokens, grams))
        # Index rare/distinctive tokens (top longest 6) + first/last token for fast candidate recall
        ordered = sorted(tokens, key=lambda t: (-len(t), t))
        keys = set(ordered[:6])
        for tok in keys:
            self._posting[tok].append(idx)

    def find_match(self, text: str, ignore_tag: str | None = None) -> tuple[str, float] | None:
        norm = normalize_prompt_stem(text)
        digest = hashlib.sha1(norm.encode("utf-8")).hexdigest()
        if digest in self._stems_hash:
            return ("exact", 1.0)
        tokens = _word_tokens(norm)
        grams = _char_ngrams(norm, 4)
        if not tokens:
            return None
        cand_counts: dict[int, int] = defaultdict(int)
        for tok in sorted(tokens, key=lambda t: (-len(t), t))[:10]:
            for idx in self._posting.get(tok, ()):
                cand_counts[idx] += 1
        # Only inspect candidates sharing >= 2 informative tokens (or all if prompt is tiny)
        min_shared = 1 if len(tokens) <= 4 else 2
        for idx, shared in cand_counts.items():
            if shared < min_shared:
                continue
            tag, other_tok, other_gram = self._items[idx]
            if ignore_tag is not None and tag == ignore_tag:
                continue
            if abs(len(tokens) - len(other_tok)) > max(6, int(0.45 * max(len(tokens), len(other_tok)))):
                continue
            wj = _jaccard(tokens, other_tok)
            if wj >= self.word_jaccard_th:
                return (tag, round(wj, 4))
            cj = _jaccard(grams, other_gram)
            if cj >= self.char_jaccard_th:
                return (tag, round(cj, 4))
        return None


def find_cross_split_leaks(
    items: Sequence[dict[str, Any]],
    *,
    word_jaccard_th: float = 0.80,
    char_jaccard_th: float = 0.85,
) -> list[dict[str, Any]]:
    """Audit an assembled dataset for exact or fuzzy overlap across train/val/test splits."""
    index = IncrementalNearDupIndex(word_jaccard_th=word_jaccard_th, char_jaccard_th=char_jaccard_th)
    leaks: list[dict[str, Any]] = []
    seen_norm_split: dict[str, str] = {}
    for item in items:
        split = str(item["split"])
        raw_q = str(item.get("raw_question") or item.get("prompt") or "")
        norm = normalize_prompt_stem(raw_q)
        prev_split = seen_norm_split.get(norm)
        if prev_split is not None and prev_split != split:
            leaks.append({"id": item["id"], "split": split, "other_split": prev_split, "score": 1.0})
            continue
        match = index.find_match(raw_q, ignore_tag=split)
        if match is not None:
            leaks.append({"id": item["id"], "split": split, "other_split": match[0], "score": match[1]})
        seen_norm_split.setdefault(norm, split)
        index.add(raw_q, split)
    return leaks
