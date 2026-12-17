# Oriel Design Audit & Baseline Scorecard (Step F1)

**Baseline commit:** `b08653a` (`frontend/` on FastAPI gateway)
**Screenshots archived:** `docs/design/before/` (48 full-page captures across 4 routes x 3 viewports x 4 themes)

---

## 1. Baseline Telemetry & Inventory

| Metric | Baseline Measurement | Measurement Method |
|---|---|---|
| Initial `/` JS (gzip) | `102.62 kB` (`vendor-react` `54.33` + `vendor-data` `24.32` + `main` `23.57` + `global` `0.40`) | `npm --prefix frontend run build` (`vite build`) |
| Initial `/` HTML + critical CSS | `51.85 kB` raw (`10.79 kB` gzip; inlines `global` `3.81 kB` + `main` `6.43 kB`) | `vite build` |
| Lazy JS chunks (gzip) | `motion` `32.81 kB`, `LogPage` `5.32 kB`, `SettingsPage` `4.94 kB`, `gatewayOrbShader` `4.08 kB`, `RequestFlowDiagram` `3.71 kB`, `GatewayOrb` `2.81 kB`, `auroraShader` `2.61 kB`, `AskPage` `2.61 kB`, `CostChart` `2.36 kB`, `DecisionTrace` `2.23 kB`, `LatencyHistogram` `2.18 kB`, `BottomSheet` `2.12 kB`, `TierDonut` `1.77 kB`, `KpiDetailModal` `1.67 kB`, `CacheHeatStrip` `1.52 kB`, `Toast` `1.05 kB` | `vite build` |
| Lighthouse mobile `/` | Performance **95**, Accessibility **100**, LCP **2.9 s**, CLS **0.001** | `npm --prefix frontend run check:lighthouse` |
| Overview idle CPU (30 s, `1440x900`) | **47.46%** idle main-thread task ratio (`14,237.8 ms` / `30 s`, `238.5 ms` script, `0` layout, `21` style recalcs) | `Performance.getMetrics` via CDP |
| Theme text contrast | All 36 token checks pass (`6.96:1` min on Dawn subtle over aurora to `18.55:1`) | `npm --prefix frontend run check:contrast` |
| Unit tests / Typecheck / Lint | `24` files / `68` tests pass; `tsc` & `eslint` exit `0` | `npm --prefix frontend run typecheck && lint && test` |

### Quantitative DOM Audit Counts (Calm Baseline)

| Route x Viewport | Distinct Colors | Font Sizes Used | Card Styles (declared / effective) | Simultaneous Animations | Active Canvases |
|---|---|---|---|---|---|
| `Overview` `390x844` | `19` | `12` | `2` / `6` visual treatments | `7` | `3` |
| `Overview` `768x1024` | `19` | `13` | `2` / `6` visual treatments | `7` | `3` |
| `Overview` `1440x900` | `18` | `14` (`10px..53.6px`) | `2` / `6` visual treatments | `15` | `3` |
| `Ask` `390x844` | `17` | `7` | `1` / `4` | `6` | `1` |
| `Ask` `768x1024` | `16` | `7` | `1` / `4` | `6` | `1` |
| `Ask` `1440x900` | `16` | `9` | `1` / `4` | `13` | `1` |
| `Log` `390x844` | `17` | `6` | `1` / `4` | `24` | `1` |
| `Log` `768x1024` | `17` | `6` | `1` / `4` | `23` | `1` |
| `Log` `1440x900` | `16` | `7` | `1` / `4` | `10` | `1` |
| `Settings` `390x844` | `17` | `7` | `2` / `4` | `2` | `1` |
| `Settings` `768x1024` | `17` | `7` | `2` / `4` | `2` | `1` |
| `Settings` `1440x900` | `16` | `8` | `2` / `4` | `10` | `1` |

---

## 2. Five Oriel Design Principles & Target Metrics

