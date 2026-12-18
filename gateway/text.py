"""Tokenising + Embedder protocol with TF-IDF, Hashing, and SentenceTransformer implementations."""

from __future__ import annotations

import hashlib
import json
import logging
import math
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

import numpy as np

logger = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parent.parent

DEFAULT_EMBEDDER_THRESHOLDS: dict[str, float] = {
    "sentence-transformer": 0.52,
    "tfidf": 0.80,
    "hashing": 0.45,
}

DEFAULT_STARTUP_PROBES: tuple[str, str] = (
    "What is the price of the Pro plan?",
    "How much does the Pro plan cost?",
)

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

    kind: str = "tfidf"

    def __init__(self, *, max_length: int | None = None) -> None:
        self.index: dict[str, int] = {}
        self.idf: np.ndarray = np.array([])
        self.max_length = int(max_length) if max_length is not None else None
        self.version_tag: str | None = None

    @property
    def is_fitted(self) -> bool:
        return bool(self.index) and self.idf.size == len(self.index)

    @property
    def name(self) -> str:
        return "tfidf"

    @property
    def version(self) -> str:
        if self.version_tag:
            return self.version_tag
        if not self.index:
            return "tfidf:unfitted"
        sig = hashlib.sha256("\n".join(sorted(self.index)).encode("utf-8")).hexdigest()[:8]
        return f"tfidf:v1:{len(self.index)}:{sig}"

    def _toks(self, text: str) -> list[str]:
        toks = tokens(text)
        return toks[: self.max_length] if self.max_length is not None else toks

    def fit(self, texts: Iterable[str]) -> TFIDFEmbedder:
        df: Counter[str] = Counter()
        n = 0
        for t in texts:
            df.update(set(self._toks(t)))
            n += 1
        vocab = sorted(df)
        self.index = {w: i for i, w in enumerate(vocab)}
        self.idf = np.array([math.log((1 + n) / (1 + df[w])) + 1 for w in vocab], dtype=float)
        return self

    def embed(self, text: str) -> np.ndarray:
        v = np.zeros(len(self.index), dtype=float)
        for w, c in Counter(self._toks(text)).items():
            j = self.index.get(w)
            if j is not None:
                v[j] = (1 + math.log(c)) * self.idf[j]
        n = float(np.linalg.norm(v))
        return v / n if n else v

    def embed_batch(self, texts: Sequence[str]) -> list[np.ndarray]:
        return [self.embed(t) for t in texts]

    def save(self, path: str | Path) -> None:
        if not self.is_fitted:
            raise ValueError("Cannot save unfitted TFIDFEmbedder")
        vocab = [w for w, _ in sorted(self.index.items(), key=lambda kv: kv[1])]
        payload = {
            "kind": "tfidf",
            "version_tag": self.version,
            "max_length": self.max_length,
            "vocab": vocab,
            "idf": self.idf.tolist(),
        }
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(payload), encoding="utf-8")

    @classmethod
    def load(cls, path: str | Path, *, max_length: int | None = None) -> TFIDFEmbedder:
        target = Path(path)
        if not target.exists():
            raise FileNotFoundError(f"TF-IDF vocabulary file not found: {target}")
        data = json.loads(target.read_text(encoding="utf-8"))
        vocab = list(data.get("vocab") or [])
        idf = np.asarray(data.get("idf") or [], dtype=float)
        if not vocab or idf.size != len(vocab):
            raise ValueError(f"Invalid TF-IDF vocabulary file: {target}")
        inst = cls(max_length=max_length if max_length is not None else data.get("max_length"))
        inst.index = {w: i for i, w in enumerate(vocab)}
        inst.idf = idf
        if data.get("version_tag"):
            inst.version_tag = str(data["version_tag"])
        return inst


