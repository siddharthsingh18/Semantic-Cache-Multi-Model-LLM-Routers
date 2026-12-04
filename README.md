# ⚡ LLM Gateway: Semantic Caching, Per-Domain Slot Guards & Cost-Aware Routing

A production-oriented LLM gateway built in Python that sits in front of model providers (local **Ollama**, **OpenAI-compatible** APIs, or an offline **simulated mode**) and decides on every request **whether to call an LLM at all, which tier to route to, and how to recover safely when providers fail or hallucinate**:

1. **Multi-tenant Semantic Cache (`CacheStore`):** Serves near-identical repeat queries in ~4 ms at \$0 using pluggable **in-memory** (default) or **Redis Stack HNSW vector search** backends with TTL, LRU eviction, singleflight request coalescing, and pre-filtered namespaces (`tenant_id`, system prompt hash, model policy, deterministic params, embedder version).
2. **Config-Driven Slot Guard (`domains/*/slots.yaml`):** Validates domain rules at startup with Pydantic and blocks near-miss swaps across entities (with aliases & context exclusion rules), ordered pairs (`from`/`to`), intents, negations, and decimal-SI/metric normalised units (`1 TB = 1000 GB`). Verified on both **SaaS** and **e-commerce** domains.
3. **Pluggable Embedder (`Embedder`):** Ships with an offline **TF-IDF** embedder by default and an optional **`sentence-transformers` (`all-MiniLM-L6-v2`)** dense backend.
4. **N-Tier Utility Router & Calibration:** Routes across $N$ configured tiers using $\text{utility} = \text{predicted\_quality} - \lambda \cdot \text{cost}$ with optional `max_latency_ms`, `max_cost_usd`, and cumulative `budget_usd` constraints, Platt/Isotonic probability calibration on validation, and an optional borderline **cascade** with non-gold verifiers (disabled by default).
5. **Fault Tolerance:** Per-call timeouts, overall request deadline, jittered exponential backoff on timeouts/429/5xx honouring `Retry-After`, per-provider circuit breakers (`closed` / `open` / `half_open`), single escalation on failure/empty/refusal/truncation, and strict no-switch-after-first-token streaming guarantees.
6. **Privacy & Cache Quarantine:** Assigns every response a `response_id` and `cache_entry_id`; supports tenant/admin-authenticated `POST /api/feedback` quarantine and `POST /api/admin/purge`; never caches refusals, errors, truncated outputs, or non-deterministic (`temperature != 0` / `n > 1`) requests; detects emails, phones, API keys/tokens/JWTs, and Luhn-valid card numbers in both prompts and responses to bypass caching entirely and redact logs.
7. **Off-Path Logging, Prometheus `/metrics` & OpenTelemetry:** `AsyncLogStore` persists redacted request logs asynchronously off the request path to SQLite (WAL) or PostgreSQL; `GET /metrics` exposes low-cardinality Prometheus metrics (`cache_hits_total`, `guard_blocks_total`, `router_decisions_total`, `upstream_latency`, `errors_total`, `fallbacks_total`, `cost_usd_total`, `estimated_cost_saved_usd_total`); `GatewayTracer` emits linked `gateway.request -> cache -> guard -> router -> provider` OpenTelemetry spans.
8. **Hashed API Keys, Rate/Spend Limits & Request Hardening:** `ApiKeyStore` stores only `sha256` key hashes and resolves `tenant_id` strictly from the key record (never request body or spoofed headers); enforces per-key 60 s sliding rate limits (`429` + `Retry-After`), race-safe monthly spend reservations (`402`), `GATEWAY_ADMIN_TOKEN` checks on `/api/reset`, `/api/replay`, and `/api/admin/purge`, and bounded request body size limits (`413`).
9. **OpenAI-Compatible Proxy & Live Dashboard:** FastAPI server exposing `/v1/chat/completions` (SSE streaming + JSON), `/api/ask`, `/api/feedback`, `/api/admin/purge`, `/metrics`, and a plain-JS decision-trace dashboard.

![Dashboard](screenshots/dashboard_guard.png)

---

## Simulated SaaS Benchmark (`eval/run_eval.py`)

**Setup:** 3,000 simulated SaaS customer-support requests per run (`75` question types, Zipf popularity, 55% easy look-ups vs 45% multi-step comparisons, noisy phrasing yielding `2,327` unique phrasings), **averaged over 10 traffic seeds** (range in parentheses).

