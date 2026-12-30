"""Tokenising + Embedder protocol with TF-IDF, Hashing, and SentenceTransformer implementations."""

from __future__ import annotations

import hashlib
import json
import logging
import math
import os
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
    "onnx": 0.52,
    "onnx-int8": 0.52,
    "http": 0.52,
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


_WORD_OR_OP_RE = re.compile(r"===|!==|==|!=|<=|>=|<>|≤|≥|≠|(?<!-)(?<!\w)[<>](?!/?[a-zA-Z])|[a-z0-9]+")


def words(text: str) -> list[str]:
    return _WORD_OR_OP_RE.findall(text.lower())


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


def _default_onnx_cache_path(model_name: str) -> Path:
    slug = re.sub(r"[^A-Za-z0-9._-]+", "_", model_name.strip())
    return ROOT / "models" / "onnx" / f"{slug}.onnx"


def export_minilm_to_onnx(
    model_name: str = "all-MiniLM-L6-v2",
    out_path: str | Path | None = None,
    *,
    max_length: int = 256,
) -> Path:
    """Export a sentence-transformers encoder cleanly to a local ONNX file once."""
    import torch
    from sentence_transformers import SentenceTransformer

    target = Path(out_path) if out_path is not None else _default_onnx_cache_path(model_name)
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.is_file() and target.stat().st_size > 0:
        return target

    try:
        st_model = SentenceTransformer(model_name, device="cpu", local_files_only=True)
    except Exception:
        st_model = SentenceTransformer(model_name, device="cpu")
    transformer_mod = st_model[0].auto_model
    transformer_mod.eval()
    tokenizer = st_model.tokenizer
    sample = tokenizer(
        ["semantic cache warmup probe"],
        padding="max_length",
        truncation=True,
        max_length=min(32, max_length),
        return_tensors="pt",
    )

    class _OnnxMeanPoolEncoder(torch.nn.Module):
        def __init__(self, inner: Any) -> None:
            super().__init__()
            self.inner = inner

        def forward(self, input_ids: torch.Tensor, attention_mask: torch.Tensor) -> torch.Tensor:
            out = self.inner(input_ids=input_ids, attention_mask=attention_mask)
            token_emb = out[0]
            mask = attention_mask.unsqueeze(-1).expand(token_emb.size()).float()
            summed = torch.sum(token_emb * mask, dim=1)
            counts = torch.clamp(mask.sum(dim=1), min=1e-9)
            pooled = summed / counts
            return torch.nn.functional.normalize(pooled, p=2, dim=1)

    wrapper = _OnnxMeanPoolEncoder(transformer_mod)
    wrapper.eval()
    tmp_path = target.with_suffix(".onnx.tmp")
    with torch.no_grad():
        try:
            torch.onnx.export(
                wrapper,
                (sample["input_ids"], sample["attention_mask"]),
                str(tmp_path),
                input_names=["input_ids", "attention_mask"],
                output_names=["sentence_embedding"],
                dynamic_axes={
                    "input_ids": {0: "batch", 1: "seq"},
                    "attention_mask": {0: "batch", 1: "seq"},
                    "sentence_embedding": {0: "batch"},
                },
                opset_version=18,
                dynamo=False,
            )
        except TypeError:
            torch.onnx.export(
                wrapper,
                (sample["input_ids"], sample["attention_mask"]),
                str(tmp_path),
                input_names=["input_ids", "attention_mask"],
                output_names=["sentence_embedding"],
                dynamic_axes={
                    "input_ids": {0: "batch", 1: "seq"},
                    "attention_mask": {0: "batch", 1: "seq"},
                    "sentence_embedding": {0: "batch"},
                },
                opset_version=17,
            )
    tmp_path.replace(target)
    return target


def _default_quantized_onnx_path(model_name: str, qtag: str = "int8") -> Path:
    slug = re.sub(r"[^A-Za-z0-9._-]+", "_", model_name.strip())
    return ROOT / "models" / "onnx" / f"{slug}.{qtag}.onnx"


def quantize_onnx_model(
    fp32_path: str | Path,
    out_path: str | Path | None = None,
    *,
    weight_type: str = "uint8",
) -> Path:
    """Dynamically INT8-quantize an ONNX encoder model once using onnxruntime.quantization."""
    try:
        from onnxruntime.quantization import QuantType, quantize_dynamic
    except ImportError as exc:
        raise ImportError(
            "ONNX INT8 quantization requires optional extra 'onnx' (including 'onnx'): pip install -e '.[onnx]'"
        ) from exc

    src = Path(fp32_path)
    if not src.is_file():
        raise FileNotFoundError(f"Base ONNX model not found for quantization: {src}")
    wt = str(weight_type or "uint8").strip().lower()
    qt = QuantType.QInt8 if wt in ("qint8", "int8-signed") else QuantType.QUInt8
    qtag = "qint8" if qt == QuantType.QInt8 else "int8"
    target = Path(out_path) if out_path is not None else src.with_name(f"{src.stem}.{qtag}.onnx")
    if target.is_file() and target.stat().st_size > 0:
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_suffix(".onnx.tmp")
    quantize_dynamic(
        model_input=str(src),
        model_output=str(tmp_path),
        weight_type=qt,
        op_types_to_quantize=["MatMul"],
    )
    tmp_path.replace(target)
    return target


