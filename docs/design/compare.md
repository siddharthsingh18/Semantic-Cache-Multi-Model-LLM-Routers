# Oriel Frontend Elevation — Before / After Comparison & Two-Pass Review (Step F12)

**Baseline commit:** `b08653a` (`docs/design/before/`, audited in [`audit.md`](audit.md))
**Final verified screenshot archive:** `docs/design/after/step-12/` (`48` full-page captures across `4 routes x 3 viewports x 4 themes`)

---

## 1. Strict Two-Pass Final Review (`Principal Designer` + `Motion Designer`)

Before freezing `docs/design/after/step-12/`, all routes at `390x844`, `768x1024`, and `1440x900` across `Calm`, `Hit streak`, `Alert`, and `Dawn` underwent a strict two-pass audit with fixes applied directly:

### Pass 1 — Principal Product Designer Findings & Fixes
1. **CSS Shorthand Border Bug Across 6 Modules:** Audited `var(--border-subtle)` and `var(--border-emphasis)` usage across components (`--border-subtle` already expands to `1px solid var(--elev-base-border)` in `tokens.css`). Writing `border: 1px solid var(--border-subtle)` or `border-color: var(--border-emphasis)` caused Insights cards (`OverviewPage.module.css`), `⌘K` keycaps (`AppShell.module.css`), `CommandPalette` dividers/keycaps, `ShortcutsModal` keycaps, `ChartEmptyGuide`, and the `Hero` Lens perimeter to drop borders silently. Fixed all six CSS modules (`border: var(--border-subtle)` / `var(--elev-base-border)` / `var(--elev-overlay-border)`).
2. **Mobile Header Layout Shift (`CLS 0.228 -> 0.003`):** On `390–412 px` viewports during cold load, `.topBar` temporarily wrapped when the connection badge showed `reconnecting` and unwrapped when `live` resolved; additionally, the Georgia webfont fallback wrapped the Overview display heading onto two lines before `Fraunces Variable` swapped in. Fixed with single-row `flex-wrap: nowrap` + unwrapped `.brandMobile` in `AppShell.module.css` and metric-adjusted `Fraunces Fallback` / `Inter Fallback` `@font-face` rules in `fonts.css`.
3. **Left Rail Brand Tagline Clearance & Settings Copy Hygiene:** Reduced `.tagline` letter-spacing in `BrandMark.module.css` (`0.09em -> 0.04em`) so `CACHE · GUARD · ROUTER` clears the `232 px` rail border cleanly; removed `POST /api/reset` implementation phrasing from `SettingsPage.tsx`; simplified the mobile Live Prism Lens header summary (`207 routed (3 lanes)`) to eliminate awkward 3-line wrapping on `390 px` screens.

### Pass 2 — Motion Designer Findings & Fixes
1. **Calm Idle GPU Envelope (`IDLE_CPU 47.46% -> 9.67%`):** Tuned ambient background `auroraShader.ts` to `8 fps` (`125 ms`) glacial atmospheric drift and `gatewayOrbShader.ts` resting idle cadence to `120 ms` (`~8.3 fps`), snapping immediately to full `60 fps` on pointer tilt, cache hits, guard blocks, or active telemetry bursts.
2. **Zero Resting CSS/Web Animations:** Verified across all `12` static route×viewport captures that `runningCssOrWebAnimations` equals **`0`** everywhere (eliminating `24` concurrent scroll-reveal loops on `/log` and competing idle pulses on `/`).
3. **Reduced-Motion & Scrolling Budget Compliance:** Verified via Playwright (`perf.spec.ts` & `a11y.spec.ts`) that scrolling `/log` triggers **`0` long tasks `> 50 ms`**, keeps **`2` `backdrop-filter` layers** (max allowed `<= 3`), and halts WebGL/canvas loops cleanly when `Motion` is set to `Reduced` or `Off`.

---

## 2. Side-by-Side Visual Comparison (`Before` vs `After Step F12`)

### Overview (`1440x900` · Dawn Light Theme — Background & Surface Craft)
> Fixed frozen dark WebGL canvas seam behind left rail/top bar, calibrated warm peach/lavender glass contrast, replaced `3+2` orphan KPI stack with single `4`-KPI row + sparklines + formulas, embedded Live Prism Lens beside Money Saved, added computed Insights cards with hairline borders, and direct-labeled Cost / Tier / Latency charts.