| Setup | Cost / 1k requests | Accuracy | p50 latency | Cache hit rate | Wrong cache hits |
|---|---:|---:|---:|---:|---:|
| Always large model (baseline) | \$5.23 (\$4.62–\$5.64) | 95.3% (93.1–97.4) | 3,424 ms | 0% | 0 |
| Always small model | \$0.52 (\$0.46–\$0.56) | 70.9% (59.3–85.2) | 1,091 ms | 0% | 0 |
| **Router** (no cache) | **\$3.09 (−41%)** | **95.0%** (92.2–96.5) | 2,147 ms | 0% | 0 |
| Router + cache (**no guard**) | \$0.17 | 🔴 **53.9%** (45.7–61.3) | 4 ms | 95% | 🔴 1,300 mean |
| **Router + cache + slot guard** | **\$0.53 (−90%)** | **95.1%** (93.2–96.9) | **4 ms** | **87%** | **0** |
| Perfect router (upper bound) | \$3.01 | 95.0% | 2,140 ms | 0% | 0 |

- **Router alone:** Cuts spend by ~41% (\$5.23 → \$3.09/1k) while preserving accuracy (95.0% vs 95.3%), close to the oracle upper bound (\$3.01/1k).
- **Cache + slot guard:** Cuts spend by ~90% (\$5.23 → \$0.53/1k) and drops median latency from 3.4 s to **4 ms** with **0 wrong cache hits**.

![Config comparison](screenshots/config_comparison.png)
![Cost vs quality](screenshots/cost_vs_quality.png)

---

## Key Empirical Findings

### 1. Semantic caching without a slot guard causes confident near-miss errors

"How many API calls per day on **Pro**?" and "…on **Team**?" have **0.95 cosine similarity**, clearing typical thresholds. Without a structured guard, the cache returns the wrong plan's answer. Examples captured in `eval/results.json`:

| Asked | Served cached answer for | Similarity |
|---|---|---:|
| `hey team, how much does free cost per month thank you!` | `How much does Pro cost per month?` | 0.844 |
| `how many api calls per day on pro` | `Quick one: How many API calls per day on Team thx` | 0.849 |
| `If 12 employees switch from Starter to Enterprise…` | `If 5 employees switch from Pro to Enterprise…` | 0.863 |
| `How many GB do I get on Starter? thanks` | `Hello! How many GB do I get on Enterprise?` | 0.877 |

![Cache threshold](screenshots/cache_threshold.png)

On the single-seed 3,000-request sweep (`eval/results.json`):
- Threshold `0.80`, **no guard**: 95.0% hit rate, **1,167 wrong cache hits** (`acc 58.5%`).
- Threshold `0.80` + **slot guard**: **86.7% hit rate**, **0 wrong cache hits** (`acc 95.4%`).
- Very strict threshold `0.95` + **no guard**: **0 wrong hits** at `86.4%` hit rate, whereas strict `0.99` without guard drops hit rate to `51.7%` (vs `76.2%–86.7%` with guard at `0` wrong hits).

The slot guard rules live outside `gateway/cache.py` in validated per-domain YAML files ([domains/saas/slots.yaml](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/domains/saas/slots.yaml) and [domains/ecommerce/slots.yaml](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/domains/ecommerce/slots.yaml)):
- **Context exclusion rules (`exclude_patterns`)** prevent `"hey team"`, `"a team of 15"`, `"our marketing team"`, and `"part of the team"` from falsely matching `plan:team`, while preserving `"the Team plan"`. This fixed the old `"hey team"` false block and lifted simulated cache hit rate from 83% to 87%.
- **Longest-span overlap resolution** inside entity types prevents `"extra large"` from double-matching `"large"`.
- **Unit normalisation** converts scaled quantities via `Decimal` according to each domain's explicit config convention (`1 TB = 1000 GB` decimal SI in SaaS; `1 kg = 1000 g` and `1 m = 100 cm` in e-commerce).

### 2. Embedder comparison on labelled near-miss pairs (`eval/pairs.jsonl`)

`eval/pairs.jsonl` contains **323 labelled pairs** (`161` tune / `162` held-out) across synonym paraphrases, dataset paraphrases, and 5 near-miss categories (`plan_swap`, `direction_swap`, `negation`, `unit_mismatch`, `extra_condition`). Thresholds are selected on `tune` only:

