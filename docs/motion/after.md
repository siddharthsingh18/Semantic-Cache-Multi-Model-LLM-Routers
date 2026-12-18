# Oriel Frontend Motion Results (Parts 1–8)

Comparison against [baseline.md](baseline.md) (`e97ac58`), measured after completing Parts 1–8.

## 1. Bundle & Chunk Sizes (Gzip)

Measured from `vite build` output via `measure_motion_baseline.mjs after` and `frontend/e2e/perf.spec.ts`:

| Metric | Baseline (`e97ac58`) | Part 3 (`ef1` pre-split) | Part 8 Final (`ef19660`) | vs Baseline / Budget |
|---|---|---|---|---|
| Initial HTML-entry JS | `108,264 B` | `110,726 B` | **`100,961 B`** | **`-7,303 B` (`-6.75%`)**, `<= 108,264 B` CI budget |
| `main-*.js` | `29,214 B` | `30,742 B` | `21,912 B` | `-7,302 B` |
| `global-*.js` | `401 B` | `1,335 B` | `401 B` | Restored baseline `global` chunk |
| `vendor-react-*.js` | `54,325 B` | `54,325 B` | `54,325 B` | Unchanged |
| `vendor-data-*.js` | `24,324 B` | `24,324 B` | `24,323 B` | Unchanged |
| Lazy hero chunks (`OverviewPopulatedView` + `GatewayPrism` + `prismWorker`) | n/a | `14,884 B` | **`21,936 B`** (`~21.4 kB`) | `<< 150 kB` CI budget (`9,860 + 6,793 + 5,283 B`) |
| Lazy JS total | `72,462 B` (20 chunks) | `90,010 B` (23 chunks) | `113,121 B` (36 chunks) | Lazy route & effect chunks only |

Zero external runtime dependencies were added (`ogl`/`three` not installed; WebGL two-pass Crystal Prism and aurora shader use raw WebGL1 + `OffscreenCanvas` Workers).

---

## 2. Runtime Performance vs Baseline

**Commands:**
- `node ...scratch/measure_motion_baseline.mjs after` (Uvicorn simulated mode, Chromium Headless Shell, 4x CPU throttle on `390×844` mobile & 1x on `1440×900` desktop)
- `cd frontend && npx playwright test` (25 E2E specs: `perf`, `a11y`, `flow`, `motion`, `gestures`, `transitions`, `visual`, `welcome`)
- `cd frontend && npm run check:lighthouse` (`scripts/check-lighthouse.mjs`)

| Metric | Baseline (`e97ac58`) | Part 3 | Part 8 Final | Budget |
|---|---|---|---|---|
| Mobile `4x` Replay `p50` / `p95` / `max` | `16.7 / 16.7 / 16.8 ms` | `16.7 / 16.8 / 16.8 ms` | **`16.7 / 16.7 / 16.8 ms`** | `< 24 ms` p95 |
| Mobile `4x` dropped frames (`>20 / >34 ms`) | `0 / 0` | `0 / 0` | **`0 / 0`** (`199` frames) | `0` dropped |
| Mobile `4x` route `p95` (`/`, `/log`, `/ask`) | — | — | **`16.7 / 16.8 / 16.8 ms`** | `< 24 ms` across all routes |
| Mobile `4x` idle `5 s` CPU (`taskMs`) | `60.9 ms` (`1.22%`) | `57.5 ms` (`1.15%`) | **`66.8 ms` (`1.34%`)** | Low idle wakeups |
| Mobile `4x` main-action INP (`p98` / `max`) | `32 ms / 32 ms` | `40 ms / 40 ms` | **`48 ms / 48 ms`** (`6` actions) | `< 200 ms` |
| Desktop `1x` Replay `p50` / `p95` / `max` | `16.7 / 16.8 / 33.3 ms` | `16.7 / 16.7 / 16.8 ms` | **`16.7 / 16.8 / 33.4 ms`** | `< 17.5 ms` p95 |
| Desktop `1x` main-action INP (`p98` / `max`) | `64 ms / 64 ms` | `64 ms / 64 ms` | **`80 ms / 80 ms`** (`6` actions) | `< 200 ms` |
| Long tasks `> 50 ms` (Replay, INP & 4x Log scroll) | `0` | `0` | **`0`** | `0` across all routes (`Log` scroll `backdropLayers: 2 <= 3`) |
| Active running animations (idle / cap) | `0` | `0` | **`0` idle (`<= 2` active cap)** | `<= 2` simultaneous |
| Playwright Slow-4G + 4x mobile LCP | — | `1,332 ms` | **`932 ms`** | `< 2,500 ms` |
| Pointer light scripting (`avg / max` per frame) | — | — | **`0.04 ms / 0.10 ms`** (`CLS delta: 0`) | `< 1 ms` |
| Lighthouse mobile `/` (`check:lighthouse`) | — | Perf `95`, A11y `100`, LCP `2.9 s` | **Perf `96`, A11y `100`, LCP `2.9 s`, CLS `0.002`** | Perf `>= 95`, A11y `>= 95` |

---

## 3. Summary of Changes Across Parts 1–8

