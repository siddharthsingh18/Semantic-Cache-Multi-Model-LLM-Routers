# LLM Gateway: Semantic Caching, Per-Domain Slot Guards & Cost-Aware Routing

A cost-aware, multi-tenant LLM gateway in Python (`FastAPI`) and midnight-purple frosted glass web console (**Oriel** · `React 18` + `TypeScript` + `TanStack Query` + hand-drawn SVG charts + Canvas 2D `GatewayOrb`) sitting in front of **Ollama**, **OpenAI-compatible** endpoints, or a deterministic **simulated mode**.

![Overview console](screenshots/dashboard_overview.png)

> [!NOTE]
> **Measurement Boundary:** Savings (`$5.23 -> $0.53/1k`), `87.1%` hit rate, and `95.1%` SaaS accuracy in **Table 1** come strictly from **Simulated mode** (`SimulatedEvaluator` + `eval/results.json`). Every non-simulated figure—`635`-pair cache precision/recall ablations with 95% Wilson CIs (`Table 2A`), `1,600`-question public router benchmarks on local Ollama outputs with 95% bootstrap CIs (`Table 2B`, marking the learned router **experimental**), and Apple M5 throughput/cache/build checks (`Table 2C`)—was produced by an exact command indexed in [docs/accuracy/commands.md](docs/accuracy/commands.md).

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

