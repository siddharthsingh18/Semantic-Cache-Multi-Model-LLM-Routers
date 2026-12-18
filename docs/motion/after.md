# Oriel Frontend Motion Results (Parts 1–3)

Comparison against [baseline.md](baseline.md) (`e97ac58`), measured after Part 3 completion.

## 1. Bundle & Chunk Sizes (Gzip)

Measured from `vite build` output via `measure_motion_baseline.mjs after`:

| Metric | Baseline (`e97ac58`) | Part 1 (Motion Language) | Part 2 (Smoothness Engine) | Part 3 (Crystal Prism & Morphing) |
|---|---|---|---|---|
| Initial HTML-entry JS | `108,264 B` | `108,272 B` | `109,532 B` | **`110,726 B`** (`+2,462 B` / `+2.27%`, `< 200 kB` budget) |
| `main-*.js` | `29,214 B` | — | — | `30,742 B` |
| `global-*.js` | `401 B` | — | — | `1,335 B` |
| `vendor-react-*.js` | `54,325 B` | — | — | `54,325 B` |
| `vendor-data-*.js` | `24,324 B` | — | — | `24,324 B` |
| Lazy JS total | `72,462 B` (20 chunks) | — | — (+`auroraWorker` `1,759 B`) | `90,010 B` (23 chunks, incl. `GatewayPrism` `9,659 B`, `prismWorker` `5,225 B`, `auroraWorker` `1,759 B`) |

Zero external runtime dependencies were added (`ogl`/`three` not installed; WebGL two-pass Crystal Prism uses custom raw WebGL1 + `OffscreenCanvas` Worker).

---

## 2. Runtime Performance vs Baseline

**Commands:**
- `node ...scratch/measure_motion_baseline.mjs after` (Uvicorn simulated mode, Chromium Headless Shell, 4x CPU throttle on `390×844` mobile & 1x on `1440×900` desktop)
- `cd frontend && npm run check:lighthouse` (`scripts/check-lighthouse.mjs`)
- Inline Playwright CDP probe (`PRISM_TELEMETRY`) on 4x CPU `390×844` during `Replay 300`

| Metric | Baseline | Part 1 | Part 2 | Part 3 |
|---|---|---|---|---|
| Mobile `4x` Replay `p50` / `p95` / `max` | `16.7 / 16.7 / 16.8 ms` | — | — | **`16.7 / 16.8 / 16.8 ms`** |
| Mobile `4x` dropped frames (`>20 / >34 ms`) | `0 / 0` | — | — | **`0 / 0`** (`197` frames) |
| Mobile `4x` idle `5 s` CPU (`taskMs`) | `60.9 ms` (`1.22%`) | `51.5 ms` (`1.03%`) | `58.2 ms` (`1.16%`) | **`57.5 ms` (`1.15%`)** |
| Mobile `4x` main-action INP (`p98` / `max`) | `32 ms / 32 ms` | — | — | **`40 ms / 40 ms`** (`< 200 ms`) |
| Desktop `1x` Replay `p50` / `p95` / `max` | `16.7 / 16.8 / 33.3 ms` | `p95: 16.7 ms` | `p95: 16.7 ms` | **`16.7 / 16.7 / 16.8 ms`** |
| Desktop `1x` dropped frames (`>20 / >34 ms`) | `1 / 0` | — | — | **`0 / 0`** (`191` frames) |
| Desktop `1x` main-action INP (`p98` / `max`) | `64 ms / 64 ms` | — | — | **`64 ms / 64 ms`** |
| Long tasks `> 50 ms` (Replay & Log scroll) | `0` | `0` | `0` | **`0`** |
| Prism `4x` Replay draw / scripting per frame | n/a | n/a | n/a | **`0 ms` (<1 ms) draw / `0.207 ms` script** (`61` rAF Hz, `webgl` `high` tier) |
| Lighthouse mobile `/` (`check:lighthouse`) | — | — | — | **Perf `95`, A11y `100`, LCP `2.9 s`, CLS `0`** |
| Playwright throttled mobile Slow-4G + 4x LCP | — | — | — | **`1,332 ms`** (`< 2,500 ms`) |

---

## 3. Summary of Changes by Part

- **Part 1 (Motion Language):** Added token springs (`snappy`, `smooth`, `soft`, critically damped `number`), `60%` exit durations (`--duration-exit-*`), `50 ms` max-8 stagger (`0` in dense tables), `docs/motion/language.md`, and dev-only `/lab` live spring tuner.
- **Part 2 (Smoothness Engine):** Centralized `MotionClock` (single shared `rAF`, delta-time, `read -> update -> write -> render` phase ordering, hidden/offscreen pause, 12 ms frame budget), migrated all canvas/shader/rAF loops onto `MotionClock`, offloaded aurora shader to `OffscreenCanvas` worker with adaptive DPR (`0.5–1.0`, max 2), added transform-virtualized `LogPage` + `content-visibility: auto`, active-only `will-change`, font preloads, `decoding="async"`, and `pointerdown` feedback.
- **Part 3 (Crystal Prism Hero & Morphing Charts):** Replaced Overview hero slot with lazy-loaded raw WebGL refractive `<GatewayPrism />` (`OffscreenCanvas` worker + main-thread fallback, FBO chromatic R/G/B refraction + 3 tier beams, pointer drag inertia + 3 s spring-back, Arrow/Esc keys, `10×` unmount GL resource disposal verified, static SVG crystal fallback), and added critically damped `useMorphNumbers` transitions to `CostChart`, `TierDonut`, `LatencyHistogram`, and Overview hero amount.

## 4. Verification Status & Known Gaps

- `cd frontend && npm run typecheck && npm run lint && npx vitest run && npm run check:contrast && npm run build`: **0 errors**, **28/28 Vitest suites** passed, **all 4 themes** pass >= 4.5:1 contrast.
- `cd frontend && npx playwright test`: **24/24 E2E tests** passed (perf budgets, accessibility/axe across all 4 routes & 4 themes, mobile gestures, bottom sheet, view transitions, 8 visual desktop/mobile snapshots).
- **Known note:** Full-page mobile screenshot (`overview-390x844.png`) captures the Playwright `fullPage: true` stitched viewport where the fixed mobile bottom tab bar sits at ~844px height; desktop `overview-1440x900.png` shows the complete composition cleanly with zero overlap.
- **After Route Screenshots (`docs/motion/after/`):** [overview-1440x900.png](after/overview-1440x900.png), [overview-390x844.png](after/overview-390x844.png), [ask-1440x900.png](after/ask-1440x900.png), [ask-390x844.png](after/ask-390x844.png), [log-1440x900.png](after/log-1440x900.png), [log-390x844.png](after/log-390x844.png), [settings-1440x900.png](after/settings-1440x900.png), [settings-390x844.png](after/settings-390x844.png).