- **Part 1 (Motion Language):** Added token springs (`snappy`, `smooth`, `soft`, critically damped `number`), `60%` exit durations (`--duration-exit-*`), `50 ms` max-8 stagger (`0` in dense tables), [language.md](language.md), and dev-only `/lab` live spring tuner.
- **Part 2 (Smoothness Engine):** Built shared `MotionClock` (`read -> update -> write -> render` phase ordering, hidden/offscreen pause, 12 ms frame budget), migrated all canvas/shader/SVG/spring loops onto it, offloaded aurora shader to `OffscreenCanvas` worker with adaptive DPR (`0.5–1.0`, max 2), added transform-virtualized `LogPage` + `content-visibility: auto`, active-only `will-change`, max `<= 3` blur layers, and `pointerdown` feedback.
- **Part 3 (Crystal Prism Hero):** Replaced Overview hero slot with lazy-loaded raw WebGL refractive `<GatewayPrism />` (`OffscreenCanvas` worker + main-thread fallback, FBO chromatic refraction + 3 tier beams, drag inertia + 3 s spring-back, Arrow/Esc keys, static SVG fallback under reduced motion).
- **Part 4 (Entrance & Navigation Choreography):** Added 24 h cadence `startupSequence.ts` (`1.12 s` first visit / `400 ms` repeat, BrandMark draw, prism `uAssemble` spring, hero count-up, KPI reveal), directional `forward`/`back` View Transitions (`12 px` rise, `180 ms` exit fade) + transform fallback, `useGlidingIndicator` liquid tab pill + `PrismIcon` morph, and height-free FLIP Log list insertion with hover/focus pinning.
- **Part 5 (Data That Moves Meaningfully):** Added `useMorphValues` (`1%`/`1 px` deadband, `48`-sample `CostChart` curve morphing, arrival-only head trail, `150 ms` hover dim, spring crosshair), `TierDonut` arc sweep, `LatencyHistogram` staggered bar rise, `OdometerCounter` tabular selective-digit highlight, and `RequestFlowDiagram` capped at `120` packets with distinct cache/block/error motion and heavy-traffic density glow.
- **Part 6 (Material & Light):** Shared cursor light angle & coords (`--light-angle`, `--light-gx`, `--light-gy`) via `MotionClock`, Prism beam light casting (`--prism-cast-rgb`) on card borders, `HeroRefractionLayer` SVG displacement rim (gated off on low-end / `reduced` / `save-data` / tier drop), and `<= 8 px` 3-plane parallax + `DeviceOrientation` tilt.
- **Part 7 (Micro-Interactions):** Upgraded `Button` (`0.97` press, desktop hover light sweep, `success` check draw), `SendMorphButton` (4-vertex Send↔Stop SVG path morph + progress ring), `Switch` (`< 8%` overshoot), custom `Checkbox` (tick stroke draw), transform-only `Slider`, `Toast` progressive rubber-band velocity fling, and Settings toggles for opt-in `haptics` and gesture-gated Web Audio `soundFx`.
- **Part 8 (Quality Gates & Review):** Extended `FrameBudgetService` to the 5-tier downgrade/upgrade staircase with `16.5..20.0 ms` hysteresis, added `50×` Prism GL + React unmount memory leak tests, route-split heavy schemas/queries (`routeSchemas`, `routeApi`, `routeQueries`, `OverviewPopulatedView`) and deferred post-LCP `lightModel`/`AuroraWebglLayer`/`favicon` + stopped idle `aurora-shader` probe polling to beat baseline bundle size (`100,961 <= 108,264 B`), completed the 10-point motion review ([review.md](review.md)), and enforced all runtime/a11y/bundle budgets in CI.

---

## 4. Verification Status & Known Gaps

- `cd frontend && npm run format:check && npm run check:contrast && npm run lint && npm run typecheck && npx vitest run && npm run build`: **0 errors**, **28/28 Vitest suites (85 tests)** passed, **all 4 themes** pass >= 4.5:1 contrast.
- `cd frontend && npx playwright test`: **25/25 E2E tests** passed (`a11y`, `flow`, `motion`, `gestures`, `perf`, `transitions`, `visual` 8 desktop/mobile snapshots, `welcome`).
- `cd frontend && npm run check:lighthouse`: **Performance `96`**, **Accessibility `100`**, **LCP `2.9 s`**, **CLS `0.002`**.
- **Known notes:**
  - Playwright `fullPage: true` stitched mobile screenshot (`overview-390x844.png`) freezes the mobile bottom tab bar across viewport scroll stitches (`844 px` intervals), which is a `fullPage` stitch artifact rather than a layout overlap.
  - Because Gateway initial load is simulated against `localhost`, Chromium `Lighthouse` Performance hits `96` (`LCP 2.9 s` under Lantern 4x Slow-4G due to React+Zod hydration before `EmptyState`); Playwright CDP Slow-4G + 4x CPU measures `932 ms` LCP.
- **After Route Screenshots (`docs/motion/after/`):** [overview-1440x900.png](after/overview-1440x900.png), [overview-390x844.png](after/overview-390x844.png), [ask-1440x900.png](after/ask-1440x900.png), [ask-390x844.png](after/ask-390x844.png), [log-1440x900.png](after/log-1440x900.png), [log-390x844.png](after/log-390x844.png), [settings-1440x900.png](after/settings-1440x900.png), [settings-390x844.png](after/settings-390x844.png).
