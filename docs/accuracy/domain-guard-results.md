# Cache Guard Ordered-Relation & Multi-Domain Results

Date: 2026-12-30  
Commands:
```bash
.venv/bin/python eval/eval_embedders.py
.venv/bin/python eval/pairs/build_domain_pairs.py
.venv/bin/python eval/pairs/eval_new_domains.py
```

## 1. Multi-Domain Pair Benchmark (`eval/embedder_results.json`, `715` pairs / `test n=207`)

Dataset splits: `262` tune, `246` validation, `207` held-out test (`507` generated, `208` hand-written including Step 5 `80` ordered-relation adversarial pairs across `saas`, `ecommerce`, `general_knowledge`, `math`).

| Embedder | Mode | Precision `[95% CI]` | Recall `[95% CI]` | F1 | Wrong Hits |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `tfidf` (`th=0.30`) | `no_guard` | `0.3434` `[0.2754, 0.4184]` | `0.5876` `[0.4882, 0.6804]` | `0.4335` | `109` |
| `tfidf` (`th=0.30`) | `stage1+stage2` | `1.0000` `[0.9273, 1.0000]` | `0.5052` `[0.4074, 0.6025]` | `0.6712` | `0` |
| `hashing` (`th=0.30`) | `no_guard` | `0.3290` `[0.2600, 0.4064]` | `0.5258` `[0.4273, 0.6223]` | `0.4048` | `104` |
| `hashing` (`th=0.30`) | `stage1+stage2` | `1.0000` `[0.9259, 1.0000]` | `0.4948` `[0.3975, 0.5926]` | `0.6621` | `0` |
| `all-MiniLM-L6-v2` (`th=0.30`) | `no_guard` | `0.4686` `[0.4018, 0.5365]` | `1.0000` `[0.9619, 1.0000]` | `0.6382` | `110` |
| `all-MiniLM-L6-v2` (`th=0.30`) | `stage1_only` | `1.0000` `[0.9603, 1.0000]` | `0.9588` `[0.8987, 0.9838]` | `0.9789` | `0` |
| `all-MiniLM-L6-v2` (`th=0.30`) | `stage1+stage2` | `1.0000` `[0.9595, 1.0000]` | `0.9381` `[0.8716, 0.9713]` | `0.9681` | `0` |
| `all-MiniLM-L6-v2+ms-marco-ce` | `stage1+stage2` | `1.0000` `[0.9563, 1.0000]` | `0.8660` `[0.7841, 0.9200]` | `0.9282` | `0` |

## 2. `code`, `clinical`, and `legal` Before vs After (`eval/pairs/new_domain_results.json`)

Each domain has `150` pairs (`450` total: `36` tune / `36` val / `78` test; `100` synthetic + `50` hand-written including `20` Step 5 ordered-relation pairs in tune/val per domain). Held-out `test` (`n = 78` per domain, `all-MiniLM-L6-v2`):

| Domain | Stage | Mode (`th`) | Precision `[95% CI]` | Recall `[95% CI]` | F1 | Wrong Hits | Latency `p50 / p95` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `code` | Before | `stage1+stage2_tuned` (`0.45`) | `0.9688` `[0.8426, 0.9945]` | `0.7949` `[0.6447, 0.8922]` | `0.8732` | `1` | — |
| **`code`** | **After** | `no_guard` (`0.85`) | `0.2128` `[0.1199, 0.3490]` | `0.2564` `[0.1457, 0.4108]` | `0.2326` | `37` | `6.018 / 6.636 ms` |
| **`code`** | **After** | `stage1+stage2_policy` (`0.85`) | `1.0000` `[0.6457, 1.0000]` | `0.1795` `[0.0898, 0.3267]` | `0.3043` | `0` | `6.134 / 6.825 ms` |
| **`code`** | **After** | **`stage1+stage2_tuned` (`0.45`)** | **`1.0000`** `[0.8897, 1.0000]` | `0.7949` `[0.6447, 0.8922]` | `0.8857` | **`0`** | `6.331 / 6.850 ms` |
| `clinical` | Before | `stage1+stage2_tuned` (`0.45`) | `1.0000` `[0.8620, 1.0000]` | `0.6154` `[0.4590, 0.7511]` | `0.7619` | `0` | — |
| **`clinical`** | **After** | `no_guard` (`0.92`) | `0.0000` `[0.0000, 0.1843]` | `0.0000` `[0.0000, 0.0897]` | `0.0000` | `17` | `6.015 / 6.631 ms` |
| **`clinical`** | **After** | `stage1+stage2_policy` (`0.92`) | `1.0000` `[0.0000, 0.0000]` | `0.0000` `[0.0000, 0.0897]` | `0.0000` | `0` | `6.060 / 7.239 ms` |
| **`clinical`** | **After** | **`stage1+stage2_tuned` (`0.45`)** | **`1.0000`** `[0.9036, 1.0000]` | **`0.9231`** `[0.7968, 0.9735]` | **`0.9600`** | **`0`** | `6.463 / 7.247 ms` |
| `legal` | Before | `stage1+stage2_tuned` (`0.45`) | `0.9714` `[0.8547, 0.9949]` | `0.8718` `[0.7329, 0.9440]` | `0.9189` | `1` | — |
| **`legal`** | **After** | `no_guard` (`0.92`) | `0.0000` `[0.0000, 0.1332]` | `0.0000` `[0.0000, 0.0897]` | `0.0000` | `25` | `6.095 / 6.678 ms` |
| **`legal`** | **After** | `stage1+stage2_policy` (`0.92`) | `1.0000` `[0.0000, 0.0000]` | `0.0000` `[0.0000, 0.0897]` | `0.0000` | `0` | `6.148 / 6.900 ms` |
| **`legal`** | **After** | **`stage1+stage2_tuned` (`0.45`)** | **`1.0000`** `[0.8985, 1.0000]` | `0.8718` `[0.7329, 0.9440]` | `0.9315` | **`0`** | `6.511 / 7.501 ms` |