class HashingEmbedder:
    """Stateless signed feature-hashing embedder (zero fitting, fixed dimension)."""

    kind: str = "hashing"

    def __init__(self, dim: int = 2048, *, max_length: int | None = None) -> None:
        if dim <= 0:
            raise ValueError("HashingEmbedder dim must be positive")
        self.dim = int(dim)
        self.max_length = int(max_length) if max_length is not None else None
        self.version_tag: str | None = None

    @property
    def name(self) -> str:
        return "hashing"

    @property
    def version(self) -> str:
        return self.version_tag or f"hashing:v1:dim={self.dim}:len={self.max_length or 'none'}"

    def _features(self, text: str) -> Counter[str]:
        toks = tokens(text)
        if self.max_length is not None:
            toks = toks[: self.max_length]
        if not toks:
            ws = words(text)
            toks = ws[: self.max_length] if self.max_length is not None else ws
        feats: Counter[str] = Counter()
        for t in toks:
            feats[f"u:{t}"] += 1
        for a, b in zip(toks, toks[1:]):
            feats[f"b:{a}_{b}"] += 1
        joined = " ".join(toks)
        if len(joined) >= 3:
            for i in range(len(joined) - 2):
                feats[f"c:{joined[i : i + 3]}"] += 1
        return feats

    def embed(self, text: str) -> np.ndarray:
        v = np.zeros(self.dim, dtype=float)
        for feat, cnt in self._features(text).items():
            weight = (1.0 + math.log(cnt)) * (0.35 if feat.startswith("c:") else 1.0)
            digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
            val = int.from_bytes(digest, "little")
            idx = val % self.dim
            sign = 1.0 if ((val >> 63) & 1) == 0 else -1.0
            v[idx] += sign * weight
        n = float(np.linalg.norm(v))
        return v / n if n else v

    def embed_batch(self, texts: Sequence[str]) -> list[np.ndarray]:
        return [self.embed(t) for t in texts]


class SentenceTransformerEmbedder:
    """Dense neural embedder backed by sentence-transformers (optional extra)."""

    kind: str = "sentence-transformer"

    def __init__(
        self,
        model_name: str = "all-MiniLM-L6-v2",
        *,
        device: str | None = None,
        max_length: int | None = None,
    ) -> None:
        try:
            from sentence_transformers import SentenceTransformer
        except ImportError as exc:
            raise ImportError(
                "SentenceTransformerEmbedder requires optional extra 'embeddings': pip install -e '.[embeddings]'"
            ) from exc
        self.model_name = model_name
        self.device = device
        self.max_length = int(max_length) if max_length is not None else None
        self.version_tag: str | None = None
        kwargs: dict[str, Any] = {}
        if device is not None:
            kwargs["device"] = device
        try:
            self._model: Any = SentenceTransformer(model_name, local_files_only=True, **kwargs)
        except TypeError:
            self._model = SentenceTransformer(model_name, **kwargs)
        except Exception:
            self._model = SentenceTransformer(model_name, **kwargs)
        if self.max_length is not None and hasattr(self._model, "max_seq_length"):
            self._model.max_seq_length = self.max_length

    @property
    def name(self) -> str:
        return f"sentence-transformer:{self.model_name}"

    @property
    def version(self) -> str:
        if self.version_tag:
            return self.version_tag
        max_len = self.max_length or getattr(self._model, "max_seq_length", None) or "default"
        return f"st:{self.model_name}:len={max_len}"

    def embed(self, text: str) -> np.ndarray:
        vec = np.asarray(self._model.encode(text, normalize_embeddings=True), dtype=float)
        n = float(np.linalg.norm(vec))
        return vec / n if n else vec

    def embed_batch(self, texts: Sequence[str]) -> list[np.ndarray]:
        items = list(texts)
        if not items:
            return []
        try:
            mat = np.asarray(
                self._model.encode(items, batch_size=min(32, len(items)), normalize_embeddings=True),
                dtype=float,
            )
            if mat.ndim == 2 and mat.shape[0] == len(items):
                norms = np.linalg.norm(mat, axis=1, keepdims=True)
                norms = np.where(norms > 0, norms, 1.0)
                normed = mat / norms
                return [normed[i] for i in range(len(items))]
        except Exception:
            pass
        return [self.embed(t) for t in items]


