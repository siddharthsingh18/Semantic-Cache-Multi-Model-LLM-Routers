"""Evaluate PII detection precision, recall, per-entity coverage, and latency.

Supports running either against regex+entropy only (--no-presidio) or with the
optional lazy-loaded Microsoft Presidio + spaCy stage (--presidio). Never tunes on
the held-out test split: tune/val threshold sweep runs on split in ("tune", "val"),
and final reporting runs once on split == "test".

Usage:
  .venv/bin/python eval/pii/eval_pii.py --mode baseline
  .venv/bin/python eval/pii/eval_pii.py --mode upgraded
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from gateway import privacy as pii_mod  # noqa: E402
from gateway.log_store import wilson_ci  # noqa: E402

DATASET_PATH = Path(__file__).resolve().parent / "pii_eval.jsonl"
ENTITY_CATEGORIES = (
    "EMAIL_ADDRESS",
    "PHONE_NUMBER",
    "PERSON",
    "LOCATION",
    "GOV_ID",
    "DATE_OF_BIRTH",
    "CREDIT_CARD",
    "CUSTOM_SECRET",
)


def load_pii_rows(path: Path = DATASET_PATH) -> list[dict[str, Any]]:
    return [json.loads(ln) for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]


def _eval_slice(rows: list[dict[str, Any]], detect_fn) -> dict[str, Any]:
    tp = fp = tn = fn = 0
    per_cat: dict[str, dict[str, int]] = defaultdict(lambda: {"tp": 0, "fp": 0, "fn": 0, "total": 0})
    neg_fp_cats: dict[str, int] = defaultdict(int)
    clean_total = clean_fp = 0
    latencies_ms: list[float] = []
    misses: list[dict[str, Any]] = []
    false_positives: list[dict[str, Any]] = []
    timed_out_count = 0

    for row in rows:
        t0 = time.perf_counter()
        pred_has, pred_ents, timed_out = detect_fn(row["text"])
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
        if timed_out:
            timed_out_count += 1
        gold = bool(row["has_pii"])
        cat = str(row["category"])
        if gold:
            per_cat[cat]["total"] += 1
            if pred_has:
                tp += 1
                per_cat[cat]["tp"] += 1
            else:
                fn += 1
                per_cat[cat]["fn"] += 1
                if len(misses) < 20:
                    misses.append({"id": row["id"], "category": cat, "origin": row["origin"], "text": row["text"]})
        else:
            clean_total += 1
            if pred_has:
                fp += 1
                clean_fp += 1
                neg_fp_cats[cat] += 1
                for ent in pred_ents:
                    per_cat[ent]["fp"] += 1
                if len(false_positives) < 20:
                    false_positives.append(
                        {"id": row["id"], "category": cat, "pred_entities": pred_ents, "text": row["text"]}
                    )
            else:
                tn += 1

    prec = tp / max(1, tp + fp) if (tp + fp) > 0 else 1.0
    rec = tp / max(1, tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
    lat_arr = np.asarray(latencies_ms, dtype=float)
    entity_metrics = {}
    for cat in ENTITY_CATEGORIES:
        st = per_cat[cat]
        c_tot = st["total"]
        c_rec = st["tp"] / c_tot if c_tot else 0.0
        c_prec = st["tp"] / (st["tp"] + st["fp"]) if (st["tp"] + st["fp"]) else 1.0
        lo, hi = wilson_ci(st["tp"], c_tot) if c_tot else (0.0, 0.0)
        plo, phi = wilson_ci(st["tp"], st["tp"] + st["fp"]) if (st["tp"] + st["fp"]) else (0.0, 0.0)
        entity_metrics[cat] = {
            "tp": st["tp"],
            "fp": st["fp"],
            "fn": st["fn"],
            "total": c_tot,
            "precision": round(c_prec, 4),
            "precision_ci95": [round(plo, 4), round(phi, 4)],
            "recall": round(c_rec, 4),
            "recall_ci95": [round(lo, 4), round(hi, 4)],
        }
    clean_fp_rate = clean_fp / max(1, clean_total) if clean_total else 0.0
    return {
        "n": len(rows),
        "tp": tp,
        "fp": fp,
        "tn": tn,
        "fn": fn,
        "clean_total": clean_total,
        "clean_fp": clean_fp,
        "clean_fp_rate": round(clean_fp_rate, 4),
        "precision": round(prec, 4),
        "precision_ci95": [round(x, 4) for x in wilson_ci(tp, tp + fp)] if (tp + fp) else [0.0, 0.0],
        "recall": round(rec, 4),
        "recall_ci95": [round(x, 4) for x in wilson_ci(tp, tp + fn)] if (tp + fn) else [0.0, 0.0],
        "f1": round(f1, 4),
        "latency_p50_ms": round(float(np.percentile(lat_arr, 50)), 3),
        "latency_p95_ms": round(float(np.percentile(lat_arr, 95)), 3),
        "timed_out_count": timed_out_count,
        "per_entity_recall": entity_metrics,
        "neg_false_positives_by_cat": dict(sorted(neg_fp_cats.items())),
        "sample_misses": misses,
        "sample_false_positives": false_positives,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["baseline", "upgraded"], default="upgraded")
    args = parser.parse_args()

    rows = load_pii_rows()
    tune_val = [r for r in rows if r["split"] in ("tune", "val")]
    test_rows = [r for r in rows if r["split"] == "test"]

    if args.mode == "baseline":

        def _base_fn(text: str) -> tuple[bool, list[str], bool]:
            hit = bool(pii_mod.contains_pii(text))
            return hit, ["REGEX"] if hit else [], False

        res = {"mode": "baseline_regex_only", "test": _eval_slice(test_rows, _base_fn)}
        out_path = ROOT / "eval" / "pii" / "baseline_results.json"
        out_path.write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")
        print("=== Baseline Regex-Only PII Results (Held-Out Test) ===")
        t = res["test"]
        print(f"n={t['n']} P={t['precision']:.3f} R={t['recall']:.3f} F1={t['f1']:.3f} FP={t['fp']} FN={t['fn']}")
        for cat, m in t["per_entity_recall"].items():
            print(f"  {cat:15s}: recall={m['recall']:.3f} ({m['tp']}/{m['total']})")
        return

    # Tune entropy & PERSON score threshold on tune+val split strictly before evaluating test
    best_th, best_pth = 3.7, 0.70
    best_key = (-1.0, -1.0)
    for ent_th in (3.3, 3.5, 3.7, 3.9, 4.1):
        for p_th in (0.60, 0.70, 0.85):
            pol = pii_mod.PrivacyPolicy(
                detector_enabled=True,
                detector_backend="presidio",
                detector_budget_ms=20.0,
                presidio_person_score_threshold=p_th,
                entropy_enabled=True,
                entropy_threshold=ent_th,
            )
            pii_mod.inspect_pii("Warmup check Alice Johnson alice@example.com", policy=pol)
            ev_tv = _eval_slice(
                tune_val,
                lambda txt, _p=pol: (lambda r: (r.has_pii, r.entities, r.timed_out))(
                    pii_mod.inspect_pii(txt, policy=_p)
                ),
            )
            key = (round(ev_tv["f1"], 4), round(ev_tv["precision"], 4), p_th)
            if key > best_key:
                best_key = key
                best_th, best_pth = ent_th, p_th

    pol_regex_only = pii_mod.PrivacyPolicy(
        detector_enabled=False,
        entropy_enabled=True,
        entropy_threshold=best_th,
    )
    pol_presidio = pii_mod.PrivacyPolicy(
        detector_enabled=True,
        detector_backend="presidio",
        detector_budget_ms=20.0,
        presidio_person_score_threshold=best_pth,
        entropy_enabled=True,
        entropy_threshold=best_th,
    )
    pii_mod.inspect_pii("Warmup check Alice Johnson alice@example.com", policy=pol_presidio)

    regex_test = _eval_slice(
        test_rows,
        lambda txt: (lambda r: (r.has_pii, r.entities, r.timed_out))(pii_mod.inspect_pii(txt, policy=pol_regex_only)),
    )
    presidio_test = _eval_slice(
        test_rows,
        lambda txt: (lambda r: (r.has_pii, r.entities, r.timed_out))(pii_mod.inspect_pii(txt, policy=pol_presidio)),
    )

    out = {
        "selected_entropy_threshold_on_tune_val": best_th,
        "selected_person_threshold_on_tune_val": best_pth,
        "tune_val_n": len(tune_val),
        "test_regex_plus_entropy_only": regex_test,
        "test_with_presidio_20ms_budget": presidio_test,
    }
    out_path = ROOT / "eval" / "pii" / "pii_results.json"
    out_path.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")

    print(f"\n=== Upgraded PII Results (Held-Out Test n={len(test_rows)}, tuned entropy_th={best_th}) ===")
    for label, d in (("Regex + Entropy Only", regex_test), ("Regex + Entropy + Presidio (20ms budget)", presidio_test)):
        print(
            f"\n[{label}] P={d['precision']:.3f} R={d['recall']:.3f} F1={d['f1']:.3f} "
            f"FP={d['fp']} FN={d['fn']} clean_FP={d['clean_fp']}/{d['clean_total']} ({d['clean_fp_rate'] * 100:.2f}%) "
            f"p50={d['latency_p50_ms']}ms p95={d['latency_p95_ms']}ms timeouts={d['timed_out_count']}"
        )
        for cat, m in d["per_entity_recall"].items():
            print(
                f"  {cat:15s}: P={m['precision']:.3f} ({m['tp']}/{m['tp'] + m['fp']}) "
                f"R={m['recall']:.3f} ({m['tp']}/{m['total']}) CI={m['recall_ci95']}"
            )
        print("  FP by clean category:", d["neg_false_positives_by_cat"])


if __name__ == "__main__":
    main()
