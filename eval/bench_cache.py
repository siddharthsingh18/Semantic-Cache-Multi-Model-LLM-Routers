"""Benchmark SemanticCache lookup latency at 1k, 10k, and 100k entries."""

from __future__ import annotations

import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from gateway.cache import InMemoryCacheStore, SemanticCache  # noqa: E402


def bench_size(n_entries: int, n_queries: int = 200, dim: int = 384) -> dict[str, float]:
    rng = np.random.default_rng(7)
    vecs = rng.normal(size=(n_entries, dim)).astype(np.float32)
    vecs /= np.linalg.norm(vecs, axis=1, keepdims=True)
    store = InMemoryCacheStore(max_entries=max(n_entries, 100_000))
    cache = SemanticCache(threshold=0.80, guard=True, store=store, top_k=5)
    for i in range(n_entries):
        cache.store(f"What is the price of Pro variant {i}?", vecs[i], {"answer": f"ans-{i}"})

    queries = rng.normal(size=(n_queries, dim)).astype(np.float32)
    queries /= np.linalg.norm(queries, axis=1, keepdims=True)
    # Warm up matrix build
    cache.lookup("What is the price of Pro?", queries[0])

    times_ms: list[float] = []
    for i in range(n_queries):
        t0 = time.perf_counter()
        cache.lookup("What is the price of Pro?", queries[i])
        times_ms.append((time.perf_counter() - t0) * 1000.0)
    arr = np.array(times_ms, dtype=float)
    return {
        "n_entries": n_entries,
        "mean_ms": round(float(np.mean(arr)), 4),
        "p50_ms": round(float(np.percentile(arr, 50)), 4),
        "p95_ms": round(float(np.percentile(arr, 95)), 4),
    }


def main() -> None:
    for n in (1_000, 10_000, 100_000):
        res = bench_size(n)
        print(
            f"n={res['n_entries']:6d}  mean={res['mean_ms']:.4f}ms  "
            f"p50={res['p50_ms']:.4f}ms  p95={res['p95_ms']:.4f}ms"
        )


if __name__ == "__main__":
    main()