| Embedder | Tuned threshold | Mode | Precision | Recall | F1 | Wrong hits (held-out) | Embed latency (mean / p95) |
|---|---:|---|---:|---:|---:|---:|---:|
| `tfidf` (default, offline) | `0.30` | No guard | 0.265 | 0.329 | 0.293 | 75 | 0.003 ms / 0.005 ms |
| `tfidf` (default, offline) | `0.30` | **With guard** | **1.000** | 0.183 | 0.309 | **0** | 0.003 ms / 0.005 ms |
| `all-MiniLM-L6-v2` (`[embeddings]`) | `0.52` | No guard | 0.490 | 0.939 | 0.644 | 80 | 3.342 ms / 4.582 ms |
| `all-MiniLM-L6-v2` (`[embeddings]`) | `0.52` | **With guard** | **0.769** | **0.610** | **0.680** | 15 | 3.342 ms / 4.582 ms |

*Context-rule extractor vs. optional `spaCy` (`en_core_web_sm`):* On the held-out pairs (`tfidf`), both achieved identical `P=1.000, R=0.1829, F1=0.3093, wrong_hits=0`, while rules ran in **0.0142 ms mean** vs **1.2330 ms mean** for `spaCy` (~87× slower). `spaCy` was therefore not kept as a dependency.

### 3. Validation-only model selection & length shortcuts (`train_router.py`)

`train_router.py` splits `data/questions.json` into disjoint `train` (`290`), `val` (`38`), and `test` (`37`) splits, selects exclusively on `val`, and fits Platt scaling on `val`:

| Router version | Val acc | Unseen-test acc (37 held-out) | Easy → large | Hard → small |
|---|---:|---:|---:|---:|
| v1: n-grams + length/cue features | 60.5% | 48.6% | 13 | 6 |
| v2: n-grams, no length features | 94.7% | 78.4% | 8 | **0** |
| **v3: v2 + length augmentation** | **94.7%** (lower Brier: `0.039`) | 78.4% | 8 | **0** |

Note: Evaluated across all 75 `test_variants` in `tests/test_gateway.py`, the saved `v3` model exceeds the 80% accuracy check with 0 hard-to-small errors.

![Router training](screenshots/router_training.png)

### 4. Public-dataset evaluation (`GSM8K` + `MMLU`), calibration & borderline cascade (`eval/public_router_eval.py`)

- **Licenses verified:** Used **GSM8K** (`openai/gsm8k`, MIT) and **MMLU** (`cais/mmlu`, MIT). Excluded TriviaQA because its dataset card notes mixed/unknown copyright on third-party web documents.
- **Labeling & caching:** Sampled **600 questions** (`300` GSM8K + `300` MMLU → `300` train / `150` validation / `150` test in [data/public_eval/questions_600.jsonl](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/data/public_eval/questions_600.jsonl)) and ran both real local Ollama tiers — **`qwen2.5:0.5b`** (small) and **`llama3.2:3b`** (large) — caching all 1,200 completions in [data/public_eval/raw_outputs.jsonl](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/data/public_eval/raw_outputs.jsonl) (`y_hard = 1` iff `small` fails and `large` succeeds; test base rate `34.7%`). Cost uses `config.json` tier rates for consistent dollar comparison.

| Strategy (Public Test, n=150) | Accuracy | Cost / 1k | Large share | Brier score (raw → Platt) |
|---|---:|---:|---:|---|
| Always small (`qwen2.5:0.5b`) | 41.3% | \$0.301 | 0.0% | — |
| Always large (`llama3.2:3b`) | 67.3% | \$1.653 | 100.0% | — |
| Oracle upper bound | 76.0% | \$0.811 | 34.7% | — |
| Current LogReg (val-tuned `th=0.2768`) | 64.7% | \$1.498 | 94.0% | 0.2425 → 0.2291 |
| Random at Current LogReg share (94.0%) | **65.8%** | \$1.570 | 94.0% | — |
| Embedding (`all-MiniLM-L6-v2`) + LogReg (`th=0.2892`) | 60.7% | \$1.369 | 70.7% | 0.2284 → 0.2262 |
| Random at Embedding share (70.7%) | 59.7% | \$1.255 | 70.7% | — |
| Either calibrated router at `th=0.50` | 41.3% | \$0.301 | 0.0% | — |