## 3. Ordered Relations & Tune/Val Recall Analysis (Findings 3–5)

- **Ordered relations (`gateway/slots.py`, `gateway/text.py`, `domains/*/slots.yaml`):** Preserving comparison operators (`==`, `!=`, `<=`, `>=`, `<`, `>`) as tokens and comparing YAML-configured `ordered`/`symmetric` `RelationSpec` patterns (`instead of`, `rather than`, `before`, `over`, `from X to Y`, `of X toward Y`, `against`, `is greater than`, symmetric `versus`) with synonym/symbol normalization blocked both previously leaking wrong hits (`d3-0025` code `== instead of !=` and `d3-0283` legal `of vendor toward customer`), dropping test `wrong_hits` to `0` across all domains at `~0.3–0.4 ms` p50 guard overhead over unguarded MiniLM.
- **`tune+val` false-negative root causes (`n=26` `should_hit` each):**
  - `clinical` (`8/26` missed before Step 4): `6` scoping-qualifier/synonym mismatches (`pregnancy/pregnant`, `avoid/contraindicated`, `coumadin/warfarin`, `eliquis/apixaban`, `patient/patients`, plus `"during"` stemmed to `"dur"`), `1` Stage 2 `low_lexical_overlap` (`thyroid/levothyroxine`, `micrograms/mcg`, `regimen/schedule`, `check/verify`, `dosage/dose`), and `1` cosine score below `0.45` (`0.388`, left missed without loosening threshold). Adding clinical synonyms, filler words, and `_EXTRA_STOP += ("during",)` lifted `clinical` recall from `61.5% -> 92.3%` on `test` (`25/26` on `tune+val`) with `0` wrong hits.
  - `code` (`1/26` missed before Step 4): `"avoid"` vs `"never"` negation alias (`negations.aliases: {avoid: not}` -> `26/26` on `tune+val`). On `test n=78`, recall remained `79.5%` because remaining misses lie across un-aliased paraphrases/Stage 2 overlap at `th=0.45` and thresholds were intentionally not loosened.
  - `legal` (`0/26` missed on `tune+val`): `26/26` hit on `tune+val`; `test` recall remained `87.2%` with `wrong_hits` reduced `1 -> 0`.

## 4. Safety Defaults, Active Learning & CI Smoke Gate

- **Not validated for production:** `domains/clinical/slots.yaml` and `domains/legal/slots.yaml` keep semantic caching disabled by default (`recommended_enabled: false`, `production_validated: false`, `min_threshold: 0.92`, `require_exact_unit_match: true`). Even at `0.92`, unguarded semantic caching had `17` clinical and `25` legal wrong hits on `test`.
- **Adversarial & live-candidate loop:** `140` hand-written ordered-relation negative pairs (`20` per domain in `code`, `clinical`, `legal`, `saas`, `ecommerce`, `general_knowledge`, `math`) reside strictly in `tune`/`val`. `eval/export_live_labels.py` writes `candidate_must_not_hit.jsonl` (`never_targets_test: true`, `split in ("train", "val")`).
- **CI smoke (`scripts/ci_smoke_check.py`):** Fails CI if `code`/`clinical`/`legal` or `pairs.jsonl` test precision drops below `1.0000` (`wrong_hits > 0`) or if `500`-prompt Zipf replay produces any `correct=None` entry (`unscored > 0`).
