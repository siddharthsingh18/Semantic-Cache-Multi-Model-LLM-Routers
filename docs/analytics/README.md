# Gateway Analytics (`/analytics`)

The `/analytics` route provides a multi-tab visual workspace inside the Oriel dashboard for inspecting live gateway telemetry alongside held-out cache benchmarks, public QA routing ablations, and hardware concurrency suites using hand-drawn SVG primitives (`react`, `vite`, CSS Modules, and zero external charting libraries).

---

## Provenance & Honesty Guarantees

Every chart card and hero readout enforces four hard rules:

1. **Explicit provenance badge on every panel:** `Measured (live)`, `Measured (public data)`, `Simulated`, or `Experimental` alongside sample size (`n`) and source file date.
2. **Strict data-domain separation:** Synthetic simulations (`eval/results.json`, `models/training.json`) never mix with live telemetry or public QA benchmarks; Tab 4 separates its synthetic suite behind an explicit banner divider.
3. **Honest variance and null findings:** `95%` confidence intervals (Wilson intervals for binomial rates, bootstrap intervals for router accuracy deltas, min–max ranges across `10` simulation seeds) appear strictly where backed by data. Methods indistinguishable from a matched-large-share random coin flip render in neutral grey with `"not distinguishable from random"`.
4. **Runtime-computed headlines:** Hero numbers, comparison deltas, overfit rejection notes, and speedup multipliers are derived dynamically from the validated Zod payload inside pure TypeScript selectors—never hard-coded prose.

---

## Chart Inventory & Regeneration Commands

| Tab | Chart / Panel | Data Source | Honesty Badge | Regeneration Command / Source |
|---|---|---|---|---|
| **1 · Live Telemetry** | Hero Spend Saved & Sparkline | `GET /api/stats` | Matches `/api/config` mode (`Simulated` or `Measured (live)`) | Live gateway session ([server.py](../../server.py)) |
| **1 · Live Telemetry** | Request Flow Diagram & Cache Hit Strip | `GET /api/stats` (`split`, `blocked`, `hit_series`) | Matches gateway mode | Live gateway session ([server.py](../../server.py)) |
| **1 · Live Telemetry** | Similarity Score Distribution | `GET /api/log?limit=200` + `GET /api/config` | Matches gateway mode | Live request history |
| **1 · Live Telemetry** | Router Confidence & Tier Split | `GET /api/log?limit=200` (`p_hard`, `model`) | Matches gateway mode | Live request history |
| **1 · Live Telemetry** | Latency ECDF (Cache vs Model) | `GET /api/log?limit=200` (`latency_ms`) | Matches gateway mode | Live request history |
| **1 · Live Telemetry** | Shadow Accuracy Gauge (`95%` Wilson CI) | `GET /api/stats` (`accuracy_estimate`) | Matches gateway mode (`Collecting samples` if small `n`) | Optional background shadow evaluator |
| **1 · Live Telemetry** | Cumulative Spend vs Always-Large Baseline | `GET /api/log?limit=200` (`cost_usd`, `baseline_cost_usd`) | Matches gateway mode | Live request history |
| **2 · Cache Benchmarks** | Hero Best Configuration (`98.9%` MiniLM Stage 1) | `GET /api/benchmarks` → `eval/embedder_results.json` | `Measured (public data)` (`test n=207`) | `.venv/bin/python eval/eval_embedders.py` |
| **2 · Cache Benchmarks** | Precision & Recall by Guard Stage (`95%` Wilson CI) | `eval/embedder_results.json` | `Measured (public data)` (`n=207`) | `.venv/bin/python eval/eval_embedders.py` |
| **2 · Cache Benchmarks** | Wrong-Hit Reduction Waterfall | `eval/embedder_results.json` | `Measured (public data)` (`n=207`) | `.venv/bin/python eval/eval_embedders.py` |
| **2 · Cache Benchmarks** | Latency (`p50` ms, log) vs `F1` Pareto Frontier | `eval/embedder_results.json` | `Measured (public data)` (`n=207`) | `.venv/bin/python eval/eval_embedders.py` |
| **2 · Cache Benchmarks** | Guard Tail Latency (`p95`) & Grey-Zone Rate | `eval/embedder_results.json` | `Measured (public data)` (`n=207`) | `.venv/bin/python eval/eval_embedders.py` |
| **3 · Router Benchmarks** | Hero Verdict (`0/5` Clear Random CI) | `GET /api/benchmarks` → `eval/public_router_results.json` | `Experimental` (`test n=400`, `1,600` total) | `.venv/bin/python eval/public_router_eval.py --n-per-source 400` |
| **3 · Router Benchmarks** | Cost vs Accuracy Pareto & Hollow Random Baselines | `eval/public_router_results.json` | `Experimental` (`n=400`) | `.venv/bin/python eval/public_router_eval.py --n-per-source 400` |
| **3 · Router Benchmarks** | Accuracy Difference vs Matched Random Forest (`95%` CI) | `eval/public_router_results.json` (`vs_random_diff_ci95`) | `Experimental` (`n=400`) | `.venv/bin/python eval/public_router_eval.py --n-per-source 400` |
| **3 · Router Benchmarks** | Single-Shot vs Cascade Escalation Dumbbells | `eval/public_router_results.json` | `Experimental` (`n=400`) | `.venv/bin/python eval/public_router_eval.py --n-per-source 400` |
| **3 · Router Benchmarks** | Threshold Sweep (Accuracy & Cost `/1k`) | `eval/public_router_results.json` | `Experimental` (`n=400`) | `.venv/bin/python eval/public_router_eval.py --n-per-source 400` |
| **3 · Router Benchmarks** | Per-Benchmark Small Multiples (`ai2_arc`, `commonsense_qa`, `gsm8k`, `mmlu`) | `eval/public_router_results.json` | `Experimental` (`n=400`) | `.venv/bin/python eval/public_router_eval.py --n-per-source 400` |
| **3 · Router Benchmarks** | 5-Fold CV Brier & Log Loss + Isotonic Overfit Guard | `eval/public_router_results.json` (`calibration_cv`) | `Experimental` (`val n=400`) | `.venv/bin/python eval/public_router_eval.py --n-per-source 400` |
| **4 · System & Throughput** | Hero `790.7` req/s & Concurrency Scaling (`c=1, 8, 64`) | `eval/http_batching_results.json` | `Measured (live)` (`n=400`) | `.venv/bin/python eval/bench_http_batching.py --json-out eval/http_batching_results.json` |
| **4 · System & Throughput** | Sync vs CPU Pool Batching + HTTP `1`-Worker Loopback | `eval/http_batching_results.json`, `eval/load_c{1,8,64}.json` | `Measured (live)` | `.venv/bin/python eval/load_test.py` (`load_c1`, `load_c8`, `load_c64`) |
| **4 · System & Throughput** | Cache Warm-Up Curve & Threshold Sweep (`Simulated Evaluation Suite`) | `eval/results.json` | `Simulated` (`n=3,000` Zipf) | `.venv/bin/python eval/run_eval.py` |
| **4 · System & Throughput** | `6` Strategies Cost & Accuracy (`10`-Seed Min–Max) | `eval/results.json` | `Simulated` (`n=3,000`, `10` seeds) | `.venv/bin/python eval/run_eval.py` |
| **4 · System & Throughput** | Router Training Curves (`v1`, `v2`, `v3`) & Val/Test Dumbbells | `models/training.json` | `Simulated` (`test n=37`) | `.venv/bin/python train_router.py` |

