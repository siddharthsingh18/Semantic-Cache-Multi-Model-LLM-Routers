# Analytics Data Map & Baseline (`docs/analytics/data-map.md`)

Verified schemas, sample values, provenance classifications, and pre-implementation baseline recorded before building `/analytics`.

## 0. Baseline Measurements (Before `/analytics`)

| Metric | Command | Measured Baseline |
|---|---|---|
| **Core / Initial JS (gzip)** | `npm --prefix frontend run build` | `133.36 kB` (`main` `21.90 kB` + `react` `32.81 kB` + `vendor-data` `24.32 kB` + `vendor-react` `54.33 kB`) |
| **Entry CSS (gzip)** | `npm --prefix frontend run build` | `main` `5.52 kB` + `global` `4.95 kB` |
| **Lazy Route / Viz Chunks** | `npm --prefix frontend run build` | `GatewayOrb` `13.91 kB`, `OverviewPopulatedView` `7.87 kB`, `LogPage` `7.04 kB`, `SettingsPage` `6.16 kB`, `AskPage` `3.28 kB` |
| **Lighthouse mobile `/`** | `npm --prefix frontend run check:lighthouse` | **Performance `95` · Accessibility `100` · LCP `2.9 s` · CLS `0.002`** |

---

## 1. Saved File Sources (`eval/` & `models/`)

### 1.1 `eval/results.json` — **Simulated**
Synthetic Zipf SaaS replay (`n_requests=3000`, `n_unique_phrasings=2327`, `share_easy=0.5463`) using `config.json` synthetic cost/latency profiles.
- `warmup[]`: `{ n: 10, hit_rate: 0.1 } .. { n: 3000, hit_rate: 0.8673 }` (`11` points)
- `configs.<strategy>`: `Always large model`, `Always small model`, `Router`, `Router + cache (no guard)`, `Router + cache + slot guard`, `Perfect router (upper bound)` — each `{ cost_per_1k: 0.5659, accuracy: 0.9543, p50_ms: 4.55, p95_ms: 6013.42, cache_hit_rate: 0.8673, wrong_cache_hits: 0, share_large: 0.6206, accuracy_easy, accuracy_hard }`
- `multi_seed.<strategy>.<metric>`: `{ mean, min, max }` over `10` seeds for `cost_per_1k`, `accuracy`, `p50_ms`, `p95_ms`, `cache_hit_rate`, `wrong_cache_hits` (e.g., guarded `$0.5293 [$0.4586–$0.5783]`)
- `wrong_hit_examples[]`: `[query, cached_from, similarity]`
- `router_sweep[]` (`13` thresholds `0.02..0.98`): `{ threshold, cost_per_1k, accuracy }`
- `cache_sweep`: `{ thresholds: [0.5..0.99], no_guard: { hit_rate[], wrong_hits[], accuracy[] }, guard: { ... } }`
- `router_training`: summary of `v1`/`v2`/`v3` validation & test accuracies and Brier scores

### 1.2 `eval/embedder_results.json` — **Measured (public/curated multi-domain pairs)**
Held-out cache pair ablation over `eval/pairs/pairs.jsonl` (`n_total_pairs=635`: `n_tune=222`, `n_validation=206`, `n_test=207`; domains `saas`, `ecommerce`, `general_knowledge`, `math`).
- `embedders.<name>` (`tfidf`, `hashing`, `all-MiniLM-L6-v2`, `all-MiniLM-L6-v2+ms-marco-ce`):
  - `stage2_kind` (`"lexical"` | `"cross-encoder"`), `stage2_model` (`null` | `"cross-encoder/ms-marco-MiniLM-L-6-v2"`)
  - `selected`: `{ threshold: 0.3, target_met: true, min_precision_target: 0.99, tune_metrics, validation_metrics }`
  - `test_ablation.<stage>` (`no_guard`, `stage1_only`, `stage2_only`, `stage1+stage2`): `{ threshold, precision, precision_ci95: [0.941, 0.9981], recall, recall_ci95: [0.8716, 0.9713], f1, wrong_hits: 1, tp: 91, fp: 1, tn: 109, fn: 6, total: 207, grey_zone_candidates: 9, grey_zone_rate: 0.0435, grey_zone_candidate_share: 0.0957, latency: { mean_ms, p50_ms: 5.5313, p95_ms: 7.6056, n_queries: 207 } }`
  - `test_ablation_reselected.<stage>`: independently validation-tuned threshold per ablation arm (adds `target_met`)

### 1.3 `eval/public_router_results.json` — **Measured (public data, Experimental router)**
1,600 stratified public QA items (`gsm8k`, `mmlu`, `commonsense_qa`, `ai2_arc`; `splits: { train: 800, val: 400, test: 400 }`), real local Ollama completions (`small: "qwen2.5:0.5b"`, `large: "llama3.2:3b"`), token pricing modeled via `config.json`.
- `positive_rate_y_hard`: `{ train: 0.31875, val: 0.315, test: 0.3625 }`
- `calibration_cv.<model>`: `{ chosen: "platt"|"none", cv_logloss: {none, platt, isotonic}, cv_brier: {...}, isotonic_in_fold_logloss, isotonic_out_fold_logloss, isotonic_overfit_gap, rejected_isotonic_overfit: true, test_brier_raw, test_brier_calibrated, test_logloss_raw, test_logloss_calibrated }`
- `test_summary.<strategy>`: `{ accuracy, cost_per_1k, large_share, accuracy_ci95: [lo, hi], cost_per_1k_ci95, threshold?, brier_score?, log_loss?, vs_random_diff_ci95?: { mean_diff, ci_low, ci_high, beats_random_with_ci } }` (accompanied by matched `random_at_<model>_share`)
- `any_router_beats_random_with_ci`: `false`
- `per_source_test.<source>`: identical metrics map per benchmark (`ai2_arc`, `commonsense_qa`, `gsm8k`, `mmlu`, `n=100` each)
- `cascade_comparison.<model>`: `{ tuned_band: {band_low, band_high}, single_shot: {...}, cascade: {...}, cascade_wins: bool, default_cascade_enabled: false }`
- `threshold_sweeps.<model>[]` (`38` points): `{ threshold, accuracy, cost_per_1k, large_share }`
