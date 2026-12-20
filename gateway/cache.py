"""Semantic cache with a slot guard behind a pluggable CacheStore interface.

Plain semantic caching returns a stored answer when a new question is "similar enough".
The slot guard runs on top-k candidates inside a pre-filtered namespace (tenant, system
prompt hash, policy, params, embedder version) and blocks near-miss swaps.
"""

from __future__ import annotations

import concurrent.futures
import hashlib
import heapq
import json
import math
import os
import threading
import time
import uuid
from collections import OrderedDict
from collections.abc import Callable, Collection
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

import numpy as np

from .slots import (
    DEFAULT_SLOTS_PATH,
    SlotExtractor,
    Slots,
    canonicalize_tokens,
    extract_attribute_tags,
    extract_comparatives,
    extract_math_ops,
    extract_requested_units,
    extract_version_or_section_refs,
    resolve_slots_path,
    slots_from_json,
    slots_to_json,
    stage1_compatible,
)
from .state_store import InMemoryQuarantineStore, QuarantineStore

_DEFAULT_EXTRACTOR: SlotExtractor | None = None


def _get_default_extractor() -> SlotExtractor:
    global _DEFAULT_EXTRACTOR
    if _DEFAULT_EXTRACTOR is None:
        _DEFAULT_EXTRACTOR = SlotExtractor.from_yaml(DEFAULT_SLOTS_PATH)
    return _DEFAULT_EXTRACTOR


def slots(
    text: str,
    vocab: Collection[str] | None = None,
    extractor: SlotExtractor | None = None,
) -> Slots:
    return (extractor or _get_default_extractor()).extract(text, vocab)


def slots_compatible(
    a: Slots,
    b: Slots,
    *,
    text_a: str = "",
    text_b: str = "",
    extractor: SlotExtractor | None = None,
) -> bool:
    """Stage 1 hard checks: entities, normalised units, ordered pairs, OOV, negations, and optional text checks."""
    return stage1_compatible(a, b, text_a=text_a, text_b=text_b, extractor=extractor)


_LEXICAL_ANTONYM_PAIRS: tuple[tuple[str, str], ...] = (
    ("always", "never"),
    ("include", "exclude"),
    ("enable", "disable"),
    ("allow", "block"),
    ("upgrade", "downgrade"),
    ("increase", "decrease"),
    ("more", "less"),
    ("fewer", "more"),
    ("most", "least"),
    ("highest", "lowest"),
    ("largest", "smallest"),
    ("fastest", "slowest"),
    ("longest", "shortest"),
    ("cheapest", "expensive"),
    ("before", "after"),
    ("under", "over"),
    ("above", "below"),
    ("even", "odd"),
    ("positive", "negative"),
    ("born", "die"),
    ("capital", "currency"),
    ("area", "perimeter"),
    ("gcd", "lcm"),
    ("new", "used"),
)


@dataclass(frozen=True)
class GreyZoneResult:
    verified: bool
    reason: str
    latency_ms: float
    timed_out: bool = False
    used_model: str = "lexical"


