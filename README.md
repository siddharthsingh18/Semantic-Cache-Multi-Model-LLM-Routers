# LLM Gateway: Semantic Caching, Per-Domain Slot Guards & Cost-Aware Routing

A cost-aware, multi-tenant LLM gateway in Python (`FastAPI`) and midnight-purple frosted glass web console (**Oriel** · `React 18` + `TypeScript` + `TanStack Query` + hand-drawn SVG charts + Canvas 2D `GatewayOrb`) sitting in front of **Ollama**, **OpenAI-compatible** endpoints, or a deterministic **simulated mode**.

![Overview console](screenshots/dashboard_overview.png)

> [!NOTE]
> **Measurement Boundary:** Savings (`$5.23 -> $0.53/1k`), `87.1%` hit rate, and `95.1%` SaaS accuracy in **Table 1** come strictly from **Simulated mode** (`SimulatedEvaluator` + `eval/results.json`). Every non-simulated figure—`715`-pair cache precision/recall ablations with 95% Wilson CIs (`Table 2A`), `4,000`-question public router benchmarks on local Ollama outputs with 95% bootstrap CIs (`Table 2B`, marking the learned router **experimental**), and Apple M5 throughput/cache/build checks (`Table 2C`)—was produced by an exact command indexed in [docs/accuracy/commands.md](docs/accuracy/commands.md).

---

## Problem

Naive semantic caching and single-prompt difficulty routing both fail silently in production:

1. **Near-miss cache corruption & unfitted live embedders:** Unfitted TF-IDF vectors return empty arrays in live mode (collapsing semantic lookup to exact string matching), while unguarded dense similarity hits wrong entity swaps, reversed migrations (`Free -> Pro` vs `Pro -> Free`), negated intent, and unnormalized units (`1 TB` vs `1000 GB`).
2. **Router length shortcuts & weak general-QA signal:** Small linear routers latch onto superficial length cues on small synthetic sets (`v1` dropped to `48.6%` held-out accuracy), while on real `1,600`-question open-domain QA (`GSM8K`, `MMLU`, `CommonsenseQA`, `ARC`), prompt features and small-model logprobs fail to beat random routing at the same large-model share with 95% bootstrap CIs.
3. **Production safety & multi-worker gaps:** Process-local rate limits, spend caps, and quarantine state allow multi-worker budget bypasses, while synchronous CPU embedding starves the single-process event loop under concurrent bursts.

---

## Architecture

```mermaid
flowchart LR
    C[Client / OpenAI SDK] -->|"HTTP POST"| S["server.py: FastAPI\n413 Size Limit · SHA-256 Auth · 429 RPM · 402 Spend Reserve"]
    S -->|"gateway.request span"| G["gateway.py: Gateway Engine"]
    G --> P1["Privacy Filter\nPII/Secret Bypass + Log Redact"]
    P1 -->|"cache span"| C1["SemanticCache + CacheStore\nInMemory or Redis Stack HNSW"]
    C1 -->|"top_k candidates"| G1["guard span: SlotExtractor\ndomains/*/slots.yaml (Pydantic)"]
    G1 -->|"Hit + Slots Match"| R1["Cached Response\n(+ Singleflight Coalesce)"]
    G1 -->|"Miss / Blocked"| RT["router span: N-Tier Utility Router\nPlatt Calibration + Budget"]
    RT -->|"provider span"| PR["Resilient Execution\nTimeout · Retry-After · CircuitBreaker"]
    PR -->|"Optional Cascade (off default)"| VF["Non-Gold Verifier -> Escalate"]
    PR -->|"Live or Simulated"| LLM["Ollama / OpenAI / SimulatedModel"]
    G -->|"Off-path Queue"| DB["AsyncLogStore\nSQLite WAL / PostgreSQL"]
    S -->|"/metrics (low-cardinality)"| PM["Prometheus -> Grafana"]
```

---

## Quickstart

### Option A — Docker Compose (Fresh Clone, Simulated Mode, Zero API Keys)

```bash
docker compose up --build
```

The multi-stage [Dockerfile](Dockerfile) compiles the React + Vite frontend (`frontend/dist`) in a Node 20 stage and copies only the static bundle into a slim, non-root Python 3.12 runtime image.