**Where the router does not help:** On open-ended GSM8K + MMLU prompts, surface question text alone carries weak signal about when `qwen2.5:0.5b` will fail and `llama3.2:3b` will succeed (test Brier `0.226` vs base-rate variance `0.227`; calibrated probabilities cluster in `0.22–0.37`). Consequently:
- At `th=0.50`, calibrated probabilities stay below 0.50 so both routers send 0% to `large`.
- Even with validation-tuned utility thresholds, `current_logreg` trails random routing (`64.7%` vs `65.8%`), and `embedding_logreg` trails random on each individual subset (GSM8K: `69.3%` vs `70.3%`; MMLU: `52.0%` vs `53.3%`), yielding only +1.0 pt overall at higher token cost.
- Isotonic calibration overfit the 150-row validation set (`0.2108` val → `0.2361` test Brier), whereas **Platt scaling** generalised better (`0.2262` test).

**Single-shot vs. optional borderline cascade (non-gold `HeuristicVerifier`):**

| Router | Mode | Band / Th | Accuracy | Cost / 1k | p50 | p95 | Large / Verify |
|---|---|---|---:|---:|---:|---:|---|
| `current_logreg` | Single-shot | `th=0.2768` | **64.7%** | \$1.498 | 1,637.8 ms | 4,787.5 ms | 94.0% / 0.0% |
| `current_logreg` | Cascade | `[0.25, 0.285]` | 63.3% | \$1.433 | 1,617.6 ms | 4,787.5 ms | 90.0% / 8.7% |
| `embedding_logreg` | Single-shot | `th=0.2892` | 60.7% | \$1.369 | 1,707.1 ms | 4,926.6 ms | 70.7% / 0.0% |
| `embedding_logreg` | Cascade | `[0.05, 0.2923]` | 60.7% | **\$1.251** | 1,707.1 ms | 4,787.5 ms | 64.0% / 36.0% |

Because `HeuristicVerifier` only flags structural failures (`5/150` outputs) and misses confident wrong math/multiple-choice answers, `cascade` stays **off by default** (`router.cascade.enabled: false` in `config.json`).

![Router calibration](screenshots/router_calibration.png)
![Public router comparison](screenshots/public_router_comparison.png)

### 5. Cache Backend Choice & Lookup Latency (`eval/bench_cache.py`)

We implemented `InMemoryCacheStore` (default) and `RedisCacheStore` (Redis Stack HNSW vector index + `TAG` `@namespace` pre-filter) rather than `FAISS + SQLite`:
- Redis pre-filters `@namespace:{...}` inside the HNSW query cleanly without rebuilding per-tenant/per-policy FAISS indexes, supports native millisecond TTL (`PEXPIRE`), atomic persistence/deletes, and degrades cleanly to uncached serving (`cache_errors` counter) on Redis outage.
- In-memory vectorized per-namespace lookup latency (`384-dim` vectors, `eval/bench_cache.py`):
  - `1,000` entries: `0.0158 ms` mean (`p50 0.0161 ms`, `p95 0.0188 ms`)
  - `10,000` entries: `0.1634 ms` mean (`p50 0.1648 ms`, `p95 0.2033 ms`)
  - `100,000` entries: `2.4702 ms` mean (`p50 2.4757 ms`, `p95 2.7277 ms`)

### 6. Cache Warmup

![Cache warm-up](screenshots/cache_warmup.png)

Hit rate in simulated traffic climbs from **34%** at 100 requests to **74%** at 1,000 and **87%** at 3,000.

---

## Request Lifecycle, Observability & Security

### Request Lifecycle (`server.py` → `gateway/gateway.py`)

