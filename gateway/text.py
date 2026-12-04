"""Tokenising + Embedder protocol with TF-IDF (offline) and SentenceTransformer implementations."""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Iterable
from typing import Any, Protocol, runtime_checkable

import numpy as np

STOP: set[str] = set(
    "a an the and or of to in on for at by is are be it this that with as do does did i we my our me us you your can "
    "what which how".split()
)


def words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", text.lower())


def tokens(text: str) -> list[str]:
    out: list[str] = []
    for w in words(text):
        if w in STOP:
            continue
        if len(w) > 4 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        out.append(w)
    return out


def approx_tokens(text: str) -> int:
    """Rough LLM token count (about 1.3 tokens per word), used for cost estimates."""
    return max(1, round(len(text.split()) * 1.3))


@runtime_checkable
class Embedder(Protocol):
    def embed(self, text: str) -> np.ndarray: ...


class TFIDFEmbedder:
    """Offline, zero-dependency from-scratch TF-IDF embedder."""

    def __init__(self) -> None:
        self.index: dict[str, int] = {}
        self.idf: np.ndarray = np.array([])
        self.version_tag: str | None = None

    @property
    def version(self) -> str:
        return self.version_tag or f"tfidf:v1:{len(self.index)}"

    def fit(self, texts: Iterable[str]) -> TFIDFEmbedder:
        df: Counter[str] = Counter()
        n = 0
        for t in texts:
            df.update(set(tokens(t)))
            n += 1
        vocab = sorted(df)
        self.index = {w: i for i, w in enumerate(vocab)}
        self.idf = np.array([math.log((1 + n) / (1 + df[w])) + 1 for w in vocab])
        return self

    def embed(self, text: str) -> np.ndarray:
        v = np.zeros(len(self.index))
        for w, c in Counter(tokens(text)).items():
            j = self.index.get(w)
            if j is not None:
                v[j] = (1 + math.log(c)) * self.idf[j]
        n = np.linalg.norm(v)
        return v / n if n else v


class SentenceTransformerEmbedder:
    """Dense neural embedder backed by sentence-transformers (optional extra)."""

    def __init__(self, model_name: str = "all-MiniLM-L6-v2") -> None:
        try:
            from sentence_transformers import SentenceTransformer
        except ImportError as exc:
            raise ImportError(
                "SentenceTransformerEmbedder requires optional extra 'embeddings': pip install -e '.[embeddings]'"
            ) from exc
        self.model_name = model_name
        self.version_tag: str | None = None
        try:
            self._model: Any = SentenceTransformer(model_name, local_files_only=True)
        except Exception:
            self._model = SentenceTransformer(model_name)

    @property
    def version(self) -> str:
        return self.version_tag or f"st:{self.model_name}"

    def embed(self, text: str) -> np.ndarray:
        vec = np.asarray(self._model.encode(text, normalize_embeddings=True), dtype=float)
        n = float(np.linalg.norm(vec))
        return vec / n if n else vec


_PRE: list[str] = ["hi, ", "hello! ", "hey team, ", "quick one: ", "good morning. "]
_POST: list[str] = [" thanks", " thank you!", " thx", " (asking for my manager)", " - urgent"]


def normalise(text: str) -> str:
    """Map a user's message back to the canonical phrasing, ONLY to look up the simulation's
    ground truth (which answer is correct). The router and cache never see this."""
    t = text.strip().lower()
    for p in _PRE:
        if t.startswith(p):
            t = t[len(p) :]
    for p in _POST:
        if t.endswith(p):
            t = t[: -len(p)]
    return t.replace("?", "").strip()