def _normalize_quantize_flag(raw: bool | str | None) -> str | None:
    if raw is None or raw is False:
        return None
    val = str(raw).strip().lower()
    if val in ("", "0", "false", "none", "fp32", "off"):
        return None
    if val in ("qint8", "int8-signed", "s8"):
        return "qint8"
    return "uint8"


class ONNXEmbedder:
    """Fast CPU dense embedder powered by onnxruntime (optional '[onnx]' extra, FP32 or dynamic INT8)."""

    def __init__(
        self,
        model_name: str = "all-MiniLM-L6-v2",
        *,
        onnx_path: str | Path | None = None,
        max_length: int | None = 256,
        intra_op_threads: int | None = None,
        quantize: bool | str | None = None,
    ) -> None:
        try:
            import onnxruntime as ort
        except ImportError as exc:
            raise ImportError("ONNXEmbedder requires optional extra 'onnx': pip install -e '.[onnx]'") from exc

        try:
            from transformers import AutoTokenizer
        except ImportError as exc:
            raise ImportError("ONNXEmbedder requires 'transformers' (included in extra 'onnx').") from exc

        self.model_name = model_name
        self.max_length = int(max_length) if max_length is not None else 256
        self.version_tag: str | None = None
        self.quantize = _normalize_quantize_flag(quantize)
        self.kind: str = "onnx-int8" if self.quantize else "onnx"
        hf_id = model_name if "/" in model_name else f"sentence-transformers/{model_name}"

        resolved_onnx: Path | None = None
        if onnx_path is not None and Path(onnx_path).is_file():
            resolved_onnx = Path(onnx_path)
        elif _default_onnx_cache_path(model_name).is_file():
            resolved_onnx = _default_onnx_cache_path(model_name)
        else:
            try:
                from huggingface_hub import hf_hub_download

                try:
                    resolved_onnx = Path(hf_hub_download(hf_id, "onnx/model.onnx", local_files_only=True))
                except Exception:
                    resolved_onnx = Path(hf_hub_download(hf_id, "onnx/model.onnx"))
            except Exception:
                resolved_onnx = export_minilm_to_onnx(
                    model_name,
                    Path(onnx_path) if onnx_path is not None else _default_onnx_cache_path(model_name),
                    max_length=self.max_length,
                )

        if self.quantize is not None:
            qtag = "qint8" if self.quantize == "qint8" else "int8"
            quant_target = (
                resolved_onnx
                if resolved_onnx.name.endswith(f".{qtag}.onnx")
                else _default_quantized_onnx_path(model_name, qtag)
            )
            resolved_onnx = quantize_onnx_model(resolved_onnx, quant_target, weight_type=self.quantize)
        self.onnx_path = resolved_onnx

        try:
            self._tokenizer = AutoTokenizer.from_pretrained(hf_id, local_files_only=True)
        except Exception:
            self._tokenizer = AutoTokenizer.from_pretrained(hf_id)

        sess_opts = ort.SessionOptions()
        sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        eff_intra = intra_op_threads
        if eff_intra is None:
            omp_raw = os.environ.get("OMP_NUM_THREADS", "").strip()
            if omp_raw.isdigit():
                eff_intra = int(omp_raw)
        if eff_intra is not None:
            sess_opts.intra_op_num_threads = max(1, int(eff_intra))
        sess_opts.inter_op_num_threads = 1
        self._session = ort.InferenceSession(
            str(self.onnx_path),
            sess_options=sess_opts,
            providers=["CPUExecutionProvider"],
        )
        self._input_names = {inp.name for inp in self._session.get_inputs()}
        self._output_name = self._session.get_outputs()[0].name

    @property
    def name(self) -> str:
        prefix = "onnx-int8" if self.quantize else "onnx"
        return f"{prefix}:{self.model_name}"

    @property
    def version(self) -> str:
        if self.version_tag:
            return self.version_tag
        prefix = f"onnx-{self.quantize}" if self.quantize else "onnx"
        return f"{prefix}:{self.model_name}:len={self.max_length}"

    def _encode_batch(self, texts: list[str]) -> np.ndarray:
        enc = self._tokenizer(
            texts,
            padding=True,
            truncation=True,
            max_length=self.max_length,
            return_tensors="np",
        )
        inputs: dict[str, np.ndarray] = {
            "input_ids": enc["input_ids"].astype(np.int64, copy=False),
            "attention_mask": enc["attention_mask"].astype(np.int64, copy=False),
        }
        if "token_type_ids" in self._input_names:
            tok_types = enc.get("token_type_ids")
            if tok_types is None:
                tok_types = np.zeros_like(inputs["input_ids"], dtype=np.int64)
            inputs["token_type_ids"] = tok_types.astype(np.int64, copy=False)
        raw_out = np.asarray(self._session.run([self._output_name], inputs)[0], dtype=float)
        if raw_out.ndim == 3:
            mask = inputs["attention_mask"][:, :, None].astype(float)
            summed = np.sum(raw_out * mask, axis=1)
            counts = np.clip(np.sum(mask, axis=1), 1e-9, None)
            mat = summed / counts
        else:
            mat = raw_out
        norms = np.linalg.norm(mat, axis=1, keepdims=True)
        norms = np.where(norms > 0, norms, 1.0)
        return mat / norms

    def embed(self, text: str) -> np.ndarray:
        return self._encode_batch([text])[0]

    def embed_batch(self, texts: Sequence[str]) -> list[np.ndarray]:
        items = list(texts)
        if not items:
            return []
        out: list[np.ndarray] = []
        for start in range(0, len(items), 32):
            mat = self._encode_batch(items[start : start + 32])
            out.extend(mat[i] for i in range(mat.shape[0]))
        return out