1. **Request size guard (`enforce_request_size_limit`):** Checks `Content-Length` and streams `POST`/`PUT`/`PATCH` payloads up to `server.max_request_bytes` / `GATEWAY_MAX_REQUEST_BYTES` (`65536` bytes default), returning `413 Payload too large` before JSON parsing.
2. **Authentication & tenant binding (`gateway/auth.py`):** Enabled when `GATEWAY_REQUIRE_AUTH=true` or when `GATEWAY_AUTH_DB_URL` contains registered keys. Extracts bearer / `X-API-Key` credentials, verifies the `sha256` hash (`key_hash`) in SQLite or PostgreSQL (`api_keys` table), and binds `tenant_id` exclusively from `KeyRecord.tenant_id` (ignoring any `X-Tenant-ID` header or JSON body `tenant_id`). Returns `401` on missing credentials and `403` on unknown/inactive keys.
3. **Rate limit & concurrency-safe spend cap (`ApiKeyStore`):** Enforces a sliding 60-second per-key request limit (`429` with `Retry-After`) followed by two-phase spend control (`reserve_spend` / `settle_spend`) guarded by a lock against parallel races: pre-reserves `1.25×` estimated request cost before dispatching and returns `402` if exhausted, then settles exact `cost_usd` (including inside SSE streaming `finally` cleanup).
4. **Traced gateway execution (`gateway.request` span):**
   - `cache` → Vector lookup in `CacheStore` within `(tenant_id, sys_hash, policy, deterministic_params, embedder_id, namespace)`.
   - `guard` → Slot extraction & comparison from `domains/<domain>/slots.yaml`; increments `guard_blocks_total` on near-miss blocks.
   - `router` → Utility / N-tier difficulty routing (`router_decisions_total{tier=...}`).
   - `provider` → Resilient provider execution with retries/backoff/circuit breaker (`upstream_latency`, `fallbacks_total`, `errors_total`).
5. **Off-path log persistence (`gateway/log_store.py`):** Enqueues PII-redacted records into a bounded queue (`maxsize=10,000`) drained by a background writer thread into `request_logs` (SQLite WAL or PostgreSQL `%s` statements), keeping disk/DB commits off the hot path.

### Prometheus Metrics (`GET /metrics`)

All metric labels are strictly bounded (no prompts, user text, response IDs, or tenant IDs):

| Metric | Type | Labels | Meaning |
|---|---|---|---|
| `cache_hits_total` | counter | — | Requests served from semantic cache |
| `guard_blocks_total` | counter | — | Candidate cache hits blocked by slot guard |
| `router_decisions_total` | counter | `tier` | Requests routed to each configured tier (`none` when zero) |
| `upstream_latency` | histogram | `le` (ms) | Upstream provider call latency (`10`–`10000` ms buckets, `_sum`, `_count`) |
| `errors_total` | counter | `kind` | Gateway and upstream provider errors (`none` when zero) |
| `fallbacks_total` | counter | — | Tier escalations triggered after failure/refusal/truncation |
| `cost_usd_total` | counter | — | Cumulative upstream LLM cost in USD |
| `estimated_cost_saved_usd_total` | counter | — | Estimated USD saved relative to baseline cost |

---

## API & Dashboard

| Endpoint | Method | Auth / Limits | Purpose |
|---|---|---|---|
| `/v1/chat/completions` | `POST` | Optional/enforced API key (`401`/`403`), RPM (`429`), spend cap (`402`), size limit (`413`) | OpenAI-compatible JSON & SSE streaming proxy; returns `response_id`, `cache_entry_id`, `X-Gateway-Cache`, `X-Gateway-Response-ID`, `X-Gateway-Cache-Entry-ID`. |
| `/api/ask` | `POST` | Same auth/rate/spend/size guards as above | Runs a single prompt; binds `tenant_id` from verified API key when auth is active (ignores body `tenant_id`). |
| `/api/feedback` | `POST` | `GATEWAY_ADMIN_TOKEN` or verified tenant (`API key` when auth active, else `X-Tenant-ID`) | Quarantines `cache_entry_id` on thumbs-down so bad answers are never served again. |
| `/api/admin/purge` | `POST` | `GATEWAY_ADMIN_TOKEN` (`401`/`403`) | Purges cached entries by `entry_id` and/or `namespace`. |
| `/api/replay` | `POST` | `GATEWAY_ADMIN_TOKEN` (`401`/`403`) | Replays `n` simulated requests into the live dashboard. |
| `/api/reset` | `POST` | `GATEWAY_ADMIN_TOKEN` (`401`/`403`) | Resets gateway state (closing the prior log store cleanly) and toggles `guard`. |
| `/api/stats` | `GET` | Public dashboard read | Aggregate spend, baseline spend, savings, hit rate, p50/p95 latency, accuracy, per-tier request split, and `cache_errors`. |
| `/api/log` | `GET` | Public dashboard read | Recent 25 request log entries (with PII/secrets redacted). |
| `/metrics` | `GET` | Public scrape endpoint | Prometheus text exposition metrics (`text/plain; version=0.0.4`). |
| `/healthz` | `GET` | Public probe | Health check (`{"status": "ok"}`). |

