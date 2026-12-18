"""Tune cache thresholds on the tune split and evaluate embedders on held-out pairs."""

from __future__ import annotations

import json
import sys
import time
from collections.abc import Collection
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from gateway.cache import slots, slots_compatible  # noqa: E402
from gateway.evaluator import load_questions  # noqa: E402
from gateway.text import (  # noqa: E402
    Embedder,
    TFIDFEmbedder,
    build_embedder_from_config,
)


def load_pairs(path: Path | None = None) -> list[dict[str, Any]]:
    target = path or (ROOT / "eval" / "pairs.jsonl")
    return [json.loads(line) for line in target.read_text(encoding="utf-8").splitlines() if line.strip()]


def _pair_scores(
    embedder: Embedder,
    rows: list[dict[str, Any]],
    vocab: Collection[str] | None = None,
) -> list[tuple[float, bool, bool]]:
    """Precompute (cosine_sim, guard_ok, should_hit) for each pair."""
    out: list[tuple[float, bool, bool]] = []
    vec_cache: dict[str, np.ndarray] = {}
    slot_cache: dict[str, Any] = {}
    for row in rows:
        a, b = row["a"], row["b"]
        if a not in vec_cache:
            vec_cache[a] = embedder.embed(a)
            slot_cache[a] = slots(a, vocab)
        if b not in vec_cache:
            vec_cache[b] = embedder.embed(b)
            slot_cache[b] = slots(b, vocab)
        va, vb = vec_cache[a], vec_cache[b]
        sim = float(va @ vb) if va.size and vb.size else (1.0 if a == b else 0.0)
        guard_ok = slots_compatible(slot_cache[a], slot_cache[b])
        out.append((sim, guard_ok, bool(row["should_hit"])))
    return out


def _metrics_from_scores(
    scores: list[tuple[float, bool, bool]],
    threshold: float,
    use_guard: bool,
) -> dict[str, Any]:
    tp = fp = tn = fn = 0
    for sim, guard_ok, should_hit in scores:
        pred = sim >= threshold and (not use_guard or guard_ok)
        if pred and should_hit:
            tp += 1
        elif pred and not should_hit:
            fp += 1
        elif not pred and should_hit:
            fn += 1
        else:
            tn += 1
    precision = tp / (tp + fp) if (tp + fp) else 0.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    f1 = 2 * precision * recall / (precision + recall) if (precision + recall) else 0.0
    return {
        "threshold": round(threshold, 4),
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "wrong_hits": fp,
        "tp": tp,
        "fp": fp,
        "tn": tn,
        "fn": fn,
        "total": len(scores),
    }


def evaluate_pairs(
    embedder: Embedder,
    rows: list[dict[str, Any]],
    threshold: float,
    use_guard: bool = True,
    vocab: Collection[str] | None = None,
) -> dict[str, Any]:
    scores = _pair_scores(embedder, rows, vocab=vocab)
    return _metrics_from_scores(scores, threshold=threshold, use_guard=use_guard)


def pick_threshold(
    embedder: Embedder,
    tune_rows: list[dict[str, Any]],
    use_guard: bool = True,
    vocab: Collection[str] | None = None,
) -> float:
    """Select optimal similarity threshold exclusively on the tune split."""
    scores = _pair_scores(embedder, tune_rows, vocab=vocab)
    best_key = (-1.0, -1, -1.0, -1.0)
    best_th = 0.80
    for step in range(30, 100):
        th = step / 100.0
        m = _metrics_from_scores(scores, threshold=th, use_guard=use_guard)
        key = (m["f1"], -m["wrong_hits"], m["precision"], th)
        if key > best_key:
            best_key = key
            best_th = th
    return best_th


def measure_latency(embedder: Embedder, texts: list[str], warmup: int = 10) -> dict[str, float]:
    for t in texts[:warmup]:
        embedder.embed(t)
    times_ms: list[float] = []
    for t in texts:
        t0 = time.perf_counter()
        embedder.embed(t)
        times_ms.append((time.perf_counter() - t0) * 1000.0)
    arr = np.array(times_ms, dtype=float)
    return {
        "mean_ms": round(float(np.mean(arr)), 4),
        "p50_ms": round(float(np.percentile(arr, 50)), 4),
        "p95_ms": round(float(np.percentile(arr, 95)), 4),
        "n_texts": len(texts),
    }


def run_benchmark() -> dict[str, Any]:
    rows = load_pairs()
    tune_rows = [r for r in rows if r["split"] == "tune"]
    held_rows = [r for r in rows if r["split"] == "held_out"]
    held_texts = sorted({r["a"] for r in held_rows} | {r["b"] for r in held_rows})

    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    qs = load_questions()
    corpus = [t for q in qs for t in q["train_variants"] + q["test_variants"]]
    tfidf = build_embedder_from_config(cfg, corpus=corpus, mode="simulated")
    assert isinstance(tfidf, TFIDFEmbedder)

    embedders: list[tuple[str, Embedder, Collection[str] | None]] = [
        ("tfidf", tfidf, tfidf.index),
    ]
    try:
        dense_cfg = json.loads(json.dumps(cfg))
        dense_cfg["embedder"]["kind"] = "sentence-transformer"
        dense_cfg["embedder"]["fallback_kind"] = None
        dense = build_embedder_from_config(dense_cfg, mode="live")
        embedders.append(("all-MiniLM-L6-v2", dense, None))
    except ImportError as exc:
        print(f"Skipping dense embedder: {exc}")

    results: dict[str, Any] = {
        "n_total_pairs": len(rows),
        "n_tune": len(tune_rows),
        "n_held_out": len(held_rows),
        "embedders": {},
    }
    for name, emb, vocab in embedders:
        th = pick_threshold(emb, tune_rows, use_guard=True, vocab=vocab)
        no_guard = evaluate_pairs(emb, held_rows, threshold=th, use_guard=False, vocab=vocab)
        with_guard = evaluate_pairs(emb, held_rows, threshold=th, use_guard=True, vocab=vocab)
        lat = measure_latency(emb, held_texts)
        results["embedders"][name] = {
            "tuned_threshold": th,
            "held_out_no_guard": no_guard,
            "held_out_with_guard": with_guard,
            "latency": lat,
        }
        print(f"\n=== {name} (tuned threshold on tune split: {th:.2f}) ===")
        print(
            f"  no guard   -> P={no_guard['precision']:.3f}  R={no_guard['recall']:.3f}  "
            f"F1={no_guard['f1']:.3f}  wrong_hits={no_guard['wrong_hits']}"
        )
        print(
            f"  with guard -> P={with_guard['precision']:.3f}  R={with_guard['recall']:.3f}  "
            f"F1={with_guard['f1']:.3f}  wrong_hits={with_guard['wrong_hits']}"
        )
        print(f"  latency    -> mean={lat['mean_ms']:.3f}ms  p50={lat['p50_ms']:.3f}ms  p95={lat['p95_ms']:.3f}ms")

    out_path = ROOT / "eval" / "embedder_results.json"
    out_path.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    return results


if __name__ == "__main__":
    run_benchmark()