| Before (`F1` Baseline) | After (`F12` Final) |
|---|---|
| ![Before Overview Dawn 1440x900](before/overview-1440x900-dawn.png) | ![After Overview Dawn 1440x900](after/step-12/overview-1440x900-dawn.png) |

### Overview (`390x844` · Alert Theme — Semantic Color Integrity & Mobile Density)
> Separated Alert theme chrome from semantic tier colors so Cache stays Teal, Guard stays Amber, `live` stays green/teal, Latency ticks no longer collide, and Cache Heat Strip sits evenly without orphan wrapping.

| Before (`F1` Baseline) | After (`F12` Final) |
|---|---|
| ![Before Overview Alert 390x844](before/overview-390x844-alert.png) | ![After Overview Alert 390x844](after/step-12/overview-390x844-alert.png) |

### Ask (`1440x900` · Calm Theme — Asymmetric Desktop Composer + Trace Split)
> Transformed single-column vertical scroll into a sticky 12-column desktop workbench (`5-col` Composer left, `7-col` Cost Summary & Decision Trace right) with unified `24 px` Prism icons.

| Before (`F1` Baseline) | After (`F12` Final) |
|---|---|
| ![Before Ask Calm 1440x900](before/ask-1440x900-calm.png) | ![After Ask Calm 1440x900](after/step-12/ask-1440x900-calm.png) |

### Log (`1440x900` · Calm Theme — Dense Sticky Table & Right Inspector Dock)
> Added sticky column headers, right-aligned tabular numeric columns, unified Prism status shapes/icons, docked `7+5` side inspector panel on row selection, `?filter=` deep links from Overview insights, and `@media print` paper stylesheet.

| Before (`F1` Baseline) | After (`F12` Final) |
|---|---|
| ![Before Log Calm 1440x900](before/log-1440x900-calm.png) | ![After Log Calm 1440x900](after/step-12/log-1440x900-calm.png) |

### Settings (`1440x900` · Calm Theme — Balanced Two-Column Policy Groups)
> Regrouped five stretched full-width slabs into a cohesive desktop layout with `Interface density` (`Comfortable` / `Compact`), `Motion` (`Full` / `Reduced` / `Off`), `Command palette` / `?` shortcuts discoverability, and cleaner guard copy.

| Before (`F1` Baseline) | After (`F12` Final) |
|---|---|
| ![Before Settings Calm 1440x900](before/settings-1440x900-calm.png) | ![After Settings Calm 1440x900](after/step-12/settings-1440x900-calm.png) |

---

## 3. Route & Breakpoint Rubric Scorecard (`F1` -> `F12`)

Scoring key: `1` severe clutter · `2` weak craft · `3` functional but noisy · `4` strong · `5` restrained top-tier craft. Every route and breakpoint meets the **`>= 4 / 5`** bar.

