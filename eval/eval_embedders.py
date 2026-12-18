"""Tune cache thresholds on tune/validation splits and evaluate ablation stages on held-out test pairs."""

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

from gateway.cache import GreyZoneVerifier, SemanticCache  # noqa: E402
from gateway.evaluator import load_questions  # noqa: E402
from gateway.log_store import wilson_ci  # noqa: E402
from gateway.slots import (  # noqa: E402
    _NEG_CANON,
    NegationsSpec,
    SlotConfig,
    SlotExtractor,
    UnitsSpec,
    stage1_compatible,
)
from gateway.text import (  # noqa: E402
    Embedder,
    TFIDFEmbedder,
    build_embedder_from_config,
)

DEFAULT_PAIRS_PATH = ROOT / "eval" / "pairs" / "pairs.jsonl"


def load_pairs(path: Path | None = None) -> list[dict[str, Any]]:
    target = path or DEFAULT_PAIRS_PATH
    if not target.exists():
        target = ROOT / "eval" / "pairs.jsonl"
    return [json.loads(line) for line in target.read_text(encoding="utf-8").splitlines() if line.strip()]


def build_domain_extractors() -> dict[str, SlotExtractor]:
    """Build domain-scoped SlotExtractors for SaaS, e-commerce, and open domains."""
    return {
        "saas": SlotExtractor.from_yaml(ROOT / "domains" / "saas" / "slots.yaml"),
        "ecommerce": SlotExtractor.from_yaml(ROOT / "domains" / "ecommerce" / "slots.yaml"),
        "general_knowledge": SlotExtractor(
            SlotConfig(
                domain="general_knowledge",
                entities={},
                intents={},
                negations=NegationsSpec(words=sorted(_NEG_CANON)),
                units=UnitsSpec(convention="si"),
            )
        ),
        "math": SlotExtractor(
            SlotConfig(
                domain="math",
                entities={},
                intents={},
                negations=NegationsSpec(words=sorted(_NEG_CANON)),
                units=UnitsSpec(convention="si"),
            )
        ),
    }


def _pair_records(
    embedder: Embedder,
    rows: list[dict[str, Any]],
    vocab: Collection[str] | None = None,
    extractors: dict[str, SlotExtractor] | None = None,
    stage2_kind: str = "lexical",
    stage2_model: str | None = None,
    stage2_budget_ms: float = 25.0,
) -> list[dict[str, Any]]:
    """Precompute similarity, Stage 1 compatibility, Stage 2 decision, and timing inputs per pair."""
    ext_map = extractors or build_domain_extractors()
    verifiers = {
        dom: GreyZoneVerifier(
            kind=stage2_kind,
            model_name=stage2_model,
            budget_ms=stage2_budget_ms,
            extractor=ext,
        )
        for dom, ext in ext_map.items()
    }
    vec_cache: dict[str, np.ndarray] = {}
    slot_cache: dict[tuple[str, str], Any] = {}
    records: list[dict[str, Any]] = []
    for row in rows:
        a, b = row["a"], row["b"]
        dom = row.get("domain", "saas")
        ext = ext_map.get(dom, ext_map["saas"])
        verifier = verifiers.get(dom, verifiers["saas"])
        if a not in vec_cache:
            vec_cache[a] = embedder.embed(a)
        if b not in vec_cache:
            vec_cache[b] = embedder.embed(b)
        if (dom, a) not in slot_cache:
            slot_cache[(dom, a)] = ext.extract(a, vocab)
        if (dom, b) not in slot_cache:
            slot_cache[(dom, b)] = ext.extract(b, vocab)
        va, vb = vec_cache[a], vec_cache[b]
        sim = float(va @ vb) if va.size and vb.size else (1.0 if a == b else 0.0)
        s1_ok = stage1_compatible(slot_cache[(dom, a)], slot_cache[(dom, b)], text_a=a, text_b=b, extractor=ext)
        gres = verifier.verify(a, b)
        records.append(
            {
                "a": a,
                "b": b,
                "domain": dom,
                "category": row.get("category", "unknown"),
                "should_hit": bool(row["should_hit"]),
                "sim": sim,
                "s1_ok": s1_ok,
                "s2_ok": gres.verified,
                "s2_reason": gres.reason,
                "s2_timed_out": gres.timed_out,
            }
        )
    return records


