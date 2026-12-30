# Reproducible Accuracy, Evaluation & Benchmark Commands

All commands below were executed on **Apple M5 · 10 CPU cores · 16.0 GB RAM · Python 3.14.6 · macOS-27.0-arm64**. Simulated benchmarks, held-out cache pair ablations, public-dataset router runs (using cached local Ollama outputs), and concurrency load tests are listed separately so synthetic numbers are never conflated with real-data measurements.

---

## 1. Test Suite, Lint & Frontend Build Verification

| Check | Exact Command | Observed Output / Artifact |
|---|---|---|
| **Python lint & format** | `.venv/bin/ruff check . && .venv/bin/ruff format --check .` | All checks passed |
| **Backend unit & API tests** | `.venv/bin/pytest -W error::ResourceWarning -rs -v` | `109 passed, 3 skipped` (`tests/test_redis_integration.py` skipped when `REDIS_URL` is unset), zero `ResourceWarning`s |
| **Frontend production build** | `npm --prefix frontend run build` | `103,417 B` (`103.42 kB`) gzip entry JS, `20,990 B` (`20.99 kB`) gzip lazy `GatewayOrb`, `76,604 B` subsetted WOFF2 fonts (`fraunces-300` `20,008 B`), `0` Vite warnings |
| **Mobile Lighthouse audit** | `npm --prefix frontend run check:lighthouse` | 3-run median Perf `97`, A11y `100`, LCP `2,287 ms`, CLS `0.0019` ([docs/accuracy/lcp-results.md](lcp-results.md)) |
| **Playwright E2E, a11y & perf** | `npm --prefix frontend run test:e2e` | `27 passed`: bundle/font budgets, Slow-4G LCP (`1,068 ms`), desktop/mobile `16.7–16.8 ms` p95 frame time, `axe` WCAG AA across all 6 routes and 4 themes, end-to-end ask/block/replay/reset |
| **Frontend theme contrast** | `npm --prefix frontend run check:contrast` | All 4 themes (`calm`, `hit-streak`, `alert`, `dawn`) pass `>= 4.5:1` across 3 elevations (`7.04:1` to `18.55:1`) |
| **Frontend unit tests** | `npm --prefix frontend test` | `35` test files, `110 passed` |
| **README drift check** | `.venv/bin/python scripts/update_readme_metrics.py --check` | Verifies README metric blocks match live `eval/` JSONs, dist budgets, and test counts |
| **CI guard & replay smoke** | `.venv/bin/python scripts/ci_smoke_check.py` | Verifies `code`/`clinical`/`legal` test precision `1.0000` (`0` wrong hits), `pairs.jsonl` precision `1.0000`, and `500`-prompt Zipf replay `unscored=0` (`acc=0.9660`) |
| **Step 0 finding reproduction** | `.venv/bin/python eval/reproduce_findings.py` | Saved before fixes in [docs/accuracy/baseline.md](baseline.md); fix baseline recorded in [docs/accuracy/baseline-fixes.md](baseline-fixes.md); after Fix A, exits `1` with `RuntimeError` refusing unfitted `TFIDFEmbedder` |

---

## 2. Simulated Mode Benchmarks (`mode: "simulated"`, Synthetic Costs/Accuracies)

| Benchmark | Exact Command | Output File |
|---|---|---|
| **Router training & val selection** | `.venv/bin/python train_router.py` | `models/router.json`, `models/training.json`, `screenshots/router_training.png` |
| **10-seed Zipf gateway eval** | `.venv/bin/python eval/run_eval.py` | [eval/results.json](../../eval/results.json), `screenshots/*.png` |

Key verified outputs (`eval/results.json`):
- Single-seed (`n=3,000`, `2,327` unique phrasings, `55%` easy): Always large `$5.325/1k` (`95.1%` acc), Always small `$0.532/1k` (`74.2%` acc), Guarded Router + Cache **`$0.566/1k`** (`95.4%` acc, `86.7%` hit rate, `0` wrong hits, `p50 4.5 ms`).
- 10-seed mean `[min–max]`: Always large `$5.23 ($4.62–$5.64)/1k` (`95.3%`), Guarded Router + Cache **`$0.53 ($0.46–$0.58)/1k`** (`95.1% [93.2–96.9]`, `87.1%` hit rate, `0` wrong hits).

---

## 3. Held-Out Multi-Domain Cache Pair Benchmark (`eval/pairs/pairs.jsonl`)

| Step | Exact Command | Output File |
|---|---|---|
| **Rebuild pair dataset** | `.venv/bin/python eval/pairs/build_pairs.py` | [eval/pairs/pairs.jsonl](../../eval/pairs/pairs.jsonl) (`715` pairs: `262` tune / `246` val / `207` test across `saas`, `ecommerce`, `general_knowledge`, `math`; `507` generated, `208` hand-written) |
| **Rebuild new-domain pairs** | `.venv/bin/python eval/pairs/build_domain_pairs.py` | [eval/pairs/code_clinical_legal_pairs.jsonl](../../eval/pairs/code_clinical_legal_pairs.jsonl) (`450` pairs: `108` tune / `108` val / `234` test across `code`, `clinical`, `legal`; `300` synthetic, `150` hand-written) |
| **Run embedder & stage ablation** | `.venv/bin/python eval/eval_embedders.py` | [eval/embedder_results.json](../../eval/embedder_results.json) (includes 95% Wilson CIs on held-out `test` split `n=207`) |

