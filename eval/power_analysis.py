"""Paired-bootstrap power analysis on cached public QA outputs (zero model API calls).

Computes empirical test-set sample sizes N required to detect a +3.0 percentage-point
accuracy gain over equal-share random routing with >= 80% power (one-sided / lower 95%
paired-bootstrap CI > 0) across pooled test items and each benchmark separately.

Usage:
  .venv/bin/python eval/power_analysis.py
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from eval.public_router_eval import (  # noqa: E402
    DEFAULT_CACHE_PATH,
    DEFAULT_LOGPROBS_PATH,
    DEFAULT_QUESTIONS_1600_PATH,
    _load_cached_logprobs,
    _tune_threshold_on_val,
)
from experimental.router import (  # noqa: E402
    EmbeddingMLPRouter,
    EmbeddingRouter,
    PairwisePreferenceRouter,
    Router,
    cross_val_select_calibrator,
)
from gateway.text import SentenceTransformerEmbedder  # noqa: E402

DELTA_TARGET = 0.03
POWER_TARGET = 0.80
CANDIDATE_N = (100, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200, 1600, 2000)


def _load_cached_dataset() -> tuple[list[dict[str, Any]], dict[tuple[str, str], dict[str, Any]]]:
    items = [
        json.loads(ln) for ln in DEFAULT_QUESTIONS_1600_PATH.read_text(encoding="utf-8").splitlines() if ln.strip()
    ]
    raw_cache: dict[tuple[str, str], dict[str, Any]] = {}
    for ln in DEFAULT_CACHE_PATH.read_text(encoding="utf-8").splitlines():
        if not ln.strip():
            continue
        rec = json.loads(ln)
        raw_cache[(str(rec["id"]), str(rec["tier"]))] = rec
    lp_map = _load_cached_logprobs(DEFAULT_LOGPROBS_PATH)
    rows: list[dict[str, Any]] = []
    for it in items:
        sm = dict(raw_cache[(it["id"], "small")])
        lg = dict(raw_cache[(it["id"], "large")])
        if sm.get("mean_logprob") is None and it["id"] in lp_map:
            sm["mean_logprob"] = lp_map[it["id"]]
        rows.append(
            {
                **it,
                "small": sm,
                "large": lg,
                "y_hard": int((not sm["correct"]) and bool(lg["correct"])),
            }
        )
    return rows, raw_cache


def paired_diffs(rows: list[dict[str, Any]], choose_large: list[bool]) -> tuple[np.ndarray, float]:
    n = len(rows)
    if not n:
        return np.array([], dtype=float), 0.0
    share = sum(1 for x in choose_large if x) / n
    diffs = np.zeros(n, dtype=float)
    for i, (r, lg_flag) in enumerate(zip(rows, choose_large)):
        acc_sm = float(bool(r["small"]["correct"]))
        acc_lg = float(bool(r["large"]["correct"]))
        acc_r = acc_lg if lg_flag else acc_sm
        acc_rand = share * acc_lg + (1.0 - share) * acc_sm
        diffs[i] = acc_r - acc_rand
    return diffs, share


def bootstrap_power_for_diffs(
    diffs: np.ndarray,
    *,
    delta: float = DELTA_TARGET,
    n_grid: tuple[int, ...] = CANDIDATE_N,
    mc_trials: int = 300,
    boot_reps: int = 300,
    seed: int = 42,
) -> dict[str, Any]:
    sigma = float(np.std(diffs, ddof=1)) if diffs.size > 1 else 0.0
    mean_obs = float(np.mean(diffs)) if diffs.size else 0.0
    if sigma < 1e-9:
        return {
            "sigma": 0.0,
            "mean_obs": round(mean_obs, 4),
            "normal_approx_n": None,
            "bootstrap_n_80": None,
            "power_at_100": None,
            "power_at_400": None,
            "note": "degenerate_share (0% or 100% large routing gives zero paired variance)",
        }
    # Normal two-sided 95% CI (>0 -> z_alpha/2 = 1.96) at 80% power (z_beta = 0.8416)
    n_norm = math.ceil(((1.95996 + 0.84162) * sigma / delta) ** 2)
    shifted = diffs - mean_obs + delta
    rng = np.random.default_rng(seed)

    power_curve: dict[int, float] = {}
    chosen_n: int | None = None
    for n in n_grid:
        # Stop evaluating much larger N once 80% power and reference benchmarks (100, 400) are recorded
        if chosen_n is not None and n > 400 and n > chosen_n * 1.2:
            break
        # Keep temporary float buffer small (~10 MB) using per-trial 2D bootstrap matrix
        wins = 0
        for _ in range(mc_trials):
            sample = shifted[rng.integers(0, shifted.size, size=n)]
            boot_idx = rng.integers(0, n, size=(boot_reps, n))
            boot_means = sample[boot_idx].mean(axis=1)
            if float(np.quantile(boot_means, 0.025)) > 0.0:
                wins += 1
        pwr = wins / mc_trials
        power_curve[n] = round(pwr, 3)
        if chosen_n is None and pwr >= POWER_TARGET:
            chosen_n = n

    return {
        "sigma": round(sigma, 4),
        "mean_obs": round(mean_obs, 4),
        "normal_approx_n": n_norm,
        "bootstrap_n_80": chosen_n,
        "power_at_100": power_curve.get(100),
        "power_at_400": power_curve.get(400),
        "power_curve": power_curve,
    }


def main() -> None:
    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    small_cfg = cfg["models"]["small"]
    large_cfg = cfg["models"]["large"]
    lambda_cost = float(cfg.get("router", {}).get("lambda_cost", 60.0))

    rows, _ = _load_cached_dataset()
    train_rows = [r for r in rows if r["split"] == "train"]
    val_rows = [r for r in rows if r["split"] == "val"]
    test_rows = [r for r in rows if r["split"] == "test"]

    tr_x = [r["raw_question"] for r in train_rows]
    tr_y = np.array([r["y_hard"] for r in train_rows], dtype=float)
    tr_sm = np.array([float(bool(r["small"]["correct"])) for r in train_rows], dtype=float)
    tr_lg = np.array([float(bool(r["large"]["correct"])) for r in train_rows], dtype=float)
    va_x = [r["raw_question"] for r in val_rows]
    va_y = np.array([r["y_hard"] for r in val_rows], dtype=float)
    te_x = [r["raw_question"] for r in test_rows]

    embedder = SentenceTransformerEmbedder("all-MiniLM-L6-v2")
    X_tr = np.vstack([embedder.embed(t) for t in tr_x])
    X_va = np.vstack([embedder.embed(t) for t in va_x])
    X_te = np.vstack([embedder.embed(t) for t in te_x])

    cur_router = Router(use_length=False, lambda_cost=lambda_cost)
    cur_router.fit(tr_x, tr_y, epochs=400, lr=0.6, l2=1e-3)
    emb_router = EmbeddingRouter(embedder=embedder)
    emb_router.fit(tr_x, tr_y, epochs=500, lr=1.0, l2=1e-3, X_precomputed=X_tr)
    mlp_router = EmbeddingMLPRouter(embedder=embedder, hidden_dim=48, seed=42)
    mlp_router.fit(tr_x, tr_y, epochs=350, lr=0.04, l2=5e-3, X_precomputed=X_tr)
    pair_router = PairwisePreferenceRouter(embedder=embedder)
    pair_router.fit(tr_x, tr_sm, tr_lg, epochs=500, lr=0.8, l2=1e-3, pairwise_weight=1.0, X_precomputed=X_tr)

    raw_models = {
        "current_logreg": (
            np.array([cur_router.raw_p_hard(t) for t in va_x]),
            np.array([cur_router.raw_p_hard(t) for t in te_x]),
        ),
        "embedding_logreg": (
            np.array([emb_router.raw_p_hard(t, vec=X_va[i]) for i, t in enumerate(va_x)]),
            np.array([emb_router.raw_p_hard(t, vec=X_te[i]) for i, t in enumerate(te_x)]),
        ),
        "embedding_mlp": (
            np.array([mlp_router.raw_p_hard(t, vec=X_va[i]) for i, t in enumerate(va_x)]),
            np.array([mlp_router.raw_p_hard(t, vec=X_te[i]) for i, t in enumerate(te_x)]),
        ),
        "pairwise_preference": (
            np.array([pair_router.raw_p_hard(t, vec=X_va[i]) for i, t in enumerate(va_x)]),
            np.array([pair_router.raw_p_hard(t, vec=X_te[i]) for i, t in enumerate(te_x)]),
        ),
        "small_confidence": (
            np.array([1.0 - math.exp(min(0.0, float(r["small"]["mean_logprob"]))) for r in val_rows]),
            np.array([1.0 - math.exp(min(0.0, float(r["small"]["mean_logprob"]))) for r in test_rows]),
        ),
    }

    report: dict[str, Any] = {"delta_target": DELTA_TARGET, "power_target": POWER_TARGET, "routers": {}}
    sources = sorted({str(r["source"]) for r in test_rows})

    for name, (v_raw, t_raw) in raw_models.items():
        _, cal_obj, _ = cross_val_select_calibrator(v_raw, va_y, n_splits=5, seed=42)
        v_cal = cal_obj.predict(v_raw) if cal_obj is not None else v_raw
        t_cal = cal_obj.predict(t_raw) if cal_obj is not None else t_raw
        th_val, _ = _tune_threshold_on_val(val_rows, v_cal, small_cfg, large_cfg, lambda_cost=lambda_cost)
        th_med = float(np.median(v_cal))

        router_entry: dict[str, Any] = {"val_tuned": {}, "balanced_median_50pct": {}}
        for regime, th in (("val_tuned", th_val), ("balanced_median_50pct", th_med)):
            choices_all = [bool(p >= th) for p in t_cal]
            diffs_all, share_all = paired_diffs(test_rows, choices_all)
            pooled_stats = bootstrap_power_for_diffs(diffs_all)
            pooled_stats["large_share"] = round(share_all, 4)

            per_src: dict[str, Any] = {}
            for src in sources:
                idx_s = [i for i, r in enumerate(test_rows) if r["source"] == src]
                sub_rows = [test_rows[i] for i in idx_s]
                sub_choices = [choices_all[i] for i in idx_s]
                diffs_s, share_s = paired_diffs(sub_rows, sub_choices)
                st = bootstrap_power_for_diffs(diffs_s)
                st["large_share"] = round(share_s, 4)
                per_src[src] = st

            router_entry[regime] = {"threshold": round(th, 4), "pooled": pooled_stats, "per_source": per_src}
        report["routers"][name] = router_entry

    # Compute measured per-prompt timing from raw_outputs.jsonl for runtime estimation
    sm_lats = [float(r["small"]["latency_ms"]) for r in rows]
    lg_lats = [float(r["large"]["latency_ms"]) for r in rows]
    report["observed_ollama_latency_ms"] = {
        "small_mean_ms": round(float(np.mean(sm_lats)), 1),
        "large_mean_ms": round(float(np.mean(lg_lats)), 1),
        "combined_mean_ms": round(float(np.mean(sm_lats) + np.mean(lg_lats)), 1),
    }

    out_json = ROOT / "eval" / "power_analysis.json"
    out_json.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    print("=== Paired-Bootstrap Power Analysis (+3.0 pp vs equal-share random, 80% power) ===")
    for name, entry in report["routers"].items():
        vt = entry["val_tuned"]["pooled"]
        bm = entry["balanced_median_50pct"]["pooled"]
        print(
            f"\n[{name}] val-tuned (share={vt['large_share']:.1%}, sigma={vt['sigma']}): "
            f"pooled N_boot80={vt['bootstrap_n_80']} (N_norm={vt['normal_approx_n']}), "
            f"power@100={vt['power_at_100']}, power@400={vt['power_at_400']}"
        )
        for s, st in entry["val_tuned"]["per_source"].items():
            print(
                f"   per-source {s:15s}: share={st['large_share']:.1%} sigma={st['sigma']} "
                f"N_boot80={st['bootstrap_n_80']} (N_norm={st['normal_approx_n']})"
            )
        print(
            f"   @balanced-median (~50% share, sigma={bm['sigma']}): "
            f"pooled N_boot80={bm['bootstrap_n_80']} (N_norm={bm['normal_approx_n']})"
        )
        for s, st in entry["balanced_median_50pct"]["per_source"].items():
            print(
                f"   @balanced {s:15s}: share={st['large_share']:.1%} sigma={st['sigma']} "
                f"N_boot80={st['bootstrap_n_80']} (N_norm={st['normal_approx_n']})"
            )
    lat = report["observed_ollama_latency_ms"]
    print(
        f"\nObserved local Ollama mean latency per prompt: small={lat['small_mean_ms']}ms, "
        f"large={lat['large_mean_ms']}ms, total={lat['combined_mean_ms']}ms"
    )


if __name__ == "__main__":
    main()