See [docs/accuracy/commands.md](../accuracy/commands.md) and [docs/analytics/data-map.md](data-map.md) for machine specifications and full JSON field mappings.

---

## Architecture, Accessibility & Interaction

- **Code-split backend & UI:** `GET /api/benchmarks` in [server.py](../../server.py) strips raw trace payloads and caches valid JSON keyed by file mtime (`< 300 kB` gzipped), missing/corrupt files degrade gracefully per source key. On the frontend, `/analytics` and all four tab panels lazy-load independently with idle next-tab prefetch and URL query-synced filters (`tab`, `embedder`, `guard`, `router`, `source`, `transport`, `compare`).
- **Accessible charts & exports:** Every `ChartCard` includes keyboard-navigable crosshairs (`ArrowLeft`/`ArrowRight`, `Home`/`End`, `Escape`), an info popover, CSV export matching visible DOM rows, serialized SVG→PNG export, a fullscreen `role="dialog"` viewer with trapped focus, and a visually hidden data table.
- **Colour discipline & CVD safety:** Cards limit saturated accents to `<= 2` roles alongside neutral greys for baselines and non-significant differences. Hatching patterns, stroke dash patterns, and marker shapes back every categorical colour across all four mood themes (`calm`, `hit-streak`, `alert`, `dawn`) and Deuteranopia / Protanopia / Tritanopia simulations (`frontend/scripts/check-contrast.mjs`).
- **Restrained animation & mobile frame pacing:** Tab transitions use `12 px` vertical transforms with a `<= 2` concurrent animation ceiling (`motionStore` + `motionClock`), zero animations run under `Reduced` or `Off` motion modes, and `DeferredBelowFold` isolates one chart mount per animation frame boundary inside the unified Bento Grid so even `4x` CPU-throttled `390×844` mobile tab switches sustain `16.7–16.8 ms` p95 frame times.