- **Gateway & Dashboard (`0.0.0.0:8000` inside container, `127.0.0.1:8000` on host):** [http://127.0.0.1:8000](http://127.0.0.1:8000) — serves the SPA (`/`, `/ask`, `/log`, `/analytics`, `/settings`), `/api/*`, `/v1/chat/completions`, `/metrics`, and `/healthz` (`Cache-Control: public, max-age=31536000, immutable` on `/assets/*`, `no-cache, must-revalidate` on `index.html`, gzip compression enabled while excluding `text/event-stream`)
- **Admin controls (optional):** export `GATEWAY_ADMIN_TOKEN` before `docker compose up` (or configure it in `/settings` after startup) to enable Replay, Reset, Slot Guard toggle, and Cache Purge actions behind confirmation dialogs
- **Prometheus:** [http://127.0.0.1:9090](http://127.0.0.1:9090) (scrapes `gateway:8000/metrics` every 5s via [deploy/prometheus/prometheus.yml](deploy/prometheus/prometheus.yml))
- **Grafana:** [http://127.0.0.1:3000](http://127.0.0.1:3000) (anonymous Viewer enabled, auto-provisioned `"LLM Gateway Observability"` dashboard in [deploy/grafana/dashboards/llm-gateway.json](deploy/grafana/dashboards/llm-gateway.json))
- **Redis Stack:** `127.0.0.1:6379` (`GATEWAY_CACHE_BACKEND=redis`, `REDIS_URL=redis://redis:6379/0`)

### Option B — Local Python + Frontend (`127.0.0.1` Only)

```bash
pip install -e .                 # Base dependencies (+ opentelemetry-api)
pip install -e '.[dev]'          # pytest, ruff, openai SDK
pip install -e '.[eval]'         # matplotlib plots
pip install -e '.[embeddings]'   # sentence-transformers (all-MiniLM-L6-v2)
pip install -e '.[redis]'        # redis>=5.0 for RedisCacheStore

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
- **Accessibility & Contrast:** Midnight obsidian glass (`rgba(14, 10, 28, 0.74)`) preserves `>= 4.5:1` body contrast even over the brightest aurora regions; all controls maintain `>= 44 px` touch targets, `h1 -> h2 -> h3` heading order, focus traps in dialogs/drawers, live regions for toasts and new log rows, and `0` serious/critical Playwright `axe-core` issues across all 4 routes and `320..1440 px` viewports.
- **Compositor Motion & Canvas Orb:** Route transitions use `document.startViewTransition` (transform fallback), tab bars glide with `translate3d`, `HeadlineReveal` splits measured lines cleanly, `GatewayOrb` renders 2,200 golden-angle points on Canvas 2D (`DPR <= 2`, pauses when hidden/off-screen), and `prefers-reduced-motion` strips movement everywhere.

---

## Performance

All figures below come directly from commands recorded in [docs/accuracy/commands.md](docs/accuracy/commands.md):

- **Frontend Bundle (`npm --prefix frontend run build`):** `133.36 kB` gzipped core/entry JS (`main` `21.90 kB`, `react` `32.81 kB`, `vendor-data` `24.32 kB`, `vendor-react` `54.33 kB` — under `< 200 kB` budget), `main` `5.52 kB` + `global` `4.95 kB` gzipped CSS, lazy `GatewayOrb` `13.91 kB` gzip, and route chunks (`OverviewPopulatedView` `7.87 kB`, `LogPage` `7.04 kB`, `SettingsPage` `6.16 kB`, `AskPage` `3.28 kB` gzip).
- **Theme Contrast & Frontend Unit Suite (`check:contrast` / `vitest run`):** All 4 themes (`calm`, `hit-streak`, `alert`, `dawn`) pass `>= 4.5:1` (`7.04:1` to `18.55:1`) across all 3 elevations; `29` test files (`91` tests) pass.
- **Backend & Lookup Throughput (Apple M5 · 10 CPU cores · 16.0 GB RAM · Python 3.14.6):** Up to **`1,246.3 req/s`** (`c=8`, `p95 8.18 ms`) and `800.3 req/s` (`c=1`, `p95 1.62 ms`) on simulated `/api/ask` loopback; **`790.7 req/s`** (`2.94×` over sync `269.0 req/s`) at `c=64` on dense `all-MiniLM-L6-v2` ASGI batching; `0.0186 ms`–`2.4749 ms` mean `384-dim` cosine scan (`1k`–`100k` entries); `98.9%` precision (`95% CI [94.1%, 99.8%]`, `93.8%` recall) on `207` held-out multi-domain pairs with `all-MiniLM-L6-v2` + two-stage slot guard.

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
> Held-out cache metrics report **95% Wilson CIs** (`eval/pairs/pairs.jsonl`, `n=207` test after tuning on `n=222` + `n=206` val). Public QA router metrics report **95% bootstrap CIs** over **`1,600` questions** (`n=400` test across `gsm8k`, `mmlu`, `commonsense_qa`, `ai2_arc`, local Ollama `qwen2.5:0.5b` + `llama3.2:3b`). Hardware runs executed on **Apple M5 · 10 CPU cores · 16.0 GB RAM · Python 3.14.6 · macOS-27.0-arm64**.

#### Table 2A — Held-Out Multi-Domain Cache Pair Ablation (`.venv/bin/python eval/eval_embedders.py`, `test n=207`)

| Embedder (`tuned th`) | Stage Config | Precision `[95% Wilson CI]` | Recall `[95% Wilson CI]` | Wrong Hits | F1 | Latency (`p50 / p95`) |
|---|---|---|---|---|---|---|
| `tfidf` (`0.30`) | `no_guard` | `35.3% [28.5, 42.8]` | `60.8% [50.9, 70.0]` | `108` | `0.447` | `0.081 / 0.104 ms` |
| `tfidf` (`0.30`) | `stage1_only` / `stage1+stage2` | `98.0% [89.5, 99.7]` | `50.5% [40.7, 60.3]` | `1` | `0.667` | `0.110 / 0.589 ms` |
| `hashing` (`0.30`) | `no_guard` | `32.9% [26.0, 40.6]` | `52.6% [42.7, 62.2]` | `104` | `0.405` | `0.105 / 0.159 ms` |
| `hashing` (`0.30`) | `stage1+stage2` | `98.0% [89.3, 99.6]` | `49.5% [39.8, 59.3]` | `1` | `0.658` | `0.169 / 0.848 ms` |
| `all-MiniLM-L6-v2` (`0.30`) | `no_guard` | `46.9% [40.2, 53.7]` | `100.0% [96.2, 100.0]` | `110` | `0.638` | `4.297 / 4.863 ms` |
| `all-MiniLM-L6-v2` (`0.30`) | `stage1_only` | `98.9% [94.2, 99.8]` | `95.9% [89.9, 98.4]` | `1` | `0.974` | `5.966 / 8.780 ms` |
| `all-MiniLM-L6-v2` (`0.30`) | **`stage1+stage2` (lexical)** | **`98.9% [94.1, 99.8]`** | **`93.8% [87.2, 97.1]`** | **`1`** | **`0.963`** | **`5.531 / 7.606 ms`** |
| `all-MiniLM-L6-v2 + ce` (`0.30`) | `stage1+stage2` (`ms-marco-ce`) | `98.8% [93.6, 99.8]` | `86.6% [78.4, 92.0]` | `1` | `0.923` | `5.412 / 6.487 ms` |

#### Table 2B — Public QA Router (`Experimental` · `.venv/bin/python eval/public_router_eval.py --n-per-source 400`, `test n=400`)

> [!WARNING]
> **Router Marked Experimental:** Aggregate result `any_router_beats_random_with_ci: false`. No trained router or logprob threshold beat `random@share` within a 95% bootstrap CI on `n=400` test questions. Consequently, [config.json](config.json) pins live-mode default routing to **`large`** (`"default_live_policy": "large", "experimental": true`).

| Strategy / Router (`CV Calibrator`, `th`) | Test Accuracy `[95% CI]` | Cost / 1k | Large Share | `diff vs random@share [95% CI]` |
|---|---|---|---|---|
| `always_small` (`qwen2.5:0.5b`) | `44.2% [39.5, 49.0]` | `$0.180` | `0.0%` | — |
| `always_large` (`llama3.2:3b`) | `73.5% [69.0, 77.5]` | `$1.221` | `100.0%` | — |
| `oracle` (upper bound) | `80.5% [76.5, 84.2]` | `$0.568` | `36.2%` | — |
| `current_logreg` (`platt`, `0.05`) | `73.5% [69.0, 77.5]` | `$1.221` | `100.0%` | `+0.0% [+0.0, +0.0]` (`win=False`, at `th=0.50`: `44.2%`, `0.0%` large) |
| `embedding_logreg` (`none`, `0.20`) | `71.5% [66.8, 75.8]` | `$1.181` | `93.5%` | `-0.1% [-1.6, +1.3]` vs random `71.6%` (`win=False`) |
| `embedding_mlp` (`platt`, `0.25`) | `72.8% [68.2, 77.0]` | `$1.213` | `98.8%` | `-0.4% [-1.4, +0.4]` vs random `73.1%` (`win=False`) |
| `pairwise_preference` (`platt`, `0.2899`) | `70.5% [66.0, 74.8]` | `$1.126` | `87.2%` | `+0.7% [-1.5, +2.7]` vs random `69.8%` (`win=False`) |
| `small_confidence` (mean logprob, `platt`, `0.15`) | `73.0% [68.5, 77.2]` | `$1.208` | `98.2%` | `+0.0% [-0.7, +0.6]` vs random `73.0%` (`win=False`) |
| Cascade (`HeuristicVerifier`) | `current` `71.2%` / `emb` `70.2%` | `$1.178` / `$1.147` | `93.0%` / `88.0%` | `cascade_wins: false` across all 4 trained routers (kept **off**) |

#### Table 2C — Cache Microbenchmark, Concurrency & Verification Suites

| Benchmark & Command | Configuration | Measured Outcome |
|---|---|---|
| **In-memory cache (`bench_cache.py`)** | `384-dim`, `200` queries | `1k`: `0.0186 ms` (`p95 0.0224`) · `10k`: `0.1355 ms` (`p95 0.1601`) · `100k`: `2.4749 ms` (`p95 2.7408`) |
| **Simulated loopback (`load_test.py`)** | `/api/ask`, single `uvicorn` worker | `c=1`: **`800.3 req/s`** (`p95 1.62 ms`) · `c=8`: **`1,246.3 req/s`** (`p95 8.18 ms`) · `c=64`: **`324.5 req/s`** (`p95 790.0 ms`, `0` errors; Step 0 `c=64` was `177.9 req/s`, `p95 1,177.3 ms`) |
| **Dense MiniLM ASGI (`bench_http_batching.py`)** | `all-MiniLM-L6-v2` + slot guard, mock provider | `sync`: `206.6 / 265.4 / 269.0 req/s` (`c=1/8/64`, `p95 7.81 / 30.79 / 244.09 ms`)<br>`pool` (`embed_batch`): **`238.9 / 599.2 / 790.7 req/s`** (`c=1/8/64`, `p95 4.71 / 14.63 / 156.43 ms`, **`2.94×` at `c=64`**) |
| **Dense MiniLM HTTP (`bench_http_batching.py`)** | Single `uvicorn` TCP worker (no `uvloop`, MPS GPU) | `sync`: `117.6 / 249.7 / 246.8 req/s` (`p95 7.85 / 36.93 / 316.99 ms`)<br>`pool`: `210.3 / 230.6 / 183.3 req/s` (`p95 5.25 / 107.67 / 928.79 ms`) |
| **Backend tests & lint (`pytest`, `ruff`)** | `.venv/bin/pytest -W error::ResourceWarning -rs -v` | **`89 passed, 3 skipped`** (`test_redis_integration.py` skipped without `REDIS_URL`), zero `ResourceWarning`s, all ruff checks pass |

---

## What Changed and Why

1. **Live embedder factory & cache namespace isolation ([gateway/text.py](gateway/text.py), [server.py](server.py)):** Live mode previously passed an unfitted `TFIDFEmbedder()` (returning zero-length vectors and collapsing cache hits to exact strings). `build_embedder_from_config` + `verify_embedder_startup` now enforce runnable dense (`all-MiniLM-L6-v2`) or stateless `hashing` embeddings, fail fast on broken embedders, apply per-embedder thresholds, and tag entries with `(embedder_name, embedder_version)` in cache keys.
2. **Two-stage cache guard across 635 multi-domain pairs ([gateway/slots.py](gateway/slots.py), [gateway/cache.py](gateway/cache.py)):** Added synonym canonicalization, greeting stripping, Porter stemming, SI unit normalization, multi-word ordered-pair parsing, and a bounded-latency Stage 2 `GreyZoneVerifier`. On `207` held-out pairs (`eval/pairs/pairs.jsonl`), `all-MiniLM-L6-v2` wrong hits fell from `110` (`46.9%` P) to `1` (`98.9%` P, `93.8%` R); we also documented the negative result that `ms-marco-MiniLM-L-6-v2` lowered recall to `86.6%`.
3. **Experimental router audit & safe live default ([gateway/router.py](gateway/router.py), [config.json](config.json)):** Extracted SaaS plan keywords into a configurable plugin (`domains/saas/router_plugin.json`), added 5-fold CV calibration checking (rejecting overfit isotonic scaling across all 5 models), and expanded public evaluation to `1,600` questions (`gsm8k`, `mmlu`, `commonsense_qa`, `ai2_arc` + `qwen2.5:0.5b` logprobs). Because none beat random routing within a 95% bootstrap CI (`any_router_beats_random_with_ci: false`), live mode defaults to **`large`** and marks learned routing **experimental**.
4. **Live quality estimation, durable feedback & distributed state ([gateway/log_store.py](gateway/log_store.py), [gateway/state_store.py](gateway/state_store.py), [gateway/gateway.py](gateway/gateway.py)):** Added non-blocking PII-skipping shadow evaluation (`accuracy_estimate` with 95% Wilson CI while keeping unlabelled `correct=None`), SQLite/PostgreSQL persistence for `/api/feedback` quarantine + offline label export (`eval/export_live_labels.py`), bounded CPU/embed worker batching (`503` overload), atomic Redis Lua stores, and cursor pagination/filtering/export on `GET /api/log`.

---

## Resume Bullets

- Built a multi-tenant FastAPI LLM gateway combining an OpenAI-compatible SSE proxy, singleflight vector caching (In-Memory / Redis Stack HNSW), and a two-stage slot guard across `635` multi-domain pairs (`98.9%` precision `[94.1%, 99.8%]`, `93.8%` recall `[87.2%, 97.1%]` with `all-MiniLM-L6-v2` on `n=207` held-out pairs vs `46.9%` unguarded), while cutting 10-seed simulated SaaS spend by `90%` (`$5.23 -> $0.53/1k`, `95.1%` simulated accuracy at `87.1%` hit rate).
- Audited learned N-tier routing and 5-fold CV probability calibration across `1,600` public reasoning prompts (`qwen2.5:0.5b` + `llama3.2:3b` on GSM8K/MMLU/CommonsenseQA/ARC), documenting overfit isotonic calibration and null lift over random routing (`any_router_beats_random_with_ci: false`), disabling heuristic cascades by default, and defaulting live routing safely to `large`.
- Engineered distributed rate/budget/quarantine Lua stores (`gateway/state_store.py`), off-path SQLite/PostgreSQL logging (`GET /api/log` cursor pagination & CSV/NDJSON export), background shadow accuracy estimation, and bounded CPU batching (`790.7 req/s` ASGI vs `269.0 req/s` sync at `c=64`; `1,246.3 req/s` loopback at `c=8`, `0` errors) across `89` zero-warning backend tests and `91` frontend tests.

---

## Honest Limitations

- **Simulated vs. real routing limits:** Table 1 uses `SimulatedEvaluator` synthetic cost/latency profiles (`config.json`); on `1,600` public QA prompts (`n=400` test), neither linear/MLP/pairwise routers nor `qwen2.5:0.5b` token logprobs beat `random@share` with 95% bootstrap CIs (`test` CIs still span `±4–5%` at `n=400`), so prompt routing without domain structure or stronger confidence signals remains experimental.
- **Cache guard edge cases & uncovered domains:** Held-out pair evaluation covers `207` test pairs across four domains (`saas`, `ecommerce`, `general_knowledge`, `math`), leaving unseen enterprise domains (`legal`, `clinical`, `code`) untested and still allowing `1/207` held-out false hit (`98.9%` P, short of `>= 99%` on test despite `100%` on validation). [gateway/privacy.py](gateway/privacy.py) uses regex rules rather than NER, missing names, street addresses, SSNs, and unprefixed secrets.
- **Shadow judge bias & operational dependencies:** Live `accuracy_estimate` relies on the configured `shadow_eval.judge_tier` / lexical heuristic when no gold labels exist; without a ground-truth oracle, a larger-model or string judge exhibits self-preference and style bias on subjective answers. Locally, live Redis integration tests (`tests/test_redis_integration.py`, `3` skipped without `REDIS_URL`) require Redis Stack, and `server.py` single-worker HTTP loopback with PyTorch MPS (`c=64`: `183.3 req/s`) trails ASGI throughput (`790.7 req/s`) due to pure-Python asyncio TCP overhead (`uvloop`/`httptools` not installed).

---

## Project Layout & Documentation

- Core package: [gateway/](gateway) (`gateway.py`, `cache.py`, `slots.py`, `router.py`, `verifier.py`, `resilience.py`, `privacy.py`, `auth.py`, `log_store.py`, `state_store.py`, `telemetry.py`, `providers.py`, `text.py`, `evaluator.py`, `traffic.py`)
- Domain configs & benchmarks: [domains/](domains), [eval/](eval), [train_router.py](train_router.py)
- Accuracy, analytics & reproducibility docs: [docs/accuracy/baseline.md](docs/accuracy/baseline.md), [docs/accuracy/commands.md](docs/accuracy/commands.md), [docs/analytics/README.md](docs/analytics/README.md), [docs/analytics/data-map.md](docs/analytics/data-map.md)
- Web UI & E2E suite: [frontend/](frontend) (React + Vite dashboard served from `frontend/dist` by [server.py](server.py))
- Deployment & CI: [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml), [deploy/](deploy), [.github/workflows/ci.yml](.github/workflows/ci.yml)
- Showcase & Engineering Docs: [docs/demo-recording-script.md](docs/demo-recording-script.md), [docs/case-study-outline.md](docs/case-study-outline.md), [docs/interview.md](docs/interview.md)