class GreyZoneVerifier:
    """Optional, lazy-loaded Stage 2 verifier for borderline candidates in [threshold, threshold + delta).

    Uses a configured CrossEncoder/NLI model if installed and enabled, falling back cleanly
    to a fast lexical-overlap contradiction check, always enforcing a strict latency budget.
    """

    def __init__(
        self,
        kind: str = "lexical",
        model_name: str | None = None,
        budget_ms: float = 25.0,
        min_overlap: float = 0.35,
        nli_threshold: float = 0.50,
        extractor: SlotExtractor | None = None,
        custom_fn: Callable[[str, str], bool] | None = None,
    ) -> None:
        self.kind = (kind or "lexical").strip().lower()
        self.model_name = model_name
        self.budget_ms = max(0.1, float(budget_ms))
        self.min_overlap = float(min_overlap)
        self.nli_threshold = float(nli_threshold)
        self.extractor = extractor
        self.custom_fn = custom_fn
        self._model: Any = None
        self._model_failed: bool = False

    _MODEL_CACHE: dict[str, Any] = {}

    def _get_extractor(self) -> SlotExtractor:
        return self.extractor or _get_default_extractor()

    def _lazy_model(self) -> Any:
        if self._model is not None or self._model_failed:
            return self._model
        if self.kind not in ("nli", "cross-encoder") or not self.model_name:
            return None
        if self.model_name in self._MODEL_CACHE:
            self._model = self._MODEL_CACHE[self.model_name]
            return self._model
        try:
            from sentence_transformers import CrossEncoder

            try:
                self._model = CrossEncoder(self.model_name, local_files_only=True)
            except Exception:
                self._model = CrossEncoder(self.model_name)
            self._MODEL_CACHE[self.model_name] = self._model
        except Exception:
            self._model_failed = True
            self._model = None
        return self._model

    def verify_lexical(self, query_text: str, cand_text: str) -> tuple[bool, str]:
        ext = self._get_extractor()
        if extract_comparatives(query_text) != extract_comparatives(cand_text):
            return False, "comparative_contradiction"
        if extract_math_ops(query_text) != extract_math_ops(cand_text):
            return False, "operator_contradiction"
        if extract_requested_units(query_text) != extract_requested_units(cand_text):
            return False, "unit_contradiction"
        if extract_version_or_section_refs(query_text) != extract_version_or_section_refs(cand_text):
            return False, "version_ref_contradiction"
        if extract_attribute_tags(query_text) != extract_attribute_tags(cand_text):
            return False, "attribute_contradiction"

        ta = set(canonicalize_tokens(query_text, synonyms=ext.synonyms, filler_words=ext.filler_words))
        tb = set(canonicalize_tokens(cand_text, synonyms=ext.synonyms, filler_words=ext.filler_words))
        if not ta or not tb:
            return ta == tb, "empty_tokens"

        for w1, w2 in _LEXICAL_ANTONYM_PAIRS:
            if (w1 in ta and w2 in tb) or (w2 in ta and w1 in tb):
                if not (w1 in ta and w1 in tb) and not (w2 in ta and w2 in tb):
                    return False, f"antonym:{w1}/{w2}"

        inter = len(ta & tb)
        overlap = inter / max(1, min(len(ta), len(tb)))
        if overlap < self.min_overlap:
            return False, "low_lexical_overlap"
        return True, "lexical_pass"

    def _run_model(self, query_text: str, cand_text: str) -> tuple[bool, str]:
        model = self._lazy_model()
        if model is None:
            ok, why = self.verify_lexical(query_text, cand_text)
            return ok, why
        scores = model.predict([(query_text, cand_text), (cand_text, query_text)])
        arr = np.asarray(scores, dtype=float)
        # Support 3-class NLI logits [contradiction, entailment, neutral] or scalar logit
        if arr.ndim == 2 and arr.shape[1] >= 3:
            exps = np.exp(arr - np.max(arr, axis=1, keepdims=True))
            probs = exps / np.sum(exps, axis=1, keepdims=True)
            contradiction = float(np.max(probs[:, 0]))
            entail = float(np.min(probs[:, 1]))
            if contradiction > 0.35 or entail < self.nli_threshold:
                return False, "nli_contradiction"
            return True, "nli_entail"
        mean_score = float(np.mean(arr))
        ok_lex, why_lex = self.verify_lexical(query_text, cand_text)
        if not ok_lex:
            return False, why_lex
        return mean_score >= self.nli_threshold, "cross_encoder_pass" if mean_score >= self.nli_threshold else "low_ce"

    def verify(self, query_text: str, cand_text: str) -> GreyZoneResult:
        t0 = time.perf_counter()
        if self.custom_fn is not None or self.kind in ("nli", "cross-encoder"):
            target_fn: Callable[[], tuple[bool, str]] = (
                (lambda: (bool(self.custom_fn(query_text, cand_text)), "custom"))
                if self.custom_fn is not None
                else (lambda: self._run_model(query_text, cand_text))
            )
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
                fut = pool.submit(target_fn)
                try:
                    ok, why = fut.result(timeout=self.budget_ms / 1000.0)
                except concurrent.futures.TimeoutError:
                    dt = (time.perf_counter() - t0) * 1000.0
                    return GreyZoneResult(
                        verified=False,
                        reason="verifier_timeout",
                        latency_ms=dt,
                        timed_out=True,
                        used_model=self.kind,
                    )
            dt = (time.perf_counter() - t0) * 1000.0
            if dt > self.budget_ms:
                return GreyZoneResult(
                    verified=False,
                    reason="verifier_timeout",
                    latency_ms=dt,
                    timed_out=True,
                    used_model=self.kind,
                )
            return GreyZoneResult(verified=ok, reason=why, latency_ms=dt, timed_out=False, used_model=self.kind)

        ok, why = self.verify_lexical(query_text, cand_text)
        dt = (time.perf_counter() - t0) * 1000.0
        if dt > self.budget_ms:
            return GreyZoneResult(
                verified=False,
                reason="verifier_timeout",
                latency_ms=dt,
                timed_out=True,
                used_model="lexical",
            )
        return GreyZoneResult(verified=ok, reason=why, latency_ms=dt, timed_out=False, used_model="lexical")


def build_namespace(
    tenant_id: str = "default",
    system_prompt: str = "",
    model_policy: str = "router:auto",
    params: dict[str, Any] | None = None,
    embedder_version: str = "tfidf:v1",
    embedder_name: str = "",
) -> str:
    """Deterministic hex namespace covering tenant, system prompt hash, policy, params, and embedder identity."""
    sys_hash = hashlib.sha256(system_prompt.encode("utf-8")).hexdigest()[:16] if system_prompt else ""
    payload = {
        "tenant_id": tenant_id,
        "system_prompt_hash": sys_hash,
        "model_policy": model_policy,
        "params": params or {},
        "embedder_name": embedder_name,
        "embedder_version": embedder_version,
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode("utf-8")).hexdigest()[:32]


@dataclass(frozen=True)
class CacheCandidate:
    key_id: str
    text: str
    value: dict[str, Any]
    slots: Slots
    similarity: float
    namespace: str
    embedder_name: str = ""
    embedder_version: str = ""


@runtime_checkable
class CacheStore(Protocol):
    def search(self, text: str, vec: np.ndarray, namespace: str, top_k: int) -> list[CacheCandidate]: ...

    def put(
        self,
        text: str,
        vec: np.ndarray,
        value: dict[str, Any],
        slots_val: Slots,
        namespace: str,
    ) -> str | None: ...

    def delete(self, key_id: str) -> bool: ...

    def delete_namespace(self, namespace: str) -> int: ...

    def touch(self, key_id: str) -> None: ...

    def clear(self) -> None: ...

    def size(self) -> int: ...

    def keys(self) -> list[str]: ...


@dataclass
class _MemEntry:
    key_id: str
    text: str
    vec: np.ndarray
    value: dict[str, Any]
    slots: Slots
    namespace: str
    expires_at: float | None
    embedder_name: str = ""
    embedder_version: str = ""


