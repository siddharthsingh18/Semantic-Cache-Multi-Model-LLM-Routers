"""Evaluate code, clinical, and legal cache-guard domains on adversarial & paraphrase pairs.

Selects or enforces thresholds on tune+val strictly before reporting held-out test metrics
with 95% Wilson confidence intervals per domain.

Usage:
  .venv/bin/python eval/pairs/eval_new_domains.py --tune-val-only
  .venv/bin/python eval/pairs/eval_new_domains.py
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from gateway.cache import GreyZoneVerifier  # noqa: E402
from gateway.log_store import wilson_ci  # noqa: E402
from gateway.slots import SlotExtractor, resolve_slots_path, stage1_compatible  # noqa: E402
from gateway.text import HashingEmbedder, SentenceTransformerEmbedder  # noqa: E402

DATASET_PATH = Path(__file__).resolve().parent / "code_clinical_legal_pairs.jsonl"
OUT_PATH = Path(__file__).resolve().parent / "new_domain_results.json"
DOMAINS = ("code", "clinical", "legal")


def _compute_records(
    embedder: Any,
    rows: list[dict[str, Any]],
    extractor: SlotExtractor,
    verifier: GreyZoneVerifier,
) -> list[dict[str, Any]]:
    vec_cache: dict[str, np.ndarray] = {}
    slot_cache: dict[str, Any] = {}
    out: list[dict[str, Any]] = []
    for row in rows:
        a, b = row["a"], row["b"]
        if a not in vec_cache:
            vec_cache[a] = embedder.embed(a)
        if b not in vec_cache:
            vec_cache[b] = embedder.embed(b)
        if a not in slot_cache:
            slot_cache[a] = extractor.extract(a)
        if b not in slot_cache:
            slot_cache[b] = extractor.extract(b)
        va, vb = vec_cache[a], vec_cache[b]
        sim = float(va @ vb) if va.size and vb.size else (1.0 if a == b else 0.0)
        s1_ok = stage1_compatible(slot_cache[a], slot_cache[b], text_a=a, text_b=b, extractor=extractor)
        s2_ok = verifier.verify(a, b).verified
        out.append(
            {
                "id": row["id"],
                "category": row["category"],
                "a": a,
                "b": b,
                "should_hit": bool(row["should_hit"]),
                "sim": sim,
                "s1_ok": s1_ok,
                "s2_ok": s2_ok,
            }
        )
    return out


def _measure_domain_latency(
    embedder: Any,
    rows: list[dict[str, Any]],
    threshold: float,
    extractor: SlotExtractor,
    verifier: GreyZoneVerifier,
    *,
    use_stage1: bool,
    use_stage2: bool,
    grey_delta: float = 0.25,
) -> dict[str, float]:
    """Measure single-query embed + Stage 1/2 guard latency on a domain slice."""
    embedder.embed("warmup query")
    lats: list[float] = []
    for row in rows:
        t0 = time.perf_counter()
        va = embedder.embed(row["a"])
        vb = embedder.embed(row["b"])
        sim = float(va @ vb) if va.size and vb.size else (1.0 if row["a"] == row["b"] else 0.0)
        if sim >= threshold:
            ok1 = (
                stage1_compatible(
                    extractor.extract(row["a"]),
                    extractor.extract(row["b"]),
                    text_a=row["a"],
                    text_b=row["b"],
                    extractor=extractor,
                )
                if use_stage1
                else True
            )
            if ok1 and use_stage2 and sim < (threshold + grey_delta):
                verifier.verify(row["a"], row["b"])
        lats.append((time.perf_counter() - t0) * 1000.0)
    arr = np.asarray(lats, dtype=float)
    return {"p50_ms": round(float(np.percentile(arr, 50)), 3), "p95_ms": round(float(np.percentile(arr, 95)), 3)}


def _score_recs(
    recs: list[dict[str, Any]],
    threshold: float,
    *,
    use_stage1: bool,
    use_stage2: bool,
    grey_delta: float = 0.25,
    capture_errors: bool = False,
) -> dict[str, Any]:
    tp = fp = tn = fn = 0
    fps: list[dict[str, Any]] = []
    fns: list[dict[str, Any]] = []
    for rec in recs:
        sim = rec["sim"]
        if sim < threshold:
            pred = False
        elif use_stage1 and not rec["s1_ok"]:
            pred = False
        elif use_stage2 and sim < (threshold + grey_delta):
            pred = rec["s2_ok"]
        else:
            pred = True

        gold = rec["should_hit"]
        if pred and gold:
            tp += 1
        elif pred and not gold:
            fp += 1
            if capture_errors and len(fps) < 10:
                fps.append(
                    {"id": rec["id"], "cat": rec["category"], "sim": round(sim, 3), "a": rec["a"], "b": rec["b"]}
                )
        elif not pred and gold:
            fn += 1
            if capture_errors and len(fns) < 10:
                fns.append(
                    {"id": rec["id"], "cat": rec["category"], "sim": round(sim, 3), "a": rec["a"], "b": rec["b"]}
                )
        else:
            tn += 1

    prec = tp / (tp + fp) if (tp + fp) else 1.0
    rec = tp / (tp + fn) if (tp + fn) else 0.0
    f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) else 0.0
    p_lo, p_hi = wilson_ci(tp, tp + fp) if (tp + fp) else (0.0, 0.0)
    r_lo, r_hi = wilson_ci(tp, tp + fn) if (tp + fn) else (0.0, 0.0)
    res: dict[str, Any] = {
        "n": len(recs),
        "threshold": round(threshold, 4),
        "tp": tp,
        "fp": fp,
        "tn": tn,
        "fn": fn,
        "wrong_hits": fp,
        "precision": round(prec, 4),
        "precision_ci95": [round(p_lo, 4), round(p_hi, 4)],
        "recall": round(rec, 4),
        "recall_ci95": [round(r_lo, 4), round(r_hi, 4)],
        "f1": round(f1, 4),
    }
    if capture_errors:
        res["sample_fps"] = fps
        res["sample_fns"] = fns
    return res


def _tune_threshold(tv_recs: list[dict[str, Any]], floor_th: float) -> float:
    best_th = max(0.50, floor_th)
    best_key = (-1.0, -1.0)
    candidates = sorted({round(x, 2) for x in np.arange(0.30, 0.99, 0.02)} | {floor_th})
    for th in candidates:
        if th < floor_th:
            continue
        m = _score_recs(tv_recs, th, use_stage1=True, use_stage2=True)
        # Enforce >= 0.98 precision on tune+val when attainable
        if m["fp"] == 0:
            key = (2.0, m["recall"], -th)
        elif m["precision"] >= 0.95:
            key = (1.0, m["f1"], -th)
        else:
            key = (0.0, m["f1"], -th)
        if key > best_key:
            best_key = key
            best_th = th
    return float(best_th)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tune-val-only", action="store_true")
    args = parser.parse_args()

    rows = [json.loads(ln) for ln in DATASET_PATH.read_text(encoding="utf-8").splitlines() if ln.strip()]
    embedders = [
        ("hashing", HashingEmbedder(), 0.55),
        ("all-MiniLM-L6-v2", SentenceTransformerEmbedder(), 0.52),
    ]

    summary: dict[str, Any] = {"dataset": str(DATASET_PATH), "domains": {}}
    for dom in DOMAINS:
        ext = SlotExtractor.from_yaml(resolve_slots_path(dom))
        verifier = GreyZoneVerifier(kind="lexical", extractor=ext)
        dom_rows = [r for r in rows if r["domain"] == dom]
        tv_rows = [r for r in dom_rows if r["split"] in ("tune", "val")]
        test_rows = [r for r in dom_rows if r["split"] == "test"]
        floor_th = float(ext.config.cache_policy.min_threshold or 0.52)

        dom_out: dict[str, Any] = {
            "recommended_enabled": ext.config.cache_policy.recommended_enabled,
            "policy_min_threshold": ext.config.cache_policy.min_threshold,
            "require_exact_unit_match": ext.config.cache_policy.require_exact_unit_match,
            "production_validated": ext.config.cache_policy.production_validated,
            "n_tune_val": len(tv_rows),
            "n_test": len(test_rows),
            "embedders": {},
        }
        exact_u = ext.config.cache_policy.require_exact_unit_match
        print(f"\n=== DOMAIN: {dom} (min_th={floor_th}, exact_unit={exact_u}) ===")
        for emb_name, emb, _default_th in embedders:
            tv_recs = _compute_records(emb, tv_rows, ext, verifier)
            tuned_th = _tune_threshold(tv_recs, floor_th=floor_th)
            # Also evaluate unconstrained guarded threshold (from 0.45) to show recall vs safety margin tradeoff
            unconstrained_th = _tune_threshold(tv_recs, floor_th=0.45)
            target_rows = tv_rows if args.tune_val_only else test_rows
            target_recs = tv_recs if args.tune_val_only else _compute_records(emb, test_rows, ext, verifier)
            split_label = "tune+val" if args.tune_val_only else "test"

            modes = {
                "no_guard": _score_recs(target_recs, tuned_th, use_stage1=False, use_stage2=False),
                "stage1_only": _score_recs(
                    target_recs, tuned_th, use_stage1=True, use_stage2=False, capture_errors=args.tune_val_only
                ),
                "stage1+stage2_policy_th": _score_recs(
                    target_recs, tuned_th, use_stage1=True, use_stage2=True, capture_errors=args.tune_val_only
                ),
                "stage1+stage2_tuned_th": _score_recs(
                    target_recs, unconstrained_th, use_stage1=True, use_stage2=True, capture_errors=args.tune_val_only
                ),
            }
            dom_out["embedders"][emb_name] = {
                "split": split_label,
                "policy_threshold": tuned_th,
                "unconstrained_tuned_threshold": unconstrained_th,
                "modes": modes,
            }
            for mname, m in modes.items():
                u1 = mname != "no_guard"
                u2 = "stage1+stage2" in mname
                m["latency"] = _measure_domain_latency(
                    emb, target_rows, m["threshold"], ext, verifier, use_stage1=u1, use_stage2=u2
                )
                print(
                    f"  [{emb_name:16s} | {mname:24s} | {split_label} th={m['threshold']:.2f}] "
                    f"P={m['precision']:.3f} {m['precision_ci95']} R={m['recall']:.3f} {m['recall_ci95']} "
                    f"F1={m['f1']:.3f} wrong_hits={m['wrong_hits']} "
                    f"p50={m['latency']['p50_ms']:.3f}ms p95={m['latency']['p95_ms']:.3f}ms"
                )
                if args.tune_val_only and (m.get("sample_fps") or m.get("sample_fns")):
                    print("    FPs:", m.get("sample_fps"))
                    print("    FNs:", m.get("sample_fns")[:3])
        summary["domains"][dom] = dom_out

    if not args.tune_val_only:
        OUT_PATH.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
        print(f"\nSaved held-out results to {OUT_PATH}")


if __name__ == "__main__":
    main()
