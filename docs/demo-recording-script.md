# 20-Second Screen Recording Script

> [!NOTE]
> Metrics displayed on `/` during a simulated replay come from **Simulated mode** (`SimulatedEvaluator` & `eval/results.json`), **not** live commercial LLMs. Capture at `1440×900` (HiDPI `2×`, **Motion: Full**) after `npm --prefix frontend run build` and `python server.py` (with `GATEWAY_ADMIN_TOKEN` set in `/settings` if running replay live).

| Time | Route & Viewport | On-Screen Action | What the Viewer Sees | Caption / VO Line |
| :--- | :--- | :--- | :--- | :--- |
| **0:00 – 0:05** | `/` (`1440×900`, **Overview**) | Cursor hovers `GatewayOrb`, moves to `Replay 300` chip, and clicks to trigger replay (`300` simulated prompts). | The 3D WebGL particle orb accelerates spin and ripples teal on cache hits while active particle streams arc across the `Request flow` lens diagram and the savings odometer settles on **$4.70 saved (`87%` cache hit, simulated)**. | *"Every prompt enters the semantic lens: high-confidence safe matches return from cache in 4 ms (simulated)."* |
| **0:05 – 0:11** | `/ask` (**Ask Playground**) | Click **"Ask a prompt"** (or top nav), select example `"Recommend a plan for 15 users needing 150 GB and SSO."`, and click **Send prompt**. | Stage `1 · Cache` matches at `0.914` cosine similarity, then Stage `2 · Slot guard` lights up amber (`blocked near-miss`) because plan/seat/storage slots differ (`Pro` vs `Team`), routing safely to the `small` tier with `✓ correct` verdict. | *"Near-misses with swapped plans or seat counts look identical to cosine similarity—Slot Guard blocks bad reuse and routes safely."* |
| **0:11 – 0:16** | `/` or `/log` (**Detail Expand**) | Navigate to `/` (or `/log`) and click a metric tile / logged request row. | The card expands into its detail dialog / drawer (`OverviewDetailModal` / `LogDrawer`) with spring easing, surfacing `P(hard)` calibration, slot verification status, cost vs always-large baseline, and latency breakdown; press `Esc` to close cleanly. | *"Inspect every decision on demand—raw P(hard), slot checks, and cost delta—without cluttering the main canvas."* |
| **0:16 – 0:20** | `/settings` -> `/` (**Theme Shift**) | Open **Settings → Mood & Appearance**, switch from **Auto / Calm** to **Hit streak**, then pin **Dawn**. | Over a smooth 700 ms transition, CSS `@property` tokens, Frosted Glass surfaces, the `GatewayOrb` particles, and the WebGL Aurora canvas shift from deep obsidian midnight (`Calm`) -> teal surge (`Hit streak`) -> daylight lavender-peach (`Dawn`) with crisp `6.15:1+` contrast. | *"Live telemetry or manual preference shifts light, aurora, and orb state seamlessly across dark and daylight modes."* |

## Pre-Recording Checklist
1. Verify `Motion` is set to **Full** in `/settings` (and browser tab stays focused so polling & shaders run at 30–60 fps).
2. Confirm clean seeded state: `POST /api/reset` followed by `POST /api/replay` or clean empty slate depending on whether you want odometer count-up from `$0.00`.
3. Keep mouse movement deliberate (`250–350 ms` ease between targets) so the pointer spotlight rim subtly tracks card edges without frantic motion.