class InMemoryCacheStore:
    """Thread-unsafe (caller-synchronized) in-memory CacheStore with namespace pre-filter, TTL, and O(1) LRU."""

    def __init__(
        self,
        ttl_s: float | None = None,
        max_entries: int | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.ttl_s = ttl_s
        self.max_entries = max_entries
        self._clock = clock
        self._entries: OrderedDict[str, _MemEntry] = OrderedDict()
        self._ns_keys: dict[str, list[str]] = {}
        self._ns_pos: dict[str, dict[str, int]] = {}
        self._ns_matrix: dict[str, np.ndarray | None] = {}
        self._ns_meta: dict[str, tuple[str, str, int] | None] = {}
        self._expiry_heap: list[tuple[float, str]] = []

    def _evict_key(self, key_id: str) -> None:
        entry = self._entries.pop(key_id, None)
        if entry is None:
            return
        ns_list = self._ns_keys.get(entry.namespace)
        ns_pos = self._ns_pos.get(entry.namespace)
        if ns_list is not None and ns_pos is not None:
            idx = ns_pos.pop(key_id, None)
            if idx is not None:
                last_idx = len(ns_list) - 1
                if idx != last_idx:
                    last_key = ns_list[last_idx]
                    ns_list[idx] = last_key
                    ns_pos[last_key] = idx
                ns_list.pop()
            if not ns_list:
                self._ns_keys.pop(entry.namespace, None)
                self._ns_pos.pop(entry.namespace, None)
                self._ns_matrix.pop(entry.namespace, None)
                self._ns_meta.pop(entry.namespace, None)
            else:
                self._ns_matrix[entry.namespace] = None
                self._ns_meta.pop(entry.namespace, None)

    def _purge_expired(self, namespace: str | None = None) -> None:
        if self.ttl_s is None and not self._expiry_heap:
            return
        now = self._clock()
        while self._expiry_heap and self._expiry_heap[0][0] <= now:
            exp_at, key_id = heapq.heappop(self._expiry_heap)
            entry = self._entries.get(key_id)
            if entry is not None and entry.expires_at is not None and now >= entry.expires_at:
                self._evict_key(key_id)

    def _get_ns_matrix(self, namespace: str, keys: list[str]) -> np.ndarray | None:
        mat = self._ns_matrix.get(namespace)
        if mat is not None:
            return mat
        if not keys:
            return None
        first_vec = self._entries[keys[0]].vec
        if first_vec.size == 0:
            return None
        mat = np.vstack([self._entries[k].vec for k in keys])
        self._ns_matrix[namespace] = mat
        return mat

    def search(
        self,
        text: str,
        vec: np.ndarray,
        namespace: str,
        top_k: int,
        *,
        embedder_name: str = "",
        embedder_version: str = "",
    ) -> list[CacheCandidate]:
        self._purge_expired(namespace)
        ns_list = self._ns_keys.get(namespace)
        if not ns_list or top_k <= 0:
            return []

        want_meta = (embedder_name, embedder_version, int(vec.size))
        ns_meta = self._ns_meta.get(namespace)
        if ns_meta is None and len(ns_list) > 0:
            first = self._entries[ns_list[0]]
            first_sig = (first.embedder_name, first.embedder_version, int(first.vec.size))
            homogeneous = all(
                (self._entries[k].embedder_name, self._entries[k].embedder_version, int(self._entries[k].vec.size))
                == first_sig
                for k in ns_list
            )
            if homogeneous:
                ns_meta = first_sig
                self._ns_meta[namespace] = ns_meta

        if ns_meta == want_meta:
            active_keys = ns_list
            mat = self._get_ns_matrix(namespace, active_keys)
        else:
            active_keys = [
                k
                for k in ns_list
                if self._entries[k].embedder_name == embedder_name
                and self._entries[k].embedder_version == embedder_version
                and (vec.size == 0 or self._entries[k].vec.size == vec.size)
            ]
            if not active_keys:
                return []
            if vec.size > 0 and self._entries[active_keys[0]].vec.size > 0:
                mat = np.vstack([self._entries[k].vec for k in active_keys])
            else:
                mat = None

        if mat is None or vec.size == 0:
            sims = np.array([1.0 if self._entries[k].text == text else 0.0 for k in active_keys], dtype=float)
        else:
            sims = mat @ vec

        n = len(active_keys)
        k = min(top_k, n)
        if k == n:
            top_idx = np.argsort(-sims)
        else:
            part = np.argpartition(-sims, k - 1)[:k]
            top_idx = part[np.argsort(-sims[part])]

        out: list[CacheCandidate] = []
        for idx in top_idx:
            entry = self._entries[active_keys[int(idx)]]
            out.append(
                CacheCandidate(
                    key_id=entry.key_id,
                    text=entry.text,
                    value=entry.value,
                    slots=entry.slots,
                    similarity=float(sims[int(idx)]),
                    namespace=entry.namespace,
                    embedder_name=entry.embedder_name,
                    embedder_version=entry.embedder_version,
                )
            )
        return out

    def put(
        self,
        text: str,
        vec: np.ndarray,
        value: dict[str, Any],
        slots_val: Slots,
        namespace: str,
        *,
        embedder_name: str = "",
        embedder_version: str = "",
    ) -> str | None:
        if self.max_entries is not None and self.max_entries <= 0:
            return None
        self._purge_expired()
        while self.max_entries is not None and len(self._entries) >= self.max_entries:
            oldest_key = next(iter(self._entries))
            self._evict_key(oldest_key)

        key_id = uuid.uuid4().hex
        now = self._clock()
        expires_at = (now + self.ttl_s) if self.ttl_s is not None else None
        entry = _MemEntry(
            key_id=key_id,
            text=text,
            vec=vec,
            value=value,
            slots=slots_val,
            namespace=namespace,
            expires_at=expires_at,
            embedder_name=embedder_name,
            embedder_version=embedder_version,
        )
        self._entries[key_id] = entry
        if expires_at is not None:
            heapq.heappush(self._expiry_heap, (expires_at, key_id))
        ns_list = self._ns_keys.setdefault(namespace, [])
        ns_pos = self._ns_pos.setdefault(namespace, {})
        ns_pos[key_id] = len(ns_list)
        ns_list.append(key_id)
        new_sig = (embedder_name, embedder_version, int(vec.size))
        existing_mat = self._ns_matrix.get(namespace)
        existing_meta = self._ns_meta.get(namespace)
        if existing_mat is not None and existing_meta == new_sig and vec.size > 0 and existing_mat.shape[1] == vec.size:
            self._ns_matrix[namespace] = np.vstack([existing_mat, vec])
        else:
            self._ns_matrix[namespace] = None
            self._ns_meta[namespace] = (
                new_sig if len(ns_list) == 1 else (existing_meta if existing_meta == new_sig else None)
            )
        return key_id

    def delete(self, key_id: str) -> bool:
        if key_id not in self._entries:
            return False
        self._evict_key(key_id)
        return True

    def delete_namespace(self, namespace: str) -> int:
        keys = list(self._ns_keys.get(namespace, ()))
        for k in keys:
            self._evict_key(k)
        return len(keys)

    def touch(self, key_id: str) -> None:
        if key_id in self._entries:
            self._entries.move_to_end(key_id)

    def clear(self) -> None:
        self._entries.clear()
        self._ns_keys.clear()
        self._ns_pos.clear()
        self._ns_matrix.clear()
        self._ns_meta.clear()
        self._expiry_heap.clear()

    def size(self) -> int:
        self._purge_expired()
        return len(self._entries)

    def keys(self) -> list[str]:
        return [e.text for e in self._entries.values()]


class HNSWCacheStore:
    """In-memory ANN CacheStore backed by hnswlib (optional '[ann]' extra) with LRU/TTL eviction."""

    def __init__(
        self,
        ttl_s: float | None = None,
        max_entries: int | None = None,
        clock: Callable[[], float] = time.monotonic,
        *,
        ef_construction: int = 128,
        m: int = 16,
        ef_search: int = 256,
        initial_capacity: int = 1024,
    ) -> None:
        try:
            import hnswlib  # noqa: F401
        except ImportError as exc:
            raise ImportError("HNSWCacheStore requires optional extra 'ann': pip install -e '.[ann]'") from exc

        self.ttl_s = ttl_s
        self.max_entries = max_entries
        self._clock = clock
        self.ef_construction = max(16, int(ef_construction))
        self.m = max(4, int(m))
        self.ef_search = max(16, int(ef_search))
        self.initial_capacity = max(64, int(initial_capacity))
        self._lock = threading.RLock()
        self._entries: OrderedDict[str, _MemEntry] = OrderedDict()
        self._entry_meta: dict[str, tuple[tuple[str, str, str, int], int]] = {}
        self._buckets: dict[tuple[str, str, str, int], dict[str, Any]] = {}
        self._exact_buckets: dict[tuple[str, str, str], list[str]] = {}
        self._expiry_heap: list[tuple[float, str]] = []

    def _new_bucket(self, dim: int) -> dict[str, Any]:
        import hnswlib

        cap = max(self.initial_capacity, 64)
        idx = hnswlib.Index(space="cosine", dim=dim)
        idx.init_index(max_elements=cap, ef_construction=self.ef_construction, M=self.m, allow_replace_deleted=True)
        idx.set_ef(self.ef_search)
        return {"index": idx, "next_label": 0, "id_to_key": {}, "tombstones": 0}

    def _evict_key(self, key_id: str) -> None:
        entry = self._entries.pop(key_id, None)
        if entry is None:
            return
        meta = self._entry_meta.pop(key_id, None)
        if meta is not None:
            bkey, label = meta
            bucket = self._buckets.get(bkey)
            if bucket is not None and label in bucket["id_to_key"]:
                del bucket["id_to_key"][label]
                bucket["tombstones"] += 1
                try:
                    bucket["index"].mark_deleted(label)
                except Exception:
                    pass
                if not bucket["id_to_key"]:
                    self._buckets.pop(bkey, None)
        else:
            ebkey = (entry.namespace, entry.embedder_name, entry.embedder_version)
            klist = self._exact_buckets.get(ebkey)
            if klist and key_id in klist:
                klist.remove(key_id)
                if not klist:
                    self._exact_buckets.pop(ebkey, None)

    def _purge_expired(self) -> None:
        if not self._expiry_heap:
            return
        now = self._clock()
        while self._expiry_heap and self._expiry_heap[0][0] <= now:
            exp_ts, k = heapq.heappop(self._expiry_heap)
            entry = self._entries.get(k)
            if entry is not None and entry.expires_at is not None and entry.expires_at <= exp_ts + 1e-9:
                self._evict_key(k)

    def search(
        self,
        text: str,
        vec: np.ndarray,
        namespace: str = "default",
        top_k: int = 5,
        *,
        embedder_name: str = "",
        embedder_version: str = "",
    ) -> list[CacheCandidate]:
        with self._lock:
            self._purge_expired()
            if top_k <= 0 or not self._entries:
                return []
            if vec.size == 0:
                ebkey = (namespace, embedder_name, embedder_version)
                out_exact: list[CacheCandidate] = []
                for k in self._exact_buckets.get(ebkey, []):
                    entry = self._entries.get(k)
                    if entry is not None and entry.text == text:
                        out_exact.append(
                            CacheCandidate(
                                key_id=entry.key_id,
                                text=entry.text,
                                value=entry.value,
                                slots=entry.slots,
                                similarity=1.0,
                                namespace=entry.namespace,
                                embedder_name=entry.embedder_name,
                                embedder_version=entry.embedder_version,
                            )
                        )
                        if len(out_exact) >= top_k:
                            break
                return out_exact

            bkey = (namespace, embedder_name, embedder_version, int(vec.size))
            bucket = self._buckets.get(bkey)
            if bucket is None or not bucket["id_to_key"]:
                return []
            active_n = len(bucket["id_to_key"])
            req_k = min(active_n, max(top_k, min(active_n, top_k * 3)))
            idx = bucket["index"]
            idx.set_ef(max(self.ef_search, req_k))
            q = np.asarray(vec, dtype=np.float32).reshape(1, -1)
            labels, dists = idx.knn_query(q, k=req_k)

            cands: list[CacheCandidate] = []
            for raw_lbl, raw_dist in zip(labels[0], dists[0]):
                key_id = bucket["id_to_key"].get(int(raw_lbl))
                if key_id is None:
                    continue
                entry = self._entries.get(key_id)
                if entry is None:
                    continue
                sim = max(-1.0, min(1.0, 1.0 - float(raw_dist)))
                cands.append(
                    CacheCandidate(
                        key_id=entry.key_id,
                        text=entry.text,
                        value=entry.value,
                        slots=entry.slots,
                        similarity=sim,
                        namespace=entry.namespace,
                        embedder_name=entry.embedder_name,
                        embedder_version=entry.embedder_version,
                    )
                )
            cands.sort(key=lambda c: c.similarity, reverse=True)
            return cands[:top_k]

    def put(
        self,
        text: str,
        vec: np.ndarray,
        value: dict[str, Any],
        slots_val: Slots,
        namespace: str = "default",
        *,
        embedder_name: str = "",
        embedder_version: str = "",
    ) -> str:
        with self._lock:
            self._purge_expired()
            key_id = f"{namespace}:{embedder_name}:{embedder_version}:{text}"
            if key_id in self._entries:
                self._evict_key(key_id)
            while self.max_entries is not None and len(self._entries) >= self.max_entries:
                oldest_key, _ = self._entries.popitem(last=False)
                meta = self._entry_meta.pop(oldest_key, None)
                if meta is not None:
                    obkey, olabel = meta
                    obucket = self._buckets.get(obkey)
                    if obucket is not None and olabel in obucket["id_to_key"]:
                        del obucket["id_to_key"][olabel]
                        obucket["tombstones"] += 1
                        try:
                            obucket["index"].mark_deleted(olabel)
                        except Exception:
                            pass
                        if not obucket["id_to_key"]:
                            self._buckets.pop(obkey, None)

            now = self._clock()
            exp = (now + self.ttl_s) if self.ttl_s is not None else None
            vec32 = np.asarray(vec, dtype=np.float32)
            entry = _MemEntry(
                key_id=key_id,
                text=text,
                vec=vec32,
                value=value,
                slots=slots_val,
                namespace=namespace,
                expires_at=exp,
                embedder_name=embedder_name,
                embedder_version=embedder_version,
            )
            self._entries[key_id] = entry
            if exp is not None:
                heapq.heappush(self._expiry_heap, (exp, key_id))

            if vec32.size > 0:
                bkey = (namespace, embedder_name, embedder_version, int(vec32.size))
                bucket = self._buckets.get(bkey)
                if bucket is None:
                    bucket = self._new_bucket(int(vec32.size))
                    self._buckets[bkey] = bucket
                idx = bucket["index"]
                active_n = len(bucket["id_to_key"])
                if active_n + bucket["tombstones"] >= idx.get_max_elements():
                    idx.resize_index(max(idx.get_max_elements() * 2, active_n + 64))
                label = bucket["next_label"]
                bucket["next_label"] += 1
                idx.add_items(vec32.reshape(1, -1), np.asarray([label], dtype=np.int64))
                bucket["id_to_key"][label] = key_id
                self._entry_meta[key_id] = (bkey, label)
            else:
                ebkey = (namespace, embedder_name, embedder_version)
                self._exact_buckets.setdefault(ebkey, []).append(key_id)
            return key_id

    def delete(self, key_id: str) -> bool:
        with self._lock:
            if key_id not in self._entries:
                return False
            self._evict_key(key_id)
            return True

    def delete_namespace(self, namespace: str) -> int:
        with self._lock:
            victims = [k for k, e in self._entries.items() if e.namespace == namespace]
            for k in victims:
                self._evict_key(k)
            return len(victims)

    def touch(self, key_id: str) -> None:
        with self._lock:
            if key_id in self._entries:
                self._entries.move_to_end(key_id)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()
            self._entry_meta.clear()
            self._buckets.clear()
            self._exact_buckets.clear()
            self._expiry_heap.clear()

    def size(self) -> int:
        with self._lock:
            self._purge_expired()
            return len(self._entries)

    def keys(self) -> list[str]:
        with self._lock:
            return [e.text for e in self._entries.values()]


class RedisCacheStore:
    """Redis Stack (RediSearch HNSW + TAG namespace pre-filter) CacheStore with TTL & LRU eviction.

    Chosen over FAISS + SQLite because:
    1. Network-shared state across multiple API workers/replicas without SQLite write-lock contention.
    2. Native per-key TTL expiration (`PEXPIRE`) without rebuilding FAISS indexes on deletes/evictions.
    3. Pre-filtered hybrid KNN (`(@namespace:{...})=>[KNN ...]`) prevents cross-tenant bleed or empty post-filters.
    4. Built-in RDB/AOF persistence survives process restarts.
    """

    def __init__(
        self,
        redis_url: str | None = None,
        client: Any = None,
        index_name: str = "llm_gw_cache_idx",
        prefix: str = "llm_gw:cache:",
        lru_key: str = "llm_gw:cache_lru",
        ttl_s: float | None = None,
        max_entries: int | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if client is not None:
            self._client = client
        else:
            try:
                import redis
            except ImportError as exc:
                raise ImportError("RedisCacheStore requires optional extra 'redis': pip install -e '.[redis]'") from exc
            url = redis_url or os.environ.get("REDIS_URL", "redis://localhost:6379/0")
            self._client = redis.Redis.from_url(url)
        self.index_name = index_name
        self.prefix = prefix
        self.lru_key = lru_key
        self.ttl_s = ttl_s
        self.max_entries = max_entries
        self._clock = clock
        self._index_dim: int | None = None

    def _ensure_index(self, dim: int) -> None:
        if self._index_dim is not None:
            return
        use_dim = max(1, dim)
        try:
            self._client.execute_command(
                "FT.CREATE",
                self.index_name,
                "ON",
                "HASH",
                "PREFIX",
                "1",
                self.prefix,
                "SCHEMA",
                "namespace",
                "TAG",
                "vec",
                "VECTOR",
                "HNSW",
                "6",
                "TYPE",
                "FLOAT32",
                "DIM",
                str(use_dim),
                "DISTANCE_METRIC",
                "COSINE",
            )
        except Exception as exc:
            if "Index already exists" not in str(exc):
                raise
        self._index_dim = use_dim

    @staticmethod
    def _decode(val: Any) -> str:
        return val.decode("utf-8") if isinstance(val, bytes) else str(val)

    def _dict_get(self, mapping: dict[Any, Any], key: str, default: Any = None) -> Any:
        bkey = key.encode("utf-8")
        if key in mapping:
            return mapping[key]
        if bkey in mapping:
            return mapping[bkey]
        return default

    def _iter_ft_search_rows(self, raw: Any) -> list[tuple[str, dict[str, str]]]:
        """Normalize RESP2 list and redis-py 7/8 RESP3 dict replies from FT.SEARCH."""
        if not raw:
            return []
        rows: list[tuple[str, dict[str, str]]] = []
        if isinstance(raw, dict):
            docs = self._dict_get(raw, "results") or []
            for doc in docs:
                if not isinstance(doc, dict):
                    continue
                key_id = self._decode(self._dict_get(doc, "id", ""))
                raw_attrs = self._dict_get(doc, "extra_attributes")
                if raw_attrs is None:
                    raw_attrs = self._dict_get(doc, "fields") or {}
                fields: dict[str, str] = {}
                if isinstance(raw_attrs, dict):
                    fields = {self._decode(k): self._decode(v) for k, v in raw_attrs.items()}
                elif isinstance(raw_attrs, (list, tuple)):
                    for j in range(0, len(raw_attrs) - 1, 2):
                        fields[self._decode(raw_attrs[j])] = self._decode(raw_attrs[j + 1])
                rows.append((key_id, fields))
            return rows

        if isinstance(raw, (list, tuple)) and len(raw) >= 2:
            # RediSearch RESP2 reply: [total_count, key1, [f1, v1, ...], key2, [...], ...]
            for idx in range(1, len(raw) - 1, 2):
                key_id = self._decode(raw[idx])
                fields_list = raw[idx + 1]
                fields = {
                    self._decode(fields_list[j]): self._decode(fields_list[j + 1])
                    for j in range(0, len(fields_list) - 1, 2)
                }
                rows.append((key_id, fields))
        return rows

    def _dict_get(self, mapping: dict[Any, Any], key: str, default: Any = None) -> Any:
        bkey = key.encode("utf-8")
        if key in mapping:
            return mapping[key]
        if bkey in mapping:
            return mapping[bkey]
        return default

    def _iter_ft_search_rows(self, raw: Any) -> list[tuple[str, dict[str, str]]]:
        """Normalize RESP2 list and redis-py 7/8 RESP3 dict replies from FT.SEARCH."""
        if not raw:
            return []
        rows: list[tuple[str, dict[str, str]]] = []
        if isinstance(raw, dict):
            docs = self._dict_get(raw, "results") or []
            for doc in docs:
                if not isinstance(doc, dict):
                    continue
                key_id = self._decode(self._dict_get(doc, "id", ""))
                raw_attrs = self._dict_get(doc, "extra_attributes")
                if raw_attrs is None:
                    raw_attrs = self._dict_get(doc, "fields") or {}
                fields: dict[str, str] = {}
                if isinstance(raw_attrs, dict):
                    fields = {self._decode(k): self._decode(v) for k, v in raw_attrs.items()}
                elif isinstance(raw_attrs, (list, tuple)):
                    for j in range(0, len(raw_attrs) - 1, 2):
                        fields[self._decode(raw_attrs[j])] = self._decode(raw_attrs[j + 1])
                rows.append((key_id, fields))
            return rows

        if isinstance(raw, (list, tuple)) and len(raw) >= 2:
            # RediSearch RESP2 reply: [total_count, key1, [f1, v1, ...], key2, [...], ...]
            for idx in range(1, len(raw) - 1, 2):
                key_id = self._decode(raw[idx])
                fields_list = raw[idx + 1]
                fields = {
                    self._decode(fields_list[j]): self._decode(fields_list[j + 1])
                    for j in range(0, len(fields_list) - 1, 2)
                }
                rows.append((key_id, fields))
        return rows

    def search(
        self,
        text: str,
        vec: np.ndarray,
        namespace: str,
        top_k: int,
        *,
        embedder_name: str = "",
        embedder_version: str = "",
    ) -> list[CacheCandidate]:
        if top_k <= 0 or vec.size == 0 or not np.any(vec):
            return []
        self._ensure_index(int(vec.size))
        blob = vec.astype(np.float32).tobytes()
        query = f"(@namespace:{{{namespace}}})=>[KNN {top_k} @vec $BLOB AS score]"
        raw = self._client.execute_command(
            "FT.SEARCH",
            self.index_name,
            query,
            "PARAMS",
            "2",
            "BLOB",
            blob,
            "SORTBY",
            "score",
            "ASC",
            "RETURN",
            "6",
            "text",
            "value",
            "slots",
            "embedder_name",
            "embedder_version",
            "score",
            "DIALECT",
            "2",
        )
        rows = self._iter_ft_search_rows(raw)
        if not rows:
            return []
        out: list[CacheCandidate] = []
        for key_id, fields in rows:
            cand_emb_name = fields.get("embedder_name", "")
            cand_emb_ver = fields.get("embedder_version", "")
            if (embedder_name or embedder_version) and (
                cand_emb_name != embedder_name or cand_emb_ver != embedder_version
            ):
                continue
            raw_score = float(fields.get("score", "1.0"))
            sim = 0.0 if math.isnan(raw_score) else (1.0 - raw_score)
            cand_text = fields.get("text", "")
            if vec.size == 0:
                sim = 1.0 if cand_text == text else 0.0
            out.append(
                CacheCandidate(
                    key_id=key_id,
                    text=cand_text,
                    value=json.loads(fields["value"]),
                    slots=slots_from_json(fields["slots"]),
                    similarity=sim,
                    namespace=namespace,
                    embedder_name=cand_emb_name,
                    embedder_version=cand_emb_ver,
                )
            )
        return out

    def _ns_set_key(self, namespace: str) -> str:
        return f"{self.prefix.rstrip(':')}_ns:{namespace}"

    def put(
        self,
        text: str,
        vec: np.ndarray,
        value: dict[str, Any],
        slots_val: Slots,
        namespace: str,
        *,
        embedder_name: str = "",
        embedder_version: str = "",
    ) -> str | None:
        if self.max_entries is not None and self.max_entries <= 0:
            return None
        self._ensure_index(int(vec.size))
        key_id = f"{self.prefix}{uuid.uuid4().hex}"
        now = self._clock()
        blob = vec.astype(np.float32).tobytes() if vec.size > 0 else b""
        self._client.hset(
            key_id,
            mapping={
                "namespace": namespace,
                "text": text,
                "value": json.dumps(value),
                "slots": slots_to_json(slots_val),
                "embedder_name": embedder_name,
                "embedder_version": embedder_version,
                "vec": blob,
            },
        )
        if self.ttl_s is not None:
            self._client.pexpire(key_id, max(1, int(self.ttl_s * 1000)))
        self._client.zadd(self.lru_key, {key_id: now})
        sadd = getattr(self._client, "sadd", None)
        if callable(sadd):
            sadd(self._ns_set_key(namespace), key_id)
        if self.max_entries is not None:
            excess = int(self._client.zcard(self.lru_key)) - self.max_entries
            if excess > 0:
                evicted = self._client.zpopmin(self.lru_key, excess)
                evict_keys = [self._decode(item[0]) for item in evicted]
                if evict_keys:
                    self._client.delete(*evict_keys)
        return key_id

    def delete(self, key_id: str) -> bool:
        removed = int(self._client.delete(key_id))
        zrem = getattr(self._client, "zrem", None)
        if callable(zrem):
            zrem(self.lru_key, key_id)
        return removed > 0

    def delete_namespace(self, namespace: str) -> int:
        ns_key = self._ns_set_key(namespace)
        smembers = getattr(self._client, "smembers", None)
        if callable(smembers):
            members = [self._decode(k) for k in smembers(ns_key)]
            if not members:
                self._client.delete(ns_key)
                return 0
            deleted = int(self._client.delete(*members))
            zrem = getattr(self._client, "zrem", None)
            if callable(zrem):
                zrem(self.lru_key, *members)
            self._client.delete(ns_key)
            return deleted
        return 0

    def touch(self, key_id: str) -> None:
        self._client.zadd(self.lru_key, {key_id: self._clock()})

    def clear(self) -> None:
        n = int(self._client.zcard(self.lru_key))
        if n > 0:
            items = self._client.zpopmin(self.lru_key, n)
            keys = [self._decode(item[0]) for item in items]
            if keys:
                self._client.delete(*keys)

    def size(self) -> int:
        return int(self._client.zcard(self.lru_key))

    def keys(self) -> list[str]:
        return []

    def close(self) -> None:
        close_fn = getattr(self._client, "close", None)
        if callable(close_fn):
            close_fn()
        pool = getattr(self._client, "connection_pool", None)
        if pool is not None:
            disc = getattr(pool, "disconnect", None)
            if callable(disc):
                disc()


def build_cache_store_from_config(
    cfg: dict[str, Any],
    clock: Callable[[], float] = time.monotonic,
) -> CacheStore:
    c_cfg = cfg.get("cache", {})
    backend = (os.environ.get("GATEWAY_CACHE_BACKEND") or c_cfg.get("backend", "memory")).strip().lower()
    ttl_s = c_cfg.get("ttl_s")
    max_entries = c_cfg.get("max_entries")
    if backend == "redis":
        return RedisCacheStore(
            redis_url=os.environ.get("REDIS_URL", c_cfg.get("redis_url")),
            ttl_s=float(ttl_s) if ttl_s is not None else None,
            max_entries=int(max_entries) if max_entries is not None else None,
            clock=clock,
        )
    if backend == "hnsw":
        return HNSWCacheStore(
            ttl_s=float(ttl_s) if ttl_s is not None else None,
            max_entries=int(max_entries) if max_entries is not None else None,
            clock=clock,
            ef_construction=int(c_cfg.get("hnsw_ef_construction", 128)),
            m=int(c_cfg.get("hnsw_m", 16)),
            ef_search=int(c_cfg.get("hnsw_ef_search", 256)),
        )
    return InMemoryCacheStore(
        ttl_s=float(ttl_s) if ttl_s is not None else None,
        max_entries=int(max_entries) if max_entries is not None else None,
        clock=clock,
    )


class SemanticCache:
    def __init__(
        self,
        threshold: float = 0.8,
        guard: bool = True,
        vocab: Collection[str] | None = None,
        store: CacheStore | None = None,
        top_k: int = 5,
        slot_extractor: SlotExtractor | None = None,
        slots_path: str | Path | None = None,
        embedder_name: str = "",
        embedder_version: str = "",
        grey_zone_delta: float = 0.25,
        verifier_enabled: bool = True,
        verifier_kind: str = "lexical",
        verifier_model: str | None = None,
        verifier_budget_ms: float = 25.0,
        verifier_fn: Callable[[str, str], bool] | None = None,
        verifier: GreyZoneVerifier | None = None,
        quarantine_store: QuarantineStore | None = None,
        strict_domain_policy: bool = True,
    ) -> None:
        self.threshold, self.guard = threshold, guard
        self.vocab: set[str] | None = set(vocab) if vocab is not None else None
        self.store_backend: CacheStore = store or InMemoryCacheStore()
        self.top_k = max(1, top_k)
        self.embedder_name = str(embedder_name or "")
        self.embedder_version = str(embedder_version or "")
        self.grey_zone_delta = max(0.0, float(grey_zone_delta))
        self.verifier_enabled = bool(verifier_enabled)
        self.slot_extractor: SlotExtractor = (
            slot_extractor
            if slot_extractor is not None
            else (
                SlotExtractor.from_yaml(resolve_slots_path(slots_path))
                if slots_path is not None
                else _get_default_extractor()
            )
        )
        dom_pol = self.slot_extractor.config.cache_policy
        self.domain_warning: str | None = dom_pol.safety_warning or None if not dom_pol.production_validated else None
        if strict_domain_policy and dom_pol.min_threshold is not None and self.threshold < dom_pol.min_threshold:
            self.threshold = float(dom_pol.min_threshold)
        self.grey_zone_verifier: GreyZoneVerifier | None = (
            verifier
            if verifier is not None
            else (
                GreyZoneVerifier(
                    kind=verifier_kind,
                    model_name=verifier_model,
                    budget_ms=verifier_budget_ms,
                    extractor=self.slot_extractor,
                    custom_fn=verifier_fn,
                )
                if self.verifier_enabled
                else None
            )
        )
        self.errors: int = 0
        self.verifier_timeouts: int = 0
        self.last_guard_detail: str = ""
        self.quarantine_store: QuarantineStore = quarantine_store or InMemoryQuarantineStore()
        self._quarantined: set[str] = self.quarantine_store.list_quarantined()

    @property
    def keys(self) -> list[str]:
        return self.store_backend.keys()

    def _embedder_matches(self, cand: CacheCandidate) -> bool:
        if not self.embedder_name and not self.embedder_version:
            return not cand.embedder_name and not cand.embedder_version
        if not isinstance(self.store_backend, (InMemoryCacheStore, HNSWCacheStore, RedisCacheStore)) and (
            not cand.embedder_name and not cand.embedder_version
        ):
            # Custom external CacheStore mock implementations may omit embedder fields on CacheCandidate
            return True
        return cand.embedder_name == self.embedder_name and cand.embedder_version == self.embedder_version

    def _store_search(self, text: str, vec: np.ndarray, ns: str) -> list[CacheCandidate]:
        if isinstance(self.store_backend, (InMemoryCacheStore, HNSWCacheStore, RedisCacheStore)):
            return self.store_backend.search(
                text,
                vec,
                namespace=ns,
                top_k=self.top_k,
                embedder_name=self.embedder_name,
                embedder_version=self.embedder_version,
            )
        return self.store_backend.search(text, vec, namespace=ns, top_k=self.top_k)

    def _store_put(self, text: str, vec: np.ndarray, value: dict[str, Any], slots_val: Slots, ns: str) -> str | None:
        if isinstance(self.store_backend, (InMemoryCacheStore, HNSWCacheStore, RedisCacheStore)):
            return self.store_backend.put(
                text,
                vec,
                value,
                slots_val,
                namespace=ns,
                embedder_name=self.embedder_name,
                embedder_version=self.embedder_version,
            )
        return self.store_backend.put(text, vec, value, slots_val, namespace=ns)

    def lookup_entry(
        self,
        text: str,
        vec: np.ndarray,
        context_key: Any = None,
        namespace: str | None = None,
    ) -> tuple[dict[str, Any] | None, float, str, str | None]:
        """Returns (value, similarity, reason, key_id). value and key_id are None on miss/error."""
        ns = namespace if namespace is not None else (str(context_key) if context_key is not None else "default")
        try:
            candidates = self._store_search(text, vec, ns)
        except Exception:
            self.errors += 1
            return None, 0.0, "cache error", None

        compatible = [c for c in candidates if self._embedder_matches(c)]
        if not compatible:
            return None, 0.0, "empty", None
        active = [
            c
            for c in compatible
            if c.key_id not in self._quarantined and not self.quarantine_store.is_quarantined(c.key_id)
        ]
        if not active:
            return None, float(compatible[0].similarity), "quarantined", None
        if active[0].similarity < self.threshold:
            return None, float(active[0].similarity), "below threshold", None

        s = self.slot_extractor.extract(text, self.vocab)
        self.last_guard_detail = ""
        for cand in active:
            if cand.similarity < self.threshold:
                break
            if self.guard and not slots_compatible(
                s,
                cand.slots,
                text_a=text,
                text_b=cand.text,
                extractor=self.slot_extractor,
            ):
                self.last_guard_detail = "stage1:slot_mismatch"
                continue
            in_grey = (
                self.guard
                and self.verifier_enabled
                and self.grey_zone_verifier is not None
                and self.grey_zone_delta > 0.0
                and cand.similarity < (self.threshold + self.grey_zone_delta)
            )
            if in_grey:
                assert self.grey_zone_verifier is not None
                gres = self.grey_zone_verifier.verify(text, cand.text)
                if not gres.verified:
                    if gres.timed_out:
                        self.verifier_timeouts += 1
                    self.last_guard_detail = f"stage2:{gres.reason}"
                    continue
                self.last_guard_detail = f"stage2:{gres.reason}"
            try:
                self.store_backend.touch(cand.key_id)
            except Exception:
                self.errors += 1
            return cand.value, float(cand.similarity), "hit", cand.key_id
        return None, float(active[0].similarity), "blocked by slot guard", None

    def lookup(
        self,
        text: str,
        vec: np.ndarray,
        context_key: Any = None,
        namespace: str | None = None,
    ) -> tuple[dict[str, Any] | None, float, str]:
        """Returns (value, similarity, reason). value is None on a miss or backend error."""
        val, sim, reason, _ = self.lookup_entry(text, vec, context_key=context_key, namespace=namespace)
        return val, sim, reason

    def store(
        self,
        text: str,
        vec: np.ndarray,
        value: dict[str, Any],
        context_key: Any = None,
        namespace: str | None = None,
    ) -> str | None:
        ns = namespace if namespace is not None else (str(context_key) if context_key is not None else "default")
        try:
            return self._store_put(
                text,
                vec,
                value,
                self.slot_extractor.extract(text, self.vocab),
                ns,
            )
        except Exception:
            self.errors += 1
            return None

    def quarantine(self, entry_id: str, reason: str = "feedback", tenant_id: str = "default") -> bool:
        """Quarantine a cache entry so it is deleted and never served again across workers."""
        if not entry_id:
            return False
        self._quarantined.add(entry_id)
        self.quarantine_store.quarantine(entry_id, reason=reason, tenant_id=tenant_id)
        try:
            self.store_backend.delete(entry_id)
        except Exception:
            self.errors += 1
        return True

    def unquarantine(self, entry_id: str) -> bool:
        """Remove an entry from the quarantine list so future paraphrases can populate cleanly."""
        if not entry_id:
            return False
        self._quarantined.discard(entry_id)
        return bool(self.quarantine_store.unquarantine(entry_id))

    def purge_entry(self, entry_id: str) -> bool:
        """Remove a specific cache entry by id."""
        if not entry_id:
            return False
        try:
            return bool(self.store_backend.delete(entry_id))
        except Exception:
            self.errors += 1
            return False

    def purge_namespace(self, namespace: str) -> int:
        """Remove all cache entries belonging to namespace."""
        try:
            return int(self.store_backend.delete_namespace(namespace))
        except Exception:
            self.errors += 1
            return 0

    def clear(self) -> None:
        self._quarantined.clear()
        try:
            self.store_backend.clear()
        except Exception:
            self.errors += 1
