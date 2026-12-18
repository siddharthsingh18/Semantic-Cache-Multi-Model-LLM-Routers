# Reproducible Accuracy, Evaluation & Benchmark Commands

All commands below were executed on **Apple M5 · 10 CPU cores · 16.0 GB RAM · Python 3.14.6 · macOS-27.0-arm64**. Simulated benchmarks, held-out cache pair ablations, public-dataset router runs (using cached local Ollama outputs), and concurrency load tests are listed separately so synthetic numbers are never conflated with real-data measurements.

---

## 1. Test Suite, Lint & Frontend Build Verification

| Check | Exact Command | Observed Output / Artifact |
|---|---|---|
| **Python lint & format** | `.venv/bin/ruff check . && .venv/bin/ruff format --check .` | All checks passed; 46 files formatted |
| **Backend unit & API tests** | `.venv/bin/pytest -W error::ResourceWarning -rs -v` | `89 passed, 3 skipped` (`tests/test_redis_integration.py` skipped when `REDIS_URL` is unset), zero `ResourceWarning`s |
| **Frontend production build** | `npm --prefix frontend run build` | `main` `21.90 kB`, `react` `32.81 kB`, `vendor-data` `24.32 kB`, `vendor-react` `54.33 kB` (`133.36 kB` gzip core JS), `GatewayOrb` `13.91 kB` gzip lazy |
| **Frontend theme contrast** | `npm --prefix frontend run check:contrast` | All 4 themes (`calm`, `hit-streak`, `alert`, `dawn`) pass `>= 4.5:1` across 3 elevations (`7.04:1` to `18.55:1`) |
| **Frontend unit tests** | `npm --prefix frontend test` | `29` test files, `91 passed` |
| **Step 0 finding reproduction** | `.venv/bin/python eval/reproduce_findings.py` | Saved before fixes in [docs/accuracy/baseline.md](baseline.md); after Fix A, startup guard raises `RuntimeError` on unfitted `TFIDFEmbedder` |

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
| **Rebuild pair dataset** | `.venv/bin/python eval/pairs/build_pairs.py` | [eval/pairs/pairs.jsonl](../../eval/pairs/pairs.jsonl) (`635` pairs: `222` tune / `206` val / `207` test across `saas`, `ecommerce`, `general_knowledge`, `math`; `507` generated, `128` hand-written) |
| **Run embedder & stage ablation** | `.venv/bin/python eval/eval_embedders.py` | [eval/embedder_results.json](../../eval/embedder_results.json) (includes 95% Wilson CIs on held-out `test` split `n=207`) |

---

## 4. Public-Dataset Router Evaluation (`n=1,600`, Local Ollama Outputs)

| Step | Exact Command | Output File |
|---|---|---|
| **Collect raw outputs & logprobs** | `.venv/bin/python eval/collect_public_labels.py` | [data/public_eval/questions_1600.jsonl](../../data/public_eval/questions_1600.jsonl), `raw_outputs.jsonl`, `small_logprobs.jsonl` (`qwen2.5:0.5b` + `llama3.2:3b` across `gsm8k`, `mmlu`, `commonsense_qa`, `ai2_arc`; `800/400/400` split) |
| **Train, calibrate & bootstrap CI** | `.venv/bin/python eval/public_router_eval.py --n-per-source 400` | [eval/public_router_results.json](../../eval/public_router_results.json), `models/public_router.json`, `screenshots/router_calibration.png`, `screenshots/public_router_comparison.png` |
| **Export live feedback / shadow DB** | `.venv/bin/python eval/export_live_labels.py --db sqlite:///data/gateway_logs.db` | `eval/live/live_labels.jsonl` (offline export for future tuning) |

---

## 5. Cache Microbenchmark & Concurrency Load Tests

| Benchmark | Exact Command | Output File |
|---|---|---|
| **In-memory 384-dim cosine lookup** | `.venv/bin/python eval/bench_cache.py` | Stdout (`1k`: `0.0186ms`, `10k`: `0.1355ms`, `100k`: `2.4749ms` mean) |
| **Simulated loopback `c=1`** | `.venv/bin/python eval/load_test.py -n 500 -c 1 --json-out eval/load_c1.json` | [eval/load_c1.json](../../eval/load_c1.json) (`800.3 req/s`, `p50 1.19ms`, `p95 1.62ms`, `0` errors) |
| **Simulated loopback `c=8`** | `.venv/bin/python eval/load_test.py -n 1000 -c 8 --json-out eval/load_c8.json` | [eval/load_c8.json](../../eval/load_c8.json) (`1,246.3 req/s`, `p50 6.19ms`, `p95 8.18ms`, `0` errors) |
| **Simulated loopback `c=64`** | `.venv/bin/python eval/load_test.py -n 2000 -c 64 --json-out eval/load_c64.json` | [eval/load_c64.json](../../eval/load_c64.json) (`324.5 req/s`, `p50 83.19ms`, `p95 790.0ms`, `0` errors) |
| **Dense MiniLM concurrency (`c=1,8,64`)** | `.venv/bin/python eval/bench_http_batching.py --json-out eval/http_batching_results.json` | [eval/http_batching_results.json](../../eval/http_batching_results.json) (compares `sync` event loop vs bounded CPU/embed pool across ASGI & single-worker HTTP) |