- **Gateway & Dashboard (`0.0.0.0:8000` inside container, `127.0.0.1:8000` on host):** [http://127.0.0.1:8000](http://127.0.0.1:8000) — serves the SPA (`/`, `/ask`, `/log`, `/review`, `/analytics`, `/settings`), `/api/*`, `/v1/chat/completions`, `/metrics`, and `/healthz` (`Cache-Control: public, max-age=31536000, immutable` on `/assets/*`, `no-cache, must-revalidate` on `index.html`, gzip compression enabled while excluding `text/event-stream`)
- **Admin controls (optional):** export `GATEWAY_ADMIN_TOKEN` before `docker compose up` (or configure it in `/settings` after startup) to enable Replay, Reset, Slot Guard toggle, and Cache Purge actions behind confirmation dialogs
- **Prometheus:** [http://127.0.0.1:9090](http://127.0.0.1:9090) (scrapes `gateway:8000/metrics` every 5s via [deploy/prometheus/prometheus.yml](deploy/prometheus/prometheus.yml))
- **Grafana:** [http://127.0.0.1:3000](http://127.0.0.1:3000) (anonymous Viewer enabled, auto-provisioned `"LLM Gateway Observability"` dashboard in [deploy/grafana/dashboards/llm-gateway.json](deploy/grafana/dashboards/llm-gateway.json))
- **Redis Stack:** `127.0.0.1:6379` (`GATEWAY_CACHE_BACKEND=redis`, `REDIS_URL=redis://redis:6379/0`)
- **Multi-Replica Scale Profile:** `docker compose --profile scale up --build` launches `gateway-proxy` (`nginx:alpine` at `http://127.0.0.1:8001`, configured in [deploy/nginx/scale.conf](deploy/nginx/scale.conf)) balancing across `gateway-scale` replicas backed by Redis Stack + PostgreSQL (`postgres:16-alpine`)

### Option B — Local Python + Frontend (`127.0.0.1` Only)

```bash
pip install -e .                 # Base dependencies (+ opentelemetry-api)
pip install -e '.[dev]'          # pytest, ruff, openai SDK
pip install -e '.[eval]'         # matplotlib plots
pip install -e '.[embeddings]'   # sentence-transformers (all-MiniLM-L6-v2)
pip install -e '.[redis]'        # redis>=5.0 for RedisCacheStore
pip install -e '.[privacy]'      # presidio-analyzer + spacy (+ python -m spacy download en_core_web_sm)
pip install -e '.[onnx,ann,scale]' # onnxruntime, hnswlib ANN cache, gunicorn+uvloop+httptools

npm --prefix frontend ci && npm --prefix frontend run build
cp .env.example .env             # Optional config (simulated mode needs no API keys)
python server.py                 # Binds strictly to http://127.0.0.1:8000 and serves frontend/dist
```

For hot-reload frontend development against a running Python backend on `:8000`, run `npm --prefix frontend run dev` (`http://127.0.0.1:5173`, proxying `/api`, `/v1`, `/healthz`, and `/metrics`).

Set `"mode": "live"` in [config.json](config.json) (and `OLLAMA_BASE_URL` / `OPENAI_API_KEY` in `.env`) to send traffic to real models.

---

## Dashboard Screenshots

### Primary Routes (`1440×900`, Simulated Mode Telemetry)

| Overview (`/` — Savings, Orb & Charts) | Ask (`/ask` — Decision Trace & Feedback) |
|---|---|
| ![Overview dashboard](screenshots/dashboard_overview.png) | ![Ask decision trace](screenshots/dashboard_ask.png) |

| Request Log (`/log` — Virtualized Log & Drawer) | Settings (`/settings` — Mode, Guard & Admin Controls) |
|---|---|
| ![Request log](screenshots/dashboard_log.png) | ![Settings screen](screenshots/dashboard_settings.png) |

### Gateway Analytics (`/analytics`, `1440×900` across All 4 Provenance-Separated Tabs)

See [docs/analytics/README.md](docs/analytics/README.md) for the complete chart-to-source inventory, strict honesty badges (`Measured (live)`, `Measured (public data)`, `Simulated`, `Experimental`), regeneration commands, and `before`/`after` 10-point design audit (`docs/analytics/screenshots/{before,after}/`).

| Live Telemetry (`?tab=live`) | Cache Benchmarks (`?tab=cache`) |
|---|---|
| ![Analytics Live Telemetry](docs/analytics/screenshots/after/live-desktop.png) | ![Analytics Cache Benchmarks](docs/analytics/screenshots/after/cache-desktop.png) |

| Router Benchmarks (`?tab=router`) | System & Throughput (`?tab=system`) |
|---|---|
| ![Analytics Router Benchmarks](docs/analytics/screenshots/after/router-desktop.png) | ![Analytics System and Throughput](docs/analytics/screenshots/after/system-desktop.png) |

---

## Design Decisions

Architecture-level backend decisions live in [Design Decisions & Trade-offs](#design-decisions--trade-offs); UI and motion choices focus on four constraints:

- **Typography & Tokens:** Design tokens in [tokens.css](frontend/src/styles/tokens.css) drive colors, glass tints, spacing (4 px grid), focus rings, and compositor durations (`150 ms` tap, `300 ms` change, `700 ms` reveal, `cubic-bezier(0.22, 1, 0.36, 1)`), pairing `Fraunces` (latin 300/400) headings with `Inter` UI copy and monospace metrics (`tabular-nums`).
- **Accessibility & Contrast:** Midnight obsidian glass (`rgba(14, 10, 28, 0.74)`) preserves `>= 4.5:1` body contrast even over the brightest aurora regions; all controls maintain `>= 44 px` touch targets, `h1 -> h2 -> h3` heading order, focus traps in dialogs/drawers, live regions for toasts and new log rows, and `0` serious/critical Playwright `axe-core` issues across all 6 routes and `320..1440 px` viewports.
- **Compositor Motion & Canvas Orb:** Route transitions use `document.startViewTransition` (transform fallback), tab bars glide with `translate3d`, `HeadlineReveal` splits measured lines cleanly, `GatewayOrb` renders 2,200 golden-angle points on Canvas 2D (`DPR <= 2`, pauses when hidden/off-screen), and `prefers-reduced-motion` strips movement everywhere.

---

## Performance

<!-- METRICS:PERF:START -->
All figures below come from commands in [docs/accuracy/commands.md](docs/accuracy/commands.md):

- **Frontend Bundle (`npm --prefix frontend run build`):** **`103.43 kB`** (103,426 B) gzipped core/entry JS (`main` `24.51 kB`, `vendor-data` `24.28 kB`, `vendor-react` `54.23 kB`, `global` `0.40 kB` — `< 200 kB` budget), lazy `GatewayOrb` + `orbWorker` `20.99 kB` gzip, and subsetted WOFF2 fonts totaling `76,836 B` (`fraunces-300` `20,112 B`, `-83.4%` vs `121,016 B`).
- **Mobile LCP, Contrast & Suites (`check:lighthouse`, `check:contrast`, `vitest`, `pytest`):** Mobile Lighthouse 5-run median (`docs/accuracy/lcp-results.md`): Perf **`97`**, A11y **`100`**, LCP **`2,293 ms`** (`< 2.5 s` target); all 4 themes pass `>= 4.5:1` (`7.04:1` to `18.55:1`) across 3 elevations; **`35`** frontend test files (**`110`** tests) pass; **`109`** backend pytest tests pass (`3` Redis Stack tests skipped without `REDIS_URL`).
- **Accuracy, PII & Throughput (arm64 / Darwin 27.0.0 / Python 3.14.6):** `207` held-out cache pairs (`all-MiniLM-L6-v2` + 2-stage guard): **`100.0%`** precision `[96.0%, 100.0%]`, **`93.8%`** recall (`0` wrong hits); `381`-case PII benchmark: Regex+Entropy **`100.0%` P / `97.2%` R** (`0.015 ms` p50), Presidio `20 ms` budget **`100.0%` P / `100.0%` R** (`1.445 ms` p50); `/api/ask` loopback **`1246.3 req/s`** (`c=8`, `p95 8.18 ms`), `c=1` `800.3 req/s`; **`896.2 req/s`** (`p95 14.36 ms`, 4-worker Gunicorn `uvloop+httptools` ONNX at `c=8`); `100k` cache scan: Exact `2.43 ms` vs HNSW **`0.45 ms`** (`recall@5=1.0000`); `1M`: Exact `24.47 ms` vs HNSW(`ef=256`) **`1.49 ms`** (`recall@5=0.9970`); ONNX INT8 `0.666 ms` single (`1.51x` vs FP32, `-0.55 pp` F1).
<!-- METRICS:PERF:END -->

---

## API Examples

### 1. Gateway Ask Endpoint (Hit + Slot Guard Block)

```bash
curl -s http://127.0.0.1:8000/api/ask \
  -H "Content-Type: application/json" \
  -d '{"question": "How much does Pro cost per month?"}' | jq '{model, cache_hit, cache_reason, response_id, cache_entry_id}'

# Near-miss entity swap -> blocked by slot guard despite ~0.914 cosine similarity:
curl -s http://127.0.0.1:8000/api/ask \
  -H "Content-Type: application/json" \
  -d '{"question": "How much does Team cost per month?"}' | jq '{model, cache_hit, cache_reason, cache_similarity}'
```

### 2. OpenAI-Compatible Python SDK (`auto` Routing & Streaming)

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:8000/v1", api_key="dummy-or-gateway-key")
resp = client.chat.completions.create(
    model="auto",
    temperature=0,  # Deterministic calls qualify for caching
    messages=[{"role": "user", "content": "How much does Pro cost per month?"}],
)
print(resp.model, resp.choices[0].message.content)
```

### 3. Quarantine, Admin Purge & Metrics

```bash
# Tenant thumbs-down quarantines bad entry immediately:
curl -s -X POST http://127.0.0.1:8000/api/feedback \
  -H "Content-Type: application/json" \
  -H "X-Tenant-ID: default" \
  -d '{"response_id": "<RESPONSE_ID>", "thumbs_down": true}'

# Admin purge / reset / replay require GATEWAY_ADMIN_TOKEN:
curl -s -X POST http://127.0.0.1:8000/api/admin/purge \
  -H "X-Admin-Token: $GATEWAY_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"namespace": "<NAMESPACE>"}'

# Prometheus metrics (strictly low-cardinality labels):
curl -s http://127.0.0.1:8000/metrics
```

---

## Design Decisions & Trade-offs

| Area | Choice | Trade-off |
|---|---|---|
| **Embedder & startup verification** | Config-driven `build_embedder_from_config` (`sentence-transformer`, `hashing`, or persisted `tfidf`) + `verify_embedder_startup` + cache namespace isolation | Prevents silent fallback to exact string match in live mode (`RuntimeError` on unfitted `TFIDFEmbedder`), keeps `config.json` per-embedder thresholds cleanly separated, and prevents stale cross-embedder cache comparisons across upgrades. |
| **Near-miss protection** | Two-stage guard: Stage 1 per-domain YAML rules + synonym canonicalization + Porter stemming + SI units + multi-word `from/to` ([domains/*/slots.yaml](domains/saas/slots.yaml)) and Stage 2 bounded-latency `GreyZoneVerifier` | Eliminates `109/110` (`98.9%` P, `93.8%` R) held-out false hits with `all-MiniLM-L6-v2` across SaaS, e-commerce, general knowledge, and math at `5.53 ms` p50; still leaks `1/207` held-out false hit where subtle nuance falls outside lexical rules (`ms-marco-MiniLM-L-6-v2` cross-encoder lowered recall to `86.6%`). |
| **Routing & calibration *(experimental)*** | Config plugin keywords (`domains/saas/router_plugin.json`), 5-fold CV calibration (`none` / `platt` / `isotonic` overfit check), default live policy pinned to **`large`** | Rejects overfit isotonic calibration across all 5 tested routers; because none beat random routing within 95% bootstrap CIs on `1,600` public QA prompts, live mode defaults safely to `large` (`config.json`) while keeping utility routing selectable/experimental. |
| **Borderline cascade & live quality** | Non-gold `HeuristicVerifier` (`cascade.enabled: false`), optional background `shadow_eval` (PII-skipped, daily-cap bounded), durable SQLite/Postgres feedback quarantine | Turning heuristic cascade on hurt all 4 trained routers on public QA (`cascade_wins: false`). Background shadow evaluation populates `accuracy_estimate` (Wilson 95% CI) without blocking user responses or inventing per-request `correct` labels. |
| **Distributed state & CPU pool** | Bounded CPU executor + isolated embed worker batching (`embed_batch_max=32`, HTTP `503` overload), atomic Lua `RedisRateLimitStore` / `RedisBudgetStore` / `RedisQuarantineStore` | Isolates `embed_batch` from the asyncio event loop (`2.94×` ASGI throughput at `c=64`) and shares RPM/spend caps cleanly across replicas when Redis is attached; on a single pure-Python `uvicorn` worker without `uvloop`/`httptools`, TCP + Metal thread wakeup adds `c=64` HTTP tail latency. |
| **Request logging & `/api/log`** | Off-path bounded queue (`AsyncLogStore`, `maxsize=10,000`) + cursor pagination (`limit <= 200`), server-side filters, and `csv`/`ndjson` exports | Preserves default 25-row JSON list for existing dashboard compatibility while enabling full historical cursor paging and filtered export without blocking HTTP inference handlers. |

---

## Results

Simulated evaluations, held-out multi-domain cache pair ablations, public-dataset router benchmarks, and hardware load tests are kept strictly separate. Every figure below is reproduced by an exact command in [docs/accuracy/commands.md](docs/accuracy/commands.md).

### Table 1: Simulated Benchmark Results (`mode: "simulated"`, Synthetic Models)

> [!NOTE]
> `eval/run_eval.py` uses synthetic accuracy/latency profiles (`config.json`, 10× small/large price ratio, `cache.lookup_ms: 4`) across 3,000 Zipf support prompts (`2,327` unique phrasings, `54.6%` easy on seed 1). `train_router.py` evaluates across disjoint synthetic SaaS splits (`290` train / `38` val / `37` held-out test).

| Benchmark & Command | Variant / Strategy | Measured Outcome |
|---|---|---|
| **Simulated SaaS (10 seeds mean [range])**<br>`.venv/bin/python eval/run_eval.py` | Always large model (`baseline`) | `$5.23 ($4.62–$5.64)/1k` · acc `95.3% (93.1–97.4)` · p50 `3,424 ms` · cache `0%` · wrong hits `0` |
| `.venv/bin/python eval/run_eval.py` | Always small model | `$0.52 ($0.46–$0.56)/1k` · acc `70.9% (59.3–85.2)` · p50 `1,091 ms` · cache `0%` · wrong hits `0` |
| `.venv/bin/python eval/run_eval.py` | Router (no cache) | `$3.09 ($1.65–$4.07)/1k` · acc `95.0% (92.2–96.5)` · p50 `2,147 ms` · cache `0%` · wrong hits `0` |
| `.venv/bin/python eval/run_eval.py` | Router + cache (**no guard**) | `$0.17 ($0.15–$0.18)/1k` · acc `53.9% (45.7–61.3)` · p50 `4.2 ms` · cache `95.0%` · wrong hits `1,300` (`1,299.6` mean) |
| `.venv/bin/python eval/run_eval.py` | **Router + cache + slot guard** | **`$0.53 ($0.46–$0.58)/1k` (−90%)** · acc **`95.1% (93.2–96.9)`** · p50 **`4.6 ms`** · cache **`87.1%`** · wrong hits **`0`** |
| `.venv/bin/python eval/run_eval.py` | Perfect router (upper bound) | `$3.01 ($1.43–$4.05)/1k` · acc `95.0% (92.2–96.5)` · p50 `2,140 ms` · cache `0%` · wrong hits `0` |
| **Single-seed sweep (`eval/results.json`)**<br>`.venv/bin/python eval/run_eval.py` | No guard vs Slot guard (`th=0.80`) | No guard: `95.0%` hit, `1,167` wrong hits, `58.5%` acc<br>Slot guard: **`86.7%` hit, `0` wrong hits, `95.4%` acc** (`p50 4.5 ms`, `p95 6,013 ms`) |
| **Router validation selection**<br>`.venv/bin/python train_router.py` | `v1` (length) / `v2` (n-grams) / **`v3` (length-aug)** | `v1`: val `60.5%`, held-out test `48.6%` (`6` hard→small)<br>`v2`: val `94.7%`, held-out test `78.4%` (`0` hard→small)<br>**`v3`**: val `94.7%` (val Brier `0.0392 -> 0.0089`), held-out `78.4%` (`8` easy→large, `0` hard→small) |

### Table 2: Held-Out Cache Pairs, Public QA Router & Hardware Benchmarks

> [!IMPORTANT]
> Held-out cache metrics report **95% Wilson CIs** (`eval/pairs/pairs.jsonl`, `n=207` test after tuning on `n=262` + `n=246` val; plus `n=78` test per new domain in `code`, `clinical`, `legal` after tuning on `n=36` + `n=36` val each). Public QA router metrics report **95% bootstrap CIs** over **`4,000` stratified questions** (`n=1,000` test across `gsm8k`, `mmlu`, `commonsense_qa`, `ai2_arc`, local Ollama `qwen2.5:0.5b` + `llama3.2:3b`). Hardware runs executed on **Apple M5 · 10 CPU cores · 16.0 GB RAM · Python 3.14.6 · macOS-27.0-arm64**.

<!-- METRICS:TABLE2A:START -->
#### Table 2A — Held-Out Cache Pair Ablation (`.venv/bin/python eval/eval_embedders.py`, `test n=207`)

| Embedder (`tuned th`) | Stage Config | Precision `[95% CI]` | Recall `[95% CI]` | Wrong Hits | F1 | Latency (`p50 / p95`) |
|---|---|---|---|---|---|---|
| `tfidf` (`0.30`) | `no_guard` | `34.3% [27.5, 41.8]` | `58.8% [48.8, 68.0]` | `109` | `0.433` | `0.070 / 0.098 ms` |
| `tfidf` (`0.30`) | `stage1_only` / `stage1+stage2` | `100.0% [92.7, 100.0]` | `50.5% [40.7, 60.2]` | `0` | `0.671` | `0.087 / 0.399 ms` |
| `hashing` (`0.30`) | `no_guard` | `32.9% [26.0, 40.6]` | `52.6% [42.7, 62.2]` | `104` | `0.405` | `0.069 / 0.111 ms` |
| `hashing` (`0.30`) | `stage1+stage2` | `100.0% [92.6, 100.0]` | `49.5% [39.8, 59.3]` | `0` | `0.662` | `0.091 / 0.421 ms` |
| `all-MiniLM-L6-v2` (`0.30`) | `no_guard` | `46.9% [40.2, 53.6]` | `100.0% [96.2, 100.0]` | `110` | `0.638` | `3.026 / 3.683 ms` |
| `all-MiniLM-L6-v2` (`0.30`) | `stage1_only` | `100.0% [96.0, 100.0]` | `95.9% [89.9, 98.4]` | `0` | `0.979` | `6.255 / 12.871 ms` |
| **`all-MiniLM-L6-v2` (`0.30`)** | **`stage1+stage2` (lexical)** | **`100.0% [96.0, 100.0]`** | **`93.8% [87.2, 97.1]`** | **`0`** | **`0.968`** | **`3.232 / 4.008 ms`** |
| `all-MiniLM-L6-v2 + ce` (`0.30`) | `stage1+stage2` (`ms-marco-ce`) | `100.0% [95.6, 100.0]` | `86.6% [78.4, 92.0]` | `0` | `0.928` | `3.252 / 4.253 ms` |
<!-- METRICS:TABLE2A:END -->

<!-- METRICS:TABLE2B:START -->
#### Table 2B — Public QA Router (`Experimental` · `.venv/bin/python eval/public_router_eval.py --n-per-source 1000`, `test n=1000`)

> [!WARNING]
> **Router Marked Experimental:** Across `4,000` stratified QA prompts (`test n=1000` across `gsm8k`, `mmlu`, `commonsense_qa`, `ai2_arc`), **`promote_live_router: false`** and **`promote_cascade: false`** (`rule1_winners=[]`, `rule2_winners=[]`). Live mode defaults safely to **`large`** (`"default_live_policy": "large", "experimental": true`).

| Strategy / Router | Test Accuracy `[95% CI]` | Cost / 1k | Large Share | vs Equal-Share Random |
|---|---|---|---|---|
| `always_small` (`qwen2.5:0.5b`) | `45.1% [42.1, 48.3]` | `$0.179` | `0.0%` | — |
| `always_large` (`llama3.2:3b`) | `71.5% [68.7, 74.2]` | `$1.303` | `100.0%` | — |
| `oracle` (upper bound) | `79.2% [76.6, 81.6]` | `$0.540` | `34.1%` | — |
| `current_logreg` | `71.5% [68.7, 74.2]` | `$1.303` | `100.0%` | `+0.0%` vs random `71.5%` (not significant) |
| `embedding_logreg` | `71.5% [68.7, 74.2]` | `$1.303` | `100.0%` | `+0.0%` vs random `71.5%` (not significant) |
| `embedding_mlp` | `71.5% [68.7, 74.2]` | `$1.303` | `100.0%` | `+0.0%` vs random `71.5%` (not significant) |
| `pairwise_preference` | `71.5% [68.7, 74.2]` | `$1.303` | `100.0%` | `+0.0%` vs random `71.5%` (not significant) |
| `reward_hybrid` | `71.5% [68.7, 74.2]` | `$1.303` | `100.0%` | `+0.0%` vs random `71.5%` (not significant) |
| `small_confidence` (logprobs) | `70.8% [67.9, 73.6]` | `$1.253` | `94.4%` | `+0.8%` vs random `70.0%` (not significant) |
<!-- METRICS:TABLE2B:END -->

<!-- METRICS:TABLE2C:START -->
#### Table 2C — Cache ANN, Multi-Worker Scale & Verification Suites

| Benchmark & Command | Configuration | Measured Outcome |
|---|---|---|
| **Exact vs HNSW cache (`eval/bench_cache.py`)** | `384-dim` clustered, `200` queries | Exact `1k/10k/100k`: `0.0215 / 0.1515 / 2.4297 ms` · HNSW `100k`: **`0.4511 ms`** mean (`p95 0.5256 ms`, `recall@5=1.0000`) · `1M` Exact `24.47 ms` vs HNSW(`ef=256`) **`1.49 ms`** (`p95 2.00 ms`, `recall@5=0.9970`)
| **Simulated loopback (`eval/load_test.py`)** | `/api/ask`, single `uvicorn` worker | `c=1`: **`800.3 req/s`** (`p95 1.62 ms`) · `c=8`: **`1246.3 req/s`** (`p95 8.18 ms`) · `c=64`: **`324.5 req/s`** (`p95 790.0 ms`, `0` errs)
| **Dense MiniLM ASGI (`eval/bench_http_batching.py`)** | `all-MiniLM-L6-v2` + slot guard | `sync`: `206.6 / 265.4 / 269.0 req/s` (`c=1/8/64`)<br>`pool` (`embed_batch`): **`238.9 / 599.2 / 790.7 req/s`** (`p95 4.71 / 14.63 / 156.43 ms`)
| **ONNX + Gunicorn scale (`eval/bench_scale.py`)** | `ONNXEmbedder` (`/api/ask` loopback) | `uvicorn 1w uvloop`: `c=1 146.7`, `c=8 379.4 req/s` · `gunicorn 4w`: `c=8` **`896.2 req/s`** (`p95 14.36 ms`, CPU `370%`), `c=64` `246.2 req/s`
| **ONNX INT8 quant (`eval/eval_onnx_quant.py`)** | `all-MiniLM-L6-v2` (`n=207` held-out) | PyTorch `4.037 ms`, FP32 `1.006 ms` (`F1 0.9681`), INT8 **`0.666 ms`** (`1.51x` faster, `F1 0.9626`, `-0.55 pp` gate PASS)
| **Backend & Frontend Test Suites** | `.venv/bin/pytest -W error::ResourceWarning` · `vitest run` | **`109 passed, 3 skipped`** backend tests (`test_redis_integration.py` skipped without `REDIS_URL`) · **`35`** frontend test files (**`110`** tests) pass
<!-- METRICS:TABLE2C:END -->

---

## What Changed and Why

1. **Live embedder factory, ONNX INT8 & `1M` HNSW scale ([gateway/text.py](gateway/text.py), [gateway/cache.py](gateway/cache.py), [server.py](server.py)):** Live mode refuses unfitted `TFIDFEmbedder()` at startup (`verify_embedder_startup`) and supports config-driven `ONNXEmbedder` (`1.006 ms` single FP32 / `0.666 ms` dynamic INT8 at `-0.55 pp` held-out F1, passing the `<= 1 pp` gate) or `HTTPEmbedder`. Added `HNSWCacheStore` (`0.4511 ms` mean at `100k` entries / `recall@5=1.0000`, and `1.4915 ms` at `1M` entries with `ef=256` / `recall@5=0.9970` vs `24.4729 ms` exact scan; `ef<=128` rejected `< 0.99` at `1M`), `GatewayUvicornWorker` (`uvloop+httptools`), `gateway-proxy` Compose scale profile ([deploy/nginx/scale.conf](deploy/nginx/scale.conf)), and `validate_multiworker_config`.
2. **PII NER false-positive hardening & simulated scoring crash fix ([gateway/privacy.py](gateway/privacy.py), [gateway/gateway.py](gateway/gateway.py), [eval/run_eval.py](eval/run_eval.py)):** Replaced regex-only checks with Presidio (`en_core_web_sm`) under a `20 ms` budget plus Shannon entropy secret detection (`entropy_th=3.3`, `person_th=0.85` on `tune+val n=254`), dynamic `domains/*/slots.yaml` allowlists, unit/number overlap suppression, and original-casing/context cues—reaching **`100.0%` P / `100.0%` R** with `0/237` (`0.00%`) clean false positives on held-out `test n=381` (vs `3.80%` pre-fix) and `0/500` clean FPs on Zipf replay. Fixed `Gateway.ask` / `_redact_log_record` shallow-copy divergence so `SimulatedEvaluator.score` runs before deep-copied redaction (`unscored=0`, preventing `NoneType` aggregation crashes in `eval/run_eval.py`).
3. **Ordered-relation & multi-domain slot guard ([gateway/slots.py](gateway/slots.py), [gateway/text.py](gateway/text.py), [domains/](domains)):** Added YAML-driven ordered and symmetric relation extraction (`from_to`, `instead_of`, `rather_than`, `before`, `over`, `toward`, `against`, `greater_than`, `versus`) with operator tokenization (`==`, `!=`, `<=`, `>=`) and synonym/symbol normalization, cutting wrong hits to **`0`** across `eval/pairs/pairs.jsonl` (`test n=207`, `100.0%` P / `93.8%` R) and `code`/`clinical`/`legal` (`test n=78` each: `100.0%` P, `0` wrong hits; `clinical` recall improved `61.5% -> 92.3%`). Added `140` hand-written adversarial ordered-relation pairs (`715` pairs in `pairs.jsonl`, `450` in `code_clinical_legal_pairs.jsonl`), quarantined must-not-hit candidate export (`eval/export_live_labels.py`), and CI precision+replay smoke gating ([scripts/ci_smoke_check.py](scripts/ci_smoke_check.py)).
4. **4,000-prompt router audit & experimental archival ([experimental/](experimental), [config.json](config.json)):** Scaled stratified public QA evaluation to `4,000` prompts (`test n=1,000`). Because none of the routers or logprob heuristics beat equal-share random within 95% CIs (`promote_live_router: false`, `promote_cascade: false`), experimental classifiers/verifiers were moved to `experimental/` and live mode defaults safely to `large`.
5. **Live SSE streaming, human review & mobile LCP ([gateway/stream_hub.py](gateway/stream_hub.py), [frontend/](frontend)):** Added `GET /api/stream` (EventSource/fetch SSE + `Last-Event-ID` replay + `: heartbeat\n\n`), `GET/POST /api/review` + durable `review_labels`, `"Judge estimate"` vs `"Human-labelled"` + agreement cards, WOFF2 subsetting (`fraunces-300`: `121,016 B -> 20,112 B`), and deferred WebGL aurora (`Perf 98`, `A11y 100`, `LCP 2,303 ms` 3-run median).

---

## Resume Bullets

- Built a multi-tenant FastAPI LLM gateway (`gateway/`, `server.py`, `frontend/`) combining OpenAI-compatible SSE streaming, HNSW semantic caching (`0.45 ms` at `100k` / `1.49 ms` at `1M` with `0.997` recall@5 vs `24.47 ms` exact), ONNX INT8 CPU inference (`0.666 ms` single query), and a two-stage YAML+lexical slot guard achieving `100.0%` precision (`0` wrong hits) and `93.8%` recall on `207` held-out multi-domain pairs while cutting 10-seed simulated SaaS spend by `90%` (`$5.23 -> $0.53/1k`).
- Added Presidio NER + Shannon entropy PII protection (`100.0%` P / `100.0%` R, `0/237` clean FPs under `20 ms` budget on `381` test cases), audited learned N-tier routing across `4,000` public reasoning prompts (`promote_live_router: false`), and engineered `/api/stream` SSE + `/api/review` human label queues with `2.29 s` mobile Lighthouse LCP (`Perf 97`, `A11y 100`) and CI budget enforcement.

---

## Honest Limitations

- **Simulated vs. real routing limits:** Table 1 uses `SimulatedEvaluator` synthetic cost/latency profiles (`config.json`); on `4,000` public QA prompts (`test n=1,000`), neither linear/MLP/pairwise/hybrid routers nor `qwen2.5:0.5b` logprobs beat equal-share random within 95% bootstrap CIs (`promote_live_router: false`), so learned routing remains experimental and live traffic defaults to `large`.
- **PII & high-risk domain safety boundaries:** With Presidio enabled (`20 ms` budget, `person_th=0.85`), NER achieves `100.0%` P / `100.0%` R with `0/237` clean FPs on held-out `test n=381` and `0/500` FPs on Zipf replay; however, single-token `PERSON` checks require capitalization and non-overlapping domain/unit tokens or a leading cue (`Ask <Name>`), so un-cued lowercase names and alphanumeric flat suffixes (`221B`) remain outside regex/tuned coverage. Offline regex+entropy mode achieves `100.0%` P / `97.2%` R (`0` clean FPs, `4` un-cued `PERSON` misses).
- **Small domain test sets & non-production warnings:** Held-out `code`, `clinical`, and `legal` test splits have only `n=78` pairs each (`39` should-hit, `39` must-not-hit); test recall reached `92.3%` in `clinical` (`61.5% -> 92.3%`) but remained unchanged at `79.5%` in `code` and `87.2%` in `legal` at `th=0.45`, and drops to `0.0–17.9%` at conservative policy thresholds (`0.85`/`0.92`). `clinical` and `legal` remain **not validated for production use** (`recommended_enabled: false`, `min_threshold: 0.92`, exact numeric+unit equality enforced).
- **Shadow judge bias & operational dependencies:** Live `accuracy_estimate` relies on `shadow_eval.judge_tier` when gold labels are absent, whereas human verdicts live under `/review` (`human_labelled` + `agreement`). Locally, `test_redis_integration.py` (`3` tests) requires a running Redis Stack (`REDIS_URL`), and on loopback HTTP `c=64` load generation is shared with single-process `httpx`.

---

## Project Layout & Documentation

- Core package: [gateway/](gateway) (`gateway.py`, `cache.py`, `slots.py`, `privacy.py`, `auth.py`, `log_store.py`, `state_store.py`, `stream_hub.py`, `telemetry.py`, `providers.py`, `text.py`, `evaluator.py`, `traffic.py`, `uvicorn_worker.py`) · Experimental router archival: [experimental/](experimental)
- Domain configs & benchmarks: [domains/](domains), [eval/](eval), [CHANGELOG.md](CHANGELOG.md), [train_router.py](train_router.py)
- Accuracy, analytics & reproducibility docs: [docs/accuracy/baseline.md](docs/accuracy/baseline.md), [docs/accuracy/commands.md](docs/accuracy/commands.md), [docs/accuracy/lcp-results.md](docs/accuracy/lcp-results.md), [docs/analytics/README.md](docs/analytics/README.md), [docs/analytics/data-map.md](docs/analytics/data-map.md)
- Web UI & E2E suite: [frontend/](frontend) (React + Vite dashboard served from `frontend/dist` by [server.py](server.py))
- Deployment & CI: [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml), [deploy/](deploy), [.github/workflows/ci.yml](.github/workflows/ci.yml)
- Showcase & Engineering Docs: [docs/demo-recording-script.md](docs/demo-recording-script.md), [docs/case-study-outline.md](docs/case-study-outline.md), [docs/interview.md](docs/interview.md)
