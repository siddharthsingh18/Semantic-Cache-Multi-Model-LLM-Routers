# Accuracy & Correctness Baseline (Step 0)

Generated against commit `5bea16e` on **Apple M5 · 10 CPU cores · 16.0 GB RAM · Python 3.14.6 · macOS-27.0-arm64**.

---

## 1. Baseline Test Suite & Lint Commands

| Check | Command | Result |
|---|---|---|
| Backend test suite | `.venv/bin/pytest -rs -q` | **1 failed, 73 passed, 2 skipped** (`1.71s`) |
| Failing test | `.venv/bin/pytest -rs -q` | `tests/test_gateway.py::TestServerAPI::test_dashboard_live_mode_reports_not_measured` (`AssertionError` at `tests/test_gateway.py:365`) |
| Skipped tests (2) | `.venv/bin/pytest -rs -q` | `tests/test_redis_integration.py:52` & `:135` (`Set REDIS_URL to run live Redis Stack integration tests`) |
| Python lint & format | `.venv/bin/ruff check . && .venv/bin/ruff format --check .` | Passed (before adding new eval scripts) |
| Reproduction script | `.venv/bin/python eval/reproduce_findings.py` | Confirmed Findings **A, B, C, D, E, F** (`"confirmed": true` for all 6) |

---

## 2. Baseline Benchmark Numbers (Measured Locally)

### 2.1 Simulated SaaS Gateway & Router Training (`mode: "simulated"`)

| Script & Command | Metric / Setup | Measured Output |
|---|---|---|
| `.venv/bin/python eval/run_eval.py` | Always large model (`n=3,000`, `2,327` unique phrasings, `55%` easy) | `$5.325/1k` · acc `0.951` · p50 `2836ms` · p95 `7574ms` · cache `0.00` · wrong `0` · large `1.00` |
| `.venv/bin/python eval/run_eval.py` | Always small model | `$0.532/1k` · acc `0.742` · p50 `899ms` · p95 `2451ms` · cache `0.00` · wrong `0` · large `0.00` |
| `.venv/bin/python eval/run_eval.py` | Router (no cache) | `$3.270/1k` · acc `0.953` · p50 `905ms` · p95 `7574ms` · cache `0.00` · wrong `0` · large `0.46` |
| `.venv/bin/python eval/run_eval.py` | Router + cache (no guard) | `$0.170/1k` · acc `0.585` · p50 `4ms` · p95 `569ms` · cache `0.95` · wrong `1167` · large `0.48` |
| `.venv/bin/python eval/run_eval.py` | Router + cache + slot guard | `$0.566/1k` · acc `0.954` · p50 `4ms` · p95 `6013ms` · cache `0.87` · wrong `0` · large `0.62` |
| `.venv/bin/python eval/run_eval.py` | Perfect router (upper bound) | `$3.248/1k` · acc `0.953` · p50 `899ms` · p95 `7574ms` · cache `0.00` · wrong `0` · large `0.45` |
| `.venv/bin/python eval/run_eval.py` | 10-seed mean [min–max]: Guarded Router + Cache | `$0.53 ($0.46–$0.58)/1k` · acc `95.1% (93.2–96.9)` · cache `87%` · wrong `0` |
| `.venv/bin/python train_router.py` | `v1` (n-grams + length/cues) / `v2` / `v3` (length-aug) | `v1`: val `0.605`, test `0.486` (`6` hard→small)<br>`v2`: val `0.947`, test `0.784` (`0` hard→small)<br>`v3`: val `0.947`, test `0.784` (`8` easy→large, `0` hard→small) |

### 2.2 Held-Out Near-Miss Cache Pairs (`eval/pairs.jsonl`, `323` pairs: `161` tune / `162` held_out)

Command: `.venv/bin/python eval/eval_embedders.py`