def _normalize_embedder_kind(raw: str | None) -> str:
    val = str(raw or "").strip().lower().replace("_", "-")
    if val in ("sentence-transformer", "sentence-transformers", "st", "dense"):
        return "sentence-transformer"
    if val in ("tfidf", "tf-idf"):
        return "tfidf"
    if val in ("hashing", "hash"):
        return "hashing"
    return val


def embedder_kind(embedder: Any) -> str:
    raw = getattr(embedder, "kind", None)
    if raw:
        return _normalize_embedder_kind(str(raw))
    if isinstance(embedder, TFIDFEmbedder):
        return "tfidf"
    if isinstance(embedder, HashingEmbedder):
        return "hashing"
    if isinstance(embedder, SentenceTransformerEmbedder):
        return "sentence-transformer"
    return _normalize_embedder_kind(type(embedder).__name__)


def embedder_identity(embedder: Any) -> tuple[str, str]:
    """Return canonical (embedder_name, embedder_version) strings for cache tagging & namespace keys."""
    if embedder is None:
        return ("unknown", "unknown")
    name = str(getattr(embedder, "name", "") or type(embedder).__name__)
    version = str(getattr(embedder, "version", "") or type(embedder).__name__)
    return name, version


def resolve_cache_threshold(cfg: dict[str, Any], embedder: Any = None) -> float:
    """Resolve the cache similarity threshold for the active embedder kind."""
    c_cfg = cfg.get("cache", {}) if isinstance(cfg, dict) else {}
    e_cfg = cfg.get("embedder", {}) if isinstance(cfg, dict) else {}

    explicit_cache_th = c_cfg.get("threshold")
    if explicit_cache_th is not None:
        return float(explicit_cache_th)

    kind = embedder_kind(embedder) if embedder is not None else _normalize_embedder_kind(e_cfg.get("kind") or "tfidf")
    thresholds = e_cfg.get("thresholds")
    if isinstance(thresholds, dict):
        for raw_k, val in thresholds.items():
            if _normalize_embedder_kind(raw_k) == kind and val is not None:
                return float(val)

    c_thresholds = c_cfg.get("thresholds")
    if isinstance(c_thresholds, dict):
        for raw_k, val in c_thresholds.items():
            if _normalize_embedder_kind(raw_k) == kind and val is not None:
                return float(val)

    cfg_kind = _normalize_embedder_kind(e_cfg.get("kind"))
    if e_cfg.get("cache_threshold") is not None and (not cfg_kind or cfg_kind == kind):
        return float(e_cfg["cache_threshold"])

    return float(DEFAULT_EMBEDDER_THRESHOLDS.get(kind, 0.80))


def verify_embedder_startup(
    embedder: Embedder,
    probes: tuple[str, str] = DEFAULT_STARTUP_PROBES,
) -> tuple[str, str]:
    """Refuse startup if embedder is unfitted, emits empty vectors, or fails unit self-similarity."""
    if isinstance(embedder, TFIDFEmbedder) and not embedder.is_fitted:
        raise RuntimeError(
            "Startup check failed: TFIDFEmbedder is not fitted (empty vocabulary). "
            "Use embedder.kind='sentence-transformer' or 'hashing', or supply embedder.vocab_path."
        )

    vecs: list[np.ndarray] = []
    for idx, probe in enumerate(probes):
        v = np.asarray(embedder.embed(probe), dtype=float)
        if v.ndim != 1 or v.size == 0:
            raise RuntimeError(f"Startup check failed: embedder returned empty/invalid vector for probe {idx}")
        if not np.all(np.isfinite(v)):
            raise RuntimeError(f"Startup check failed: embedder returned non-finite values for probe {idx}")
        self_sim = float(np.dot(v, v))
        if not math.isclose(self_sim, 1.0, rel_tol=0.0, abs_tol=1e-3):
            raise RuntimeError(
                f"Startup check failed: expected self-similarity 1.0 for probe {idx}, got {self_sim:.6f}"
            )
        vecs.append(v)

    if len(vecs) >= 2:
        if vecs[0].shape != vecs[1].shape:
            raise RuntimeError(
                f"Startup check failed: inconsistent embedding shapes {vecs[0].shape} vs {vecs[1].shape}"
            )
        pair_sim = float(np.dot(vecs[0], vecs[1]))
        if not math.isfinite(pair_sim):
            raise RuntimeError("Startup check failed: cross-paraphrase similarity is not finite")

    return embedder_identity(embedder)


