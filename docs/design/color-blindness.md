# Color-Vision Deficiency (CVD) & Theme Discipline Verification (Step F5)

**Emulation engine:** Chromium CDP `Emulation.setEmulatedVisionDeficiency` at `1440x900`
**Reference captures:** `docs/design/after/step-5/overview-cvd-deuteranopia-1440x900.png`, `docs/design/after/step-5/log-cvd-{protanopia,deuteranopia,tritanopia,achromatopsia}-1440x900.png`

## Invariant Shape + Color Grammar

Every semantic color in Oriel is strictly paired with an invariant SVG geometric shape (`SemanticShape.tsx`) so meaning remains legible without hue perception:

| Meaning | Semantic Token | Dark / Dawn Color | Invariant Shape |
|---|---|---|---|
| Cache / Success | `--color-tier-cache` | `#2dd4bf` / `#0f766e` | Checkmark (`✓`) |
| Small tier | `--color-tier-small` | `#7c5cff` / `#6d28d9` | Open ring (`◯`) |
| Large tier | `--color-tier-large` | `#5b6cff` / `#4338ca` | Filled square (`■`) |
| Slot Guard / P95 | `--color-status-guard` | `#fbbf24` / `#b45309` | Shield (`⛨`) |
| Error / Fault | `--color-status-danger` | `#fb7185` / `#be123c` | Crossed circle (`⊗`) |
| Baseline | `--color-text-muted` | `#c4bddb` / `#4b3b66` | Dashed rule (`---`) |

## Measured Chromium CVD Matrix

| Deficiency Mode | Route | Tier Badges Rendered | Badges w/ SVG Shape | Distinct Tier Shapes | Results w/ Icon + Label |
|---|---|---|---|---|---|
| Baseline (`none`) | `/log` | `25` | `25 / 25` | `3` (check, ring, square) | `25 / 25` |
| `protanopia` | `/log` | `25` | `25 / 25` | `3` | `25 / 25` |
| `deuteranopia` | `/log` | `25` | `25 / 25` | `3` | `25 / 25` |
| `tritanopia` | `/log` | `25` | `25 / 25` | `3` | `25 / 25` |
| `achromatopsia` | `/log` | `25` | `25 / 25` | `3` | `25 / 25` |
| `deuteranopia` | `/` | `10` legend items | `10 / 10` | `5` distinct glyphs | All series & KPIs labeled |