| Embedder | Tuned Threshold (Tune Split) | Mode | Precision | Recall | F1 | Wrong Hits | Latency (mean / p50 / p95 ms) |
|---|---|---|---|---|---|---|---|
| `tfidf` | `0.30` | No guard | `0.2647` | `0.3293` | `0.2935` | `75` | `0.0204 / 0.0200 / 0.0330` |
| `tfidf` | `0.30` | With guard | `1.0000` | `0.1829` | `0.3093` | `0` | `0.0204 / 0.0200 / 0.0330` |
| `all-MiniLM-L6-v2` | `0.52` | No guard | `0.4904` | `0.9390` | `0.6444` | `80` | `10.4087 / 10.3788 / 12.3284` |
| `all-MiniLM-L6-v2` | `0.52` | With guard | `0.7692` | `0.6098` | `0.6803` | `15` | `10.4087 / 10.3788 / 12.3284` |

### 2.3 Public QA Router (`GSM8K` + `MMLU`, `300` train / `150` val / `150` test; `qwen2.5:0.5b` + `llama3.2:3b`)

Command: `.venv/bin/python eval/public_router_eval.py` (cached `1,200` real Ollama completions in `data/public_eval/raw_outputs.jsonl`, `0` new LLM calls)

| Strategy | Test Accuracy | 95% Binomial Bootstrap CI | Cost / 1k (USD) | Large Share | Test Brier |
|---|---|---|---|---|---|
| `always_small` | `41.3%` (`0.4133`) | — | `$0.301` | `0.0%` | — |
| `always_large` | `67.3%` (`0.6733`) | — | `$1.653` | `100.0%` | — |
| `oracle` | `76.0%` (`0.7600`) | — | `$0.811` | `34.7%` | — |
| `current_logreg` (`th=0.2768`, Platt) | `64.7%` (`0.6467`) | `[56.7%, 72.0%]` | `$1.498` | `94.0%` | `0.2291` (raw `0.2425`) |
| `random_at_current_logreg_share` | **`65.8%`** (`0.6579`) | — | `$1.570` | `94.0%` | — |
| `embedding_logreg` (`th=0.2892`, Platt) | `60.7%` (`0.6067`) | `[52.7%, 68.7%]` | `$1.369` | `70.7%` | `0.2262` (raw `0.2284`, Isotonic `0.2361` from `0.2108` val) |
| `random_at_embedding_logreg_share` | `59.7%` (`0.5966`) | — | `$1.255` | `70.7%` | — |
| `current_logreg_th0.5` & `embedding_logreg_th0.5` | `41.3%` (`0.4133`) | — | `$0.301` | **`0.0%`** | — |
| Cascade (`current_logreg`, `[0.25, 0.285]`) | `63.3%` | — | `$1.433` | `90.0%` (`8.7%` verified) | `cascade_wins: false` |
| Cascade (`embedding_logreg`, `[0.05, 0.2923]`) | `60.7%` | — | `$1.251` | `64.0%` (`36.0%` verified) | `cascade_wins: true` (kept disabled) |

### 2.4 Cache Microbenchmark & Single-Worker HTTP Load Test

| Command | Setup | Measured Result |
|---|---|---|
| `.venv/bin/python eval/bench_cache.py` | `n=1,000` / `10,000` / `100,000` (384-dim) | `1k`: mean `0.0492ms` (`p95 0.0541ms`) · `10k`: mean `0.6999ms` (`p95 0.8474ms`) · `100k`: mean `7.7918ms` (`p95 9.0675ms`) |
| `.venv/bin/python eval/load_test.py -n 1000 -c 16` | `/api/ask`, `c=16`, single worker | `188.2 req/s` · `p50 39.96ms` · `p95 333.61ms` · `p99 892.99ms` · `80.9%` cache hit · `0` errors (README historical peak: `1,120.6 req/s`, `p95 41.16ms`) |
| `.venv/bin/python eval/load_test.py -n 2000 -c 64` | `/api/ask`, `c=64`, single worker | `177.9 req/s` · `p50 197.68ms` · `p95 1177.29ms` · `p99 2309.62ms` · `86.6%` cache hit · `0` errors (README historical: `543.7 req/s`, `p95 339.97ms`) |

---

## 3. Finding Verification Matrix (A–F)

Run `.venv/bin/python eval/reproduce_findings.py` to reproduce every finding programmatically.