| Slot guard ON vs OFF | Router decision trace |
|---|---|
| ![](screenshots/dashboard_guard.png) | ![](screenshots/dashboard_router.png) |

---

## Configuration & Runbook

### Install & Run (Local or Docker Compose)

```bash
# Option A: Full stack on a fresh clone (Gateway + Redis Stack + Prometheus + Grafana)
# Runs in simulated mode by default with zero API keys required.
docker compose up --build

# Endpoints exposed on localhost:
#   http://localhost:8000          Gateway UI, /v1/chat/completions, /api/ask, /metrics, /healthz
#   http://localhost:9090          Prometheus scraping gateway:8000/metrics every 5s
#   http://localhost:3000          Grafana (auto-provisioned "LLM Gateway Observability" dashboard; admin/admin or anonymous viewer)

# Option B: Local Python run (server binds strictly to 127.0.0.1 locally;
# 0.0.0.0 binding is configured only inside the container CMD in Dockerfile)
pip install -e .

# Optional extras
pip install -e '.[dev]'         # pytest, ruff, openai SDK
pip install -e '.[eval]'        # matplotlib for charts
pip install -e '.[embeddings]'  # sentence-transformers (all-MiniLM-L6-v2)
pip install -e '.[redis]'       # redis>=5.0 for RedisCacheStore

# Start dashboard + OpenAI-compatible proxy at http://127.0.0.1:8000
python server.py
```

The multi-stage [Dockerfile](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/Dockerfile) builds dependencies into `/opt/venv`, drops privileges to non-root user `gateway`, includes a Python `/healthz` `HEALTHCHECK`, and binds `uvicorn` to `0.0.0.0:8000` only inside the container ([server.py](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/server.py) stays bound to `127.0.0.1` for local runs). The Compose stack ([docker-compose.yml](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/docker-compose.yml)) wires `GATEWAY_CACHE_BACKEND=redis` and `REDIS_URL=redis://redis:6379/0` automatically, mounts persistent log state at `/app/state` (preserving `/app/data/questions.json`), and provisions [deploy/prometheus/prometheus.yml](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/deploy/prometheus/prometheus.yml) + [deploy/grafana/dashboards/llm-gateway.json](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/deploy/grafana/dashboards/llm-gateway.json).

### Configuration (`config.json` & `.env.example`)

Copy `.env.example` to `.env` for local configuration (never commit `.env`):
- `PORT=8000`
- `GATEWAY_ADMIN_TOKEN=` — bearer / `X-Admin-Token` required for `/api/reset`, `/api/replay`, `/api/admin/purge`, and cross-tenant `/api/feedback`
- `GATEWAY_REQUIRE_AUTH=false` — set `true` to require API keys even before keys are inserted (also auto-enabled whenever `GATEWAY_AUTH_DB_URL` contains keys)
- `GATEWAY_AUTH_DB_URL=sqlite:///data/gateway_auth.db` — SQLite or PostgreSQL URL for hashed API keys (`api_keys`) and monthly spend ledger (`monthly_spend`)
- `GATEWAY_LOG_DB_URL=sqlite:///data/gateway_logs.db` — SQLite or PostgreSQL URL for off-path request log writes (`AsyncLogStore`)
- `GATEWAY_MAX_REQUEST_BYTES=65536` — max allowed HTTP request body size (`413` above limit)
- `OLLAMA_BASE_URL=http://localhost:11434` — live local Ollama (`mode: "live"`)
- `OPENAI_API_KEY=` / `OPENAI_BASE_URL=https://api.openai.com/v1` — hosted OpenAI-compatible tier
- `GATEWAY_CACHE_BACKEND=memory` — overrides `cache.backend` (`memory` or `redis`; Compose defaults this to `redis`)
- `REDIS_URL=` — Redis Stack connection URL when cache backend is `redis`