1. **One Hero Per Screen:** Every route establishes a single primary focal anchor (`Money Saved + Lens` on `/`, `Composer + Trace` on `/ask`, `Dense Table + Side Inspector` on `/log`, `Policy & Appearance Groups` on `/settings`). Competing secondary sections drop in visual scale and chrome.
2. **Accent Budget (`<= 2` Accents):** Neutral glass planes carry ~85% of every screen. Mood and chrome spend at most **2** accent roles; semantic tier (`cache` teal, `small` violet, `large` indigo, `guard` amber, `error` rose) stays invariant across themes and is always paired with a shape/icon.
3. **Three Elevations (`base`, `raised`, `overlay`):** Eliminate ad-hoc tinted glass borders and nested dark boxes. Every surface maps cleanly to Base (canvas/page containers), Raised (interactive cards, charts, inputs, inspector), or Overlay (drawers, bottom sheets, dialogs, tooltips, command palette).
4. **Data First:** Replace redundant legends, duplicated hero subtitles, and unannotated curves with direct labels, KPI calculation formulas, period sparklines/deltas, event annotations, and computed telemetry insights.
5. **Earn Every Motion:** Motion communicates state change, feedback, or spatial orientation only. Remove decorative scroll-card loops (`24` concurrent animations on mobile `/log`) and overlapping 60 fps idle canvases (`47.46%` idle CPU).

| Count Metric | Baseline Worst / Range | Target |
|---|---|---|
| Distinct font roles / sizes in DOM | `14` on `Overview 1440x900` (`6–14`) | `<= 7` defined typographic roles everywhere |
| Card / surface elevation styles | `6` effective ad-hoc treatments | `3` elevations (`base`, `raised`, `overlay`) |
| Decorative / simultaneous animations | `24` (`/log 390x844`), `15` (`Overview`), `3` active canvases | `<= 2` concurrent viewport animations; `<= 1` active idle canvas |
| Accent palette discipline | `16–19` unique rendered colors, `alert` mutates tier teal to amber | `<= 2` chrome accents/screen; invariant semantic tier/status + icons |
| Overview idle CPU (`1440x900`, 30 s) | `47.46%` (`14.24 s`) | `< 10%` at rest (`>= 75%` reduction) |

---

## 3. Route & Breakpoint Scorecard (1–5 Scale)

Scoring key: `1` broken/severe clutter · `2` weak craft · `3` functional but noisy/inconsistent · `4` strong · `5` restrained top-tier craft.

### Overview (`/`)

| Breakpoint | Screenshot Ref (`docs/design/before/`) | Hierarchy | Spacing | Type | Colour | Density | Consistency | Motion | Empty/Error | Mean |
|---|---|---|---|---|---|---|---|---|---|---|
| `390x844` | `overview-390x844-calm.png`, `overview-390x844-alert.png` | 2.5 | 2.5 | 2.5 | 2.0 | 2.5 | 2.5 | 2.0 | 3.0 | **2.4** |
| `768x1024` | `overview-768x1024-calm.png` | 2.0 | 2.5 | 2.5 | 2.5 | 2.5 | 2.5 | 2.0 | 3.0 | **2.4** |
| `1440x900` | `overview-1440x900-calm.png`, `overview-1440x900-dawn.png`, `overview-1440x900-hit-streak.png`, `overview-1440x900-alert.png` | 2.5 | 3.0 | 2.5 | 2.0 | 2.5 | 2.5 | 1.5 | 3.0 | **2.4** |