def _metrics_from_records(
    records: list[dict[str, Any]],
    threshold: float,
    *,
    use_stage1: bool,
    use_stage2: bool,
    grey_zone_delta: float = 0.25,
) -> dict[str, Any]:
    tp = fp = tn = fn = 0
    grey_hits = 0
    grey_eligible = 0
    for rec in records:
        sim = rec["sim"]
        should_hit = rec["should_hit"]
        if sim < threshold:
            pred = False
        elif use_stage1 and not rec["s1_ok"]:
            pred = False
        else:
            grey_eligible += 1
            in_grey = sim < (threshold + grey_zone_delta)
            if in_grey:
                grey_hits += 1
                pred = rec["s2_ok"] if use_stage2 else True
            else:
                pred = True
        if pred and should_hit:
            tp += 1
        elif pred and not should_hit:
            fp += 1
        elif not pred and should_hit:
            fn += 1
        else:
            tn += 1
    total = len(records)
    precision = tp / (tp + fp) if (tp + fp) else 0.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    f1 = 2 * precision * recall / (precision + recall) if (precision + recall) else 0.0
    p_lo, p_hi = wilson_ci(tp, tp + fp) if (tp + fp) else (0.0, 0.0)
    r_lo, r_hi = wilson_ci(tp, tp + fn) if (tp + fn) else (0.0, 0.0)
    return {
        "threshold": round(threshold, 4),
        "precision": round(precision, 4),
        "precision_ci95": [round(p_lo, 4), round(p_hi, 4)],
        "recall": round(recall, 4),
        "recall_ci95": [round(r_lo, 4), round(r_hi, 4)],
        "f1": round(f1, 4),
        "wrong_hits": fp,
        "tp": tp,
        "fp": fp,
        "tn": tn,
        "fn": fn,
        "total": total,
        "grey_zone_candidates": grey_hits,
        "grey_zone_rate": round(grey_hits / total, 4) if total else 0.0,
        "grey_zone_candidate_share": round(grey_hits / grey_eligible, 4) if grey_eligible else 0.0,
    }


def evaluate_pairs(
    embedder: Embedder,
    rows: list[dict[str, Any]],
    threshold: float,
    use_guard: bool = True,
    vocab: Collection[str] | None = None,
    *,
    use_stage1: bool | None = None,
    use_stage2: bool = False,
    grey_zone_delta: float = 0.25,
) -> dict[str, Any]:
    """Evaluate a list of pairs using a threshold and configurable guard stages."""
    s1 = use_guard if use_stage1 is None else use_stage1
    recs = _pair_records(embedder, rows, vocab=vocab)
    return _metrics_from_records(
        recs,
        threshold=threshold,
        use_stage1=s1,
        use_stage2=use_stage2,
        grey_zone_delta=grey_zone_delta,
    )


