"""Benchmark SemanticCache lookup latency and recall@k across Exact (InMemoryCacheStore) vs HNSW (hnswlib).

Measures 1k, 10k, 100k, and 1M entries (dim=384) and rejects HNSW configurations with recall@5 < 0.99.
Saves results to eval/cache_ann_results.json.

Usage:
  .venv/bin/python eval/bench_cache.py
"""

from __future__ import annotations

import gc
import json
import platform
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from gateway.cache import HNSWCacheStore, InMemoryCacheStore, SemanticCache  # noqa: E402

OUT_PATH = ROOT / "eval" / "cache_ann_results.json"
RECALL_MIN_TARGET = 0.99


def _generate_clustered_corpus(n_entries: int, n_queries: int, dim: int) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(7)
    n_topics = max(20, n_entries // 20)
    centroids = rng.normal(size=(n_topics, dim)).astype(np.float32)
    centroids /= np.linalg.norm(centroids, axis=1, keepdims=True)
    topic_idx = np.arange(n_entries) % n_topics
    jitter = rng.normal(scale=0.35 / np.sqrt(dim), size=(n_entries, dim)).astype(np.float32)
    vecs = centroids[topic_idx] + jitter
    vecs /= np.linalg.norm(vecs, axis=1, keepdims=True)

    queries = np.empty((n_queries, dim), dtype=np.float32)
    for qi in range(n_queries):
        base = vecs[(qi * 97) % n_entries] + rng.normal(scale=0.30 / np.sqrt(dim), size=dim).astype(np.float32)
        queries[qi] = base / np.linalg.norm(base)
    return vecs, queries


def _bench_exact_store(
    vecs: np.ndarray,
    queries: np.ndarray,
    top_k: int,
) -> tuple[dict[str, float], list[set[str]], dict[str, float]]:
    n_entries = vecs.shape[0]
    n_queries = queries.shape[0]
    exact_store = InMemoryCacheStore(max_entries=n_entries)
    exact_cache = SemanticCache(threshold=0.80, guard=True, store=exact_store, top_k=top_k)
    slots_val = exact_cache.slot_extractor.extract("What is the price of Pro variant?")

    t_ins = time.perf_counter()
    for i in range(n_entries):
        exact_store.put(f"q-{i}", vecs[i], {"a": i}, slots_val, namespace="default")
    insert_s = time.perf_counter() - t_ins

    exact_cache.lookup("What is the price of Pro?", queries[0])
    times_ms: list[float] = []
    top_sets: list[set[str]] = []
    e2e_ms: list[float] = []
    for i in range(n_queries):
        t0 = time.perf_counter()
        cands = exact_store.search("What is the price of Pro?", queries[i], namespace="default", top_k=top_k)
        times_ms.append((time.perf_counter() - t0) * 1000.0)
        top_sets.append({c.text for c in cands})
        t1 = time.perf_counter()
        exact_cache.lookup("What is the price of Pro?", queries[i])
        e2e_ms.append((time.perf_counter() - t1) * 1000.0)

    arr = np.asarray(times_ms, dtype=float)
    del exact_store, exact_cache
    gc.collect()
    return (
        {
            "mean_ms": round(float(np.mean(arr)), 4),
            "p50_ms": round(float(np.percentile(arr, 50)), 4),
            "p95_ms": round(float(np.percentile(arr, 95)), 4),
            "insert_s": round(insert_s, 3),
            "lookup_p50_ms": round(float(np.percentile(e2e_ms, 50)), 4),
            "lookup_p95_ms": round(float(np.percentile(e2e_ms, 95)), 4),
        },
        top_sets,
        {"method": "InMemoryCacheStore"},
    )


def _bench_exact_matrix_large(
    vecs: np.ndarray,
    queries: np.ndarray,
    top_k: int,
) -> tuple[dict[str, float], list[set[str]], dict[str, Any]]:
    """Measure full float32 cosine exact scan + exact top-k sets at 1M without duplicating 1M Python dicts."""
    n_entries = vecs.shape[0]
    n_queries = queries.shape[0]
    _ = vecs @ queries[0]
    times_ms: list[float] = []
    top_sets: list[set[str]] = []
    for i in range(n_queries):
        q = queries[i]
        t0 = time.perf_counter()
        scores = vecs @ q
        idx = np.argpartition(scores, -top_k)[-top_k:]
        times_ms.append((time.perf_counter() - t0) * 1000.0)
        top_sets.append({f"q-{int(j)}" for j in idx})

    arr = np.asarray(times_ms, dtype=float)
    return (
        {
            "mean_ms": round(float(np.mean(arr)), 4),
            "p50_ms": round(float(np.percentile(arr, 50)), 4),
            "p95_ms": round(float(np.percentile(arr, 95)), 4),
            "insert_s": None,
            "lookup_p50_ms": None,
            "lookup_p95_ms": None,
        },
        top_sets,
        {"method": f"numpy_f32_exact_scan_{n_entries}"},
    )


def _eval_1m_ef(
    idx: Any,
    queries: np.ndarray,
    exact_tops: list[set[str]],
    top_k: int,
    hnsw_insert_s: float,
    ef_val: int,
) -> dict[str, Any]:
    idx.set_ef(ef_val)
    times_ms: list[float] = []
    top_sets: list[set[str]] = []
    for i in range(len(queries)):
        q = queries[i : i + 1]
        t0 = time.perf_counter()
        lbls, _ = idx.knn_query(q, k=top_k)
        times_ms.append((time.perf_counter() - t0) * 1000.0)
        top_sets.append({f"q-{int(j)}" for j in lbls[0]})
    arr = np.asarray(times_ms, dtype=float)
    recalls = [len(ex & ann) / float(max(1, len(ex))) for ex, ann in zip(exact_tops, top_sets)]
    recall_at_5 = round(float(np.mean(recalls)), 4)
    return {
        "ef_search": ef_val,
        "m": 16,
        "ef_construction": 128,
        "mean_ms": round(float(np.mean(arr)), 4),
        "p50_ms": round(float(np.percentile(arr, 50)), 4),
        "p95_ms": round(float(np.percentile(arr, 95)), 4),
        "insert_s": round(hnsw_insert_s, 3),
        "recall_at_5": recall_at_5,
        "recall_target_met": recall_at_5 >= RECALL_MIN_TARGET,
        "rejected": recall_at_5 < RECALL_MIN_TARGET,
    }


def _eval_store_ef(
    hnsw_store: HNSWCacheStore,
    hnsw_cache: SemanticCache,
    queries: np.ndarray,
    exact_tops: list[set[str]],
    top_k: int,
    hnsw_insert_s: float,
    ef_val: int,
    *,
    measure_e2e: bool,
) -> dict[str, Any]:
    hnsw_store.ef_search = ef_val
    times_ms: list[float] = []
    top_sets: list[set[str]] = []
    e2e_ms: list[float] = []
    for i in range(len(queries)):
        t0 = time.perf_counter()
        cands = hnsw_store.search("What is the price of Pro?", queries[i], namespace="default", top_k=top_k)
        times_ms.append((time.perf_counter() - t0) * 1000.0)
        top_sets.append({c.text for c in cands})
        if measure_e2e:
            t1 = time.perf_counter()
            hnsw_cache.lookup("What is the price of Pro?", queries[i])
            e2e_ms.append((time.perf_counter() - t1) * 1000.0)
    arr = np.asarray(times_ms, dtype=float)
    recalls = [len(ex & ann) / float(max(1, len(ex))) for ex, ann in zip(exact_tops, top_sets)]
    recall_at_5 = round(float(np.mean(recalls)), 4)
    out: dict[str, Any] = {
        "ef_search": ef_val,
        "m": 16,
        "ef_construction": 128,
        "mean_ms": round(float(np.mean(arr)), 4),
        "p50_ms": round(float(np.percentile(arr, 50)), 4),
        "p95_ms": round(float(np.percentile(arr, 95)), 4),
        "insert_s": round(hnsw_insert_s, 3),
        "recall_at_5": recall_at_5,
        "recall_target_met": recall_at_5 >= RECALL_MIN_TARGET,
        "rejected": recall_at_5 < RECALL_MIN_TARGET,
    }
    if measure_e2e:
        out["lookup_p50_ms"] = round(float(np.percentile(e2e_ms, 50)), 4)
        out["lookup_p95_ms"] = round(float(np.percentile(e2e_ms, 95)), 4)
    return out


def _bench_hnsw_1m(
    n_entries: int,
    n_queries: int,
    dim: int,
    top_k: int,
) -> dict[str, Any]:
    """Benchmark 1M float32 clustered vectors using multi-threaded HNSW add_items vs chunked exact scan."""
    import hnswlib

    vecs, queries = _generate_clustered_corpus(n_entries, n_queries, dim)
    exact_stats, exact_tops, exact_meta = _bench_exact_matrix_large(vecs, queries, top_k)

    idx = hnswlib.Index(space="cosine", dim=dim)
    idx.init_index(max_elements=n_entries, ef_construction=128, M=16, allow_replace_deleted=True)
    labels = np.arange(n_entries, dtype=np.int64)
    t_ins = time.perf_counter()
    idx.add_items(vecs, labels, num_threads=-1)
    hnsw_insert_s = time.perf_counter() - t_ins
    del vecs, labels
    gc.collect()

    idx.set_ef(128)
    _ = idx.knn_query(queries[0:1], k=top_k)

    candidates = {ef: _eval_1m_ef(idx, queries, exact_tops, top_k, hnsw_insert_s, ef) for ef in (8, 128, 256)}
    if candidates[256]["rejected"]:
        candidates[384] = _eval_1m_ef(idx, queries, exact_tops, top_k, hnsw_insert_s, 384)
    passing = [candidates[ef] for ef in sorted(candidates) if not candidates[ef]["rejected"]]
    selected = min(passing, key=lambda r: float(r["p95_ms"])) if passing else candidates[max(candidates)]
    return {
        "n_entries": n_entries,
        "exact_method": exact_meta["method"],
        "hnsw_method": "hnswlib_batched_1M",
        "exact_search": exact_stats,
        "hnsw_search": selected,
        "hnsw_ablation_ef8": candidates[8],
        "hnsw_ablation_ef128": candidates[128],
        "hnsw_ablation_ef256": candidates[256],
        "candidates": {str(k): v for k, v in candidates.items()},
    }


def bench_size(n_entries: int, n_queries: int = 200, dim: int = 384, top_k: int = 5) -> dict[str, Any]:
    if n_entries > 100_000:
        return _bench_hnsw_1m(n_entries, n_queries, dim, top_k)

    vecs, queries = _generate_clustered_corpus(n_entries, n_queries, dim)
    exact_stats, exact_tops, exact_meta = _bench_exact_store(vecs, queries, top_k)

    hnsw_store = HNSWCacheStore(
        max_entries=n_entries,
        ef_construction=128,
        m=16,
        ef_search=128,
        initial_capacity=n_entries,
    )
    hnsw_cache = SemanticCache(threshold=0.80, guard=True, store=hnsw_store, top_k=top_k)
    slots_val = hnsw_cache.slot_extractor.extract("What is the price of Pro variant?")

    t_ins_hnsw = time.perf_counter()
    for i in range(n_entries):
        hnsw_store.put(f"q-{i}", vecs[i], {"a": i}, slots_val, namespace="default")
    hnsw_insert_s = time.perf_counter() - t_ins_hnsw
    del vecs
    gc.collect()

    hnsw_cache.lookup("What is the price of Pro?", queries[0])

    candidates = {
        8: _eval_store_ef(hnsw_store, hnsw_cache, queries, exact_tops, top_k, hnsw_insert_s, 8, measure_e2e=False),
        128: _eval_store_ef(hnsw_store, hnsw_cache, queries, exact_tops, top_k, hnsw_insert_s, 128, measure_e2e=True),
        256: _eval_store_ef(hnsw_store, hnsw_cache, queries, exact_tops, top_k, hnsw_insert_s, 256, measure_e2e=True),
    }
    passing = [candidates[ef] for ef in sorted(candidates) if not candidates[ef]["rejected"]]
    selected = min(passing, key=lambda r: float(r["p95_ms"])) if passing else candidates[max(candidates)]
    return {
        "n_entries": n_entries,
        "exact_method": exact_meta["method"],
        "exact_search": exact_stats,
        "hnsw_search": selected,
        "hnsw_ablation_ef8": candidates[8],
        "hnsw_ablation_ef128": candidates[128],
        "hnsw_ablation_ef256": candidates[256],
        "candidates": {str(k): v for k, v in candidates.items()},
    }


def main() -> None:
    results = []
    for n in (1_000, 10_000, 100_000, 1_000_000):
        res = bench_size(n)
        results.append(res)
        ex = res["exact_search"]
        hn = res["hnsw_search"]
        low = res["hnsw_ablation_ef8"]
        print(
            f"n={n:7d} | EXACT mean={ex['mean_ms']:.4f}ms p50={ex['p50_ms']:.4f}ms p95={ex['p95_ms']:.4f}ms"
            f" | HNSW(ef={hn['ef_search']}) mean={hn['mean_ms']:.4f}ms"
            f" p50={hn['p50_ms']:.4f}ms p95={hn['p95_ms']:.4f}ms"
            f" recall@5={hn['recall_at_5']:.4f} rejected={hn['rejected']}"
            f" | ef=8 recall@5={low['recall_at_5']:.4f} rejected={low['rejected']}"
        )
        if hn["rejected"]:
            raise SystemExit(f"HNSW setting at n={n} failed 99% recall gate: {hn['recall_at_5']}")

    mach = f"{platform.machine()} / {platform.system()} {platform.release()} / Python {platform.python_version()}"
    payload = {
        "machine": mach,
        "dim": 384,
        "n_queries": 200,
        "top_k": 5,
        "recall_min_target": RECALL_MIN_TARGET,
        "results": results,
    }
    OUT_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