Key `config.json` sections:
- `models`: $N$ named tiers with `provider`, `model`, token pricing (`usd_per_m_input`, `usd_per_m_output`), latency profile, and `p_correct`.
- `cache`: `backend` (`memory` / `redis`), `domain`, `slots_path` (`domains/saas/slots.yaml`), `threshold`, `top_k`, `ttl_s`, `max_entries`.
- `router`: `threshold`, optional `lambda_cost` / `max_latency_ms` / `max_cost_usd` / `budget_usd`, and `cascade` (`enabled: false`, `band_low`, `band_high`, `verifier`).
- `logging` & `server`: `logging.db_url` (`sqlite:///data/gateway_logs.db`) and `server.max_request_bytes` (`65536`).
- `fault_tolerance`: `call_timeout_s`, `request_deadline_s`, `max_retries`, `backoff_base_s`, `backoff_max_s`, `cb_failure_threshold`, `cb_recovery_timeout_s`.

### Tests, CI & Load Benchmark

GitHub Actions ([.github/workflows/ci.yml](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/.github/workflows/ci.yml)) runs with zero real API keys across three jobs:
1. **`lint-and-test`** (Python 3.11 & 3.12): `ruff check .`, `ruff format --check .`, and `pytest -W error::ResourceWarning tests/test_gateway.py`.
2. **`redis-integration`**: Starts a live `redis/redis-stack-server` service container, waits for RediSearch (`FT._LIST`), and runs `tests/test_redis_integration.py` against real HNSW vector search, slot guard blocking, cross-tenant pre-filtering, restart persistence, and purge.
3. **`docker-smoke`**: Builds the multi-stage Docker image, verifies non-root UID, starts `docker compose up -d --build` in simulated mode, verifies `/healthz`, `/api/ask` (cache hit + slot guard block), `/v1/chat/completions`, `/metrics`, Prometheus readiness, and provisioned Grafana dashboard `llm-gateway`.

```bash
pytest -W error::ResourceWarning -v          # 72 unit/integration tests (+ 2 skipped unless REDIS_URL set)
REDIS_URL=redis://localhost:6379/0 pytest -W error::ResourceWarning tests/test_redis_integration.py -v
ruff check . && ruff format --check .       # lint and formatting
python eval/load_test.py -n 1000 -c 16      # HTTP load test (spawns local uvicorn or target --url http://127.0.0.1:8000)
python train_router.py                      # retrain & calibrate router on validation split
python eval/run_eval.py                     # 3,000-req simulated SaaS eval + 10-seed sweep
python eval/eval_embedders.py               # tune & held-out eval on eval/pairs.jsonl
python eval/bench_cache.py                  # lookup latency benchmark at 1k / 10k / 100k
python eval/public_router_eval.py           # cached GSM8K + MMLU calibration & cascade eval
```

#### HTTP Load Test Results (`eval/load_test.py`, simulated Zipf traffic)

**Machine specs:** Apple M5 · 10 CPU cores · 16.0 GB RAM · Python 3.14.6 · macOS arm64 (`uvicorn`, single worker, `127.0.0.1` loopback HTTP):

| Run (`--endpoint ask`) | Throughput | Cache hit rate | p50 latency | p95 latency | p99 latency | Hit p95 | Miss p95 | Errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `n=1000`, concurrency `c=16` | **1,120.6 req/s** | 80.9% | 6.92 ms | **41.16 ms** | 188.55 ms | 34.03 ms | 50.03 ms | 0 |
| `n=2000`, concurrency `c=64` | **543.7 req/s** | 86.5% | 78.86 ms | **339.97 ms** | 535.73 ms | 345.04 ms | 310.80 ms | 0 |

At `c=64`, single-worker `uvicorn` queueing increases event-loop contention across synchronous TF-IDF vectorisation and regex slot extraction, raising `p95` from `41.16 ms` (`1,120.6 req/s` at `c=16`) to `339.97 ms`. Use `eval/load_test.py --url http://127.0.0.1:8000` to benchmark the live Compose stack directly.

---

## Project Structure