---

## Strict 10-Point Design Review (Before vs After)

Full-page screenshots comparing `390×844` mobile and `1440×900` desktop captures across all four tabs are stored in [before/](screenshots/before) and [after/](screenshots/after).

| # | Flaw Identified in `before/` Screenshots | Concrete Change Applied (`after/`) | Affected Screens |
|---|---|---|---|
| **1** | `content-visibility: auto` on `.card` skipped below-fold `ResizeObserver` sizing & paint on headless captures, leaving lower chart cards blank or collapsed. | Replaced with `contain: layout style;` in [AnalyticsPage.module.css](../../frontend/src/features/analytics/AnalyticsPage.module.css). | All 4 tabs (`desktop` & `mobile`) |
| **2** | Tab switching between heavy benchmark tabs (`Cache <-> Router`) under `4x` CPU throttle at `390×844` dropped a frame (`33.3 ms` p95) due to synchronous multi-SVG mounts. | Added `DeferredBelowFold` in [AnalyticsShared.tsx](../../frontend/src/features/analytics/AnalyticsShared.tsx) with `startTransition` and single-chart staged frames (`frames = 1, 3, 5...`) inside the unified grid. | `Cache`, `Router`, `System` (`390×844` → `16.7 ms` p95) |
| **3** | `WhiskerBarChart` bar top values overlapped narrow bars (`< 34 px`), crowded group labels, and collided with `100%` CI upper whiskers. | Raised value-label threshold (`barW >= 34`), skipped colliding labels near `ciHigh >= top`, and tilted long X group labels below `115 px` in [WhiskerBarChart.tsx](../../frontend/src/components/analytics/WhiskerBarChart.tsx). | `Cache`, `Router`, `System` |
| **4** | `AnalyticsPage` skipped `h2` (`h1 -> h3`) and conflicted with the app shell's top landmark `<header>`. | Changed internal page header to `<div>` and inserted an accessible tabpanel `<h2>` heading in [AnalyticsPage.tsx](../../frontend/src/features/analytics/AnalyticsPage.tsx) and `externalPanelId` ARIA linkage in [Tabs.tsx](../../frontend/src/components/Tabs.tsx). | All 4 tabs (`a11y`) |
| **5** | `CacheBenchmarksTab` hero promoted `35.3% (tfidf No guard)` whenever no configuration cleared `>= 99.0%` precision (`all-MiniLM-L6-v2 Stage 1` scored `98.94%`). | Added `bestOverall` F1 selection in [cacheSelectors.ts](../../frontend/src/features/analytics/cacheSelectors.ts) while annotating `(below 99% target)`. | `Cache Benchmarks` |
| **6** | `RouterBenchmarksTab` duplicated the identical Pareto sentence in Hero and Card 1 and squished `"No CI win"` inside digit `OdometerCounter` (`"NoCIwin"`). | Displayed numeric `"0/5"` beating-random count in the Hero (`RouterBenchmarksTab.tsx`) and a dedicated shaded-quadrant summary on Pareto Card 1. | `Router Benchmarks` |
| **7** | `SystemThroughputTab` combined ASGI hero metrics (`790.7 req/s`) with HTTP loopback headline copy calling `0.74x` (`246.8 -> 183.3 req/s`) an `"improves"` gain. | Aligned transport-specific headlines and switched to factual `"raises"` vs neutral comparison phrasing in [systemSelectors.ts](../../frontend/src/features/analytics/systemSelectors.ts). | `System & Throughput` |
| **8** | `MultiSeriesChart` threshold annotations overlapped upper Y unit labels, and `StackedDistribution` mobile X bucket bins crowded `390 px` viewports. | Staggered vertical threshold badges (`marginTop`) and auto-thinned dense `StackedDistribution` X ticks on narrow widths. | `Live`, `Router` (`desktop` & `mobile`) |
| **9** | `ScatterFrontier` Pareto plot cluttered desktop and mobile views with five overlapping `Random (...)` hollow circle text labels. | Suppressed redundant static labels on hollow random markers while keeping hover tooltips and arrow-key focus active. | `Router Benchmarks` |
| **10** | Grouped precision/recall bars used 4 saturated accents simultaneously (`> 2` chromatic accent card budget). | Constrained card accent palette to Neutral grey (`no_guard`), Violet (`Stage 1`), Indigo (`Stage 2`), and Teal (`Stage 1+2`). | `Cache Benchmarks` |