| ID | Finding | Verdict | Code & Data Evidence |
|---|---|---|---|
| **A** | Live mode passes unfitted `TFIDFEmbedder()` in `server.py`; `embed()` returns empty vector so `InMemoryCacheStore.search` falls back to exact string match (`0%` paraphrase hit rate); `config.json` uses `threshold: 0.80` vs eval `0.3` / `0.52`. | **Confirmed** | `server.py:53` passes `TFIDFEmbedder()` with empty `self.index = {}` (`gateway/text.py:48`); fitting only runs in `gateway/evaluator.py:48`; `TFIDFEmbedder.embed()` (`gateway/text.py:68-74`) returns `np.zeros(0)`; `InMemoryCacheStore.search()` (`gateway/cache.py:193-195`) falls back to exact text equality (`RedisCacheStore.search` at `:454` returns `[]`). Reproduction shows exact repeat `cache_hit=true`, paraphrase `cache_hit=false` (`sim=0.0`). `config.json:41` sets `0.80` vs `eval/embedder_results.json:7,40` (`0.3` / `0.52`). |
| **B** | On `162` held-out pairs, `tfidf + guard` gives `100%` P / `18.29%` R (`0` wrong hits); `all-MiniLM-L6-v2 + guard` gives `60.98%` R / `76.92%` P (`15` wrong hits with guard, `80` without). | **Confirmed** | `eval/eval_embedders.py:133-168` & `eval/embedder_results.json:5-71`. Inspection shows `vocab=None` (`eval/eval_embedders.py:148`, `gateway/gateway.py:88`) yields empty `oov` in `gateway/slots.py:253-259`, causing 14 `extra_condition` leaks, plus `_NUM_UNIT_RE` (`gateway/slots.py:19`) strips `/sec` vs `/min` in `500 req/sec` (`pair-062`). Exact tuple equality (`gateway/cache.py:54`) also blocks 30/82 held-out positives on phrasing differences. |
| **C** | On GSM8K+MMLU (`300/150/150`, `qwen2.5:0.5b` / `llama3.2:3b`), `current_logreg` gets `64.7%` at `94%` large (below random `65.8%`); `embedding_logreg` gets `60.7%` vs `59.7%` (within noise); isotonic overfits; `th=0.5` sends `0%` large; SaaS keywords in router; cascade off. | **Confirmed** | `eval/public_router_results.json:10-223`; 95% CIs on `n=150` are `[56.7%, 72.0%]` and `[52.7%, 68.7%]`. `embedding_logreg` isotonic Brier jumps `0.2108` val → `0.2361` test (`:31,34`). `test_at_threshold_0_5` (`:78-89`) shows `large_share=0.0` for both (`config.json:48` sets `0.5`). `gateway/router.py:59` checks `[" free ", " starter ", " pro ", " team ", " enterprise "]`. `config.json:50` sets `cascade.enabled: false`. |
| **D** | Live mode sets `correct=None` ("not measured"); feedback only quarantines in process memory. | **Confirmed** | `gateway/gateway.py:422,463,497` sets `correct=None`; `server.py:201-202,214` sets `accuracy=None`; `frontend/src/features/overview/OverviewPopulatedView.tsx:188` renders `"not measured"`. `server.py:370-426` (`post_feedback`) calls `gw.quarantine_entry` which updates `SemanticCache._quarantined: set[str]` (`gateway/cache.py:641,718`) in memory only (`Gateway._responses` at `gateway/gateway.py:128` is also process-local). |
| **E** | Rate limits, budget reservations, and quarantine state are process-local; embedding/slots run synchronously on the event loop; `GET /api/log` returns only 25 rows. | **Confirmed** | `gateway/auth.py:110-113` (`_rate_windows`, `_reserved`, `_reservations` in memory); `gateway/cache.py:641` (`_quarantined` in memory); `gateway/gateway.py:773,790,964,1038,1052,1169` run `embed()` and `extract()` directly on asyncio event loop (no `to_thread`), with load test degrading from `c=16` to `c=64`; `server.py:300` returns `entries[-25:][::-1]`. |
| **F** | `test_dashboard_live_mode_reports_not_measured` fails by checking `OverviewPage.tsx`, while the text moved to `OverviewPopulatedView.tsx`. | **Confirmed** | `tests/test_gateway.py:364-365` reads `OverviewPage.tsx`, whereas `"not measured"` is at `frontend/src/features/overview/OverviewPopulatedView.tsx:188`. Causes the sole failure in `.venv/bin/pytest -rs -q`. |
