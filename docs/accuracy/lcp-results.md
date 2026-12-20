# Mobile LCP & Bundle Optimization Results (Gap 6)

Verified on **Apple M5 · 10 CPU cores · 16.0 GB RAM · macOS-27.0-arm64**, Google Chrome (`headless=new`), and `server:app` (`GATEWAY_MODE=simulated`).

---

## 1. Root-Cause Reconciliation: Playwright `956 ms` vs Lighthouse `2.9–3.3 s`

1. **Analytical Slow-4G Waterfall vs CDP Loopback:** `frontend/e2e/perf.spec.ts` configures CDP throttling (`1.6 Mbps`, `150 ms` RTT, `4x` CPU slowdown on M5) against `127.0.0.1`. Even at `4x` CPU throttling, M5 single-core execution + local Chromium rendering painted `EmptyState` in `~956–1,060 ms`, whereas Lighthouse's simulated **Lantern** mobile model aggregates every critical network byte requested prior to `firstContentfulPaint` across `150 ms` RTT handshakes and Moto-G-class CPU multipliers.
2. **Pre-Optimization Bottlenecks on `/`:**
   - **Full Variable Fraunces Font (`121,016 B`) + 3 Inter Weights (`72,388 B`) = `193.4 kB` WOFF2** downloaded in parallel alongside `main` / `vendor-react` / `vendor-data` JS (`103.5 kB` gzip) -> **`~309 kB` before FCP** (`FCP = 2,708 ms`, `LCP = 3,308 ms` with SSE active; `Perf 88`–`95`).
   - **Unclosed `fetch("/api/stream")` on mount:** held a pending fetch stream open past Lighthouse's network-quiet timeout (`Remaining inflight requests URLs ['/api/stream']`) until `maxWaitForLoad`.
   - **Mixed static/dynamic import warning:** `BrandIllustrations.tsx` was dynamically imported by `ErrorBoundary.tsx` while statically imported by `AuthErrorBanner.tsx`, `EmptyState.tsx`, `ErrorState.tsx`, and `components/index.ts`.
   - **Early background WebGL compile:** `AuroraBackground` scheduled lazy WebGL shader boot at `250 ms`.

---

## 2. Changes Applied

| Optimization | File(s) | Measured Change |
|---|---|---|
| **Fraunces & Inter WOFF2 subsetting** (`fontTools` `varLib.instancer` + `subset`) | `scripts/subset_fonts.py`, `frontend/src/assets/fonts/*.woff2`, `frontend/src/styles/fonts.css`, `frontend/src/styles/fonts.ts` | `fraunces-300.woff2` (`121,016 B -> 20,112 B`, **−83.4%**, keeping variable `opsz 24..72` + `WONK=1`), `fraunces-400.woff2` (`20,320 B`, not fetched on `/`), `inter-ui-{400,500,600}` (`72,388 B -> 36,404 B`, **−49.7%**). Initial `/` font payload dropped **70.8%** (`193.4 kB -> 56.5 kB`). |
| **Single critical font `<link rel="preload">`** | `frontend/vite.config.ts` | Preloads hashed `fraunces-300-*.woff2` with metric-adjusted `Fraunces Fallback` in CSS. |
| **Native `EventSource` SSE (no inflight fetch block)** | `frontend/src/lib/telemetryStream.ts`, `frontend/src/lib/queries.ts` | Uses native `EventSource("/api/stream")` after `load + 80 ms` when no custom auth headers are needed, eliminating Lighthouse network-quiet stalls while falling back to header-authenticated `fetch` SSE and `3 s` polling. |
| **Eliminate Vite mixed-import warning** | `frontend/src/components/ErrorBoundary.tsx` | Switched `ErrorBoundary.tsx` to static `BrandIllustration` import (`0` Vite mixed-import warnings on `npm run build`). |
| **Defer WebGL aurora boot** | `frontend/src/components/AuroraBackground.tsx` | Defers lazy `AuroraWebglLayer` compile until `window` `load + 450 ms`. |
| **Multi-run Lighthouse & font budget gates** | `frontend/scripts/check-lighthouse.mjs`, `frontend/e2e/perf.spec.ts` | `check:lighthouse` asserts median of `3` runs (`Perf >= 95`, `A11y >= 95`, `LCP <= 2,500 ms`); `perf.spec.ts` enforces `< 25 kB` per WOFF2 and `<= 108,264 B` initial JS gzip. |

---

## 3. 5-Run Mobile Lighthouse Benchmark (`http://127.0.0.1:18133/`)

| Run | Performance | Accessibility | FCP | LCP | TBT | CLS |
|---|---|---|---|---|---|---|
| Baseline (with inflight `/api/stream` & 121 kB Fraunces) | `88` | `100` | `2,708 ms` | `3,308 ms` | `0 ms` | — |
| Prior reported baseline (pre-SSE) | `95` | — | — | `2,900 ms` | — | `0.003` |
| Opt Run 1 | `97` | `100` | `1,806 ms` | `2,293 ms` | `0 ms` | `0.0019` |
| Opt Run 2 | `98` | `100` | `1,505 ms` | `2,287 ms` | `0 ms` | `0.0019` |
| Opt Run 3 | `97` | `100` | `1,818 ms` | `2,301 ms` | `0 ms` | `0.0019` |
| Opt Run 4 | `97` | `100` | `1,820 ms` | `2,305 ms` | `0 ms` | `0.0019` |
| Opt Run 5 | `98` | `100` | `1,507 ms` | `2,293 ms` | `0 ms` | `0.0019` |
| **Median (5 runs)** | **`97`** | **`100`** | **`1,806 ms`** | **`2,293 ms`** | **`0 ms`** | **`0.0019`** |