---

## 4. Public-Dataset Router Evaluation (`n=1,600`, Local Ollama Outputs)

| Step | Exact Command | Output File |
|---|---|---|
| **Collect raw outputs & logprobs** | `.venv/bin/python eval/collect_public_labels.py` | [data/public_eval/questions_1600.jsonl](../../data/public_eval/questions_1600.jsonl), `raw_outputs.jsonl`, `small_logprobs.jsonl` (`qwen2.5:0.5b` + `llama3.2:3b` across `gsm8k`, `mmlu`, `commonsense_qa`, `ai2_arc`; `800/400/400` split) |
| **Train, calibrate & bootstrap CI** | `.venv/bin/python eval/public_router_eval.py --n-per-source 400` | [eval/public_router_results.json](../../eval/public_router_results.json), `models/public_router.json`, `screenshots/router_calibration.png`, `screenshots/public_router_comparison.png` |
| **Export live / candidate labels** | `.venv/bin/python eval/export_live_labels.py --db sqlite:///data/gateway_logs.db` | `eval/live/live_labels.jsonl` + `eval/live/candidate_must_not_hit.jsonl` (quarantined pairs targeted strictly to `train`/`val`, never `test`) |

---

## 5. Cache Microbenchmark & Concurrency Load Tests

| Benchmark | Exact Command | Output File |
|---|---|---|
| **In-memory vs HNSW 384-dim cache lookup** | `.venv/bin/python eval/bench_cache.py` | [eval/cache_ann_results.json](../../eval/cache_ann_results.json) (`100k` Exact `2.53 ms` vs HNSW `ef=128` `0.46 ms`; `1M` Exact `24.82 ms` vs HNSW `ef=256` **`1.32 ms`**, `recall@5=0.9950`) |
| **ONNX FP32 vs INT8 held-out eval** | `.venv/bin/python eval/eval_onnx_quant.py` | [eval/onnx_quant_results.json](../../eval/onnx_quant_results.json) (INT8 `0.657 ms` single, `1.53x` faster than FP32 `1.007 ms`, `F1 0.9626`, `-0.55 pp` gate PASS) |
| **Rebuild PII dataset (`n=635`)** | `.venv/bin/python eval/pii/build_pii_eval.py` | [eval/pii/pii_eval.jsonl](../../eval/pii/pii_eval.jsonl) (`126` tune / `128` val / `381` test; `560` synthetic, `75` hand-written including `160` clean SaaS/API unit prompts) |
| **PII detection & latency ablation** | `.venv/bin/python eval/pii/eval_pii.py --mode upgraded` | [eval/pii/pii_results.json](../../eval/pii/pii_results.json) (`n=381` test: Regex+Entropy `100.0% P / 97.2% R`, Presidio `20ms` `100.0% P / 100.0% R`, `0/237` clean FPs) |
| **Code/clinical/legal guard eval** | `.venv/bin/python eval/pairs/eval_new_domains.py` | [eval/pairs/new_domain_results.json](../../eval/pairs/new_domain_results.json) (`450` pairs; `78` test per domain; [domain-guard-results.md](domain-guard-results.md)) |
| **4,000-prompt public QA router eval** | `.venv/bin/python eval/eval_router_4000.py` | [eval/router_4000_results.json](../../eval/router_4000_results.json) (`2,000/1,000/1,000` split; `promote_live_router: false`) |
| **Multi-worker ONNX/Gunicorn scale** | `.venv/bin/python eval/bench_scale.py` | [eval/scale_results.json](../../eval/scale_results.json), [scale-results.md](scale-results.md) (`4w` Gunicorn `uvloop+httptools` ONNX `868.8 req/s` at `c=8` `/api/ask`, INT8 `835.0 req/s` at `c=8`) |
| **Font subset build** | `.venv/bin/python scripts/subset_fonts.py` | `frontend/src/assets/fonts/*.woff2` (`fraunces-300` `121,016 B -> 20,008 B`) |
| **Simulated loopback `c=1`** | `.venv/bin/python eval/load_test.py -n 500 -c 1 --json-out eval/load_c1.json` | [eval/load_c1.json](../../eval/load_c1.json) (`145.3 req/s`, `p50 6.85ms`, `p95 9.90ms`, `0` errors) |
| **Simulated loopback `c=8`** | `.venv/bin/python eval/load_test.py -n 1000 -c 8 --json-out eval/load_c8.json` | [eval/load_c8.json](../../eval/load_c8.json) (`163.9 req/s`, `p50 48.90ms`, `p95 64.20ms`, `0` errors) |
| **Simulated loopback `c=64`** | `.venv/bin/python eval/load_test.py -n 2000 -c 64 --json-out eval/load_c64.json` | [eval/load_c64.json](../../eval/load_c64.json) (`148.3 req/s`, `p50 417.29ms`, `p95 923.4ms`, `0` errors) |
| **Dense MiniLM concurrency (`c=1,8,64`)** | `.venv/bin/python eval/bench_http_batching.py --json-out eval/http_batching_results.json` | [eval/http_batching_results.json](../../eval/http_batching_results.json) (compares `sync` event loop vs bounded CPU/embed pool across ASGI & single-worker HTTP) |
