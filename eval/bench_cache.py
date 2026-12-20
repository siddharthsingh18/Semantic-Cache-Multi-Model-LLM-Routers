"""Benchmark SemanticCache lookup latency and recall@k across Exact (InMemoryCacheStore) vs HNSW (hnswlib).

Measures 1k, 10k, and 100k entries (dim=384) and saves results to eval/cache_ann_results.json.

Usage:
  .venv/bin/python eval/bench_cache.py
"""

from __future__ import annotations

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


def bench_size(n_entries: int, n_queries: int = 200, dim: int = 384, top_k: int = 5) -> dict[str, Any]:
    rng = np.random.default_rng(7)
    # Realistic clustered semantic embedding corpus (~20 paraphrases per topic centroid)
    n_topics = max(20, n_entries // 20)
    centroids = rng.normal(size=(n_topics, dim)).astype(np.float32)
    centroids /= np.linalg.norm(centroids, axis=1, keepdims=True)
    topic_idx = np.arange(n_entries) % n_topics
    jitter = rng.normal(scale=0.35 / np.sqrt(dim), size=(n_entries, dim)).astype(np.float32)
    vecs = centroids[topic_idx] + jitter
    vecs /= np.linalg.norm(vecs, axis=1, keepdims=True)

    exact_store = InMemoryCacheStore(max_entries=max(n_entries, 100_000))
    exact_cache = SemanticCache(threshold=0.80, guard=True, store=exact_store, top_k=top_k)

    hnsw_store = HNSWCacheStore(
        max_entries=max(n_entries, 100_000),
        ef_construction=128,
        m=16,
        ef_search=128,
        initial_capacity=max(n_entries, 1024),
    )
    hnsw_cache = SemanticCache(threshold=0.80, guard=True, store=hnsw_store, top_k=top_k)

    # Pre-extract slots once so benchmark focuses cleanly on store/ANN insertion & lookup at 100k
    slots_val = exact_cache.slot_extractor.extract("What is the price of Pro variant?")
    t_ins_exact = time.perf_counter()
    for i in range(n_entries):
        qtxt = f"What is the price of Pro variant {i}?"
        exact_store.put(qtxt, vecs[i], {"answer": f"ans-{i}"}, slots_val, namespace="default")
    exact_insert_s = time.perf_counter() - t_ins_exact

    t_ins_hnsw = time.perf_counter()
    for i in range(n_entries):
        qtxt = f"What is the price of Pro variant {i}?"
        hnsw_store.put(qtxt, vecs[i], {"answer": f"ans-{i}"}, slots_val, namespace="default")
    hnsw_insert_s = time.perf_counter() - t_ins_hnsw

    # Realistic query vectors near random corpus items
    queries = np.empty((n_queries, dim), dtype=np.float32)
    for qi in range(n_queries):
        base = vecs[(qi * 97) % n_entries] + rng.normal(scale=0.30 / np.sqrt(dim), size=dim).astype(np.float32)
        queries[qi] = base / np.linalg.norm(base)

    # Warm up caches/indexes
    exact_cache.lookup("What is the price of Pro?", queries[0])
    hnsw_cache.lookup("What is the price of Pro?", queries[0])

    def _bench_store_top5(store_obj: Any) -> tuple[dict[str, float], list[set[str]]]:
        times_ms: list[float] = []
        top_sets: list[set[str]] = []
        for i in range(n_queries):
            t0 = time.perf_counter()
            cands = store_obj.search("What is the price of Pro?", queries[i], namespace="default", top_k=top_k)
            times_ms.append((time.perf_counter() - t0) * 1000.0)
            top_sets.append({c.text for c in cands})
        arr = np.asarray(times_ms, dtype=float)
        return (
            {
                "mean_ms": round(float(np.mean(arr)), 4),
                "p50_ms": round(float(np.percentile(arr, 50)), 4),
                "p95_ms": round(float(np.percentile(arr, 95)), 4),
            },
            top_sets,
        )

    exact_stats, exact_tops = _bench_store_top5(exact_store)
    hnsw_stats, hnsw_tops = _bench_store_top5(hnsw_store)

    recalls = [len(ex & ann) / float(max(1, len(ex))) for ex, ann in zip(exact_tops, hnsw_tops)]
    recall_at_5 = round(float(np.mean(recalls)), 4)

    # Also measure end-to-end SemanticCache.lookup (including SlotGuard overhead)
    t_e2e_ex: list[float] = []
    t_e2e_hn: list[float] = []
    for i in range(n_queries):
        t0 = time.perf_counter()
        exact_cache.lookup("What is the price of Pro?", queries[i])
        t_e2e_ex.append((time.perf_counter() - t0) * 1000.0)
        t1 = time.perf_counter()
        hnsw_cache.lookup("What is the price of Pro?", queries[i])
        t_e2e_hn.append((time.perf_counter() - t1) * 1000.0)

    return {
        "n_entries": n_entries,
        "exact_search": {
            **exact_stats,
            "insert_s": round(exact_insert_s, 3),
            "lookup_p50_ms": round(float(np.percentile(t_e2e_ex, 50)), 4),
            "lookup_p95_ms": round(float(np.percentile(t_e2e_ex, 95)), 4),
        },
        "hnsw_search": {
            **hnsw_stats,
            "insert_s": round(hnsw_insert_s, 3),
            "lookup_p50_ms": round(float(np.percentile(t_e2e_hn, 50)), 4),
            "lookup_p95_ms": round(float(np.percentile(t_e2e_hn, 95)), 4),
            "recall_at_5": recall_at_5,
        },
    }


def main() -> None:
    results = []
    for n in (1_000, 10_000, 100_000):
        res = bench_size(n)
        results.append(res)
        ex = res["exact_search"]
        hn = res["hnsw_search"]
        print(
            f"n={n:6d} | EXACT mean={ex['mean_ms']:.4f}ms p50={ex['p50_ms']:.4f}ms p95={ex['p95_ms']:.4f}ms"
            f" | HNSW mean={hn['mean_ms']:.4f}ms p50={hn['p50_ms']:.4f}ms"
            f" p95={hn['p95_ms']:.4f}ms recall@5={hn['recall_at_5']:.4f}"
        )
    mach = f"{platform.machine()} / {platform.system()} {platform.release()} / Python {platform.python_version()}"
    payload = {
        "machine": mach,
        "dim": 384,
        "n_queries": 200,
        "top_k": 5,
        "results": results,
    }
    OUT_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
