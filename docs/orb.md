# Oriel 3D `GatewayOrb` Architecture & Tuning Guide

Replaces the hero visual on Overview with an original, raw WebGL2 (`#version 300 es`) Fibonacci point-lattice sphere paired with a `useOrbSignals()` telemetry hook and a dev-only `/lab/orb` preset studio.

---

## 1. Shader Uniforms & Geometry Pipeline

- **Geometry (`src/lib/orbMath.ts`):** Golden-angle Fibonacci lattice (`Float32Array`, stride `5`: `aPos` xyz unit normal, `aSeed`, `aSizeJitter`), uploaded once per tier (`high: 40,000`, `medium: 18,000`, `low: 7,000`). Rendered in two additive passes (`gl.ONE, gl.ONE`, depth test off): outer skin (`uLayerRadius = 1.0`) and a softer core pass (`uLayerRadius = 0.82` using `25%` of points at `0.34×` pass alpha). Switching tiers cross-fades old and new VAOs over `300 ms` before freeing the previous buffer.
- **Vertex Uniforms (`ORB_VERT_GLSL3` in `src/components/orbShaders.ts`):**
  - `uTime`, `uBreathPhase` (integrated on CPU by `dt * uBreathRate * 2π` for jump-free rate transitions), `uBreathRate`
  - `uNoiseScale`, `uNoiseSpeed`, `uWobble` (smoothed 3-octave warped 3D simplex fbm displacement)
  - `uRotation` (`mat3` from pointer-tilt × inertial spin quaternion), `uSwell` (`1.0 + 0.06 * uSwell` scale), `uCrack` (`smoothstep(0.92, 1.0, ridge)` fracture boost), `uShimmer` (`> 12/s` burst energy)
  - `uRippleOriginTime[4]`, `uRippleMeta[4]`, `uRippleSpeed`, `uRippleWidth`, `uRippleLife` (4-slot ring buffer, radial wave + Gaussian envelope)
  - `uPointSize`, `uDprScale`, `uTanHalfFov` (`0.45`), `uAspect`, `uCameraZ` (`2.85`)
- **Fragment & Bloom Uniforms (`ORB_FRAG_GLSL3`, `BLOOM_*`):**
  - `uLightDir` (spring-tracked pointer light vector), `uRimStrength`, `uHitBias`, `uErrorDim`, `uDensityGain`, theme palette (`uViolet`, `uMagenta`, `uTeal`, `uIndigo`, `uAmber`)
  - Half-resolution separable 9-tap Gaussian blur FBO passes (`sharpTarget` -> `bloomB` -> `bloomA` -> default backbuffer composite with `uBloom`), skipped automatically on `low` tier.

---

## 2. Real-Data Signal Mapping (`useOrbSignals`)

| Signal / Event | Source (`useStats` + `useLog`) | Target Uniform / Channel | Dynamics / Fallback |
|---|---|---|---|
| `requestRate` (`req/s`) | Smoothed `Δn / Δt` | `uBreathRate` (`0.35 -> 1.1 Hz`), `uNoiseSpeed` (`0.08 -> 0.2`) | Critically damped spring (`number`); `uBreathPhase` stays continuous |
| `hitRate` (`0..1`) | `stats.hit_rate` | `uHitBias` (`0 -> 0.25` cap) | Shifts palette weight subtly toward teal up to `25%` |
| `cache_hit` | Log tail / cache count delta | Ripple slot (`colorIndex = 0` teal) on front hemisphere | Strength `0.9`, life `1.6 s`; announces `"Cache hit"` (`1.5 s`, `aria-live="polite"`) |
| `guard_block` | Log reason / `blocked` delta | `uCrack = 1.0` + amber ripple slot (`colorIndex = 1`) | Smooth `450 ms` decay; announces `"Near-miss blocked"` |
| `large_call` | Log `model === "large"` | `uSwell` (`0 -> 1 -> 0`) | `400 ms` ease-in, `900 ms` ease-out + slower swirl; announces `"Large-model call"` |
| `error` | `error` / `wrong_cache_hit` | `uErrorDim` (`0 -> 0.35 -> 0`) | `300 ms` ease-in, `600 ms` ease-out + rose tint; announces `"Gateway error"` |
| Burst `> 12/s` | Sliding `1 s` window | `uShimmer` | Coalesces excess events into continuous surface shimmer; 4 slots reuse oldest |
| Idle / Reduced / Off | Empty stats or `motion !== "full"` | Static cached PNG (`captureStaticOrbImage`) | Zero animation loop; `Static mode` non-animated indicator + `2D` canvas safety fallback |

---

## 3. Tuning via `/lab/orb` & Preset Export

1. Start the Vite dev server (`npm --prefix frontend run dev`) and open `/lab/orb` (tree-shaken from production builds via `import.meta.env.DEV`).
2. Adjust point tier override (`auto` / `high` / `medium` / `low`), `pointSize`, `noiseScale`, `noiseSpeed`, `wobble`, `breathRate`, `bloom`, `rippleSpeed`, `rippleWidth`, `rimStrength`, and palette swatches while firing test events.
3. Click **Copy preset JSON** or **Download orbPreset.json** and save over [`frontend/src/components/orbPreset.json`](../frontend/src/components/orbPreset.json).

---

## 4. Measured Before vs After (`1440×900` & `390×844` 4x CPU)

- **Before (`e97ac58` baseline + [`docs/orb/before/`](orb/before/)):**
  - Initial JS gzip: `100,961 B`; Hero `GatewayPrism` + `OverviewPopulatedView`: `21,936 B`.
  - Mobile `390×844` (4x CPU): `p50 = 16.7 ms`, `p95 = 16.8 ms`; Desktop `1440×900`: `p50 = 16.7 ms`, `p95 = 16.8 ms`.
- **After (`GatewayOrb` WebGL2 + [`docs/orb/after/`](orb/after/)):**
  - Initial JS gzip: **`100,953 B`** (`-8 B` vs prior baseline, `<= 108,264 B` CI budget).
  - Orb lazy chunks (`GatewayOrb` `13,912 B` + `orbWorker` `7,068 B`): **`20,980 B`** (`~20.5 kB`, well under `60 kB` budget).
  - 4x Mobile (`390×844`) `GatewayOrb` worker draw time: **`0.10–0.20 ms/frame`** (`< 2.5 ms` budget); route `p95` (`/`): **`16.7–16.8 ms`** (`< 24 ms`, `0` dropped frames); Slow-4G + 4x LCP: **`924 ms`**.
  - Desktop (`1440×900`): **`p50 = 16.7 ms`**, **`p95 = 16.7–16.8 ms`** (`0` dropped frames).
  - Lighthouse mobile `/` (`npm run check:lighthouse`): **Performance `95`**, **Accessibility `100`**, **LCP `2.9 s`**, **CLS `0.003`**.
  - **Trade-offs & fixes:** Trimmed vertex domain warp from 12 `snoise3` calls to a fast gyroid warp + 3-octave simplex `fbm3`, disabled `filter: blur(...)` on `.outerHalo`, kept GPU renderer hints across re-renders so software SwiftShader does not bounce up to `40k`, and disabled Playwright CDP JPEG screencast tracing inside `e2e/perf.spec.ts` so GPU frame measurements reflect true 60 Hz compositor scheduling.