def pick_threshold_validated(
    embedder: Embedder,
    tune_rows: list[dict[str, Any]],
    val_rows: list[dict[str, Any]] | None = None,
    *,
    use_stage1: bool = True,
    use_stage2: bool = True,
    grey_zone_delta: float = 0.25,
    min_precision: float = 0.99,
    vocab: Collection[str] | None = None,
    stage2_kind: str = "lexical",
    stage2_model: str | None = None,
    tune_records: list[dict[str, Any]] | None = None,
    val_records: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Pick threshold on tune to maximize recall subject to validation precision >= 99%.

    Falls back to the safest zero-FP threshold (or 1.00 exact-match) if target precision cannot be met.
    """
    ext_map = build_domain_extractors()
    tune_recs = (
        tune_records
        if tune_records is not None
        else _pair_records(
            embedder,
            tune_rows,
            vocab=vocab,
            extractors=ext_map,
            stage2_kind=stage2_kind,
            stage2_model=stage2_model,
        )
    )
    val_recs = (
        val_records
        if val_records is not None
        else (
            _pair_records(
                embedder,
                val_rows,
                vocab=vocab,
                extractors=ext_map,
                stage2_kind=stage2_kind,
                stage2_model=stage2_model,
            )
            if val_rows
            else tune_recs
        )
    )

    best_target_key: tuple[Any, ...] | None = None
    best_target_th: float | None = None
    safe_key: tuple[Any, ...] | None = None
    safe_th = 1.00

    for step in range(30, 101):
        th = step / 100.0
        mt = _metrics_from_records(
            tune_recs,
            th,
            use_stage1=use_stage1,
            use_stage2=use_stage2,
            grey_zone_delta=grey_zone_delta,
        )
        mv = _metrics_from_records(
            val_recs,
            th,
            use_stage1=use_stage1,
            use_stage2=use_stage2,
            grey_zone_delta=grey_zone_delta,
        )
        if mv["tp"] > 0 and mv["precision"] >= min_precision:
            key = (mt["recall"], mv["precision"], mv["recall"], mt["f1"], th)
            if best_target_key is None or key > best_target_key:
                best_target_key = key
                best_target_th = th
        # Precision is top priority: fallback minimizes wrong hits first, then maximizes precision.
        skey = (
            1 if (mv["fp"] == 0 and mv["tp"] > 0) else 0,
            1 if mv["fp"] == 0 else 0,
            -mv["fp"],
            mv["precision"],
            th,
        )
        if safe_key is None or skey > safe_key:
            safe_key = skey
            safe_th = th

    target_met = best_target_th is not None
    chosen_th = best_target_th if best_target_th is not None else safe_th
    return {
        "threshold": round(chosen_th, 4),
        "target_met": target_met,
        "min_precision_target": min_precision,
        "tune_metrics": _metrics_from_records(
            tune_recs,
            chosen_th,
            use_stage1=use_stage1,
            use_stage2=use_stage2,
            grey_zone_delta=grey_zone_delta,
        ),
        "validation_metrics": _metrics_from_records(
            val_recs,
            chosen_th,
            use_stage1=use_stage1,
            use_stage2=use_stage2,
            grey_zone_delta=grey_zone_delta,
        ),
    }


def pick_threshold(
    embedder: Embedder,
    tune_rows: list[dict[str, Any]],
    use_guard: bool = True,
    vocab: Collection[str] | None = None,
) -> float:
    """Select optimal similarity threshold exclusively on the tune split."""
    tune_recs = _pair_records(embedder, tune_rows, vocab=vocab)
    best_key = (-1.0, -1, -1.0, -1.0)
    best_th = 0.80
    for step in range(30, 100):
        th = step / 100.0
        m = _metrics_from_records(tune_recs, threshold=th, use_stage1=use_guard, use_stage2=False)
        key = (m["f1"], -m["wrong_hits"], m["precision"], th)
        if key > best_key:
            best_key = key
            best_th = th
    return best_th


def measure_stage_latency(
    embedder: Embedder,
    rows: list[dict[str, Any]],
    threshold: float,
    *,
    vocab: Collection[str] | None = None,
    use_stage1: bool,
    use_stage2: bool,
    grey_zone_delta: float = 0.25,
    stage2_kind: str = "lexical",
    stage2_model: str | None = None,
    warmup: int = 8,
) -> dict[str, float]:
    """Measure end-to-end per-query cache lookup+guard latency (embedding + Stage 1 + Stage 2)."""
    ext_map = build_domain_extractors()
    caches: dict[str, SemanticCache] = {}
    for dom, ext in ext_map.items():
        cache = SemanticCache(
            threshold=threshold,
            guard=use_stage1,
            vocab=vocab,
            slot_extractor=ext,
            embedder_name=getattr(embedder, "model_name", type(embedder).__name__),
            embedder_version="eval",
            grey_zone_delta=grey_zone_delta,
            verifier_enabled=use_stage2,
            verifier_kind=stage2_kind,
            verifier_model=stage2_model,
            verifier_budget_ms=25.0,
        )
        caches[dom] = cache

    # Seed candidate entries using row['a']
    for row in rows:
        dom = row.get("domain", "saas")
        cache = caches[dom]
        va = embedder.embed(row["a"])
        cache.store(row["a"], va, {"text": row["a"]}, namespace=dom)

    # Warmup
    for row in rows[:warmup]:
        dom = row.get("domain", "saas")
        vb = embedder.embed(row["b"])
        caches[dom].lookup_entry(row["b"], vb, namespace=dom)

    times_ms: list[float] = []
    for row in rows:
        dom = row.get("domain", "saas")
        cache = caches[dom]
        t0 = time.perf_counter()
        vb = embedder.embed(row["b"])
        cache.lookup_entry(row["b"], vb, namespace=dom)
        times_ms.append((time.perf_counter() - t0) * 1000.0)
    arr = np.array(times_ms, dtype=float)
    return {
        "mean_ms": round(float(np.mean(arr)), 4),
        "p50_ms": round(float(np.percentile(arr, 50)), 4),
        "p95_ms": round(float(np.percentile(arr, 95)), 4),
        "n_queries": len(rows),
    }


def run_benchmark() -> dict[str, Any]:
    rows = load_pairs(DEFAULT_PAIRS_PATH)
    tune_rows = [r for r in rows if r["split"] == "tune"]
    val_rows = [r for r in rows if r["split"] == "validation"]
    test_rows = [r for r in rows if r["split"] == "test"]
    if not val_rows:
        raise RuntimeError(f"Expected validation split in {DEFAULT_PAIRS_PATH}")

    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    qs = load_questions()
    corpus = [t for q in qs for t in q["train_variants"] + q["test_variants"]] + [
        t for r in tune_rows for t in (r["a"], r["b"])
    ]
    tfidf = build_embedder_from_config(cfg, corpus=corpus, mode="simulated")
    assert isinstance(tfidf, TFIDFEmbedder)

    hashing_cfg = json.loads(json.dumps(cfg))
    hashing_cfg["embedder"]["kind"] = "hashing"
    hashing = build_embedder_from_config(hashing_cfg, mode="live")

    embedders: list[tuple[str, Embedder, Collection[str] | None, str, str | None]] = [
        ("tfidf", tfidf, tfidf.index, "lexical", None),
        ("hashing", hashing, None, "lexical", None),
    ]
    try:
        dense_cfg = json.loads(json.dumps(cfg))
        dense_cfg["embedder"]["kind"] = "sentence-transformer"
        dense_cfg["embedder"]["fallback_kind"] = None
        dense = build_embedder_from_config(dense_cfg, mode="live")
        embedders.append(("all-MiniLM-L6-v2", dense, None, "lexical", None))
        # Also test CrossEncoder ablation when cached locally so negative/positive results are documented
        ce_cache_dir = Path.home() / ".cache" / "huggingface" / "hub" / "models--cross-encoder--ms-marco-MiniLM-L-6-v2"
        if ce_cache_dir.exists():
            embedders.append(
                (
                    "all-MiniLM-L6-v2+ms-marco-ce",
                    dense,
                    None,
                    "cross-encoder",
                    "cross-encoder/ms-marco-MiniLM-L-6-v2",
                )
            )
    except ImportError as exc:
        print(f"Skipping dense embedder: {exc}")

    ext_map = build_domain_extractors()
    results: dict[str, Any] = {
        "dataset": str(DEFAULT_PAIRS_PATH.relative_to(ROOT)),
        "n_total_pairs": len(rows),
        "n_tune": len(tune_rows),
        "n_validation": len(val_rows),
        "n_test": len(test_rows),
        "embedders": {},
    }

    ablation_modes = [
        ("no_guard", False, False),
        ("stage1_only", True, False),
        ("stage2_only", False, True),
        ("stage1+stage2", True, True),
    ]

    for name, emb, vocab, s2_kind, s2_model in embedders:
        tune_recs = _pair_records(
            emb,
            tune_rows,
            vocab=vocab,
            extractors=ext_map,
            stage2_kind=s2_kind,
            stage2_model=s2_model,
        )
        val_recs = _pair_records(
            emb,
            val_rows,
            vocab=vocab,
            extractors=ext_map,
            stage2_kind=s2_kind,
            stage2_model=s2_model,
        )
        sel = pick_threshold_validated(
            emb,
            tune_rows,
            val_rows,
            use_stage1=True,
            use_stage2=True,
            grey_zone_delta=0.25,
            min_precision=0.99,
            vocab=vocab,
            stage2_kind=s2_kind,
            stage2_model=s2_model,
            tune_records=tune_recs,
            val_records=val_recs,
        )
        deployed_th = float(sel["threshold"])
        test_recs = _pair_records(
            emb,
            test_rows,
            vocab=vocab,
            extractors=ext_map,
            stage2_kind=s2_kind,
            stage2_model=s2_model,
        )

        ablation_fixed_th: dict[str, Any] = {}
        ablation_reselected: dict[str, Any] = {}
        for mode_name, u1, u2 in ablation_modes:
            lat = measure_stage_latency(
                emb,
                test_rows,
                threshold=deployed_th,
                vocab=vocab,
                use_stage1=u1,
                use_stage2=u2,
                grey_zone_delta=0.25,
                stage2_kind=s2_kind,
                stage2_model=s2_model,
            )
            m_fixed = _metrics_from_records(
                test_recs,
                threshold=deployed_th,
                use_stage1=u1,
                use_stage2=u2,
                grey_zone_delta=0.25,
            )
            m_fixed["latency"] = lat
            ablation_fixed_th[mode_name] = m_fixed

            sel_mode = pick_threshold_validated(
                emb,
                tune_rows,
                val_rows,
                use_stage1=u1,
                use_stage2=u2,
                grey_zone_delta=0.25,
                min_precision=0.99,
                vocab=vocab,
                stage2_kind=s2_kind,
                stage2_model=s2_model,
                tune_records=tune_recs,
                val_records=val_recs,
            )
            m_ind = _metrics_from_records(
                test_recs,
                threshold=float(sel_mode["threshold"]),
                use_stage1=u1,
                use_stage2=u2,
                grey_zone_delta=0.25,
            )
            m_ind["target_met"] = sel_mode["target_met"]
            ablation_reselected[mode_name] = m_ind

        results["embedders"][name] = {
            "stage2_kind": s2_kind,
            "stage2_model": s2_model,
            "selected": sel,
            "test_ablation": ablation_fixed_th,
            "test_ablation_reselected": ablation_reselected,
        }

        print(f"\n=== {name} | threshold={deployed_th:.2f} | target_met={sel['target_met']} ===")
        for mode_name, _, _ in ablation_modes:
            m = ablation_fixed_th[mode_name]
            lat = m["latency"]
            print(
                f"  {mode_name:<12} -> P={m['precision']:.3f} R={m['recall']:.3f} "
                f"F1={m['f1']:.3f} wrong_hits={m['wrong_hits']:<2} "
                f"grey={m['grey_zone_rate']:.3f} p50={lat['p50_ms']:.3f}ms p95={lat['p95_ms']:.3f}ms"
            )

    out_path = ROOT / "eval" / "embedder_results.json"
    out_path.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    return results


if __name__ == "__main__":
    run_benchmark()
