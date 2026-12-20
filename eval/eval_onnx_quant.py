"""Evaluate PyTorch CPU, ONNX FP32, and ONNX INT8 embeddings on held-out pairs and latency.

Usage:
  .venv/bin/python eval/eval_onnx_quant.py
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from eval.eval_embedders import (  # noqa: E402
    _metrics_from_records,
    _pair_records,
    build_domain_extractors,
    load_pairs,
    pick_threshold_validated,
)
from eval.load_test import get_machine_specs  # noqa: E402
from gateway.text import (  # noqa: E402
    ONNXEmbedder,
    SentenceTransformerEmbedder,
)

OUT_PATH = ROOT / "eval" / "onnx_quant_results.json"


def _benchmark_latency(embedder: Any, sample_texts: list[str], *, repeats: int = 2) -> dict[str, Any]:
    # Warmup
    _ = embedder.embed(sample_texts[0])
    _ = embedder.embed_batch(sample_texts)

    single_ms: list[float] = []
    for _ in range(repeats):
        for txt in sample_texts:
            t0 = time.perf_counter()
            _ = embedder.embed(txt)
            single_ms.append((time.perf_counter() - t0) * 1000.0)

    batch_totals_ms: list[float] = []
    for _ in range(max(4, repeats * 2)):
        t0 = time.perf_counter()
        _ = embedder.embed_batch(sample_texts)
        batch_totals_ms.append((time.perf_counter() - t0) * 1000.0)

    s_arr = np.asarray(single_ms, dtype=float)
    b_arr = np.asarray(batch_totals_ms, dtype=float)
    b_mean_ms = float(np.mean(b_arr))
    return {
        "n_unique": len(sample_texts),
        "single_mean_ms": round(float(np.mean(s_arr)), 3),
        "single_p50_ms": round(float(np.percentile(s_arr, 50)), 3),
        "single_p95_ms": round(float(np.percentile(s_arr, 95)), 3),
        "batch_size": len(sample_texts),
        "batch_mean_ms": round(b_mean_ms, 3),
        "batch_per_query_ms": round(b_mean_ms / max(1, len(sample_texts)), 3),
    }


def _eval_backend(
    label: str,
    embedder: Any,
    tune_rows: list[dict[str, Any]],
    val_rows: list[dict[str, Any]],
    test_rows: list[dict[str, Any]],
    extractors: dict[str, Any],
    ref_vecs: list[np.ndarray],
    sample_texts: list[str],
) -> dict[str, Any]:
    lat = _benchmark_latency(embedder, sample_texts)
    test_vecs = embedder.embed_batch(sample_texts)
    cos_sims = [float(np.dot(a, b)) for a, b in zip(ref_vecs, test_vecs)]

    tune_recs = _pair_records(embedder, tune_rows, extractors=extractors, stage2_kind="lexical")
    val_recs = _pair_records(embedder, val_rows, extractors=extractors, stage2_kind="lexical")
    test_recs = _pair_records(embedder, test_rows, extractors=extractors, stage2_kind="lexical")

    sel = pick_threshold_validated(
        embedder,
        tune_rows,
        val_rows,
        use_stage1=True,
        use_stage2=True,
        stage2_kind="lexical",
        tune_records=tune_recs,
        val_records=val_recs,
    )
    th = float(sel["threshold"])
    modes = {
        "no_guard": _metrics_from_records(test_recs, th, use_stage1=False, use_stage2=False),
        "stage1_only": _metrics_from_records(test_recs, th, use_stage1=True, use_stage2=False),
        "stage1+stage2": _metrics_from_records(test_recs, th, use_stage1=True, use_stage2=True),
    }
    onnx_path = getattr(embedder, "onnx_path", None)
    size_mb = round(Path(onnx_path).stat().st_size / (1024 * 1024), 2) if onnx_path else None
    return {
        "label": label,
        "embedder_name": getattr(embedder, "name", label),
        "embedder_version": getattr(embedder, "version", label),
        "model_size_mb": size_mb,
        "cosine_vs_pytorch_mean": round(float(np.mean(cos_sims)), 5),
        "cosine_vs_pytorch_min": round(float(np.min(cos_sims)), 5),
        "selected_threshold": th,
        "latency": lat,
        "test_metrics": modes,
    }


def main() -> None:
    rows = load_pairs()
    tune_rows = [r for r in rows if r["split"] == "tune"]
    val_rows = [r for r in rows if r["split"] == "validation"]
    test_rows = [r for r in rows if r["split"] == "test"]
    sample_texts = list(dict.fromkeys([r["a"] for r in test_rows]))[:64]
    extractors = build_domain_extractors()

    pt_emb = SentenceTransformerEmbedder("all-MiniLM-L6-v2", device="cpu", max_length=256)
    fp32_emb = ONNXEmbedder("all-MiniLM-L6-v2", max_length=256, quantize=False)
    int8_emb = ONNXEmbedder("all-MiniLM-L6-v2", max_length=256, quantize="uint8")

    ref_vecs = pt_emb.embed_batch(sample_texts)

    pt_res = _eval_backend("pytorch_cpu", pt_emb, tune_rows, val_rows, test_rows, extractors, ref_vecs, sample_texts)
    fp32_res = _eval_backend("onnx_fp32", fp32_emb, tune_rows, val_rows, test_rows, extractors, ref_vecs, sample_texts)
    int8_res = _eval_backend("onnx_int8", int8_emb, tune_rows, val_rows, test_rows, extractors, ref_vecs, sample_texts)

    f1_fp32 = float(fp32_res["test_metrics"]["stage1+stage2"]["f1"])
    f1_int8 = float(int8_res["test_metrics"]["stage1+stage2"]["f1"])
    f1_diff = round(f1_int8 - f1_fp32, 4)
    f1_within_1pt = abs(f1_diff) <= 0.01

    fp32_single = float(fp32_res["latency"]["single_mean_ms"])
    int8_single = float(int8_res["latency"]["single_mean_ms"])
    fp32_batch = float(fp32_res["latency"]["batch_mean_ms"])
    int8_batch = float(int8_res["latency"]["batch_mean_ms"])

    payload = {
        "machine_specs": get_machine_specs(),
        "dataset": "eval/pairs/pairs.jsonl",
        "splits": {"tune": len(tune_rows), "validation": len(val_rows), "test": len(test_rows)},
        "max_allowed_f1_drop": 0.01,
        "backends": {
            "pytorch_cpu": pt_res,
            "onnx_fp32": fp32_res,
            "onnx_int8": int8_res,
        },
        "comparison": {
            "f1_fp32": f1_fp32,
            "f1_int8": f1_int8,
            "f1_delta_int8_minus_fp32": f1_diff,
            "within_1pt_f1_gate": f1_within_1pt,
            "single_speedup_vs_fp32": round(fp32_single / max(1e-6, int8_single), 3),
            "batch_speedup_vs_fp32": round(fp32_batch / max(1e-6, int8_batch), 3),
            "recommended_for_cpu": bool(f1_within_1pt and int8_single <= fp32_single * 1.05),
        },
    }
    OUT_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")

    for name in ("pytorch_cpu", "onnx_fp32", "onnx_int8"):
        b = payload["backends"][name]
        m = b["test_metrics"]["stage1+stage2"]
        lt = b["latency"]
        print(
            f"{name:12s} | single={lt['single_mean_ms']:6.3f}ms p95={lt['single_p95_ms']:6.3f}ms "
            f"| batch64={lt['batch_per_query_ms']:5.3f}ms/q | P={m['precision']:.4f} R={m['recall']:.4f} "
            f"F1={m['f1']:.4f} wrong={m['wrong_hits']} | cos={b['cosine_vs_pytorch_mean']:.5f}"
        )
    print(f"Gate (|dF1| <= 0.01): {payload['comparison']}")


if __name__ == "__main__":
    main()