class HTTPEmbedder:
    """Pooled HTTP client for an external OpenAI/TEI-compatible /v1/embeddings service."""

    kind: str = "http"

    def __init__(
        self,
        endpoint_url: str = "http://127.0.0.1:8081/v1/embeddings",
        *,
        model_name: str = "all-MiniLM-L6-v2",
        api_key: str | None = None,
        timeout_s: float = 5.0,
        max_length: int | None = 256,
    ) -> None:
        import httpx

        self.endpoint_url = str(endpoint_url).rstrip("/")
        self.model_name = model_name
        self.timeout_s = max(0.1, float(timeout_s))
        self.max_length = int(max_length) if max_length is not None else None
        self.version_tag: str | None = None
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        self._client = httpx.Client(
            timeout=self.timeout_s,
            headers=headers,
            limits=httpx.Limits(max_connections=64, max_keepalive_connections=32),
        )

    @property
    def name(self) -> str:
        return f"http:{self.model_name}"

    @property
    def version(self) -> str:
        if self.version_tag:
            return self.version_tag
        return f"http:{self.model_name}:len={self.max_length or 'default'}"

    def embed_batch(self, texts: Sequence[str]) -> list[np.ndarray]:
        items = list(texts)
        if not items:
            return []
        resp = self._client.post(
            self.endpoint_url,
            json={"model": self.model_name, "input": items},
        )
        resp.raise_for_status()
        payload = resp.json()
        data = sorted(payload.get("data", []), key=lambda d: int(d.get("index", 0)))
        out: list[np.ndarray] = []
        for item in data:
            vec = np.asarray(item["embedding"], dtype=float)
            n = float(np.linalg.norm(vec))
            out.append(vec / n if n else vec)
        return out

    def embed(self, text: str) -> np.ndarray:
        return self.embed_batch([text])[0]

    def close(self) -> None:
        self._client.close()


def _normalize_embedder_kind(raw: str | None) -> str:
    val = str(raw or "").strip().lower().replace("_", "-")
    if val in ("sentence-transformer", "sentence-transformers", "st", "dense"):
        return "sentence-transformer"
    if val in ("onnx-int8", "onnx-quant", "onnx-quantized", "onnx-uint8", "onnx-qint8"):
        return "onnx-int8"
    if val in ("onnx", "onnx-minilm", "onnxruntime"):
        return "onnx"
    if val in ("http", "remote", "http-embeddings"):
        return "http"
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
    if isinstance(embedder, ONNXEmbedder):
        return "onnx-int8" if embedder.quantize else "onnx"
    if isinstance(embedder, HTTPEmbedder):
        return "http"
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

    if kind in ("onnx", "onnx-int8"):
        model_name = str(e_cfg.get("model_name") or "all-MiniLM-L6-v2")
        onnx_path = e_cfg.get("onnx_path")
        threads = e_cfg.get("intra_op_threads")
        quantize_val: bool | str | None = True if kind == "onnx-int8" else e_cfg.get("quantize")
        return ONNXEmbedder(
            model_name=model_name,
            onnx_path=onnx_path,
            max_length=max_length or 256,
            intra_op_threads=int(threads) if threads is not None else None,
            quantize=quantize_val,
        )

    if kind == "http":
        endpoint_url = str(e_cfg.get("endpoint_url") or "http://127.0.0.1:8081/v1/embeddings")
        model_name = str(e_cfg.get("model_name") or "all-MiniLM-L6-v2")
        api_key = str(e_cfg["api_key"]) if e_cfg.get("api_key") is not None else None
        timeout_s = float(e_cfg.get("timeout_s", 5.0))
        return HTTPEmbedder(
            endpoint_url=endpoint_url,
            model_name=model_name,
            api_key=api_key,
            timeout_s=timeout_s,
            max_length=max_length or 256,
        )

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
        if kind in ("sentence-transformer", "onnx", "onnx-int8", "http") and fb_kind and fb_kind != kind:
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
