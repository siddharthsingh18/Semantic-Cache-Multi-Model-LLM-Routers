# Oriel Frontend Motion Baseline

Recorded before Part 1 (`e97ac58`). No product files were modified prior to taking these measurements.

## 1. Repository Inspection: Libraries, Canvases, Shaders, Timers & Animations

### Installed Runtime Dependencies ([frontend/package.json](../../frontend/package.json))
- `react` (`^18.3.1`), `react-dom` (`^18.3.1`), `react-router-dom` (`^6.28.0`)
- `@tanstack/react-query` (`^5.62.0`), `zod` (`^3.24.1`)
- `motion` (`^15.0.2`) — currently used in `src/components/BottomSheet.tsx` (`animate`, `useMotionValue`)
- `@fontsource-variable/fraunces` (`^5.3.2`), `@fontsource/inter` (`^5.3.2`)
- **3D / Shader runtime:** Raw WebGL1 (`auroraShader.ts`, `gatewayOrbShader.ts`); neither `ogl` nor `three` is installed.

### Canvases & Shaders
| Module | Renderer | Schedule Mechanism | Notes |
|---|---|---|---|
| `src/components/AuroraBackground.tsx` + `src/components/auroraShader.ts` | Raw WebGL1 fragment shader (50% scale, CSS gradient fallback) | Deferred `setTimeout(bootShader, 120)` + `setInterval(refreshColors, 45)` during 760 ms theme switch | Static after paint & theme settle |
| `src/components/GatewayOrb.tsx` + `src/components/gatewayOrbShader.ts` | Raw WebGL1 point-sphere shader (`24k` / `14k` / `6k`) + Canvas 2D fallback | Own `requestAnimationFrame(loop)` when active (settles to 0 idle rAF) | Currently unmounted on `/`; preserved in component kit |
| `src/components/RequestFlowDiagram.tsx` | Canvas 2D particle lanes | Own `requestAnimationFrame(frame)` when pulses arrive | Currently unmounted on `/`; preserved in component kit |
| `src/welcome/welcome.ts` | Canvas 2D prism hero visual | Own `requestAnimationFrame(loop)` on pointer tilt/pulse | Separate static entry `welcome.html` |

### `requestAnimationFrame` Call Sites
1. `src/lib/frameBudget.ts` (`ensureLoop` -> `requestAnimationFrame(tick)` when active animations register)
2. `src/lib/lightModel.ts` (`onPointerMove` -> `requestAnimationFrame(flushPointerLight)`)
3. `src/components/gatewayOrbShader.ts` (`requestAnimationFrame(loop)`)
4. `src/components/GatewayOrb.tsx` (`requestAnimationFrame(loop)`)
5. `src/components/RequestFlowDiagram.tsx` (`requestAnimationFrame(frame)`)
6. `src/welcome/welcome.ts` (`requestAnimationFrame(loop)`)
7. One-shot post-render focus/measurement callbacks: `src/features/ask/AskPage.tsx:100`, `src/features/settings/SettingsPage.tsx:102`, `src/features/design/DesignPage.tsx:726`

### `setInterval` & `setTimeout` Timers
1. `src/app/App.tsx:102` — `setInterval(sync, 60_000)` time-of-day mood check
2. `src/lib/connectionStore.ts:139` — `setInterval(..., 1000)` stale telemetry counter
3. `src/components/AuroraBackground.tsx:81,112,115` — `setTimeout(120)`, `setInterval(45)` + `setTimeout(760)` color uniform transition
4. `src/components/Toast.tsx:54` & `src/features/ask/AskPage.tsx:53` — `setTimeout` toast auto-dismiss
5. `src/app/AppShell.tsx:160,485` — `setTimeout` keyboard `g`-chord reset & swipe indicator clear
6. `src/components/CommandPalette.tsx:50` — `setTimeout` input focus
7. `src/lib/api.ts:125` — `setTimeout` fetch `AbortController` timeout
8. `src/lib/startupSequence.ts:48,51,54` — unused startup choreography timers

