# Oriel Gateway — Motion Audit & Choreography (`Step F9`)

> All motion is governed by design tokens in [`tokens.css`](../../frontend/src/styles/tokens.css) using **compositor-safe properties only (`transform`, `opacity`, `stroke-dashoffset`)**. Zero CSS transitions or keyframes animate layout properties (`width`, `height`, `top`, `left`, `margin`, `padding`).
>
> **Reduced motion & Data saver:** Under OS `prefers-reduced-motion: reduce`, `:root[data-motion="reduced"]`, `:root[data-motion="off"]`, `prefers-reduced-data`, or `Save-Data`, all durations collapse to `0ms`, WebGL/2D canvases drop to static renders, View Transitions skip or instant-cut, and stroke/bar entrances render immediately at `opacity: 1`.

---

## 1. Purpose System (1 Duration + 1 Curve per Purpose)

| Purpose | Token | Duration | Easing | Job |
| :--- | :--- | :---: | :--- | :--- |
| **Feedback** | `--duration-feedback` (`--duration-tap`) | `150ms` | `cubic-bezier(0.22, 1, 0.36, 1)` | Confirm pointer hover, press (`scale(0.97–0.98)`), magnetic pull, tooltip fade, focus ring reveal |
| **State Change** | `--duration-state` (`--duration-change`) | `300ms` | `cubic-bezier(0.22, 1, 0.36, 1)` | Reflect discrete changes: Switch thumb, ChipGroup / Tabs indicator slide, Toast/Dialog enter, KPI group reveal, `DecisionTrace` steps, new live rows, `OdometerCounter` digit scroll, invalid field shake, theme transition |
| **Orientation** | `--duration-orientation` | `300ms` | `cubic-bezier(0.22, 1, 0.36, 1)` | Maintain spatial context across route switches (View Transitions 12 px rise), docked/drawer expansion (`LogDrawer`), `KpiDetailModal`, and mobile `BottomSheet` fling snaps |
| **Delight / Living System** | `--duration-delight` (`--duration-hero`) | `700ms` | `cubic-bezier(0.22, 1, 0.36, 1)` | Hero Optical Lens live request refraction, `CostChart` curve draw & live head pulse, `LatencyHistogram` bar grow, `BrandMark` loading stroke draw, milestone halo burst |

---

## 2. Kept Animation Inventory (Grouped by Purpose)

### Feedback (`150ms · cubic-bezier(0.22, 1, 0.36, 1)`)

| Name / Mechanism | Component / File | Trigger | What It Communicates | Reduced / Off Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `.button` press / magnetic offset | `Button.module.css`, `Button.tsx` | Hover, pointer pull (`<= 6px` desktop), press `scale(0.97)` | Immediate tactile acknowledgment & hit target affordance | `transition: none`, no magnetic transform |
| `.pressable:active` | `GlassCard.module.css` | Press on interactive KPI card | Tactile detent `scale(0.98)` on desktop / touch glow on mobile | `transform: none` |
| `Tooltip`, `frostedTooltip` fade | `Charts.module.css`, `Tooltip.module.css` | Hover or keyboard focus on data series / `?` help | Reveals inspection datum without snapping | Instant show (`0ms`) |
| `.bar`, `.costLine`, `.lanePath` opacity dim | `Charts.module.css`, `RequestFlowDiagram.module.css` | Hover/focus legend or slice | Isolates selected series/lane by dimming siblings | Instant opacity switch |
| `.morphSpin` / `.spinner` rotation | `SendMorphButton.module.css`, `Spinner.module.css` | In-flight `/v1/chat/completions` or button pending | Ongoing async request progress | Static indicator icon |

### State Change (`300ms · cubic-bezier(0.22, 1, 0.36, 1)`)

| Name / Mechanism | Component / File | Trigger | What It Communicates | Reduced / Off Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `Switch` thumb slide | `Switch.module.css` | Toggle click / Space | Binary setting state flip | Instant snap (`0ms`) |
| `ChipGroup` / `Tabs` pill glide | `ChipGroup.module.css`, `Tabs.module.css`, `useGlidingIndicator.ts` | Option selection change | Transfers active selection within one control track | Instant move (`0ms`) |
| `OdometerCounter` digit strip | `OdometerCounter.module.css`, `OdometerCounter.tsx` | Numeric stat updates | Quantitative step up/down in metrics | Instant static numeral |
| `toastSpringIn` | `Toast.module.css` | Action feedback (`Replay`, `Reset`, `Feedback`, `Undo`) | Non-blocking notification arrival / swipe dismiss | Instant mount |
| `confirmFade` | `ConfirmDialog.module.css` | Destructive action confirmation | Guards irreversible gateway Reset / Purge actions | Instant mount |
| `fieldInvalidShake` | `global.css` | Form validation failure | Alerts invalid input with a 4 px horizontal nudge | Static red focus border (`animation: none`) |
| `stepEnter` | `DecisionTrace.module.css` | `/ask` trace response received | Reveals pipeline order: Cache -> Guard -> Router -> Model -> Answer | All steps visible immediately |
| `slideRowIn` | `LogPage.module.css` | New telemetry rows prepended | Highlights freshly logged traffic at the top of `/log` | Static row render |
| `kpiGroupReveal` | `OverviewPage.module.css` | Overview initial data load (Group 1) | Coordinates 4-KPI row as **one** group (`<= 2` active viewport animations) | Static layout |
| `startupFadeIn` | `AppShell.module.css` | Initial tab startup pill (`< 1.2s`, Esc skippable) | Calm non-blocking session onboarding indicator | Skipped (`"done"` on mount) |
| `auroraSweep` | `Skeleton.module.css` | Pending API query skeleton | Signals active network fetch vs static empty state | Static muted panel |

