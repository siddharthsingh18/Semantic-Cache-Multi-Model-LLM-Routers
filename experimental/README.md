# Experimental Learned Routing & Cascade Modules

The learned pre-request routers ([router.py](router.py)) and borderline answer-verification cascades ([verifier.py](verifier.py)) were moved out of the default `gateway` package (`pyproject.toml` `include = ["gateway*"]`) and removed from default server/dashboard configuration (`config.json` `"default_live_policy": "large"`, `"cascade.enabled": false`).

---

## Why Learned Routing & Cascades Are Archived Here

A pre-registered evaluation ([docs/accuracy/router-decision-rule.md](../docs/accuracy/router-decision-rule.md)) tested every candidate router and cascade under **validation-only hyperparameter/threshold selection** on two deduplicated public QA benchmarks (`qwen2.5:0.5b` small vs `llama3.2:3b` large across `gsm8k`, `mmlu`, `commonsense_qa`, and `ai2_arc`, `leaks=0`):

1. **Prior `1,600`-prompt benchmark (`test n=400`, [eval/public_router_results.json](../eval/public_router_results.json)):**
   - **Rule 1 (`accuracy - random@share` 95% CI `> 0`):** `0/5` routers beat matched random routing (`any_router_beats_random_with_ci: false`, CIs span `±4–5` pp).
   - **Cascade (`HeuristicVerifier`):** Lowered accuracy (`current_logreg` `73.5% -> 71.25%`, `embedding_logreg` `71.5% -> 70.25%`).

2. **Power-analyzed `4,000`-prompt benchmark (`train=2,000 / val=1,000 / test=1,000`, [eval/router_4000_results.json](../eval/router_4000_results.json)):**
   - **Baselines (`n=1,000` test):** `always_small`: `45.1% [42.1, 48.3]` at `$0.179/1k`; `always_large`: **`71.5% [68.7, 74.2]`** at `$1.303/1k`; `oracle`: `79.2% [76.6, 81.6]` at `$0.540/1k` (`34.1%` large share).
   - **Rule 1 (`lambda_cost = 60.0` utility from `config.json`):** Because `large` outperforms `small` by `+26.4 pp` at `+$1.124/1k` extra cost, validation utility converged to `threshold = 0.05` (`100.0%` large routing = `always_large` `71.5%` at `$1.303/1k`) for all five trained models (`current_logreg`, `embedding_logreg`, `embedding_mlp`, `pairwise_preference`, `reward_hybrid`). **`rule1_winners = []`**.
   - **Active `~50%` balanced share probe (`ROC-AUC <= 0.560`):** Even when thresholded near the `50%` validation median, the strongest ranker (`embedding_mlp`, `test_AUC(y_hard) = 0.560`) reached `61.3%` at `49.0%` large share (`+3.26 pp [+1.23, +5.23]` over equal-share random `58.0%`)—still **`-10.2 pp` worse than `always_large` (`71.5%`)**.
   - **Rule 2 (Learned Cascade Verifier):** A logistic verifier trained on `train` small answers, prompt/answer cosine similarity, token ratios, and `mean_logprob` also failed to beat single-shot routing on cost and accuracy (`rule2_winners = []`).

---

## Default Production Behaviour

- **Default install (`pip install -e .`):** Installs `gateway*` only; `experimental/` is omitted from built distributions.
- **Default gateway policy:** `"large"` (`config.json` `"default_live_policy": "large"`, `"cascade.enabled": false`). Cost and latency reductions come reliably from the **semantic cache + two-stage slot guard** rather than speculative small-model routing.
- **Simulated showcase & offline research:** Running `.venv/bin/python eval/eval_router_4000.py`, `.venv/bin/python eval/run_eval.py`, or passing `router=...` / `GATEWAY_POLICY=router` from a checkout with `experimental/` importable remains available for offline study.
