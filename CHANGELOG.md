# Changelog

All notable accuracy, privacy, scale, observability, and frontend performance changes completed across Gaps 1–7 are summarized below with verified measurements.

## Unreleased

### Added
- **Gap 2 (Privacy & PII Protection):** Integrated `presidio-analyzer` + `spacy` (`en_core_web_sm`) under a `20 ms` CPU budget alongside Shannon entropy secret detection and structured validators (`GOV_ID`, `DATE_OF_BIRTH`, `CREDIT_CARD`) in `gateway/privacy.py`; added `block_before_provider` (HTTP `422`), `mask_before_provider`, cache bypass, and log redaction (`eval/pii/eval_pii.py`).
- **Gap 3 (Multi-Domain Slot Guard):** Added domain YAML policies and pair suites for `domains/{code,clinical,legal}/slots.yaml` (`eval/pairs/build_domain_pairs.py`), conservative `clinical`/`legal` defaults (`recommended_enabled: false`, `min_threshold=0.92`), target-unit extraction (`mp-0095` fix), and quarantine pair + rule proposal export in `eval/export_live_labels.py`.
- **Gap 4 (ONNX, HNSW & Multi-Worker Scale):** Added `ONNXEmbedder` (`onnxruntime`), `HTTPEmbedder`, `HNSWCacheStore` (`hnswlib`), `GatewayUvicornWorker` (`uvloop` + `httptools`), startup `validate_multiworker_config` fail-fast safety check, and `docker-compose.yml` `scale` profile (`eval/bench_cache.py`, `eval/bench_http_batching.py`, `eval/bench_scale.py`).
- **Gap 5 (SSE Live Telemetry & Human Review):** Added `GET /api/stream` (`TelemetryStreamHub` with `Last-Event-ID` replay, `: heartbeat\n\n`, tenant isolation, backpressure snapshots, capacity `503`, and optional Redis Pub/Sub cross-worker fanout), `GET/POST /api/review`, durable `review_labels` SQLite/Postgres storage, native `EventSource`/fetch SSE frontend client with `3 s` polling fallback & `>10 s` stale badge, `/review` dashboard route, `"Judge estimate"` vs `"Human-labelled"` vs `"Agreement"` cards, and Shadow Evaluation cost estimator in Settings.
- **Gap 6 (Mobile LCP Optimization):** Subsetted Fraunces (`121,016 B -> 20,112 B`) and Inter WOFF2 assets (`scripts/subset_fonts.py`), added `<link rel="preload">` for `fraunces-300`, deferred non-LCP WebGL shader setup, resolved Vite's `BrandIllustrations.tsx` mixed dynamic/static import warning, and documented 5-run Lighthouse median (`Perf 98`, `A11y 100`, `LCP 2,303 ms`, `CLS 0.0019`) in `docs/accuracy/lcp-results.md`.
- **Gap 7 (Automated Metrics & CI Gates):** Added `scripts/update_readme_metrics.py` (`--check` CI gate), multi-run median LCP/perf assertions in `frontend/scripts/check-lighthouse.mjs`, Postgres + Redis services and Lighthouse/Perf/README drift jobs in `.github/workflows/ci.yml`, and updated `docs/accuracy/commands.md`.

### Changed & Audited
- **Gap 1 (Router 4,000-Prompt Audit):** Expanded stratified public QA evaluation to `4,000` prompts (`2,000 train / 1,000 val / 1,000 test` across GSM8K, MMLU, CommonsenseQA, AI2 ARC); documented null improvement over equal-share random routing (`promote_live_router: false`, `promote_cascade: false`), archived experimental routers to `experimental/`, and pinned default live routing to `large`.
- **Gap 3 (`pairs.jsonl` Precision Fix):** Reduced `eval/embedder_results.json` held-out wrong hits on `all-MiniLM-L6-v2` from `1` (`98.9%` P) to **`0` (`100.0%` P, `93.8%` R)** across `n=207` test pairs.
