"""Evaluate trained routers & learned cascade verifier on 4,000 deduplicated prompts.

Enforces docs/accuracy/router-decision-rule.md:
- All hyperparameters, calibrators, thresholds, and cascade bands tuned on val only.
- Evaluated once on held-out test (n=1,000) with 95% paired-bootstrap CIs.

Usage:
  .venv/bin/python eval/eval_router_4000.py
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

from eval.collect_4000_labels import QUESTIONS_4000_PATH  # noqa: E402
from eval.learned_cascade import (  # noqa: E402
    LearnedAnswerVerifier,
    structural_prompt_features,
    verifier_feature_matrix,
)
from eval.public_router_eval import (  # noqa: E402
    DEFAULT_CACHE_PATH,
    DEFAULT_LOGPROBS_PATH,
    _eval_choice_vectors,
    _load_cached_logprobs,
    _tune_threshold_on_val,
    compare_models_on_records,
    tune_and_compare_cascade,
)
from experimental.router import (  # noqa: E402
    EmbeddingMLPRouter,
    EmbeddingRouter,
    PairwisePreferenceRouter,
    Router,
    bootstrap_diff_ci,
    brier_score,
    cross_val_select_calibrator,
    log_loss,
)
from gateway.text import SentenceTransformerEmbedder  # noqa: E402


def _load_4000_labeled(
    small_model: str = "qwen2.5:0.5b",
    large_model: str = "llama3.2:3b",
) -> list[dict[str, Any]]:
    items = [json.loads(ln) for ln in QUESTIONS_4000_PATH.read_text(encoding="utf-8").splitlines() if ln.strip()]
    raw_cache: dict[tuple[str, str, str], dict[str, Any]] = {}
    for ln in DEFAULT_CACHE_PATH.read_text(encoding="utf-8").splitlines():
        if ln.strip():
            rec = json.loads(ln)
            raw_cache[(str(rec["id"]), str(rec["tier"]), str(rec["model"]))] = rec
    lp_map = _load_cached_logprobs(DEFAULT_LOGPROBS_PATH)
    labeled: list[dict[str, Any]] = []
    missing = 0
    for it in items:
        qid = str(it["id"])
        sm = raw_cache.get((qid, "small", small_model))
        lg = raw_cache.get((qid, "large", large_model))
        if sm is None or lg is None:
            missing += 1
            continue
        sm_copy = dict(sm)
        if sm_copy.get("mean_logprob") is None and qid in lp_map:
            sm_copy["mean_logprob"] = lp_map[qid]
        labeled.append(
            {
                **it,
                "small": sm_copy,
                "large": dict(lg),
                "y_hard": int((not sm_copy["correct"]) and bool(lg["correct"])),
            }
        )
    if missing:
        raise RuntimeError(f"{missing} items in questions_4000.jsonl lack small/large cached outputs.")
    return labeled


def _encode_texts(embedder: SentenceTransformerEmbedder, texts: list[str]) -> np.ndarray:
    return np.vstack([embedder.embed(t) for t in texts])


def run_eval_4000() -> dict[str, Any]:
    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    small_cfg, large_cfg = cfg["models"]["small"], cfg["models"]["large"]
    lambda_cost = float(cfg.get("router", {}).get("lambda_cost", 60.0))

    rows = _load_4000_labeled()
    tr = [r for r in rows if r["split"] == "train"]
    va = [r for r in rows if r["split"] == "val"]
    te = [r for r in rows if r["split"] == "test"]

    tr_q, va_q, te_q = [r["raw_question"] for r in tr], [r["raw_question"] for r in va], [r["raw_question"] for r in te]
    tr_y = np.array([r["y_hard"] for r in tr], dtype=float)
    va_y = np.array([r["y_hard"] for r in va], dtype=float)
    te_y = np.array([r["y_hard"] for r in te], dtype=float)
    tr_sm = np.array([float(bool(r["small"]["correct"])) for r in tr], dtype=float)
    tr_lg = np.array([float(bool(r["large"]["correct"])) for r in tr], dtype=float)
    va_sm = np.array([float(bool(r["small"]["correct"])) for r in va], dtype=float)

    embedder = SentenceTransformerEmbedder("all-MiniLM-L6-v2")
    Xq_tr, Xq_va, Xq_te = _encode_texts(embedder, tr_q), _encode_texts(embedder, va_q), _encode_texts(embedder, te_q)
    Sf_tr, Sf_va, Sf_te = (
        structural_prompt_features(tr_q),
        structural_prompt_features(va_q),
        structural_prompt_features(te_q),
    )
    Xhyb_tr = np.hstack([Xq_tr, Sf_tr])
    Xhyb_va = np.hstack([Xq_va, Sf_va])
    Xhyb_te = np.hstack([Xq_te, Sf_te])

    candidates: dict[str, tuple[np.ndarray, np.ndarray, str]] = {}

    # 1. General hashed logreg
    r_hash = Router(use_length=False, lambda_cost=lambda_cost)
    r_hash.fit(tr_q, tr_y, epochs=400, lr=0.6, l2=1e-3)
    candidates["current_logreg"] = (
        np.array([r_hash.raw_p_hard(t) for t in va_q]),
        np.array([r_hash.raw_p_hard(t) for t in te_q]),
        "default",
    )

    # 2. Validation-selected frozen-embedding logreg
    best_emb: tuple[float, np.ndarray, np.ndarray, str] | None = None
    for l2 in (1e-4, 1e-3, 1e-2, 5e-2):
        m = EmbeddingRouter(embedder=embedder)
        m.fit(tr_q, tr_y, epochs=500, lr=1.0, l2=l2, X_precomputed=Xq_tr)
        vr = np.array([m.raw_p_hard(t, vec=Xq_va[i]) for i, t in enumerate(va_q)])
        ll = log_loss(vr, va_y)
        if best_emb is None or ll < best_emb[0]:
            tr_p = np.array([m.raw_p_hard(t, vec=Xq_te[i]) for i, t in enumerate(te_q)])
            best_emb = (ll, vr, tr_p, f"l2={l2}")
    assert best_emb is not None
    candidates["embedding_logreg"] = (best_emb[1], best_emb[2], best_emb[3])

    # 3. Validation-selected embedding MLP
    best_mlp: tuple[float, np.ndarray, np.ndarray, str] | None = None
    for hdim, l2 in ((32, 1e-3), (48, 5e-3), (64, 1e-2), (64, 5e-2)):
        m = EmbeddingMLPRouter(embedder=embedder, hidden_dim=hdim, seed=42)
        m.fit(tr_q, tr_y, epochs=400, lr=0.04, l2=l2, X_precomputed=Xq_tr)
        vr = np.array([m.raw_p_hard(t, vec=Xq_va[i]) for i, t in enumerate(va_q)])
        ll = log_loss(vr, va_y)
        if best_mlp is None or ll < best_mlp[0]:
            tr_p = np.array([m.raw_p_hard(t, vec=Xq_te[i]) for i, t in enumerate(te_q)])
            best_mlp = (ll, vr, tr_p, f"h={hdim},l2={l2}")
    assert best_mlp is not None
    candidates["embedding_mlp"] = (best_mlp[1], best_mlp[2], best_mlp[3])

    # 4. Validation-selected pairwise preference router
    best_pair: tuple[float, np.ndarray, np.ndarray, str] | None = None
    for pw in (0.5, 1.0, 2.0, 3.0):
        m = PairwisePreferenceRouter(embedder=embedder)
        m.fit(tr_q, tr_sm, tr_lg, epochs=500, lr=0.8, l2=1e-3, pairwise_weight=pw, X_precomputed=Xq_tr)
        vr = np.array([m.raw_p_hard(t, vec=Xq_va[i]) for i, t in enumerate(va_q)])
        ll = log_loss(vr, va_y)
        if best_pair is None or ll < best_pair[0]:
            tr_p = np.array([m.raw_p_hard(t, vec=Xq_te[i]) for i, t in enumerate(te_q)])
            best_pair = (ll, vr, tr_p, f"pw={pw}")
    assert best_pair is not None
    candidates["pairwise_preference"] = (best_pair[1], best_pair[2], best_pair[3])

    # 5. Hybrid embedding + structural features preference router
    best_hyb: tuple[float, np.ndarray, np.ndarray, str] | None = None
    for pw in (1.0, 2.0):
        for l2 in (1e-3, 1e-2):
            m = PairwisePreferenceRouter(embedder=embedder)
            m.fit(tr_q, tr_sm, tr_lg, epochs=500, lr=0.8, l2=l2, pairwise_weight=pw, X_precomputed=Xhyb_tr)
            vr = np.array([m.raw_p_hard(t, vec=Xhyb_va[i]) for i, t in enumerate(va_q)])
            ll = log_loss(vr, va_y)
            if best_hyb is None or ll < best_hyb[0]:
                tr_p = np.array([m.raw_p_hard(t, vec=Xhyb_te[i]) for i, t in enumerate(te_q)])
                best_hyb = (ll, vr, tr_p, f"hybrid pw={pw},l2={l2}")
    assert best_hyb is not None
    candidates["reward_hybrid"] = (best_hyb[1], best_hyb[2], best_hyb[3])

    # 6. Small-model token logprob confidence
    if all(r["small"].get("mean_logprob") is not None for r in (*va, *te)):
        candidates["small_confidence"] = (
            np.array([1.0 - math.exp(min(0.0, float(r["small"]["mean_logprob"]))) for r in va]),
            np.array([1.0 - math.exp(min(0.0, float(r["small"]["mean_logprob"]))) for r in te]),
            "mean_logprob",
        )

    # Calibrate and select threshold on val
    cal_reports: dict[str, Any] = {}
    val_cal: dict[str, np.ndarray] = {}
    test_cal: dict[str, np.ndarray] = {}
    thresholds: dict[str, float] = {}
    for name, (v_raw, t_raw, hp) in candidates.items():
        chosen, cal_obj, cv_rep = cross_val_select_calibrator(v_raw, va_y, n_splits=5, seed=42)
        vc = cal_obj.predict(v_raw) if cal_obj is not None else v_raw
        tc = cal_obj.predict(t_raw) if cal_obj is not None else t_raw
        val_cal[name], test_cal[name] = vc, tc
        th, val_u = _tune_threshold_on_val(va, vc, small_cfg, large_cfg, lambda_cost=lambda_cost)
        thresholds[name] = th
        cal_reports[name] = {
            "hparams": hp,
            **cv_rep,
            "val_utility_at_threshold": val_u,
            "test_brier": round(brier_score(tc, te_y), 6),
            "test_logloss": round(log_loss(tc, te_y), 6),
        }

    probs_by_id = {n: {r["id"]: float(arr[i]) for i, r in enumerate(te)} for n, arr in test_cal.items()}
    summary = compare_models_on_records(te, small_cfg, large_cfg, probs_by_id, thresholds, n_boot=2000)

    # Learned cascade verifier trained strictly on small train outputs
    Xa_tr = _encode_texts(embedder, [str(r["small"]["raw_text"]) for r in tr])
    Xa_va = _encode_texts(embedder, [str(r["small"]["raw_text"]) for r in va])
    Xa_te = _encode_texts(embedder, [str(r["small"]["raw_text"]) for r in te])
    Xvf_tr = verifier_feature_matrix(tr, Xq_tr, Xa_tr)
    Xvf_va = verifier_feature_matrix(va, Xq_va, Xa_va)
    Xvf_te = verifier_feature_matrix(te, Xq_te, Xa_te)
    verifier = LearnedAnswerVerifier()
    verifier.fit(Xvf_tr, tr_sm)
    best_vth, best_vbrier = 0.65, 1e9
    va_vp = verifier.predict_correct_proba(Xvf_va)
    for vth in (0.50, 0.55, 0.60, 0.65, 0.70, 0.75):
        v_acc = float(np.mean((va_vp >= vth) == (va_sm >= 0.5)))
        score = -v_acc
        if score < best_vbrier:
            best_vbrier, best_vth = score, vth
    verifier.confidence_threshold = best_vth
    vmap_va = verifier.to_verification_map(va, Xvf_va)
    vmap_te = verifier.to_verification_map(te, Xvf_te)

    # Paired bootstrap check of learned-verifier cascade vs single-shot on test
    cascade_cmp: dict[str, Any] = {}
    for name in candidates:
        res = tune_and_compare_cascade(
            va,
            te,
            {r["id"]: float(val_cal[name][i]) for i, r in enumerate(va)},
            probs_by_id[name],
            small_cfg,
            large_cfg,
            single_shot_th=thresholds[name],
            verifier_map_val=vmap_va,
            verifier_map_test=vmap_te,
        )
        # Paired bootstrap accuracy & cost difference between cascade and single-shot on test
        th = thresholds[name]
        lo, hi = res["tuned_band"]["band_low"], res["tuned_band"]["band_high"]
        ss_choices = [probs_by_id[name][r["id"]] >= th for r in te]
        cas_choices = [
            True
            if probs_by_id[name][r["id"]] > hi
            else (False if probs_by_id[name][r["id"]] < lo else (not vmap_te[r["id"]].confident))
            for r in te
        ]
        ss_acc, ss_cost = _eval_choice_vectors(te, ss_choices, small_cfg, large_cfg)
        cas_acc, cas_cost = _eval_choice_vectors(te, cas_choices, small_cfg, large_cfg)
        acc_diff = bootstrap_diff_ci(cas_acc, ss_acc, n_boot=2000, seed=42)
        cost_diff = bootstrap_diff_ci(cas_cost * 1000.0, ss_cost * 1000.0, n_boot=2000, seed=42)
        rule2_pass = bool(acc_diff["ci_low"] > 0.0 and cas_cost.sum() <= ss_cost.sum() * 1.15) or bool(
            acc_diff["ci_low"] >= -0.005 and cost_diff["ci_high"] < 0.0
        )
        cascade_cmp[name] = {
            **res,
            "verifier_th": best_vth,
            "acc_diff_vs_ss_ci95": acc_diff,
            "cost_diff_per_1k_ci95": cost_diff,
            "rule2_pass": rule2_pass,
        }

    large_cost = float(summary["always_large"]["cost_per_1k"])
    rule1_winners = [
        n
        for n in candidates
        if n != "small_confidence"
        and bool(summary[n]["vs_random_diff_ci95"]["beats_random_with_ci"])
        and float(summary[n]["cost_per_1k"]) < large_cost
    ]
    rule2_winners = [n for n, d in cascade_cmp.items() if d["rule2_pass"]]

    per_source: dict[str, Any] = {}
    for src in sorted({r["source"] for r in te}):
        sub = [r for r in te if r["source"] == src]
        per_source[src] = compare_models_on_records(sub, small_cfg, large_cfg, probs_by_id, thresholds, n_boot=1000)

    out = {
        "dataset": str(QUESTIONS_4000_PATH.relative_to(ROOT)),
        "splits": {"train": len(tr), "val": len(va), "test": len(te)},
        "positive_rate_y_hard": {
            "train": float(np.mean(tr_y)),
            "val": float(np.mean(va_y)),
            "test": float(np.mean(te_y)),
        },
        "calibration_cv": cal_reports,
        "test_summary": summary,
        "per_source_test": per_source,
        "learned_cascade_comparison": cascade_cmp,
        "rule1_winners": rule1_winners,
        "rule2_winners": rule2_winners,
        "promote_live_router": bool(rule1_winners),
        "promote_cascade": bool(rule2_winners),
    }
    (ROOT / "eval" / "router_4000_results.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")

    print(f"\n=== Held-Out Test Results (n={len(te)}) ===")
    for k, m in summary.items():
        ci = m["accuracy_ci95"]
        diff = m.get("vs_random_diff_ci95")
        ds = (
            f" diff={diff['mean_diff']:+.4f} [{diff['ci_low']:+.4f},{diff['ci_high']:+.4f}] "
            f"win={diff['beats_random_with_ci']}"
            if diff
            else ""
        )
        print(
            f"  {k:32s} acc={m['accuracy'] * 100:5.1f}% [{ci[0] * 100:4.1f},{ci[1] * 100:4.1f}] "
            f"cost=${m['cost_per_1k']:.3f}/1k share={m['large_share'] * 100:5.1f}%{ds}"
        )
    print(f"\nRule 1 (Router vs equal-share random @ lower cost) winners: {rule1_winners}")
    print(f"Rule 2 (Learned Cascade vs single-shot) winners: {rule2_winners}")
    return out


if __name__ == "__main__":
    run_eval_4000()
