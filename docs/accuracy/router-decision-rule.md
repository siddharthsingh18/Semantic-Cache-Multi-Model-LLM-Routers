# Pre-Registered Step 1 Router & Cascade Decision Rule

Written and committed **before** building the expanded `4,000`-question dataset, running local Ollama inference, or inspecting any test-split outcomes (`Step 1`).

---

## Splits & Leakage Controls

- **Target size:** `4,000` stratified public QA questions (`1,000` per source across `gsm8k`, `mmlu`, `commonsense_qa`, `ai2_arc` ARC-Challenge), split `2,000 train` / `1,000 val` / `1,000 test` (`500 / 250 / 250` per source).
- **Powered hypothesis:** Powered by [eval/power_analysis.py](../../eval/power_analysis.py) (`N_test = 1,000` pooled gives `>= 80%` empirical paired-bootstrap power to detect a `+3.0 pp` gain over matched random at an active `~50%` routing share).
- **Leakage prevention:** Existing IDs and splits from `questions_1600.jsonl` are checked for cross-split similarity first; new candidates are deduplicated by normalized exact text, token-Jaccard `>= 0.80`, and character 4-gram cosine similarity `>= 0.85` against every item in other splits.
- **Validation-only tuning:** Hyperparameters, probability calibrator (`none` vs `platt` vs 5-fold CV overfit-guarded `isotonic`), `threshold`, `lambda_cost`, and cascade escalation bands are selected strictly on `train` / `val`. `test` is evaluated once.

---

## Promotion / Archival Gates (Evaluated Once on `test`, `n=1,000`)

1. **Single-Shot Router Promotion Rule:**
   A trained router candidate is approved for live routing **if and only if** both conditions hold on `test`:
   - `accuracy(router) - accuracy(equal_share_random)` has a 95% paired-bootstrap confidence interval strictly above zero (`ci_low > 0.0`, `n_boot = 2000`), **and**
   - `cost_per_1k(router) < cost_per_1k(always_large)`.
2. **Cascade Escalation Promotion Rule:**
   A cascade (router + learned confidence/verifier signal) is enabled **if and only if** on `test`:
   - `accuracy(cascade) - accuracy(best_single_shot)` has a 95% paired-bootstrap CI strictly above zero at `<= 1.15x` single-shot cost, **or** achieves non-inferior accuracy (`diff_ci_low >= -0.005`) at strictly lower cost (`cost_diff_ci_high < 0.0`), evaluated cleanly against matched equal-share baselines.
3. **Failure / Experimental Outcome:**
   If no candidate satisfies Rule 1:
   - Keep `default_live_policy: "large"` (or the best simple policy verified on validation) in [config.json](../../config.json).
   - Move router & cascade code into `experimental/` with a README documenting the negative result.
   - Exclude experimental routing from default install paths and default dashboard behavior, and document it in [README.md](../../README.md).
4. **Success Outcome:**
   If a candidate satisfies Rule 1 (and optionally Rule 2):
   - Persist its `threshold`, `lambda_cost`, calibration artifact, and metadata cleanly inside `models/`, and enable behind an explicit config flag with an instant rollback toggle (`default_live_policy: "large"`).