### CSS Keyframes, Transitions & View Transitions
- `src/styles/tokens.css`: `--ease-out-expo: cubic-bezier(0.22, 1, 0.36, 1)`, `--duration-feedback` (`150ms`), `--duration-state` (`300ms`), `--duration-orientation` (`300ms`), `--duration-delight` (`700ms`), `@property` color transitions (`700ms`).
- `src/styles/global.css`: View Transitions (`vtRouteOut`, `vtRouteIn`, `nav-active-pill`, `detail-expand-card`, `detail-expand-title`), `fieldInvalidShake`, and `data-motion="reduced"|"off"` / `prefers-reduced-motion: reduce` kill switches.
- Component/feature CSS animations: `DecisionTrace.module.css` (`stepEnter`), `LogPage.module.css` (`slideRowIn`), `LogDrawer.module.css` (`fadeBackdrop`, `slidePanel`), `KpiDetailModal.module.css` (`fadeIn`), `Toast.module.css` (`toastSpringIn`), `ConfirmDialog.module.css` / `CommandPalette.module.css` / `ShortcutsModal.module.css` (`confirmFade`), `Charts.module.css` (`liveHeadPulse`, `tooltipFade`), `SendMorphButton.module.css` (`morphSpin`), `Spinner.module.css` (`spin`).
- Interactive state CSS transitions: `Button`, `Chip`, `ChipGroup`, `Switch`, `Tabs`, `GlassCard`, `PrismIcon`, `AppShell`, `OverviewPage`, `AskPage`, `LogPage`, `SettingsPage`.
- Workers / `OffscreenCanvas`: **0** currently in `src/`.

---

## 2. Measured Baseline (`docs/motion/before/`)

**Command:**
```bash
node /Users/shidharthkushwaha/.gemini/antigravity/brain/a349f0ec-3977-4e2a-a5b7-16317387b5f0/scratch/measure_motion_baseline.mjs before
```
(Uses built `frontend/dist` served by Uvicorn in `simulated` mode; Chromium Headless Shell with CDP `Emulation.setCPUThrottlingRate` and `PerformanceObserver` for `event` `interactionId` + `longtask`.)

### Bundle Sizes (Gzip)
- **Initial HTML-entry JS:** **108,264 B** (~105.7 kB gzipped)
  - `vendor-react-CJo6_QfL.js`: 54,325 B
  - `main-DGhzaz02.js`: 29,214 B
  - `vendor-data-CzqQhyp0.js`: 24,324 B
  - `global-CEX6QS6P.js`: 401 B
- **Lazy JS total:** **72,462 B** across 20 chunks (`LogPage` 6,331 B, `SettingsPage` 5,219 B, `AskPage` 2,864 B, `CostChart` 2,765 B, `auroraShader` 2,581 B, `LatencyHistogram` 2,345 B, `DecisionTrace` 2,261 B, `TierDonut` 2,180 B, `BottomSheet` 2,110 B, `react` 32,812 B, etc.)

### Runtime Metrics (Mobile 4x CPU & Desktop 1x)

| Metric | Mobile (`390×844`, 4x CPU) | Desktop (`1440×900`, 1x CPU) |
|---|---|---|
| Replay 300 rAF `p50` interval | 16.7 ms | 16.7 ms |
| Replay 300 rAF `p95` interval | 16.7 ms | 16.8 ms |
| Replay 300 `max` interval | 16.8 ms | 33.3 ms |
| Dropped frames (`> 20 ms` / `> 34 ms`) | 0 / 0 | 1 / 0 |
| Active running Web/CSS anims after Replay | 0 | 0 |
| Idle 5s Main-Thread Task / Script | 60.9 ms / 44.0 ms (`1.22%` CPU) | 123.1 ms / 76.8 ms (`2.46%` CPU) |
| Main-Action INP `p98` / `max` (`/`, `/ask`, `/log`, `/settings`) | 32 ms / 32 ms (`6` actions; `/log` row 32 ms, `/` 16–24 ms, `/ask` 16 ms, `/settings` 24 ms) | 64 ms / 64 ms (`6` actions; `/log` row 64 ms, `/` 32–48 ms, `/ask` 24 ms, `/settings` 32–40 ms) |
| Long Tasks `> 50 ms` | `[]` (0) | `[]` (0) |

### Before Route Screenshots (`docs/motion/before/`)
- Mobile (`390×844`): [overview-390x844.png](before/overview-390x844.png), [ask-390x844.png](before/ask-390x844.png), [log-390x844.png](before/log-390x844.png), [settings-390x844.png](before/settings-390x844.png)
- Desktop (`1440×900`): [overview-1440x900.png](before/overview-1440x900.png), [ask-1440x900.png](before/ask-1440x900.png), [log-1440x900.png](before/log-1440x900.png), [settings-1440x900.png](before/settings-1440x900.png)
