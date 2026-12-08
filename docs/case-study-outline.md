# Case Study Outline: LLM Gateway & Optical Telemetry UI

> [!IMPORTANT]
> **Measurement Boundary:** Savings figures (`$5.23 -> $0.53/1k`, `95.1%` accuracy, `87%` hit rate, `4 ms` p50 cache lookup) are **simulated** via `SimulatedEvaluator` (`eval/results.json`). Hardware throughput (`1,120.6 req/s`), pair precision (`1.000`, `0` wrong hits on `eval/pairs.jsonl` with `tfidf`), browser traces (`0` >50 ms long tasks on `/log` 40-row wheel scroll at 4× CPU throttle), bundle sizes (`183.88 kB` gzipped initial JS), and Lighthouse CI scores (`100` perf across all 5 routes, `97–100` a11y) are **directly measured**.

## 1. Problem
Standard semantic caches and thin telemetry dashboards fail for two compounding reasons:
- **Silent semantic corruption:** Near-miss queries like `"How many API calls per day on Pro?"` and `"How many API calls per day on Team?"` reach `0.9524` TF-IDF cosine similarity. Pure vector similarity reuses stale plans, flipped migration directions, or swapped quotas (`1,300` mean wrong hits / `53.9%` accuracy in simulated unguarded cache runs; `75` wrong hits on `162` held-out pairs with unguarded `tfidf`).
- **Generic, uncalibrated UIs that drop frames:** Prompt routing internals (`P(hard)` calibration, slot rejections, per-tier cost vs always-large baseline) are opaque when hidden in JSON logs, while heavy glassmorphism (`backdrop-filter`) + shaders + continuous decorative animations often breach `50 ms` main-thread budgets and fail contrast in light modes.

## 2. Constraints
- **Deterministic zero-key evaluation:** Must run cleanly in **Simulated mode** out of the box without API keys while keeping simulated numbers strictly segregated from live `Ollama` / `OpenAI` and hardware measurements.
- **Safety & tenant isolation:** Per-tenant namespaces, regex PII/secret bypass, atomic spend reservations, and zero wrong-hit reuse on known SaaS/ecommerce slot boundaries.
- **Strict frontend performance & accessibility budget:**
  - Initial JS `< 200 kB` gzipped; throttled 4G + 4× CPU mobile LCP `< 2.5 s`.
  - Max `3` simultaneous blurred `backdrop-filter` layers on screen; zero infinite decorative animations at rest.
  - Explicit **Motion: Full / Reduced / Off** override (CSS + Canvas + WebGL + View Transitions) and WCAG AA `>= 4.5:1` contrast across all 4 mood themes (`Calm`, `Hit streak`, `Alert`, `Dawn`).

## 3. Three Key Design Decisions & Trade-offs

### Decision A — Deterministic YAML Slot Guard Before Vector Reuse (`domains/*/slots.yaml`)
- **Choice:** Parse domain entities, numeric bounds, units, and negation cues with compiled regex + Pydantic-validated YAML rules before admitting any vector candidate (`cutoff`), rather than relying solely on higher cosine thresholds or shipping heavyweight neural NER (`spaCy`).
- **Trade-off:** Eliminates held-out SaaS wrong hits with offline `tfidf` (`75 -> 0`, `1.000` precision, `0.003 ms` mean embed latency) without heavyweight model runtime deps—at the cost of lower recall (`18.3%` vs `61.0%` with `all-MiniLM-L6-v2`, which still leaks `15` wrong hits on unmodeled phrasing swaps) and requiring explicit YAML rules per new domain.

### Decision B — Central `FrameBudget` + Layered Glass Caps Over Unbounded Visual Effects
- **Choice:** Build a central telemetry loop (`frameBudget.ts`) that measures real `requestAnimationFrame` deltas and steps down shader resolution, particle density, glow blur, and parallax if p95 frame time exceeds `20 ms` for `2 s`; enforce non-tiling glass gradients, `<= 3` visible `backdrop-filter` surfaces, and a heavy-canvas slot arbitrating `AuroraBackground` (`10`) vs `GatewayOrb` (`20`) when busy.
- **Trade-off:** Guarantees smooth mobile scrolling (`0` long tasks `> 50 ms` on 40-row `4×` throttled scroll via `frameBudget.spec.ts`) and `100` Lighthouse Performance scores across all 5 tested routes, while accepting reduced particle density during sustained thermal throttling and single-WebGL-context priority on `/welcome`.

### Decision C — Stateful Optical Mood Themes + Explicit Motion & Accessibility Overrides
- **Choice:** Express gateway health peripherally via 4 semantic mood states (`Calm`, `Hit streak`, `Alert`, `Dawn`) driven by 700 ms CSS `@property` + WebGL uniform transitions, paired with mandatory status icons (`lightning` hit, `shield` block, `alert` error), contrast scrims, luminance-checked tokens (`>= 6.15:1`), and a persisted **Motion: Full / Reduced / Off** selector overriding OS settings.
- **Trade-off:** Avoids color-only or motion-only signaling and preserves full usability across dark and daylight environments, at the cost of maintaining dual dark/light token surfaces (e.g., guarding against hardcoded dark card gradients on `.guardWarning` in `Dawn` daylight mode).

## 4. What I Would Do Next
1. **Distributed state for multi-worker pods:** Replace in-process RPM sliding windows and spend-reservation locks with atomic Redis Lua scripts / Postgres row locks so horizontal replicas share hard tenant budgets.
2. **Synonym & small-footprint cross-encoder slot normalizer:** Expand canonical entity normalization to lift `tfidf` Slot Guard recall above `18.3%` toward MiniLM recall without re-introducing the `15` unmodeled phrasing leaks.
3. **Outcome-driven online router calibration:** On public `GSM8K`/`MMLU` sets (`n=150`), offline surface embeddings trailed random routing (`60.7%` vs `65.8%` random); collecting live provider feedback (`thumbs_down`, verifier confidence, latency budgets) enables contextual bandit updates anchored on observed model failures rather than prompt phrasing alone.
4. **End-to-end Playwright visual regression in CI across `Dawn` daylight theme:** Add `dawn` snapshots alongside `calm` in visual E2E assertions so light-theme surface regressions are caught automatically on every PR.