```
Semantic-Cache-Multi-Model-LLM-Routers/
├── gateway/
│   ├── gateway.py        # N-tier routing, cache/coalescing, fault tolerance, cascade, PII bypass, OTel spans
│   ├── cache.py          # CacheStore, InMemoryCacheStore, RedisCacheStore, SemanticCache quarantine/purge
│   ├── slots.py          # Pydantic-validated slots.yaml loader & SlotExtractor
│   ├── router.py         # Router, EmbeddingRouter, UtilityRouter, Platt/Isotonic calibration, Brier
│   ├── verifier.py       # Non-gold HeuristicVerifier & ProviderVerifier
│   ├── resilience.py     # CircuitBreaker, retry/backoff/Retry-After helpers, completion classifier
│   ├── privacy.py        # Bidirectional PII/secret detector (Luhn + regex) & log redactor
│   ├── auth.py           # Sha256 ApiKeyStore, per-key sliding RPM limits, two-phase spend caps
│   ├── log_store.py      # AsyncLogStore off-path SQLite WAL & PostgreSQL request logger
│   ├── telemetry.py      # Prometheus GatewayMetrics & OpenTelemetry GatewayTracer
│   ├── providers.py      # SimulatedModel, OllamaProvider, OpenAICompatibleProvider
│   ├── text.py           # Embedder protocol, TFIDFEmbedder, SentenceTransformerEmbedder
│   ├── evaluator.py      # SimulatedEvaluator (kept separate from Gateway)
│   └── traffic.py        # Zipf synthetic workload generator
├── domains/
│   ├── saas/slots.yaml
│   └── ecommerce/slots.yaml
├── data/
│   ├── build_dataset.py
│   ├── questions.json
│   └── public_eval/      # cached GSM8K + MMLU questions & raw Ollama tier outputs
├── eval/
│   ├── run_eval.py
│   ├── eval_embedders.py
│   ├── bench_cache.py
│   ├── public_router_eval.py
│   ├── load_test.py
│   └── pairs.jsonl
├── deploy/
│   ├── prometheus/prometheus.yml
│   └── grafana/
│       ├── provisioning/ # Prometheus datasource & dashboard provisioning
│       └── dashboards/llm-gateway.json
├── models/               # saved router weights & validation training log
├── tests/
│   ├── test_gateway.py   # 72 unit & integration tests
│   └── test_redis_integration.py # live Redis Stack integration tests (REDIS_URL)
├── .github/workflows/ci.yml
├── Dockerfile            # multi-stage non-root build with HEALTHCHECK
├── docker-compose.yml    # gateway + Redis Stack + Prometheus + Grafana
├── web/                  # plain JS + canvas dashboard UI
├── server.py             # FastAPI server
├── train_router.py
├── config.json
└── pyproject.toml
```

---

## Honest Limitations

- **Simulated SaaS mode vs. real models:** `eval/run_eval.py` and the interactive dashboard default (`mode: "simulated"`) use `config.json` accuracy/latency profiles at a 10× tier price ratio rather than live API calls. Public benchmarks in `eval/public_router_eval.py` use real local `qwen2.5:0.5b` and `llama3.2:3b` via Ollama, where routing purely from surface prompt text gave weak difficulty signal.
- **PII & secret detector (`gateway/privacy.py`) misses:**
  - Unstructured personal entities: person names, street addresses, dates of birth, SSNs/national IDs/passports, medical data, and arbitrary free-text passwords without known key prefixes or `api_key=...` style assignments.
  - Unformatted domestic 10-digit phone numbers lacking `+`, parentheses, spaces, dots, or hyphens (excluded to avoid false positives on IDs/timestamps), or numbers written as words.
  - Short (<16 char) or unprefixed custom tokens, PEM/SSH private key blocks without assignment syntax, whitespace-split or base64-encoded secrets, and non-Luhn or truncated card numbers.
- **Process-local quarantine, rate-limit window & response tracking:** `Gateway._responses` (bounded LRU), `SemanticCache._quarantined`, in-flight `ApiKeyStore` spend reservations, and 60 s sliding rate-limit buckets are process-local (`ApiKeyStore` persists settled monthly spend to SQLite/PostgreSQL, and multi-worker deployments require shared external counters/locks). Likewise, PostgreSQL logging/auth stores require installing `psycopg` or `psycopg2` at runtime (covered in tests via injectable fake connections and SQL dialect checks).
- **Strict slot matching trade-off:** Requiring exact slot equality prevents wrong hits (0 on SaaS `eval/pairs.jsonl`) at the cost of lower recall on `TFIDFEmbedder` (`18.3%` on `eval/pairs.jsonl`, rising to `61.0%` with `all-MiniLM-L6-v2`), and `HeuristicVerifier` only catches structural/uncertainty failures rather than confident wrong reasoning.

## License

MIT
