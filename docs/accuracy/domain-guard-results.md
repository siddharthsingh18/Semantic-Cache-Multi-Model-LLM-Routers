# Step 3 Cache Guard Hardening & Multi-Domain Results

Date: 2026-12-21  
Commands:
```bash
.venv/bin/python eval/eval_embedders.py
.venv/bin/python eval/pairs/build_domain_pairs.py
.venv/bin/python eval/pairs/eval_new_domains.py
```

## 1. Existing 207-Pair Benchmark (`eval/embedder_results.json`, `n_test = 207`)

Previously, 1 subtle wrong hit (`mp-0095`: `"What is the speed of sound in m/s?"` vs `"What is the speed of sound in km/h?"`) leaked through both Stage 1 and Stage 2. Adding general requested/bare unit extraction (`extract_requested_units`, `extract_version_or_section_refs`) eliminated the leak across every evaluated embedder:

| Embedder | Mode | Precision (95% CI) | Recall (95% CI) | F1 | Wrong Hits |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `tfidf` | `no_guard` | `0.3533` `[0.2848, 0.4283]` | `0.6082` `[0.5088, 0.6995]` | `0.4470` | `108` |
| `tfidf` | `stage1+stage2` | `1.0000` `[0.9273, 1.0000]` | `0.5052` `[0.4074, 0.6025]` | `0.6712` | `0` |
| `hashing` | `no_guard` | `0.3290` `[0.2600, 0.4064]` | `0.5258` `[0.4273, 0.6223]` | `0.4048` | `104` |
| `hashing` | `stage1+stage2` | `1.0000` `[0.9259, 1.0000]` | `0.4948` `[0.3975, 0.5926]` | `0.6621` | `0` |
| `all-MiniLM-L6-v2` | `no_guard` | `0.4686` `[0.4018, 0.5365]` | `1.0000` `[0.9619, 1.0000]` | `0.6382` | `110` |
| `all-MiniLM-L6-v2` | `stage1_only` | `1.0000` `[0.9603, 1.0000]` | `0.9588` `[0.8987, 0.9838]` | `0.9789` | `0` |
| `all-MiniLM-L6-v2` | `stage1+stage2` | `1.0000` `[0.9595, 1.0000]` | `0.9381` `[0.8716, 0.9713]` | `0.9681` | `0` |
| `all-MiniLM-L6-v2+ms-marco-ce` | `stage1+stage2` | `1.0000` `[0.9563, 1.0000]` | `0.8660` `[0.7841, 0.9200]` | `0.9282` | `0` |

## 2. New Domains: `code`, `clinical`, and `legal` (`eval/pairs/new_domain_results.json`)

Each domain has `130` pairs (`65` should-hit + `65` must-not-hit), split into `tune (26)`, `val (26)`, and held-out `test (78)` in `eval/pairs/code_clinical_legal_pairs.jsonl`. Results below are strictly on held-out `test` (`n = 78` per domain) using `all-MiniLM-L6-v2`:

| Domain | Config Mode | Threshold | Precision (95% CI) | Recall (95% CI) | F1 | Wrong Hits |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `code` | `no_guard` | `0.85` | `0.2128` `[0.1199, 0.3490]` | `0.2564` `[0.1457, 0.4108]` | `0.2326` | `37` |
| `code` | `stage1+stage2_policy_th` | `0.85` | `0.8750` `[0.5291, 0.9776]` | `0.1795` `[0.0898, 0.3267]` | `0.2979` | `1` |
| `code` | `stage1+stage2_tuned_th` | `0.45` | `0.9688` `[0.8426, 0.9945]` | `0.7949` `[0.6447, 0.8922]` | `0.8732` | `1` |
| `clinical` | `no_guard` | `0.92` | `0.0000` `[0.0000, 0.1843]` | `0.0000` `[0.0000, 0.0897]` | `0.0000` | `17` |
| `clinical` | `stage1+stage2_policy_th` | `0.92` | `1.0000` `[0.0000, 0.0000]` | `0.0000` `[0.0000, 0.0897]` | `0.0000` | `0` |
| `clinical` | `stage1+stage2_tuned_th` | `0.45` | `1.0000` `[0.8620, 1.0000]` | `0.6154` `[0.4590, 0.7511]` | `0.7619` | `0` |
| `legal` | `no_guard` | `0.92` | `0.0000` `[0.0000, 0.1332]` | `0.0000` `[0.0000, 0.0897]` | `0.0000` | `25` |
| `legal` | `stage1+stage2_policy_th` | `0.92` | `0.0000` `[0.0000, 0.7935]` | `0.0000` `[0.0000, 0.0897]` | `0.0000` | `1` |
| `legal` | `stage1+stage2_tuned_th` | `0.45` | `0.9714` `[0.8547, 0.9949]` | `0.8718` `[0.7329, 0.9440]` | `0.9189` | `1` |

## 3. Domain Safety Defaults & Limitations

- High threshold alone (`0.92`) does not protect unguarded semantic caching (`17` clinical wrong hits and `25` legal wrong hits leaked above `0.92` cosine similarity without the slot guard).
- At conservative policy thresholds (`0.92`), clinical and legal recall drops near `0.0`, while even guarded matching had `1` wrong hit on held-out `test` in `code` and `legal`. Therefore `domains/clinical/slots.yaml` and `domains/legal/slots.yaml` default to `recommended_enabled: false` (semantic caching disabled by default unless explicitly opted in with `cache.enabled = true`, which enforces `min_threshold = 0.92`, `require_exact_unit_match = true`, and emits a non-production-validated warning on startup and `GET /api/config`).
- `eval/export_live_labels.py` exports quarantined / thumbs-down pairs (`query`, `cached_query`, `guard_verdict`) and candidate `slots.yaml` rule proposals strictly targeted to `train`/`val` splits (`never_targets_test: true`, `auto_applied: false`).