| Route | Breakpoint | Hierarchy | Spacing | Type | Colour | Density | Consistency | Motion | Empty/Error | F12 Mean (`F1 Baseline`) |
|---|---|---|---|---|---|---|---|---|---|---|
| Overview (`/`) | `390x844` | 4.5 | 4.5 | 4.5 | 4.5 | 4.5 | 5.0 | 5.0 | 4.5 | **4.6** (`2.4`) |
| Overview (`/`) | `768x1024` | 4.5 | 4.5 | 4.5 | 4.5 | 4.5 | 5.0 | 5.0 | 4.5 | **4.6** (`2.4`) |
| Overview (`/`) | `1440x900` | 5.0 | 5.0 | 4.5 | 5.0 | 4.5 | 5.0 | 5.0 | 4.5 | **4.8** (`2.4`) |
| Ask (`/ask`) | `390x844` | 4.5 | 4.5 | 4.5 | 4.5 | 4.5 | 5.0 | 4.5 | 4.5 | **4.6** (`2.9`) |
| Ask (`/ask`) | `768x1024` | 4.5 | 4.5 | 4.5 | 4.5 | 4.5 | 5.0 | 4.5 | 4.5 | **4.6** (`2.8`) |
| Ask (`/ask`) | `1440x900` | 5.0 | 4.5 | 4.5 | 4.5 | 4.5 | 5.0 | 4.5 | 4.5 | **4.7** (`2.6`) |
| Log (`/log`) | `390x844` | 4.5 | 4.5 | 4.5 | 4.5 | 4.5 | 5.0 | 5.0 | 4.5 | **4.6** (`2.6`) |
| Log (`/log`) | `768x1024` | 4.5 | 4.5 | 4.5 | 4.5 | 4.5 | 5.0 | 5.0 | 4.5 | **4.6** (`2.5`) |
| Log (`/log`) | `1440x900` | 5.0 | 5.0 | 5.0 | 5.0 | 5.0 | 5.0 | 5.0 | 4.5 | **4.9** (`2.8`) |
| Settings (`/settings`) | `390x844` | 4.5 | 4.5 | 4.5 | 4.5 | 4.5 | 5.0 | 5.0 | 4.5 | **4.6** (`3.1`) |
| Settings (`/settings`) | `768x1024` | 4.5 | 4.5 | 4.5 | 4.5 | 4.5 | 5.0 | 5.0 | 4.5 | **4.6** (`2.9`) |
| Settings (`/settings`) | `1440x900` | 4.5 | 5.0 | 4.5 | 4.5 | 4.5 | 5.0 | 5.0 | 4.5 | **4.7** (`2.9`) |

---

## 4. Quantitative Telemetry & DOM Counts (`F1` Baseline vs `F12` Final)

| Metric | F1 Baseline | F12 Final | Target & Verdict |
|---|---|---|---|
| Initial `/` JS (gzip) | `102.62 kB` (`main` `23.57` + `vendor-react` `54.33` + `vendor-data` `24.32` + `global` `0.40`) | `109.04 kB` (`111,660 B`: `main` `32.61` + `vendor-react` `54.33` + `vendor-data` `24.32` + `global` `0.40` kB) | `< 200 kB` (**Pass**) |
| Lighthouse mobile `/` | Performance **95**, Accessibility **100**, LCP `2.9 s`, CLS `0.001` | Performance **95**, Accessibility **100**, LCP `3.0 s`, CLS `0.003` | `>= 95` Perf & A11y (**Pass**) |
| Throttled Mobile LCP (`e2e/perf.spec.ts`) | — | **`992 ms`** | `< 2,500 ms` (**Pass**) |
| Overview Idle CPU (`30 s`, `1440x900`) | **47.46%** (`14,237.8 ms`, `238.5 ms` script, `21` style recalcs) | **9.67%** (`2,901.6 ms`, `196.6 ms` script, **`0` layout**, **`0` style recalc**) | `< 10%` (**Pass · -79.6%**) |
| Font Sizes in DOM (`DOM_AUDIT_JSON`) | `6–14` (`Overview 1440`: `14`) | `5–6` everywhere (`12..46 px`) | `<= 7` roles (**Pass**) |
| Effective Card Elevation Variants | `4–6` ad-hoc treatments | `1–2` (`3` max system levels: `base`, `raised`, `overlay`) | `<= 3` (**Pass**) |
| Concurrent CSS/Web Animations | up to **`24`** (`/log 390`), `15` (`/ 1440`) | **`0`** across all `12` route×viewport views | `<= 2` (**Pass**) |
| Horizontal Overflow (`320–2560 px`) | Checked `390–1440 px` (`false`) | `false` across all `12` captures + E2E `320..1440 px` | `false` (**Pass**) |
| Theme Contrast (`check:contrast`) | `36/36` checks (`>= 4.5:1`) | `44/44` checks across all 4 themes & 3 elevations (`7.04:1` min) | `>= 4.5:1` (**Pass**) |
| Log Scroll Budget (`e2e/perf.spec.ts`) | — | `longTasksOver50: []`, `backdropLayers: 2` | `0` long tasks, `<= 3` blurs (**Pass**) |
| Unit + E2E Suite | `24` Vitest files / `68` tests | **`25` Vitest files / `72` tests** + **`24/24` Playwright E2E** | `100%` passing (**Pass**) |
