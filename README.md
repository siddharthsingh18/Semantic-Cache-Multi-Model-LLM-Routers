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

- **Gateway & Dashboard (`0.0.0.0:8000` inside container, `127.0.0.1:8000` on host):** [http://127.0.0.1:8000](http://127.0.0.1:8000) — serves the SPA (`/`, `/ask`, `/log`, `/settings`), `/api/*`, `/v1/chat/completions`, `/metrics`, and `/healthz` (`Cache-Control: public, max-age=31536000, immutable` on `/assets/*`, `no-cache, must-revalidate` on `index.html`, gzip compression enabled while excluding `text/event-stream`)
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

Simulated evaluations and hardware/live-model runs are kept strictly separate. All numbers below were reproduced directly by the stated commands.

### Table 1: Simulated Benchmark Results (`mode: "simulated"`, Non-Live Synthetic Models)

> [!NOTE]
> `eval/run_eval.py` uses synthetic accuracy/latency profiles (`config.json`, 10× small/large price ratio, `cache.lookup_ms: 4`) across 3,000 Zipf support prompts (`2,327` unique phrasings, 55% easy). `train_router.py` evaluates across disjoint synthetic SaaS splits (`290` train / `38` val / `37` held-out test, plus `75` `test_variants`).

| Benchmark & Command | Variant / Strategy | Measured Outcome |
|---|---|---|
| **Simulated SaaS (10 seeds mean [range])**<br>`.venv/bin/python eval/run_eval.py` | Always large model (`baseline`) | `$5.23 ($4.62–$5.64)/1k` · acc `95.3% (93.1–97.4)` · p50 `3,424 ms` · cache `0%` · wrong hits `0` |
| `.venv/bin/python eval/run_eval.py` | Always small model | `$0.52 ($0.46–$0.56)/1k` · acc `70.9% (59.3–85.2)` · p50 `1,091 ms` · cache `0%` · wrong hits `0` |
| `.venv/bin/python eval/run_eval.py` | Router (no cache) | `$3.09 ($1.65–$4.07)/1k` · acc `95.0% (92.2–96.5)` · p50 `2,147 ms` · cache `0%` · wrong hits `0` |
| `.venv/bin/python eval/run_eval.py` | Router + cache (**no guard**) | `$0.17 ($0.15–$0.18)/1k` · acc `53.9% (45.7–61.3)` · p50 `4 ms` · cache `95%` · wrong hits `1,300` (`1,299.6` mean) |
| `.venv/bin/python eval/run_eval.py` | **Router + cache + slot guard** | **`$0.53 ($0.46–$0.58)/1k` (−90%)** · acc **`95.1% (93.2–96.9)`** · p50 **`4 ms`** · cache **`87%`** · wrong hits **`0`** |
| `.venv/bin/python eval/run_eval.py` | Perfect router (upper bound) | `$3.01 ($1.43–$4.05)/1k` · acc `95.0% (92.2–96.5)` · p50 `2,140 ms` · cache `0%` · wrong hits `0` |
| **Single-seed threshold sweep (`eval/results.json`)**<br>`.venv/bin/python eval/run_eval.py` | No guard at `th=0.80` / `th=0.95` / `th=0.99` | `th=0.80`: `95.0%` hit, `1,167` wrong hits, `58.5%` acc<br>`th=0.95`: `83.6%` hit, `282` wrong hits, `86.4%` acc<br>`th=0.99`: `76.2%` hit, **`0` wrong hits**, `95.4%` acc |
| `.venv/bin/python eval/run_eval.py` | Slot guard at `th=0.80` / `th=0.99` | `th=0.80`: **`86.7%` hit, `0` wrong hits, `95.4%` acc** (`p95 6,013 ms`, warmup hits: `34%`@100 → `74%`@1k → `86.7%`@3k)<br>`th=0.99`: `76.2%` hit, `0` wrong hits, `95.4%` acc |
| **Router validation selection (`train_router.py` / `eval/results.json`)**<br>`.venv/bin/python train_router.py` | `v1` (n-grams + length/cues) / `v2` (no length) / **`v3` (length-aug)** | `v1`: val `60.5%`, held-out test `48.6%` (`6` hard→small)<br>`v2`: val `94.7%`, held-out test `78.4%` (`0` hard→small)<br>**`v3`**: val `94.7%` (raw Brier `0.0392`, cal `0.0089`), held-out `78.4%` (`8` easy→large, `0` hard→small)<br>All `75` `test_variants`: `94.7%` acc (`4` easy→large, `0` hard→small) |

### Table 2: Live Model Outputs, Real Embedders & Hardware HTTP Benchmarks

> [!IMPORTANT]
> Public router numbers use **cached completions generated from live local Ollama models** (`qwen2.5:0.5b` small + `llama3.2:3b` large on `600` MIT-licensed GSM8K/MMLU questions, pricing modeled via `config.json` rates). Pair eval, vector lookup microbenchmarks, and HTTP load tests ran directly on **Apple M5 · 10 CPU cores · 16.0 GB RAM · Python 3.14.6 · macOS-27.0-arm64**.

| Benchmark & Command | Configuration / Split | Measured Result |
|---|---|---|
| **Public QA (`GSM8K` + `MMLU`, test `n=150`)**<br>`.venv/bin/python eval/public_router_eval.py` | `always_small` (`qwen2.5:0.5b`) / `always_large` (`llama3.2:3b`) / `oracle` | `always_small`: `41.3%` acc, `$0.301/1k`, `0.0%` large<br>`always_large`: `67.3%` acc, `$1.653/1k`, `100.0%` large<br>`oracle`: `76.0%` acc, `$0.811/1k`, `34.7%` large |
| `.venv/bin/python eval/public_router_eval.py` | `current_logreg` (`th=0.2768`) vs random at `94.0%` share | Router: `64.7%` acc, `$1.498/1k`, test Brier `0.2425 -> 0.2291` (Platt)<br>Random (`94.0%`): **`65.8%`** acc, `$1.570/1k` (router trails random) |
| `.venv/bin/python eval/public_router_eval.py` | `embedding_logreg` (`th=0.2892`) vs random at `70.7%` share | Router: `60.7%` acc, `$1.369/1k`, test Brier `0.2284 -> 0.2262` (Platt; Isotonic overfit: `0.2108` val → `0.2361` test)<br>Random (`70.7%`): `59.7%` acc, `$1.255/1k` (at `th=0.50`: both route `0%` large, `41.3%` acc) |
| **Single-shot vs Cascade (`HeuristicVerifier`)**<br>`.venv/bin/python eval/public_router_eval.py` | `current_logreg` / `embedding_logreg` | `current_logreg`: single `64.7%` (`$1.498`, p95 `4,787.5 ms`) vs cascade `[0.25, 0.285]` `63.3%` (`$1.433`, p95 `4,787.5 ms`, `8.7%` verified) → `cascade_wins: false`<br>`embedding_logreg`: single `60.7%` (`$1.369`, p95 `4,926.6 ms`) vs cascade `[0.05, 0.2923]` `60.7%` (`$1.251`, p95 `4,787.5 ms`, `36.0%` verified) → `cascade_wins: true`, kept **off by default** |
| **Held-out near-miss pairs (`n=162`, `eval/pairs.jsonl`)**<br>`.venv/bin/python eval/eval_embedders.py` | `tfidf` (`th=0.30`) vs `all-MiniLM-L6-v2` (`th=0.52`) | `tfidf`: no guard `P=0.265, R=0.329, wrong=75`; **with guard** `P=1.000, R=0.183, F1=0.309, wrong=0` (embed `0.003 ms` mean / `0.005 ms` p95)<br>`MiniLM`: no guard `P=0.490, R=0.939, wrong=80`; **with guard** `P=0.769, R=0.610, F1=0.680, wrong=15` (embed `8.189 ms` mean / `16.116 ms` p95) |
| **In-memory cache lookup (`384-dim`, `200` queries)**<br>`.venv/bin/python eval/bench_cache.py` | `1,000` / `10,000` / `100,000` entries | `1k`: `0.0185 ms` mean (`p50 0.0180`, `p95 0.0237`)<br>`10k`: `0.1802 ms` mean (`p50 0.1820`, `p95 0.2228`)<br>`100k`: `3.7297 ms` mean (`p50 3.7320`, `p95 4.3066`) |
| **HTTP Loopback Load Test (`uvicorn`, single worker)**<br>`.venv/bin/python eval/load_test.py -n 1000 -c 16`<br>`.venv/bin/python eval/load_test.py -n 2000 -c 64` | `/api/ask` (simulated Zipf, SQLite off-path logger) | `n=1000, c=16`: **1,120.6 req/s**, **p95 41.16 ms** (`p50 6.92 ms`, `80.9%` cache hit, `0` errors)<br>`n=2000, c=64`: **543.7 req/s**, **p95 339.97 ms** (`p50 78.86 ms`, `86.5%` cache hit, `0` errors) |
| **Test suite & lint**<br>`.venv/bin/pytest -W error::ResourceWarning -v`<br>`.venv/bin/ruff check . && .venv/bin/ruff format --check .` | Unit, concurrency, auth, security, Redis fake | **72 passed, 2 skipped** (`test_redis_integration.py` skipped locally without `REDIS_URL`), zero `ResourceWarning`s, all ruff checks clean |

---

## Resume Bullets

- Built a multi-tenant FastAPI LLM gateway combining an OpenAI-compatible SSE proxy, singleflight vector caching (In-Memory / Redis Stack HNSW), and Pydantic-validated YAML slot guards; eliminated wrong cache hits on `162` held-out near-miss pairs with offline TF-IDF embeddings (`75 -> 0` wrong hits, `1.000` precision) while cutting simulated 10-seed SaaS spend by `90%` (`$5.23 -> $0.53/1k`, `95.1%` simulated accuracy at `87%` cache hit rate).
- Implemented N-tier utility routing with validation-only Platt scaling, circuit breakers, jittered `Retry-After` backoff, and an empirical public benchmark on `600` GSM8K/MMLU prompts (`qwen2.5:0.5b` + `llama3.2:3b`), documenting negative router lift (`64.7%` vs `65.8%` random at `94%` large share, `0.226` test Brier) and keeping borderline cascade verification disabled by default when heuristic checks degrade `current_logreg` accuracy (`64.7% -> 63.3%`).
- Added production hardening and observability—`sha256` API-key tenant isolation, sliding-window rate limits, lock-safe two-phase spend reservations, bounded request limits, off-path SQLite/PostgreSQL logging, OpenTelemetry tracing, and Prometheus `/metrics` with provisioned Grafana—sustaining `1,120.6 req/s` (`41.16 ms` p95, `0` errors at concurrency `16` on Apple M5 loopback HTTP) across `72` zero-warning tests.

---

## Honest Limitations

- **Simulated vs live verification gaps:** Table 1 relies on `SimulatedEvaluator` cost/latency profiles (`config.json`); on real `GSM8K`/`MMLU` prompts, linear/embedding routers do not outperform random tier matching because question text alone poorly predicts model failure. Locally, live `RedisCacheStore` integration (`tests/test_redis_integration.py`) and `docker compose up` runtime checks depend on a running Docker/Redis Stack daemon (defined in [.github/workflows/ci.yml](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/.github/workflows/ci.yml), validated here only via `FakeRedisClient` and `docker compose config -q`).
- **In-process concurrency state:** Sliding 60s RPM deques, in-flight spend reservations, `Gateway._responses`, and `SemanticCache._quarantined` are process-local (`ApiKeyStore` writes settled monthly totals to SQLite/PostgreSQL). Multi-worker or multi-replica deployments need external atomic counters/locks (Redis Lua / DB transactions) to enforce global limits cleanly.
- **Regex PII & domain slots ceiling:** [gateway/privacy.py](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/gateway/privacy.py) catches formatted emails, phones, prefixed tokens/JWTs, and Luhn-valid cards—not names, street addresses, SSNs, arbitrary secrets without prefixes, or unformatted 10-digit numbers. Similarly, regex slot rules give `0` wrong hits on known SaaS slots with `tfidf` (`18.3%` recall), whereas dense `all-MiniLM-L6-v2` raises recall to `61.0%` at `15` held-out wrong hits on unmodeled phrasing differences.
- **Single-worker CPU contention:** Loopback throughput halves from `1,120.6 req/s` (`c=16`, `41.16 ms` p95) to `543.7 req/s` (`c=64`, `339.97 ms` p95) under a single `uvicorn` worker due to synchronous CPU work (regex + vector scoring) on the event loop.

---

## Project Layout & Interview Deep-Dive

- Core package: [gateway/](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/gateway) (`gateway.py`, `cache.py`, `slots.py`, `router.py`, `verifier.py`, `resilience.py`, `privacy.py`, `auth.py`, `log_store.py`, `telemetry.py`, `providers.py`, `text.py`, `evaluator.py`, `traffic.py`)
- Domain configs & benchmarks: [domains/](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/domains), [eval/](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/eval), [train_router.py](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/train_router.py)
- Web UI & E2E suite: [frontend/](frontend) (React + Vite dashboard served from `frontend/dist` by [server.py](server.py))
- Deployment & CI: [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml), [deploy/](deploy), [.github/workflows/ci.yml](.github/workflows/ci.yml)
- Showcase & Engineering Docs: [docs/demo-recording-script.md](docs/demo-recording-script.md) (20s recording script), [docs/case-study-outline.md](docs/case-study-outline.md) (case study outline), [docs/interview.md](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/docs/interview.md) (20 hard engineering Q&As)