### Orientation (`300ms · cubic-bezier(0.22, 1, 0.36, 1)`)

| Name / Mechanism | Component / File | Trigger | What It Communicates | Reduced / Off Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `vtRouteOut` / `vtRouteIn` | `global.css`, `viewTransitions.ts` | Route navigation (`/`, `/ask`, `/log`, `/settings`) | Directional screen replacement (crossfade + 12 px rise) | Instant swap (`mode: "instant"`) |
| `nav-active-pill` / `AppShell` nav glide | `AppShell.module.css`, `global.css` | Active route change | Grounds current navigation position | Instant snap |
| `detail-expand-card` / `slidePanel` / `fadeBackdrop` | `LogDrawer.module.css`, `KpiDetailModal.module.css`, `global.css` | Open/close KPI detail or Log trace panel | Preserves relationship between summary row/tile and deep inspector | Instant panel display |
| `BottomSheet` drag physics | `BottomSheet.tsx` | Mobile touch swipe/fling (`peek`/`half`/`full`/close) | Direct manipulation physics on mobile overlays | Instant snap between points |
| `lineReveal` | `HeadlineReveal.module.css` | Route headline wrap / mount | Orients user to active workspace heading | Static heading text |

### Delight & Living System (`700ms · cubic-bezier(0.22, 1, 0.36, 1)`)

| Name / Mechanism | Component / File | Trigger | What It Communicates | Reduced / Off Behavior |
| :--- | :--- | :--- | :--- | :--- |
| **Oriel Prism Lens (`RequestFlowDiagram` + `GatewayOrb`)** | `RequestFlowDiagram.tsx`, `GatewayOrb.tsx`, `gatewayOrbShader.ts` | Live request batches / replay bursts (`burstDelta`), hover lane focus, pointer tilt | Real-time semantic routing from Prompts -> Lens/Guard -> Cache / Small / Large; settles to **0 fps flow** + quiet `15 fps` orb breath when idle | Static vector paths + single static Canvas 2D frame |
| `drawLine` & `liveHeadPulse` | `CostChart.tsx`, `Charts.module.css` | Initial chart render / new spend sample | Emphasizes growing divergence between Oriel spend and baseline | Static curve |
| `growBar` | `LatencyHistogram.tsx`, `Charts.module.css` | Initial latency distribution render | Separates fast cache hits vs model tail buckets | Static bars |
| `milestoneGlowBurst` | `OverviewPage.tsx`, `OverviewPage.module.css` | First crossing of savings / 80% hit-rate milestone | Tasteful one-shot celebratory confirmation on hero card | Suppressed (`null` under reduced motion) |
| `drawStroke` / `popCore` | `BrandMark.module.css` | Loading skeleton mark (`animate={true}`) | Subtle loading identity during fetch | Static monogram |
| `auroraShader` ambient drift (`10 fps`) & CSS `driftViolet/Magenta/Teal` fallback | `auroraShader.ts`, `AuroraBackground.module.css` | Always-on ambient atmosphere (pauses hidden / low-power) | Subtle depth behind translucent elevations | Single static frame / CSS static gradient |

---

## 3. Deleted Decorative Animations (Step F9 Cleanup)

| Removed Animation | Previous Location | Why Deleted |
| :--- | :--- | :--- |
| `scrollCardFade` & `useScrollReveal` (`data-scroll-card`, `IntersectionObserver`) | `GlassCard.tsx`, `global.css`, `useTransition.ts` | Fired automatically on every non-interactive `GlassCard`, creating **24 simultaneous opacity/slide loops** while scrolling `/log` on mobile |
| Per-tile KPI stagger (`enterIndex={1..4}`) | `OverviewPage.tsx` | Animated 4 individual KPI cards concurrently with Hero & chart draws; replaced with one `kpiGroupReveal` group animation |
| Stacked card staggers (`enterIndex={1,2,3,3}`) | `SettingsPage.tsx` | Unnecessary sequential cascade on dense static form cards; now static clean layout |
| `headerScrollTint` & `headerTitleScale` (`animation-timeline: scroll()`) | `AppShell.module.css` | Decorative shrink (`scale(1 -> 0.95)`) on persistent header bar that shifted visual alignment on scroll without communicating state |
| `BrandMark` `.lightSweep` & 5 nested stroke delays (`strokeIn`, `strokeLens`, `strokeOutA..C`) | `BrandMark.tsx`, `BrandMark.module.css` | Decorative beam sweep `750ms` post-load + excessive micro-delays on a small loading mark; simplified to unified `700ms` draw-in |
| `.streamDash` (`12s linear infinite`) | `welcome.css` | Purely decorative continuous marching dash loop on the static marketing diagram |
| Hero Orb `orbParallax` scroll timeline | `OverviewPage.module.css` (removed F8) | Competed vertically with the unified Signature Live Prism Lens inside the Hero panel |

---

## 4. Verification Summary

- **Layout properties animated (`width`, `height`, `top`, `left`, `margin`, `padding`):** `0` (verified via CSS audit grep).
- **Dense table / list item staggers:** `0` (`LogPage` virtualized rows mount statically; only newly arriving stream rows play a single `slideRowIn`).
- **Max concurrent viewport animations at rest:** Overview rests at calm background drift + quiet Hero Orb (`<= 2` active subtle cues; flow canvas is idle until live requests arrive).
- **DOM Simultaneous Animation Count (`/log` mobile):** Reduced from `24` (Baseline F1 audit) to `0–1`.
