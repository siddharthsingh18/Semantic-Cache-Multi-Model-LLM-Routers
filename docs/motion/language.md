# Oriel Prism Motion Language

Every moving element in Oriel shares one physical model: **light enters a glass prism cleanly and splits by tier (`cache` teal, `small` violet, `large` neutral slate), while glass surfaces move with calm physical mass.** Light pulses are crisp and fast; containers settle smoothly; exits leave the screen faster than entrances (~60%).

---

## 1. Spring Presets & Timing Tokens

All tokens live in [`frontend/src/styles/tokens.css`](../../frontend/src/styles/tokens.css) and [`frontend/src/lib/motionLanguage.ts`](../../frontend/src/lib/motionLanguage.ts).

| Preset | Stiffness ($k$) | Damping ($c$) | Mass ($m$) | Damping Ratio ($\zeta$) | Role |
|---|---|---|---|---|---|
| `snappy` | `520` | `32` | `0.75` | `0.810` | Button taps, Switch toggles, Chip pill glides |
| `smooth` | `340` | `30` | `1.0` | `0.813` | Drawers, BottomSheet snaps, modal dialogs, cards |
| `soft` | `180` | `22` | `1.35` | `0.706` | Hero 3D crystal Prism rotation rest, large spatial containers |
| `number` | `260` | `32.25` | `1.0` | `1.000` | Critically damped numeric interpolation & beam intensity shares (zero overshoot) |

### Fixed Curve & Durations
- **Curve:** `cubic-bezier(0.22, 1, 0.36, 1)` (`--ease-out-expo`)
- **Taps (`--duration-feedback`):** `150 ms` entrance / `90 ms` exit (`--duration-exit-tap`)
- **Changes & panels (`--duration-state`):** `300 ms` entrance / `180 ms` exit (`--duration-exit-change`)
- **Hero entrances & mood shifts (`--duration-hero`):** `700 ms` entrance / `420 ms` exit (`--duration-exit-hero`)
- **Orchestration & stagger:**
  - Parent container leads children by `40 ms` (`--motion-parent-lead`)
  - Stagger step: `50 ms` (`40–60 ms`), capped at `8` items (`getStaggerDelayMs(i)`)
  - **Dense tables (`/log`):** `0 ms` stagger — rows render immediately with zero wave lag
  - **Simultaneous cap:** at most `2` actively running animations inside the viewport at any moment

---

## 2. Animation Inventory

| Name | Trigger | Purpose | Preset / Timing | Reduced (`reduced`) / Off (`off`) |
|---|---|---|---|---|
| **Hero Prism (`GatewayPrism`)** | Telemetry updates, pointer hover/drag, arrow keys | Shows live routing physics: incoming white beam splitting into teal/violet/indigo tiers | `soft` spring + `number` critically damped shares | `reduced`: static high-res crystal frame + instant readout; `off`: static canvas snapshot |
| **Aurora Background (`auroraShader`)** | Initial paint / mood theme change | Subtle ambient backdrop aligned to active mood theme | `hero` (`700 ms`) uniform cross-fade, static once settled | Static CSS radial backdrop |
| **Chart Morph (`CostChart`, `TierDonut`, `LatencyHistogram`)** | Live poll / Replay / filter update | Interpolates curves, slices, and bars smoothly instead of jumping | `number` critically damped spring + `liveHeadPulse` (`700 ms`, 1×) | Instant geometry snap on data update |
| **Route Transitions (`useTransition`)** | Tab nav click or keyboard shortcut | Spatial continuity across `/` ↔ `/ask` ↔ `/log` ↔ `/settings` | `smooth` (`300 ms` View Transition `translate3d(0, 12px)` + fade, `180 ms` out) | Instant DOM swap (`mode: "instant"`) |
| **Shared Row / KPI Expand (`detail-expand-card`)** | Selecting Log row or Overview KPI tile | Preserves source identity from table/tile to detail panel (`<= 2` active groups) | `smooth` FLIP / View Transition (`300 ms` in / `180 ms` exit) | Instant panel open/close |
| **Bottom Sheet & Drawers (`BottomSheet`, `LogDrawer`, `KpiDetailModal`)** | Mobile detail open / fling drag / Esc | Gesture physics with peek/half/full snap & rubber-band resistance | `smooth` spring (`340 / 30 / 1.0`), `180 ms` backdrop exit | Instant placement, zero spring travel |
| **Taps, Toggles & Morphs (`Button`, `Switch`, `Chip`, `SendMorphButton`)** | `pointerdown` within 1 frame | Tactile confirmation & active fetch stop affordance | `snappy` / `150 ms` `scale(0.97)` on press | Instant state color/icon change |
| **Live Row Arrival & Trace Step (`slideRowIn`, `stepEnter`)** | New prompt row or decision step | Orients eye to newly arrived item (`0 ms` stagger inside table) | `smooth` (`300 ms`, `translate3d(0, -10px, 0)`) | Instant mount |
| **Feedback Toasts & Invalid Shake (`Toast`, `fieldInvalidShake`)** | Action confirmation or validation error | Communicates completion (`toast`) or blocked submit (`4 px` horizontal nudge, once) | `smooth` (`300 ms`, exit `180 ms`) | Plain border highlight / instant show |
| **Loading Indicator (`Spinner`)** | Pending fetch or lazy chunk | Communicates async progress (max 1 active at once) | `750 ms` linear spin | Static SVG ring |

---

## 3. Do and Don't

### Do
- Animate compositor properties only (`transform`, `opacity`, `filter` on small isolated layers).
- Respond to input on `pointerdown` (not `click`) so feedback paints within one frame (`INP < 200 ms`).
- Drive every canvas, shader, and JS spring through the single shared delta-time `MotionClock`.
- Pause all off-screen, background-tab, `prefers-reduced-motion`, `save-data`, and `data-motion="off"` work.
- Test every new interactive component in dev `/lab` and check frame intervals under `4x` CPU throttle.

### Don't
- **Never** animate layout properties (`width`, `height`, `top`, `left`, `margin`, `padding`) or `box-shadow` blur radius.
- **Never** spawn per-component `requestAnimationFrame` loops or stray `setInterval` animation timers.
- **Never** stagger items inside dense virtualized tables or exceed `8` staggered elements (`50 ms` step).
- **Never** stack more than `3` `backdrop-filter` layers or animate `backdrop-filter` blur values.
- **Never** flash anything faster than `3 Hz` or place body text (`< 4.5:1`) over bright moving geometry.
