# Oriel Prism Motion Language

Every moving element in Oriel shares one physical model: **light enters a glass prism cleanly and splits by tier (`cache` teal, `small` violet, `large` neutral slate), while glass surfaces move with calm physical mass.** Light pulses are crisp and fast; containers settle smoothly; exits leave the screen faster than entrances (~60%).

---

## 1. Spring Presets & Timing Tokens

All tokens live in [`frontend/src/styles/tokens.css`](../../frontend/src/styles/tokens.css) and [`frontend/src/lib/motionLanguage.ts`](../../frontend/src/lib/motionLanguage.ts).

| Preset | Stiffness ($k$) | Damping ($c$) | Mass ($m$) | Damping Ratio ($\zeta$) | Role |
|---|---|---|---|---|---|
| `snappy` | `520` | `32` | `0.75` | `0.810` | Button taps, Switch toggles, Chip pill glides, Slider settle, Send morph |
| `smooth` | `340` | `30` | `1.0` | `0.813` | Drawers, BottomSheet snaps, Toast fling snap-back, modal dialogs, cards |
| `soft` | `180` | `22` | `1.35` | `0.706` | Hero 3D crystal Prism rotation rest, large spatial containers |
| `number` | `260` | `32.25` | `1.0` | `1.000` | Critically damped numeric interpolation, chart resampling, & beam intensity shares (zero overshoot) |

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
| **Startup Sequence (`useStartupSequence`)** | Initial `/` mount (non-blocking, skippable) | Sequences BrandMark draw, Prism facet assembly (`uAssemble`), hero savings count-up, and KPI reveal | `1.12 s` first visit (`> 24 h`); `400 ms` repeat (`< 24 h`) | Instant `"done"` phase |
| **Hero Prism (`GatewayPrism`)** | Telemetry updates, pointer hover/drag, arrow keys | Shows live routing physics: incoming white beam splitting into teal/violet/indigo tiers | `soft` spring + `number` critically damped shares | Static high-res crystal frame + instant readout |
| **Hero Refraction & Parallax (`HeroRefractionLayer`, `lightModel`)** | Pointer move / `DeviceOrientation`, Prism tier cast | Casts beam-tinted rim light (`--prism-cast-rgb`), shared directional angle (`--light-angle`), `<= 8 px` 3-plane parallax, subtle `feDisplacementMap` rim | `MotionClock` batched write (`<= 8 px` travel) | Refraction & parallax disabled (`--light-angle` neutral) |
| **Aurora Background (`auroraShader`)** | Initial paint / mood theme change | Subtle ambient backdrop (`OffscreenCanvas` worker + main-thread fallback) | `hero` (`700 ms`) uniform cross-fade, static once settled | Static CSS radial backdrop |
| **Chart Morph (`CostChart`, `TierDonut`, `LatencyHistogram`)** | Live poll / Replay / filter update | Resamples lines (`48` points), sweeps donut arcs, staggers bars (`1 px`/`1%` deadband), arrival-only head trail, spring crosshair | `number` critically damped spring + `liveHeadPulse` (`700 ms`, `1.85×`) + `150 ms` hover dim | Instant geometry snap on data update |
| **Request Flow (`RequestFlowDiagram`)** | Gateway request stream bursts | Animates light packets (`<= 120` active) with distinct cache/block/error motion and heavy-traffic lane density glow | `MotionClock` delta-time packet travel + glow scale | Static SVG lanes and counters |
| **Counters (`OdometerCounter`)** | Hero savings or metric update | Tabular numerals with zero layout shift; highlights changed digits without splitting per-digit animations | `number` critically damped spring (`<= 1` cohesive update) | Instant numeric update |
| **Route & Shared Expand (`useTransition`)** | Tab click, Log row, or KPI tile | Cross-fades (`180 ms` out) & rises incoming route (`12 px`, `300 ms`), reverses on Back, morphs opened tile/row | `smooth` View Transition / FLIP transform fallback | Instant swap (`mode: "instant"`) |
| **Liquid Tab Pill (`useGlidingIndicator`, `PrismIcon`)** | Active nav tab change | Stretches pill transiently along axis (`1.11×`, `150 ms` settle) & morphs selected prism icon | `snappy` spring + `150 ms` settle | Instant active border highlight |
| **Log FLIP List (`LogPage`)** | New rows prepend or leave while reading | Slides newly arrived rows from top via FLIP (`translate3d`), freezes reorder while hovered/focused, fades exits | `smooth` (`300 ms` transform FLIP, `0 ms` row stagger) | Instant list update |
| **Bottom Sheet & Toast Drag (`BottomSheet`, `Toast`)** | Touch drag, fling velocity, or swipe-to-dismiss | Peek/half/full snap points (`BottomSheet`) and progressive rubber-band fling (`Toast`) | `smooth` spring (`340 / 30 / 1.0`), `180 ms` backdrop exit | Instant placement / fade dismiss |
| **Taps, Morphs & Controls (`Button`, `SendMorphButton`, `Switch`, `Checkbox`, `Slider`, `Chip`)** | `pointerdown`, toggle, form submit | `0.97` press scale, desktop hover light sweep, `success` check draw, 4-vertex Send↔Stop path morph + progress ring, `< 8%` Switch/Slider spring overshoot | `snappy` (`520 / 32 / 0.75`) / `150 ms` feedback | Instant state & icon toggle (`fieldInvalidShake` becomes subtle border tint) |
| **Feedback Sensory (`haptics`, `soundFx`)** | Opt-in user actions in Settings (off by default) | Subtle `navigator.vibrate(10)` & gesture-gated Web Audio sine chirp | Immediate on user gesture | Always silent when disabled or `motion !== "full"` |
| **Frame Budget Governor (`FrameBudgetService`)** | `p95 > 20 ms` sustained for `2 s` | Steps down quality (`16.5..20.0 ms` hysteresis) in order: shader/prism res -> particles -> refraction -> parallax -> glow blur; restores after `10 s` calm | `5`-tier staircase (`tier 0..5`) | Pauses heavy canvases and sets `tier 5` |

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