**Top 3 Problems (`Overview`):**
1. **`768x1024` & `390x844` Dock Overlap + Orphan KPI Grid (`F2`):** Below `900 px`, `768px` tablet keeps the floating bottom pill bar overlapping content and wraps `5` KPIs into an orphan `3 + 2` grid; stacked full-width `RequestFlow` (`~380 px`), `Cache hit strip` (wrappable orphan cell #24 on `390px`), and `Hero` repeat savings twice without sparklines or period deltas.
2. **Dawn & Alert Colour Breakdown (`F3`, `F5`):** In `overview-1440x900-dawn.png`, pausing/rendering `auroraShader` when `GatewayOrb`/`RequestFlow` take heavy-canvas priority leaves a frozen dark rectangle behind the header/left rail above `y = 900`, and mixing `#6d28d9`/`#0f766e` into `#fff3eb` muddies the light backdrop. In `overview-390x844-alert.png`, `[data-theme="alert"]` overwrites `--color-accent-teal` to yellow `#fbbf24`, making Cache hits, `live` status, and `65% cheaper` look like warnings.
3. **Excess Typography & Idle GPU Drain (`F4`, `F8`, `F9`):** `14` rendered font sizes (`10px..53.6px`), overlapping rotated tick labels (`LatencyHistogram` on `390px`), triple-repeated chart legends, and `3` simultaneous canvas/WebGL loops holding `47.46%` idle CPU.

### Ask (`/ask`)

| Breakpoint | Screenshot Ref (`docs/design/before/`) | Hierarchy | Spacing | Type | Colour | Density | Consistency | Motion | Empty/Error | Mean |
|---|---|---|---|---|---|---|---|---|---|---|
| `390x844` | `ask-390x844-calm.png` | 3.0 | 3.0 | 3.0 | 3.0 | 2.5 | 2.5 | 3.0 | 3.0 | **2.9** |
| `768x1024` | `ask-768x1024-calm.png` | 2.5 | 2.5 | 3.0 | 3.0 | 2.5 | 2.5 | 3.0 | 3.0 | **2.8** |
| `1440x900` | `ask-1440x900-calm.png` | 2.5 | 2.5 | 3.0 | 3.0 | 2.0 | 2.5 | 2.5 | 3.0 | **2.6** |

**Top 3 Problems (`Ask`):**
1. **Wasted `1440px` Horizontal Viewport (`F2`):** Composer + 6 long example chips stack full-width on top of the `Cost/Latency` summary cards and 4-step `DecisionTrace`, forcing vertical scrolling where a two-column desktop split (`Composer` left, `Trace & Answer` right) lets users edit prompts and inspect routing side by side.
2. **Mixed Symbol Language (`F6`):** Unicode arrow glyphs (`↑ Helpful`, `↓ Report bad hit`), header nav glyphs (`◈`, `✦`), and ad-hoc dot connectors lack a single `24 px` stroke icon grammar.
3. **Heavy Button Visual Competition & Dense Metric Boxes (`F3`, `F4`):** Inside the composer, `Clear` + `Send` sit beside 6 pill-outlined full-sentence examples of varying wrap heights, and `9` distinct font sizes appear without clear monospaced ID/JSON roles.

### Log (`/log`)

| Breakpoint | Screenshot Ref (`docs/design/before/`) | Hierarchy | Spacing | Type | Colour | Density | Consistency | Motion | Empty/Error | Mean |
|---|---|---|---|---|---|---|---|---|---|---|
| `390x844` | `log-390x844-calm.png` | 3.0 | 2.5 | 3.0 | 3.0 | 2.5 | 2.5 | 1.5 | 3.0 | **2.6** |
| `768x1024` | `log-768x1024-calm.png` | 2.5 | 2.5 | 2.5 | 3.0 | 2.5 | 2.5 | 1.5 | 3.0 | **2.5** |
| `1440x900` | `log-1440x900-calm.png` | 3.0 | 2.5 | 3.0 | 3.0 | 2.5 | 2.5 | 2.5 | 3.0 | **2.8** |

**Top 3 Problems (`Log`):**
1. **No Sticky Table Header or Side-by-Side Inspector (`F2`):** On desktop `1440px`, clicking a row covers the table with a floating bottom drawer/sheet instead of opening a docked side inspector panel beside the dense table; table header scrolls away and numeric columns need crisp right alignment (`tabular-nums`).
2. **`24` Simultaneous Scroll Animations on Mobile/Tablet (`F9`):** Every glass card row (`23–24` rows in viewport/page) runs `[data-scroll-card]` reveal transitions simultaneously, bloating animation count on mid-tier devices.
3. **Tablet `768px` Uses Mobile Card Stack Under Floating Dock (`F2`, `F11`):** At `768x1024`, wide card rows leave sparse whitespace while still showing the bottom dock over cards, and filter chips contain mismatched Unicode icons/symbols (`F6`).

### Settings (`/settings`)

| Breakpoint | Screenshot Ref (`docs/design/before/`) | Hierarchy | Spacing | Type | Colour | Density | Consistency | Motion | Empty/Error | Mean |
|---|---|---|---|---|---|---|---|---|---|---|
| `390x844` | `settings-390x844-dawn.png` | 3.0 | 3.0 | 3.0 | 3.0 | 3.0 | 3.0 | 3.5 | 3.0 | **3.1** |
| `768x1024` | `settings-768x1024-calm.png` | 2.5 | 3.0 | 3.0 | 3.0 | 2.5 | 3.0 | 3.5 | 3.0 | **2.9** |
| `1440x900` | `settings-1440x900-calm.png` | 3.0 | 3.0 | 3.0 | 3.0 | 2.5 | 3.0 | 3.0 | 3.0 | **2.9** |

**Top 3 Problems (`Settings`):**
1. **Flat Single-Column Form Stack (`F2`, `F11`):** Five full-width stacked `GlassCard` slabs stretch past `1,400 px` height at `1440x900` instead of grouping `Credentials` & `Routing` vs `Appearance` & `Admin Controls` into balanced rhythm, and the Similarity slider sits in an exaggerated full-width horizontal span (`settings-1440x900-calm.png`).
2. **Mixed Control Sizing & Unexplained Controls (`F4`, `F10`):** Helper copy, disabled threshold slider explanations, and chip groups (`Appearance mode` vs `Pinned mood theme`) lack scannable hierarchy; copy references raw code keys (`GATEWAY_ADMIN_TOKEN`, `POST /api/reset`, `config.json`) in primary settings text.
3. **Tablet `768px` Bottom Dock Covers Form Controls (`F2`):** `settings-768x1024-calm.png` shows the floating bottom nav slicing right across the Routing & Cache Policy section during scroll.

---

## 4. Ranked Fix Roadmap (`F2–F12`)

| Priority | Fix Description | Target Metrics Improved | Step |
|---|---|---|---|
| **P0** | Rebuild screen composition on 12-col desktop grid (`8 px` scale): single Hero + 4-KPI row on `/`, 2-col `/ask`, sticky-header dense table + docked right inspector on `/log`, tablet nav fix | Hierarchy (`2.4 -> 4+`), Tablet layout, Scan speed | **F2** |
| **P0** | Separate Alert/Mood theme palette from invariant semantic tier/status tokens + fix Dawn paused shader bleed and muddy light aurora mixes | Colour fidelity, Dawn light quality | **F5** (prep **F3**) |
| **P1** | Consolidate `tokens.css` into 3 layers (`primitive`, `semantic`, `component`) and 3 elevations (`base`, `raised`, `overlay`); delete unused tokens | Card styles (`6 -> 3`), Consistency | **F3** |
| **P1** | Lock typography to `7` semantic roles (`display`, `title`, `heading`, `body`, `label`, `caption`, `mono`) and fix `14`-size sprawl + table numeric alignment | Font roles (`14 -> <=7`), Type | **F4** |
| **P1** | Eliminate `24` scroll-card animations on `/log` and quiet competing `Overview` idle loops (`47.46%` CPU -> `<10%`) behind one live Lens flow moment | Idle CPU, Animations (`<=2`), Frame budget | **F8, F9** |
| **P2** | Upgrade charts with direct labels, KPI sparklines + deltas, cost chart event annotations, computed `Insights` strip, and `No data yet` guide outlines | Information design, Density | **F7** |
| **P2** | Draw unified `24 px` stroke Prism SVG icon set (replacing `◈ ✦ ☰ ⚙ ↑ ↓`) and unify 3 radii + 2 borders | Consistency, Accessibility | **F6** |
| **P2** | Rewrite microcopy, format precision, 3-part actionable errors, and KPI calculation tooltips | Content clarity, Empty/Error polish | **F10** |
| **P3** | Add Command Palette (`Cmd/Ctrl+K`), `?` Shortcuts dialog, Comfortable/Compact density toggle, collapsible icon rail, `1920/2560` ultra-wide framing | Power-user ergonomics | **F11** |
| **P3** | Apply final craft details (selection, scrollbars, elevation focus rings, mirroring skeletons, 404 route, live tab/favicon states, log print CSS, updated `og-card`) + strict 2-pass visual review | All scores `>= 4/5`, `compare.md` | **F12** |