def _instantiate_embedder(
    kind: str,
    e_cfg: dict[str, Any],
    *,
    corpus: Iterable[str] | None = None,
    allow_unfitted_tfidf: bool = False,
) -> Embedder:
    max_len_raw = e_cfg.get("max_length")
    max_length = int(max_len_raw) if max_len_raw is not None else None

    if kind == "sentence-transformer":
        model_name = str(e_cfg.get("model_name") or "all-MiniLM-L6-v2")
        device = str(e_cfg["device"]) if e_cfg.get("device") is not None else None
        return SentenceTransformerEmbedder(model_name=model_name, device=device, max_length=max_length)

    if kind == "hashing":
        dim = int(e_cfg.get("dim", 2048))
        return HashingEmbedder(dim=dim, max_length=max_length)

    if kind == "tfidf":
        vocab_path = e_cfg.get("vocab_path")
        if vocab_path:
            p = Path(str(vocab_path))
            if not p.is_absolute():
                p = ROOT / p
            return TFIDFEmbedder.load(p, max_length=max_length)
        if corpus is not None:
            return TFIDFEmbedder(max_length=max_length).fit(corpus)
        if allow_unfitted_tfidf:
            return TFIDFEmbedder(max_length=max_length)
        raise RuntimeError("Cannot construct live 'tfidf' embedder without 'embedder.vocab_path' or a fitting corpus.")

    raise ValueError(f"Unsupported embedder kind: {kind!r}")


def build_embedder_from_config(
    cfg: dict[str, Any],
    *,
    corpus: Iterable[str] | None = None,
    mode: str | None = None,
    allow_unfitted_tfidf: bool = False,
) -> Embedder:
    """Single config-driven embedder factory shared across server.py, Gateway, and evaluators."""
    eff_mode = str(mode if mode is not None else cfg.get("mode", "simulated")).strip().lower()
    e_cfg = cfg.get("embedder", {}) if isinstance(cfg, dict) else {}

    if eff_mode == "simulated" and corpus is not None and e_cfg.get("simulated_kind") is not None:
        raw_kind = e_cfg.get("simulated_kind")
    elif eff_mode == "simulated" and "kind" not in e_cfg and corpus is not None:
        raw_kind = "tfidf"
    else:
        raw_kind = e_cfg.get("kind") or (
            "tfidf" if corpus is not None and eff_mode == "simulated" else "sentence-transformer"
        )

    kind = _normalize_embedder_kind(raw_kind)
    try:
        return _instantiate_embedder(
            kind,
            e_cfg,
            corpus=corpus,
            allow_unfitted_tfidf=allow_unfitted_tfidf,
        )
    except Exception as exc:
        fb_raw = e_cfg.get("fallback_kind")
        fb_kind = _normalize_embedder_kind(fb_raw) if fb_raw else ""
        if kind == "sentence-transformer" and fb_kind and fb_kind != kind:
            logger.warning("Falling back from %s embedder to %s: %s", kind, fb_kind, exc)
            return _instantiate_embedder(
                fb_kind,
                e_cfg,
                corpus=corpus,
                allow_unfitted_tfidf=allow_unfitted_tfidf,
            )
        raise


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
