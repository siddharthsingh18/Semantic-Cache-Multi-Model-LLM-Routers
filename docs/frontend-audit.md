# Frontend Audit: Product-Readiness & Cleanup Plan

**Status:** Pending review & approval (no code modified yet)  
**Scope:** `frontend/` (`32,450` lines across `151` files in `frontend/src`) and backend API contract parity in `server.py` / `gateway/`.

## Executive Summary

The frontend is built as an interactive graphics and motion showcase rather than a lean operational LLM Gateway console. While Lighthouse scores on `/` are strong (`98` Performance / `100` Accessibility), a settled idle Overview page (`/`) with populated traffic continuously burns **54.76% combined Chromium CPU** (`16.84 CPU-s` over `30.75 s`, `12.05%` main-thread core, `1,850` `rAF` frames, `487.1 MB` RSS) due to full-viewport WebGL shaders (`AuroraBackground`), a 3D particle sphere (`GatewayOrb`), and `frameBudget` monitoring—while essential product workflows (runtime config/threshold tuning, paginated DB logs, cache entry browsing, streaming chat playground, and tenant/API-key management) are missing or disabled.

---

## 1. Claim-by-Claim Verification

| # | Claim | Verdict | Proof (`file:line`) & Nuance |
|---|---|---|---|
| 1 | `/design` and `/welcome` are not needed in production | **True** | **`/design`**: [App.tsx](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/App.tsx#L19-L21) & [App.tsx:62](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/App.tsx#L62) mount a 968-line design token & component museum ([DesignPage.tsx:188-968](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/design/DesignPage.tsx#L188-L968), [BrandSheetSection.tsx:1-276](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/design/BrandSheetSection.tsx#L1-L276)) linked in the main sidebar footer ([AppShell.tsx:505-509](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/AppShell.tsx#L505-L509)).<br>**`/welcome`**: [App.tsx:9](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/App.tsx#L9) & [App.tsx:63](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/App.tsx#L63) eagerly import and bundle a 541-line marketing page ([WelcomePage.tsx](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/welcome/WelcomePage.tsx), [welcomeData.ts](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/welcome/welcomeData.ts)) showcasing static simulated figures from `eval/results.json`. It is not linked anywhere in `AppShell.tsx` (only from `DesignPage.tsx:224` and `README.md:11`) and duplicates documentation inside the runtime SPA served by `server.py:645-669`. |
| 2 | `frameBudget`, `PerfDebugOverlay`, `gatewayOrb3d`, `auroraShader`, `TransitionRouter`, `startupSequence`, `moodStore`, `milestones`, `haptics`, `lightModel`, `OdometerCounter`, `HeadlineReveal`, `RequestFlowDiagram`, and `sw.js` are showcase-only | **False** *(literally)* / **Partly true** *(functionally)* | Literally **false** as "restricted to showcase pages `/design` and `/welcome`": **all 14 modules are wired into the production app root or operational views (`/`, `/ask`, `/log`, `/settings`)**, and `sw.js` is production offline PWA caching—not showcase UI. Functionally, the first **13** are ornamental/UX-demo engineering rather than core gateway controls (see exact item-by-item table below). |
| 3 | `useCountUp` and `Tabs` are unused | **Partly true** | **`useCountUp`**: **True** in runtime code—[useCountUp.ts:40](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/lib/useCountUp.ts#L40) has **0** non-test imports (`knip --production` flags it as an unused file) and is only imported in [MotionSystem.test.tsx:4](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/MotionSystem.test.tsx#L4).<br>**`Tabs`**: **Partly true**—[Tabs.tsx:20](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/Tabs.tsx#L20) (exported at [components/index.ts:56](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/index.ts#L56)) is unused by all operational routes (`/`, `/ask`, `/log`, `/settings`), but **is** actively imported and rendered on `/design` ([DesignPage.tsx:21](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/design/DesignPage.tsx#L21), [DesignPage.tsx:774](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/design/DesignPage.tsx#L774)) and tested in [ComponentKit.test.tsx:15,112](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/ComponentKit.test.tsx#L15). |
| 4 | `GET /api/log` returns only 25 rows | **True** | [server.py:292-298](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/server.py#L292-L298) returns `entries[-25:][::-1]` from the in-memory `gw.log` deque with no `limit`/`offset`/filter parameters and no query against `AsyncLogStore`. Meanwhile [LogPage.tsx:41](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/log/LogPage.tsx#L41) implements a `VIRTUALIZE_THRESHOLD = 200` virtualizer that cannot trigger on a single fetch. |
| 5 | `/healthz` and `/api/stats` lack `mode`, `guard`, and `threshold` | **Partly true** | **`GET /healthz`** ([server.py:270-272](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/server.py#L270-L272)): returns strictly `{"status": "ok"}` — lacks **all three** (`mode`, `guard`, `threshold`).<br>**`GET /api/stats`** ([server.py:175-221](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/server.py#L175-L221), [285-289](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/server.py#L285-L289)): when `entries` is empty (`n == 0`), line `180` returns `{"n": 0}` — lacking all three. When `n > 0`, line `220` **does** return `guard` (`target.cache.guard if target.cache else None`), while `mode` and `similarity_threshold` are **always omitted**. Note that [types.ts:5-17,105-170](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/lib/types.ts#L5-L17) and [lhciServer.mjs:115](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/scripts/lhciServer.mjs#L115) anticipate these fields, forcing [SettingsPage.tsx:51-64,111-120,528,548](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/settings/SettingsPage.tsx#L51-L64) to guess `mode` and disable Slot Guard / Threshold controls. |
| 6 | `small` and `large` are hard-coded in the UI | **True** | Despite N-tier `UtilityRouter` and arbitrary provider keys in [gateway/gateway.py:69-79](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/gateway/gateway.py#L69-L79) and [server.py:184-186](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/server.py#L184-L186), the UI hard-codes `"small"` and `"large"` across:<br>• [OverviewPage.tsx:105-106](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/overview/OverviewPage.tsx#L105-L106) & [OverviewDetailModal.tsx:75-76](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/overview/OverviewDetailModal.tsx#L75-L76)<br>• [TierDonut.tsx:9,26-36,47-48](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/TierDonut.tsx#L9)<br>• [RequestFlowDiagram.tsx:14,143,298-299,458,642,648](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/RequestFlowDiagram.tsx#L14)<br>• [LatencyHistogram.tsx:18,33-34,50-51](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/LatencyHistogram.tsx#L18)<br>• [LogPage.tsx:30,36-37,60-61,80-81](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/log/LogPage.tsx#L30), [LogDrawer.tsx:15-16](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/log/LogDrawer.tsx#L15-L16), [logTint.ts:6](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/log/logTint.ts#L6)<br>• [DecisionTrace.tsx:26,32-33](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/ask/DecisionTrace.tsx#L26)<br>• [Badge.tsx:4](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/Badge.tsx#L4), [auroraShader.ts:1,40](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/auroraShader.ts#L1), [tokens.css:1030-1042](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/styles/tokens.css#L1030-L1042), [DesignPage.tsx:862-863](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/design/DesignPage.tsx#L862-L863), [welcomeData.ts:117](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/welcome/welcomeData.ts#L117). |

### Claim #2 Item-by-Item Breakdown

| Module | Strictly `/design` or `/welcome` only? | Where Actually Used (`file:line`) | Classification |
|---|---|---|---|
| `frameBudget.ts` | No | [OverviewPage.tsx:28](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/overview/OverviewPage.tsx#L28), [AppShell.tsx:15](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/AppShell.tsx#L15), [GatewayOrb.tsx:2](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/GatewayOrb.tsx#L2), [AuroraBackground.tsx:2](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/AuroraBackground.tsx#L2), [BottomSheet.tsx:14](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/BottomSheet.tsx#L14), [RequestFlowDiagram.tsx:2](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/RequestFlowDiagram.tsx#L2), [PerfDebugOverlay.tsx:2](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/PerfDebugOverlay.tsx#L2), [useScrollEffects.ts:2](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/lib/useScrollEffects.ts#L2), [WelcomePage.tsx:4](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/welcome/WelcomePage.tsx#L4) | **False** (global runtime rAF throttler for WebGL/canvases) |
| `PerfDebugOverlay.tsx` | No | Mounted unconditionally at app root: [App.tsx:94](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/App.tsx#L94) (`Alt+Shift+D` across all routes) | **False** (global dev HUD, not gateway product functionality) |
| `gatewayOrb3d.ts` | No | Lazy-loaded by [GatewayOrb.tsx:280](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/GatewayOrb.tsx#L280), rendered on `/` ([OverviewPage.tsx:470](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/overview/OverviewPage.tsx#L470)) and `/welcome` ([LensPrismStage.tsx:93](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/welcome/LensPrismStage.tsx#L93)) | **False** (decorative 3D orb on main `/` route) |
| `auroraShader.ts` | No | Imported by [AuroraBackground.tsx:14](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/AuroraBackground.tsx#L14), mounted globally at [App.tsx:80](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/App.tsx#L80) | **False** (decorative WebGL shader active on every route) |
| `TransitionRouter.tsx` | No | Wraps all routes at [App.tsx:17,91-93](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/App.tsx#L91-L93) | **False** (replaces `BrowserRouter` for View Transitions app-wide) |
| `startupSequence.ts` | No | Executed at [App.tsx:14,75,81-90](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/App.tsx#L75-L90) (`Skip intro` overlay) | **False** (intro splash choreography active on every route) |
| `moodStore.ts` | No | Initialized at [App.tsx:50,73](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/App.tsx#L50), configured at [SettingsPage.tsx:68,568-633](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/settings/SettingsPage.tsx#L568-L633) | **False** (app-wide dynamic mood theming from live stats/clock) |
| `milestones.ts` | No | Executed on `/` at [OverviewPage.tsx:29-33,124-161](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/overview/OverviewPage.tsx#L124-L161) | **False** (gamified toast/burst celebration on `/`) |
| `haptics.ts` | No | Called in [AppShell.tsx:350,361](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/AppShell.tsx#L350), [Button.tsx:126](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/Button.tsx#L126), [Chip.tsx:44](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/Chip.tsx#L44), [Switch.tsx:37](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/Switch.tsx#L37), [Toast.tsx:130,184](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/Toast.tsx#L130), [BottomSheet.tsx:258](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/components/BottomSheet.tsx#L258); toggled at [SettingsPage.tsx:492](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/settings/SettingsPage.tsx#L492) | **False** (app-wide mobile `navigator.vibrate(10)` preference) |
| `lightModel.ts` | No | Executed at [App.tsx:10,76](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/app/App.tsx#L76) (`document.addEventListener("pointermove")`) | **False** (global pointer spotlight across all `GlassCard`s) |
| `OdometerCounter.tsx` | No | Rendered 7 times on `/` ([OverviewPage.tsx:421,511,551,589,629-630,674](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/overview/OverviewPage.tsx#L421)) and once on `/design` ([DesignPage.tsx:747](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/design/DesignPage.tsx#L747)) | **False** (primary KPI display component on `/`) |
| `HeadlineReveal.tsx` | No | Rendered as page `<h1>` on `/`, `/ask`, `/log`, `/settings`, `/design`, `/welcome` ([OverviewPage.tsx:322](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/overview/OverviewPage.tsx#L322), [AskPage.tsx:112](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/ask/AskPage.tsx#L112), [LogPage.tsx:349](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/log/LogPage.tsx#L349), [SettingsPage.tsx:306](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/settings/SettingsPage.tsx#L306)) | **False** (global heading animation component) |
| `RequestFlowDiagram.tsx` | No | Rendered on `/` ([OverviewPage.tsx:700](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/features/overview/OverviewPage.tsx#L700)) | **False** (telemetry chart on `/`, though it duplicates `TierDonut` + KPI counts) |
| `sw.js` | No | Registered at [main.tsx:24](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/src/main.tsx#L24); app-shell cache in [sw.js:1-108](file:///Users/shidharthkushwaha/Desktop/projects/Semantic-Cache-Multi-Model-LLM-Routers/frontend/public/sw.js#L1-L108) | **False** (production offline PWA service worker, though counterproductive if stale UIs stick after upgrades) |

---

## 2. Unused Files, Exports & Dependencies (`knip`)

### `npx knip --reporter compact` (includes tests)

```text
Unused files (3)
public/sw.js: public/sw.js
scripts/checkThemeContrast.d.mts: scripts/checkThemeContrast.d.mts
scripts/lhciServer.mjs: scripts/lhciServer.mjs
Unused dependencies (1)
package.json: @fontsource/fraunces
Unused exports (13)
src/components/auroraShader.ts: AURORA_TIER_PALETTES, AURORA_VERTEX_SHADER, AURORA_FRAGMENT_SHADER
src/components/index.ts: AURORA_TIER_PALETTES, MAX_FLOW_PARTICLES, classifyErrorIllustration
src/lib/api.ts: requestJson
src/lib/authStore.ts: subscribeAuthCredentials
src/lib/format.ts: getTimeGreeting
src/lib/frameBudget.ts: FRAME_BUDGET_STEPS, P95_FRAME_BUDGET_MS, markPageBusy, updateHeavyCanvasRegistration, subscribeFrameBudget, subscribeFrameTelemetry
src/lib/haptics.ts: getHapticsEnabled, subscribeHaptics, isMobileCoarsePointer, isReducedMotionActive
src/lib/milestones.ts: SAVINGS_MILESTONE_DOLLARS, HIT_RATE_MILESTONE
src/lib/moodStore.ts: isMoodTheme, isMoodPreference, subscribeMoodPreference, useMoodPreference, getActiveMood
src/lib/motionStore.ts: isMotionMode, isMotionPreference, readOsReducedMotion, resolveMotionMode, applyMotionModeToDom
src/lib/startupSequence.ts: skipStartupSequence
src/lib/types.ts: attemptRecordSchema
src/lib/useScrollEffects.ts: supportsScrollTimeline
Unused exported types (16)
src/components/AuroraBackground.tsx: AuroraFallbackReason, AuroraPauseReason
src/components/BrandMark.tsx: BrandMarkTone, BrandMarkSurface
src/components/Button.tsx: ButtonVariant
src/components/ChipGroup.tsx: ChipGroupItem
src/components/Input.tsx: FieldPreviewState
src/components/Skeleton.tsx: SkeletonVariant
src/components/Spinner.tsx: SpinnerSize
src/components/Tabs.tsx: TabItem
src/components/gatewayOrb3d.ts: OrbReactionSignals, OrbBudgetConstraints
src/components/index.ts: AuroraBackgroundProps, AuroraPalette, AuroraTierTheme, RgbVec3, AuthErrorBannerProps, BadgeProps, BottomSheetProps, SheetSnapPoint, BrandLockupProps, BrandMarkProps, BrandMarkSurface, BrandMarkTone, ButtonPreviewState, ButtonProps, ButtonVariant, CacheHeatStripProps, HeatBand, ChipProps, ChipGroupItem, ChipGroupProps, ConfirmDialogProps, CostChartProps, EmptyStateProps, ErrorBoundaryProps, ErrorStateProps, GatewayOrbProps, GlassCardProps, HeadlineRevealProps, FieldPreviewState, InputProps, TextAreaProps, LatencyHistogramProps, OdometerCounterProps, FlowLaneKey, RequestFlowDiagramProps, SendStopButtonProps, SkeletonProps, SkeletonVariant, SpinnerProps, SpinnerSize, StatusIconProps, StateIllustrationProps, StateIllustrationKind, SwitchProps, TabItem, TabsProps, TierDonutProps, TierKey, ToastProps, TooltipProps
src/features/welcome/LensPrismStage.tsx: LensActiveStream
src/lib/api.ts: RequestOptions
src/lib/frameBudget.ts: FrameBudgetStep, QualityStepSpec
src/lib/types.ts: AttemptRecord, StatsEmptyResponse
src/lib/useConnectionStatus.ts: ConnectionStatus
src/lib/viewTransition.ts: ViewTransitionHandle
```

### `npx knip --production --reporter compact` (runtime entrypoints only)

```text
Unused files (6)
e2e/liveServer.ts: e2e/liveServer.ts
public/sw.js: public/sw.js
scripts/checkThemeContrast.d.mts: scripts/checkThemeContrast.d.mts
scripts/checkThemeContrast.mjs: scripts/checkThemeContrast.mjs
scripts/lhciServer.mjs: scripts/lhciServer.mjs
src/lib/useCountUp.ts: src/lib/useCountUp.ts
Unused dependencies (1)
package.json: @fontsource/fraunces
Unused exports (17)
src/app/App.tsx: AppRoutes
src/components/auroraShader.ts: AURORA_TIER_PALETTES, AURORA_VERTEX_SHADER, AURORA_FRAGMENT_SHADER
src/components/gatewayOrb3d.ts: QUALITY_TIER_SPECS, detectInitialQualityTier
src/components/index.ts: AURORA_TIER_PALETTES, MAX_FLOW_PARTICLES, classifyErrorIllustration
src/lib/api.ts: requestJson
src/lib/authStore.ts: reloadAuthCredentialsFromSession, subscribeAuthCredentials
src/lib/format.ts: getTimeGreeting
src/lib/frameBudget.ts: FRAME_BUDGET_STEPS, P95_FRAME_BUDGET_MS, DEGRADE_HOLD_MS, RECOVER_CALM_MS, recordFrameSample, markPageBusy, updateHeavyCanvasRegistration, getFrameBudgetSnapshot, subscribeFrameBudget, subscribeFrameTelemetry, resetFrameBudgetForTest, syncEnvironmentHintsForTest
src/lib/haptics.ts: getHapticsEnabled, reloadHapticsFromStorage, subscribeHaptics, isMobileCoarsePointer, isReducedMotionActive
src/lib/milestones.ts: SAVINGS_MILESTONE_DOLLARS, HIT_RATE_MILESTONE, loadCelebratedMilestones, resetCelebratedMilestonesForTest
src/lib/moodStore.ts: isMoodTheme, isMoodPreference, getMoodPreference, reloadMoodPreferenceFromStorage, subscribeMoodPreference, useMoodPreference, getActiveMood, deriveMoodFromStats, deriveMoodFromSystem, deriveMoodFromTimeOfDay, resolveMoodTheme, getThemeColorForMood, applyMoodThemeToDom
src/lib/motionStore.ts: isMotionMode, isMotionPreference, readOsReducedMotion, resolveMotionMode, getEffectiveMotionMode, applyMotionModeToDom, reloadMotionPreferenceFromStorage
src/lib/queries.ts: getPollingDelayMs, useAsk
src/lib/startupSequence.ts: STARTUP_SEQUENCE_DURATION_MS, skipStartupSequence, resetStartupSequenceForTest
src/lib/types.ts: attemptRecordSchema
src/lib/useScrollEffects.ts: supportsScrollTimeline
src/lib/viewTransition.ts: runSharedElementTransition
Unused exported types (16)
(same type list as above)
```

*(Note: `knip` does not scan unreferenced CSS modules; `frontend/src/features/RoutePlaceholder.module.css` (67 lines) is also unused anywhere in `frontend/src`.)*

---

## 3. Baseline Numbers

### Lines of Code (`frontend/src`)

| Category | Files | Lines |
|---|---:|---:|
| Runtime TypeScript / TSX (`*.ts`, `*.tsx` excl. `*.test.*`) | 86 | 19,060 |
| Stylesheets (`*.css`) | 38 | 8,531 |
| Unit / Component Tests (`*.test.*`) | 26 | 4,858 |
| Other (`components/.gitkeep`) | 1 | 1 |
| **Total (`frontend/src`)** | **151** | **32,450** |

### Production Bundle Size per Chunk (`npm --prefix frontend run build`)

| Asset | Raw Size | Gzip Size | Notes |
|---|---:|---:|---|
| `dist/assets/index-Br07k6nS.js` | 552.98 kB | **168.80 kB** | Includes `WelcomePage`, `motion`, `ogl`/orb wrapper, `@tanstack/react-query`, `zod`, `react-router-dom` |
| `dist/assets/gsap-CbYD9mJ8.js` | 115.96 kB | **45.72 kB** | Only imported by `WelcomePage.tsx` |
| `dist/assets/react-CzhGCpN0.js` | 85.30 kB | **31.88 kB** | React + ReactDOM |
| `dist/assets/gatewayOrb3d-NtK7OWFh.js` | 64.85 kB | **19.58 kB** | Lazy-loaded `ogl` 3D sphere on `/` and `/welcome` |
| `dist/assets/DesignPage-DYBoTg-G.js` | 37.70 kB | **9.41 kB** | Lazy-loaded `/design` |
| `dist/assets/BottomSheet-ByPe4Aw2.js` | 5.20 kB | **2.14 kB** | Mobile drag-physics sheet |
| `dist/assets/OverviewDetailModal-BrhHs5x9.js` | 5.92 kB | **1.92 kB** | KPI detail modal |
| `dist/assets/LogDrawer-YSULdujF.js` | 3.19 kB | **1.53 kB** | Request detail drawer |
| **Total JS** | **871.10 kB** | **280.98 kB** | |
| `dist/assets/index-DQp3LaSA.css` | 158.89 kB | **25.95 kB** | Global styles, 4 mood themes, `WelcomePage` CSS |
| `dist/assets/DesignPage-d8VV9Fww.css` | 14.89 kB | **2.76 kB** | `/design` styles |
| `dist/assets/BottomSheet-GnRnGhdF.css` | 2.95 kB | **0.96 kB** | `BottomSheet` styles |
| **Total CSS** | **176.73 kB** | **29.67 kB** | |
| `dist/index.html` | 1.72 kB | **0.70 kB** | |
| Fonts (`.woff` / `.woff2`, 9 files) | 227.38 kB | — | Bundled Inter + Fraunces Variable |

### Lighthouse on `/`

Measured directly against `scripts/lhciServer.mjs` (`http://127.0.0.1:4179/`) with `--only-categories=performance,accessibility` and `lighthouserc.json` Chrome flags (`--no-sandbox --headless=new --use-gl=angle --use-angle=metal`):

| Metric | Live Measurement (Current Build) | Prior Repo `.lighthouseci` Capture (2026-12-08) |
|---|---:|---:|
| **Performance** | **98** | 100 |
| **Accessibility** | **100** | 100 |
| First Contentful Paint | 0.9 s (`901 ms`) | — |
| Largest Contentful Paint | 0.9 s (`901 ms`) | 0.9 s |
| Total Blocking Time | 30 ms (`27.5 ms`) | 20 ms |
| Cumulative Layout Shift | `0.089` (KPI grid shift during mobile hydration/font load) | `0.0004` |
| Speed Index | 1.7 s (`1,662 ms`) | — |

### Idle CPU of Overview Page (`/`) for 30 s

Measured against live `server.py` (with `POST /api/replay` `n=300` populated, matching typical dashboard state) in headless Playwright Chromium (`1440×900`, `--use-gl=angle --use-angle=metal`), settled for 3 s post-load, then **30.75 s** with zero user interaction:

* **Chromium Process Tree (4 processes: Browser + Renderer + GPU Helper + Network):**
  * **Combined CPU time:** `16.84 CPU-s` over `30.75 s` = **54.76% combined CPU** (`ps %cpu` mean **56.67%**, range `40.6%–63.4%`)
  * **Resident memory:** **487.1 MB RSS**
* **Renderer Main Thread (`CDP Performance.getMetrics`):**
  * `TaskDuration`: `3.707 s` (**12.05% of 1 CPU core** continuously while idle)
  * `ScriptDuration`: `0.882 s` (`2.87%`)
  * `RecalcStyleDuration`: `0.190 s` | `LayoutDuration`: `0.120 s`
  * `JSHeapUsedSize`: `10.11 MB`
  * `requestAnimationFrame` ticks: `1,850` (~60.2 fps)
  * Active state during idle: `canvases: 2` (`AuroraBackground` + `GatewayOrb`), `frameTier: "4"`, `moodTheme: "alert"` *(auto-triggered by `moodStore` because `replay` caused `blocked >= 20` or `>= 8%` block rate)*

---

## 4. Keep / Flag / Remove Table (Every Module)

> **Legend:** **Keep** = product-ready as-is; **Flag** = keep capability but refactor/simplify or align with backend; **Remove** = strip out cleanly.

### App, Pages & Routing

| Module | Lines | Decision | Reason / Next Step |
|---|---:|---|---|
| `src/main.tsx` | 30 | **Flag** | Keep app mount; remove `/sw.js` service worker registration (`lines 20-30`). |
| `src/app/App.tsx` (+ `App.module.css` 28L) | 97 | **Flag** | Remove `/design`, `/welcome`, `AuroraBackground`, `PerfDebugOverlay`, `useStartupSequence`, `useSharedLightModel`, `useMoodController`, and `TransitionBrowserRouter`; use standard `BrowserRouter`. |
| `src/app/AppShell.tsx` (+ `AppShell.module.css` 467L) | 586 | **Flag** | Keep navigation rail, header status, and `<ErrorBoundary><Outlet /></ErrorBoundary>`. Remove global touch/pointer swipe & pull-refresh physics (`lines 94-440`), `/design` footer link (`505-509`), `triggerHaptic`, `frameBudget` hooks, and `useGlidingIndicator`. |
| `src/app/TransitionRouter.tsx` | 143 | **Remove** | Custom `BrowserRouter` re-implementation for View Transitions; replace with React Router's `BrowserRouter`. |
| `src/features/overview/OverviewPage.tsx` (+ `.module.css` 696L) | 905 | **Flag** | Keep savings KPIs and core charts (`CostChart`, `TierDonut`, `LatencyHistogram`, `CacheHeatStrip`). Remove `GatewayOrb`, `RequestFlowDiagram`, `OdometerCounter`, `HeadlineReveal`, `milestones`, `useOrbParallax`, `useTransition`; demote `Replay 300`/`Reset` to explicit simulated-mode banner; support dynamic N-tier `split`. |
| `src/features/overview/OverviewDetailModal.tsx` | 286 | **Flag** | Keep KPI drill-down modal (or simplify into clean dialog); drop `useTransition` shared-element plumbing and hardcoded `small`/`large` splits. |
| `src/features/overview/overviewDetailMeta.ts` | 62 | **Flag** | Remove `tint` and hardcoded `"large"` badge tone (`line 33`). |
| `src/features/ask/AskPage.tsx` (+ `.module.css` 324L) | 244 | **Flag** | Upgrade from `/api/examples` + single-turn `/api/ask` demo to an OpenAI `/v1/chat/completions` streaming playground (model selector, system prompt, temperature, SDK snippet copy); drop `HeadlineReveal`. |
| `src/features/ask/DecisionTrace.tsx` | 322 | **Flag** | Keep cache/guard/router/model trace and thumbs-down quarantine; decouple hardcoded `small`/`large` tier styling (`lines 24-34`). |
| `src/features/log/LogPage.tsx` (+ `.module.css` 471L) | 754 | **Flag** | Keep searchable/filterable log table and drawer; add backend pagination/filtering/export once `/api/log` returns >25 rows, generalize tier filters beyond `small`/`large`, drop `HeadlineReveal` and `useTransition`. |
| `src/features/log/LogDrawer.tsx` | 215 | **Flag** | Keep detail drawer + raw JSON; drop FLIP `originRect` / `useTransition` animation and hardcoded `small`/`large`/`70b` checks. |
| `src/features/log/logTint.ts` | 10 | **Flag** | Remove or replace hardcoded `large`/`70b`/`strong` tier tint mapping. |
| `src/features/settings/SettingsPage.tsx` (+ `.module.css` 303L) | 796 | **Flag** | Keep credentials & admin actions. Remove Haptics toggle, 4-Mood selector, and Motion 3-way override; connect Slot Guard & Similarity Threshold to real `/api/config` endpoint; replace raw UUID Purge box with a Cache Explorer; add API Key / Tenant management. |
| `src/features/design/DesignPage.tsx` (+ `.module.css` 674L) | 968 | **Remove** | Showcase-only design system museum. |
| `src/features/design/BrandSheetSection.tsx` | 276 | **Remove** | Showcase-only SVG concept comparison and scaling sheet. |
| `src/features/welcome/WelcomePage.tsx` (+ `.module.css` 935L) | 541 | **Remove** | Marketing/benchmark landing page bundled into runtime console. |
| `src/features/welcome/LensPrismStage.tsx` | 143 | **Remove** | Used only by `WelcomePage.tsx`. |
| `src/features/welcome/useLandingEffects.ts` | 110 | **Remove** | Card tilt / magnetic CTA hooks used only by `WelcomePage.tsx`. |
| `src/features/welcome/welcomeData.ts` | 231 | **Remove** | Hardcoded simulated benchmark copy used only by `WelcomePage.tsx`. |
| `src/features/RoutePlaceholder.module.css` | 67 | **Remove** | Dead unreferenced CSS file. |

### Components (`src/components/`)

| Module | Lines | Decision | Reason / Next Step |
|---|---:|---|---|
| `AuroraBackground.tsx` (+ `.module.css` 141L) | 489 | **Remove** | Continuous 30 fps WebGL background shader; replace with lightweight CSS surface. |
| `auroraShader.ts` | 371 | **Remove** | GLSL shaders & palette helpers for `AuroraBackground` and `gatewayOrb3d`. |
| `GatewayOrb.tsx` (+ `.module.css` 27L) | 573 | **Remove** | Decorative 2D/3D particle orb burning idle GPU/CPU on `/`. |
| `gatewayOrb3d.ts` | 1050 | **Remove** | `ogl` WebGL 24k-particle sphere engine. |
| `PerfDebugOverlay.tsx` (+ `.module.css` 70L) | 171 | **Remove** | Hidden `Alt+Shift+D` FPS/DOM-layer debug HUD. |
| `RequestFlowDiagram.tsx` | 848 | **Remove** | Animated Bezier particle diagram duplicating KPI & `TierDonut` counts. |
| `OdometerCounter.tsx` (+ `.module.css` 66L) | 67 | **Remove** | Rolling digit reel component; replace with plain `tabular-nums` text. |
| `HeadlineReveal.tsx` (+ `.module.css` 61L) | 114 | **Remove** | Per-word `ResizeObserver` heading animation; replace with semantic `<h1>`/`<h2>`. |
| `Tabs.tsx` (+ `.module.css` 95L) | 145 | **Remove** | Unused on all production routes; only rendered on `/design` *(unless repurposed for Settings/Playground tabs)*. |
| `bottomSheetPhysics.ts` | 92 | **Remove** | Spring/rubber-band physics helper for `BottomSheet`. |
| `BottomSheet.tsx` (+ `.module.css` 128L) | 434 | **Flag** | Replace `motion/react` drag-spring sheet with simple responsive CSS modal/drawer. |
| `GlassCard.tsx` (+ `.module.css` 318L) | 173 | **Flag** | Simplify into standard `Card`; remove `previewState`, `scrollReveal`, `enterIndex` stagger, and `data-pointer-lit` spotlight attributes. |
| `BrandMark.tsx` (+ `.module.css` 256L) | 405 | **Flag** | Keep `"biconvex"` mark & `BrandLockup` for header; remove unused `"slotted"`/`"wedge"` design-sheet variants and continuous idle light sweep. |
| `Button.tsx` (+ `.module.css` 243L) | 159 | **Flag** | Keep button; remove `previewState`, `magnetic` pointer tracking, and `triggerHaptic`. |
| `Chip.tsx` (+ `.module.css` 107L) | 64 | **Flag** | Keep filter chip; remove `previewState` and `triggerHaptic`. |
| `Input.tsx` (+ `.module.css` 139L) | 148 | **Flag** | Keep `Input` & `TextArea`; remove `previewState`. |
| `Switch.tsx` (+ `.module.css` 117L) | 68 | **Flag** | Keep accessible switch; remove `previewState` and `triggerHaptic`. |
| `Toast.tsx` (+ `.module.css` 150L) | 195 | **Flag** | Keep notifications; drop `triggerHaptic` and swipe-dismiss pointer logic. |
| `SendStopButton.tsx` (+ `.module.css` 78L) | 151 | **Flag** | Keep Send/Stop control; replace 60 fps JS `rAF` SVG vertex morph with static Send/Stop icons. |
| `AuthErrorBanner.tsx` (+ `.module.css` 78L) | 75 | **Flag** | Keep auth/network error banner; simplify illustration dependency if trimming `StateIllustration`. |
| `EmptyState.tsx` (+ `.module.css` 51L) | 47 | **Flag** | Keep empty state; swap `StateIllustration` for lightweight icon if desired. |
| `ErrorState.tsx` (+ `.module.css` 35L) | 54 | **Flag** | Keep error state; swap `StateIllustration` if trimming. |
| `errorIllustration.ts` | 18 | **Flag** | Keep error classifier or fold into `ErrorState`. |
| `StateIllustration.tsx` (+ `.module.css` 6L) | 340 | **Flag** | 340 lines of custom SVG illustrations; replaceable with small crisp icons. |
| `Badge.tsx` (+ `.module.css` 61L) | 25 | **Flag** | Keep badge; replace hardcoded `"small"`/`"large"` tier tones with dynamic model badges. |
| `TierDonut.tsx` | 318 | **Flag** | Keep chart; generalize from hardcoded `cache`/`small`/`large` to dynamic N-tier `split` keys. |
| `LatencyHistogram.tsx` | 423 | **Flag** | Keep histogram; remove hardcoded `Small (30ms–3s)` / `Large (>=3s)` band labels. |
| `chartHelpers.ts` | 95 | **Flag** | Keep `bandForHitRate` & `buildHeatCells`; remove `MAX_FLOW_PARTICLES` and `computeTargetParticleCount`. |
| `index.ts` | 60 | **Flag** | Prune removed component exports and unused exported types flagged by `knip`. |
| `CacheHeatStrip.tsx` (+ `Charts.module.css` 741L) | 362 | **Keep** | Useful cache warm-up strip (trim `Charts.module.css` rules for `RequestFlowDiagram`). |
| `CostChart.tsx` | 478 | **Keep** | Core spend vs. always-large baseline visualization. |
| `ChipGroup.tsx` (+ `.module.css` 38L) | 77 | **Keep** | Used in `AskPage`, `LogPage`, `SettingsPage`. |
| `ConfirmDialog.tsx` (+ `.module.css` 65L) | 93 | **Keep** | Accessible confirmation dialog for destructive admin actions. |
| `ErrorBoundary.tsx` | 55 | **Keep** | Isolates panel/route errors cleanly. |
| `Skeleton.tsx` (+ `.module.css` 59L) | 21 | **Keep** | Clean loading placeholders. |
| `Spinner.tsx` (+ `.module.css` 57L) | 33 | **Keep** | Standard loading spinner. |
| `StatusIcon.tsx` | 63 | **Keep** | Crisp non-color-only hit/block/error/success icons. |
| `Tooltip.tsx` (+ `.module.css` 73L) | 51 | **Keep** | Accessible hover/focus tooltip. |

### Libraries, Hooks & Styles (`src/lib/`, `src/styles/`, `public/`, `scripts/`)

| Module | Lines | Decision | Reason / Next Step |
|---|---:|---|---|
| `src/lib/frameBudget.ts` | 597 | **Remove** | Continuous rAF FPS/budget monitor only needed to throttle removed WebGL/canvas bloat. |
| `src/lib/haptics.ts` | 91 | **Remove** | Mobile vibration toggle & `navigator.vibrate(10)` wrapper. |
| `src/lib/lightModel.ts` | 156 | **Remove** | Global `pointermove` + `rAF` spotlight tracker for `GlassCard` rims. |
| `src/lib/milestones.ts` | 131 | **Remove** | Gamified dollar/hit-rate celebration thresholds in `localStorage`. |
| `src/lib/moodStore.ts` | 298 | **Remove** | Stat-reactive 4-mood theme switcher (`alert` flips UI colors during guard blocks); replace with standard Dark/Light toggle if needed. |
| `src/lib/motionStore.ts` | 210 | **Remove** | Custom 3-state motion override store for shaders/canvases/VT. |
| `src/lib/startupSequence.ts` | 107 | **Remove** | 1,150 ms startup reveal delay & "Skip intro" state. |
| `src/lib/useCountUp.ts` | 82 | **Remove** | Dead code (zero non-test imports). |
| `src/lib/useLowPowerMode.ts` | 132 | **Remove** | Consumed solely by `AuroraBackground.tsx`. |
| `src/lib/useScrollEffects.ts` | 194 | **Remove** | `useOrbParallax`, `useScrollReveal`, and CSS scroll-timeline tracking. |
| `src/lib/useTransition.ts` | 308 | **Remove** | Shared-element View Transition coordinator. |
| `src/lib/viewTransition.ts` | 104 | **Remove** | Low-level `document.startViewTransition` wrapper. |
| `src/lib/format.ts` | 19 | **Flag** | Keep `formatUsd` / `formatPercent`; delete unused `getTimeGreeting`. |
| `src/lib/queries.ts` | 245 | **Flag** | Keep query/mutation hooks; delete unused `useAsk` (or wire `AskPage` to it) and add hooks for new `/api/config` & key/cache endpoints. |
| `src/lib/types.ts` | 250 | **Flag** | Keep Zod validation; align schemas with real `/api/config`, paginated `/api/log`, and N-tier model splits. |
| `src/lib/useGlidingIndicator.ts` | 129 | **Flag** | Optional sliding pill WAAPI helper (`AppShell` nav + `ChipGroup`); replaceable with CSS active states. |
| `src/lib/useInViewport.ts` | 32 | **Flag** | Used by `CostChart` arrival pulse & `RequestFlowDiagram`; keep only if keeping chart viewport detection. |
| `src/lib/useReducedMotion.ts` | 28 | **Flag** | Simplify to plain `useMediaQuery("(prefers-reduced-motion: reduce)")` once `motionStore` is deleted. |
| `src/styles/fonts.ts` | 4 | **Flag** | Keep Inter; decide whether to retain `@fontsource-variable/fraunces` display font (`@fontsource/fraunces` in `package.json` is unused and should be removed). |
| `src/styles/tokens.css` (+ `global.css` 238L, `fontFallbacks.css` 18L) | 1050 | **Flag** | Trim 4-mood tokens, aurora/glow/blur tokens, and `small`/`large` tier themes down to clean light/dark operational tokens. |
| `src/lib/api.ts` | 280 | **Keep** | Solid fetch wrapper with timeout, abort, auth headers, and Zod validation (prune unused `requestJson` export). |
| `src/lib/authStore.ts` | 125 | **Keep** | Safe memory + opt-in `sessionStorage` credential store. |
| `src/lib/connectionStore.ts` | 67 | **Keep** | Tracks per-query failure streaks cleanly. |
| `src/lib/queryClient.ts` | 12 | **Keep** | React Query defaults. |
| `src/lib/useConnectionStatus.ts` | 143 | **Keep** | Live/reconnecting/offline status and 10 s staleness detection. |
| `src/lib/useContainerWidth.ts` | 44 | **Keep** | `ResizeObserver` chart sizing hook. |
| `src/lib/useDocumentVisible.ts` | 23 | **Keep** | Pauses polling when tab is hidden. |
| `src/lib/useFocusTrap.ts` | 89 | **Keep** | Accessible keyboard focus trap for dialogs/drawers. |
| `src/lib/useMediaQuery.ts` | 29 | **Keep** | Reactive CSS media query hook. |
| `src/lib/testSetup.ts` | 7 | **Keep** | Vitest jsdom canvas stub. |
| `public/sw.js` (+ `manifest.webmanifest`) | 108 | **Remove** | Avoids stale cached UI bundles in front of evolving gateway backend. |
| `scripts/checkThemeContrast.mjs` (+ `.d.mts`) | — | **Flag** | Keep only if trimmed to the active light/dark theme tokens. |
| `scripts/lhciServer.mjs` | 178 | **Flag** | Update mock `/healthz` & `/api/stats` to match real `server.py` (or run LHCI against `server.py`). |

### Unit & E2E Test Cleanup Required Alongside Removals

* **Unit tests (`26` files, `4,858` lines):** `AuroraBackground.test.tsx`, `BottomSheet.test.tsx`, `BrandMark.test.tsx`, `GatewayOrb.test.tsx`, `MicroInteractions.test.tsx`, `MotionSystem.test.tsx`, `StateIllustration.test.tsx`, `DesignPage.test.tsx`, `WelcomePage.test.tsx`, `choreography.test.tsx`, `frameBudget.test.tsx`, `lightModel.test.tsx`, `milestones.test.tsx`, `moodStore.test.tsx`, `motionStore.test.tsx`, and `startupSequence.test.tsx` test showcase/animation systems targeted for removal or simplification; `App.test.tsx`, `ComponentKit.test.tsx`, `OverviewPage.test.tsx`, `AskPage.test.tsx`, `LogPage.test.tsx`, `SettingsPage.test.tsx`, `Charts.test.tsx`, `api.test.ts`, `queries.test.tsx`, and `resilience.test.tsx` should stay and be updated.
* **Playwright E2E (`17` spec files + `liveServer.ts`):** `aurora.spec.ts`, `character.spec.ts`, `frameBudget.spec.ts`, `lightModel.spec.ts`, `mood.spec.ts`, `motion.spec.ts`, `orb3d.spec.ts`, `transitions.spec.ts`, `typography.spec.ts`, and `welcome.spec.ts` target showcase/visual-FX mechanics; retain & refocus `a11y.spec.ts`, `charts.spec.ts`, `gateway.spec.ts`, `interactions.spec.ts`, `mobile.spec.ts`, `perf.spec.ts`, and `visual.spec.ts`.
* **Dependencies (`package.json`):** Remove `gsap`, `motion`, `ogl`, and unused `@fontsource/fraunces`.
