# LLM Gateway: Semantic Caching, Per-Domain Slot Guards & Cost-Aware Routing

A cost-aware, multi-tenant LLM gateway in Python (`FastAPI`) and frosted obsidian-glass web console (`React` + `TypeScript` + `WebGL`) sitting in front of **Ollama**, **OpenAI-compatible** endpoints, or a deterministic **simulated mode**.

![Overview console](screenshots/dashboard_overview.png)

<p align="center">
  <img src="screenshots/orb-loop.gif" alt="Gateway Orb reacting to cache hits and pointer drift" width="220" />
</p>

- **Interactive Showcase:** [Landing page hero](/welcome) · [Dashboard Screenshots](#dashboard-screenshots) · [Frontend Design Decisions](#design-decisions) · [Measured Performance](#performance) · [20s Screen Recording Script](docs/demo-recording-script.md) · [Case Study Outline](docs/case-study-outline.md)

> [!NOTE]
> **Simulated vs. Measured Data:** Dollar savings (`$5.23 -> $0.53/1k`), `87%` hit rate, `95.1%` SaaS accuracy, and `4 ms` cached p50 figures shown in screenshots and **Table 1** come strictly from **Simulated mode** (`SimulatedEvaluator` + `eval/results.json`). Hardware throughput (`Table 2`), near-miss pair precision (`eval/pairs.jsonl`), bundle gzip weights, throttled Chrome trace timings, and Lighthouse CI scores in **[Performance](#performance)** are **directly measured**.

---

## Problem

Naive semantic caching and single-prompt difficulty routing both fail silently in production:

1. **Near-miss cache corruption:** `"How many API calls per day on Pro?"` and `"How many API calls per day on Team?"` share `0.9524` TF-IDF cosine similarity. Without structural validation, a semantic cache returns the wrong plan, reversed migration direction (`Free -> Pro` vs `Pro -> Free`), negated intent (`cancel` vs `not cancel`), or mismatched unit quantity (`1 TB` vs `500 GB`).
2. **Router length shortcuts & uncalibrated confidence:** Small linear routers latch onto superficial length/greeting cues on small synthetic sets (`v1` dropped to `48.6%` held-out accuracy), while on real public open-domain QA (`GSM8K` + `MMLU`), surface prompt embeddings alone carry weak signal about downstream model failure.
3. **Production safety gaps:** Serving shared caches across tenants risks cross-tenant leaks, PII/secret retention, spend-cap race conditions under parallel bursts, and stuck requests without timeouts, circuit breakers, or streaming fallback guarantees.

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

- **Gateway & Dashboard (`0.0.0.0:8000` inside container, `127.0.0.1:8000` on host):** [http://127.0.0.1:8000](http://127.0.0.1:8000) — serves the SPA (`/`, `/ask`, `/log`, `/settings`, `/design`), `/api/*`, `/v1/chat/completions`, `/metrics`, and `/healthz`
- **Admin controls (optional):** export `GATEWAY_ADMIN_TOKEN` before `docker compose up` (or configure it in `/settings` after startup) to enable Replay, Reset, and Cache Purge actions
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

### Primary Routes (`1440×900`, Calm Theme — Simulated Mode Telemetry)

| Overview (`/` — Savings, Flow & Telemetry) | Ask (`/ask` — Slot-Guard Near-Miss Block) |
|---|---|
| ![Overview dashboard](screenshots/dashboard_overview.png) | ![Ask decision trace](screenshots/dashboard_ask.png) |

| Request Log (`/log` — Virtualized Log & Filters) | Settings (`/settings` — Credentials, Mood & Motion) |
|---|---|
| ![Request log](screenshots/dashboard_log.png) | ![Settings screen](screenshots/dashboard_settings.png) |

### Theme Showcase (`Calm`, `Hit streak`, `Alert`, `Dawn` across `390×844` & `1440×900`)

All **48 route × theme × viewport** captures (`/`, `/ask`, `/log`, `/settings`, `/design`, `/welcome` at `390×844` mobile and `1440×900` desktop) live under [screenshots/themes/](screenshots/themes):

| Hit streak (`/` Desktop `1440×900`) | Dawn Daylight (`/` Desktop `1440×900`) | Alert (`/` Mobile `390×844`) | Dawn Welcome (`/welcome` `1440×900`) |
|---|---|---|---|
| ![Hit streak overview](screenshots/themes/hit-streak/overview-desktop.png) | ![Dawn overview](screenshots/themes/dawn/overview-desktop.png) | ![Alert mobile overview](screenshots/themes/alert/overview-mobile.png) | ![Dawn welcome](screenshots/themes/dawn/welcome-desktop.png) |

---

## Design Decisions

Architecture-level backend decisions live in [Design Decisions & Trade-offs](#design-decisions--trade-offs); UI and motion system choices focus on four constraints:

- **Typography:** `Fraunces Variable` (`opsz`, `SOFT`, `WONK`) sets display headlines and hero savings metrics with `tabular-nums`, paired with `Inter` UI copy and `JetBrains Mono` telemetry values; line heights snap to a `4 px` grid (`round(up, ..., 4px)`) with `text-wrap: balance` and orphan-prevention helpers.
- **Light & Surfaces:** Obsidian glass (`Calm`, `Hit streak`, `Alert`) and daylight frosted parchment (`Dawn`) use single-pass top specular sheen gradients without tiling noise seams, pointer-tracked hairline edge rims (`@media (hover: hover)` only), and `700 ms` `@property` CSS + WebGL shader transitions across mood states.
- **Motion Budget:** A central `FrameBudget` monitor tracks real `requestAnimationFrame` deltas—stepping down particle counts, shader scale, glow blur, and parallax when 95th-percentile frame time exceeds `20 ms` for `2 s` and restoring quality after `10 s` calm. Visible `backdrop-filter` surfaces stay capped at `<= 3`, `AuroraBackground` runs at `0.5×` render scale / `30 fps` cap, lower-priority canvases yield when the page is busy, and resting UI runs zero decorative infinite loops.
- **Accessibility:** Automated contrast verification (`npm run verify:contrast`) checks `72` token pairs across all `4` themes (`6.15:1` minimum on `Dawn`), paired with luminance scrims, `>= 44 px` touch targets, explicit status icons/labels alongside color for hit/block/error states, `<= 3 Hz` pulse limits, and a persisted **Motion: Full / Reduced / Off** control overriding OS settings for CSS, Canvas, WebGL shaders, and View Transitions.

---

## Performance

All figures below were measured directly in this workspace (non-simulated hardware / browser runs):

- **Frontend Bundle (`vite build`):** `183.88 kB` gzipped initial route JS (`< 200 kB` budget); `274.29 kB` total gzipped JS across split chunks (`index` `168.71 kB`, `gsap` `45.72 kB`, `react` `31.88 kB`, lazy `gatewayOrb3d` `19.58 kB`, lazy `DesignPage` `9.41 kB`) and `29.00 kB` total gzipped CSS.
- **Throttled Mobile Chrome Load (`1.6 Mbps / 150 ms` Slow 4G + `4×` CPU throttle):** Overview Largest Contentful Paint `1,428 ms` (`capture_showcase.mjs`) / `1,432 ms` (`e2e/perf.spec.ts`) against a `< 2,500 ms` budget.
- **Throttled Scroll Frame Budget (`4×` CPU throttle on `/log`):** `e2e/frameBudget.spec.ts` (`40` rows, `80` wheel events) measured `0` long tasks `> 50 ms` (`<= 2` blurred layers visible); extended `120`-row stress trace under simultaneous `4×` CPU + Slow 4G network throttle measured `1` `RunTask` `> 50 ms` (`51.5 ms` peak, `2` blurred backdrop layers).
- **Lighthouse CI (`npm run lhci` across 5 URLs):** `/` (`100` Perf, `100` A11y, `0.9 s` LCP, `20 ms` TBT, `0` CLS), `/ask` (`100` Perf, `100` A11y, `0.9 s` LCP, `10 ms` TBT), `/log` (`100` Perf, `100` A11y, `0.9 s` LCP, `10 ms` TBT, `0` CLS), `/settings` (`100` Perf, `100` A11y, `0.9 s` LCP, `10 ms` TBT, `0` CLS), `/welcome` (`100` Perf, `97` A11y, `0.9 s` LCP, `50 ms` TBT, `0.001` CLS).
- **Backend & Lookup Throughput (Apple M5 · 10 cores · 16 GB RAM, `Table 2`):** `1,120.6 req/s` HTTP loopback on `/api/ask` (`c=16`, `41.16 ms` p95, `0` errors), `0.0185 ms`–`3.7297 ms` in-memory `384-dim` cosine scan (`1k`–`100k` entries), and `0` wrong hits (`1.000` precision) on `162` held-out pairs using offline `tfidf` + Slot Guard (`0.003 ms` mean embed latency).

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
| **Near-miss protection** | Per-domain regex + context-exclusion rules ([domains/saas/slots.yaml](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/domains/saas/slots.yaml), [domains/ecommerce/slots.yaml](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/domains/ecommerce/slots.yaml)) validated via Pydantic at startup | Eliminates SaaS near-miss errors (`0` wrong hits on `eval/pairs.jsonl` with `tfidf`) at ~sub-millisecond latency without shipping `spaCy` or heavyweight NER models; lowers recall (`18.3%` `tfidf` / `61.0%` MiniLM) on phrasing differences unless synonyms are configured. |
| **Vector store** | `InMemoryCacheStore` default + `RedisCacheStore` (RediSearch HNSW + `@namespace` `TAG` pre-filter) | Pre-filtered HNSW avoids rebuilding per-tenant/policy FAISS indexes, gives native `PEXPIRE` TTL, and degrades to uncached serving on outage. Costs extra `redis-stack-server` operational dependency when shared across replicas. |
| **Routing & calibration** | N-tier linear/embedding probability + validation-tuned Platt scaling + utility maximization ($\text{qual} - \lambda \cdot \text{cost}$) | Platt scaling resisted overfitting on small validation sets (`0.2262` test Brier vs `0.2361` for Isotonic on GSM8K+MMLU); surface-text routing works well on templated support queries (`94.7%` test accuracy on `test_variants`) but yields minimal lift over random routing on open-ended public reasoning benchmarks. |
| **Borderline cascade** | Optional non-gold `HeuristicVerifier` / `ProviderVerifier`, **off by default** (`router.cascade.enabled: false`) | Checking uncertainty/refusal strings saves cost on `embedding_logreg` (`$1.369 -> $1.251/1k` at equal `60.7%` accuracy), but hurts `current_logreg` (`64.7% -> 63.3%`) because cheap heuristic rules cannot spot confident wrong reasoning. |
| **Auth & spend caps** | `sha256` hashed API keys (`ApiKeyStore`), binding `tenant_id` solely from key record, `1.25×` pre-reserve + exact settle under lock | Prevents concurrent burst races past monthly caps and stops header/body tenant spoofing (`401`/`402`/`403`/`429`). Lock and 60s RPM window live in-process; horizontal scaling requires external distributed rate-limit/reservation locks. |
| **Request logging** | Bounded queue (`maxsize=10,000`) + background writer thread (`AsyncLogStore`) to SQLite WAL or PostgreSQL | Keeps DB commits off the HTTP path (`enqueue < 50 ms` even while DB writer blocks). Under sustained bursts exceeding queue capacity, excess logs drop cleanly via `dropped` counter instead of stalling inference. |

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
