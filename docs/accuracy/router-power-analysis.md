# Step 1 Paired-Bootstrap Power Analysis

Generated locally from cached `qwen2.5:0.5b` (small) and `llama3.2:3b` (large) outputs in `data/public_eval/raw_outputs.jsonl` (`n=400` test items; `100` each for `ai2_arc`, `commonsense_qa`, `gsm8k`, `mmlu`) with `.venv/bin/python eval/power_analysis.py` ([eval/power_analysis.json](../../eval/power_analysis.json)). Zero LLM inference calls were executed.

Target hypothesis: detect a `+3.0 pp` (`+0.03`) accuracy gain over equal-share random routing with `>= 80%` empirical paired-bootstrap power (`95%` bootstrap CI lower bound `> 0.0`).

---

## Summary by Router & Benchmark

Under the validation-tuned cost penalty (`lambda_cost = 60.0`), the candidate routers already send `87.2%` to `100.0%` of test prompts to `large`, which suppresses paired variance on `gsm8k` (`100%` large share across all 5 candidates) and yields `74%` power at `n=400` for `pairwise_preference` (`N_boot80 = 500` pooled; `250–800` per source). Under an active routing regime near the validation median (`~50%` large share), variance stabilizes near `sigma ≈ 0.33`:

| Model | Val-Tuned Share | Empirical `sigma` | Pooled `N` (`80%` Power) | Per-Benchmark `N` (`80%` Power, at `~50%` Balanced Median Share) |
|---|---|---|---|---|
| `current_logreg` | `100.0%` (`balanced 50%`) | `0.0000` (`0.3297` at median) | `N/A` (`800` balanced, `N_norm=949`) | `ai2_arc: 800`, `commonsense_qa: 500`, `gsm8k: 200`, `mmlu: 1000` |
| `embedding_logreg` | `93.5%` (`balanced 50%`) | `0.1537` (`0.3292` at median) | `250` (`1000` balanced, `N_norm=945`) | `ai2_arc: 800`, `commonsense_qa: 800`, `gsm8k: 400`, `mmlu: 800` |
| `embedding_mlp` | `98.8%` (`balanced 50%`) | `0.0859` (`0.3295` at median) | `150` (`1000` balanced, `N_norm=947`) | `ai2_arc: 800`, `commonsense_qa: 1000`, `gsm8k: 800`, `mmlu: 1000` |
| `pairwise_preference` | `87.2%` (`balanced 50%`) | `0.2193` (`0.3292` at median) | `500` (`1000` balanced, `N_norm=945`) | `ai2_arc: 800`, `commonsense_qa: 1000`, `gsm8k: 600`, `mmlu: 800` |
| `small_confidence` | `98.2%` (`balanced 50%`) | `0.0705` (`0.3310` at median) | `100` (`1000` balanced, `N_norm=956`) | `ai2_arc: 800`, `commonsense_qa: 1200`, `gsm8k: 800`, `mmlu: 800` |

---

## Target Split Size & Compute Estimate

- **Pooled `80%+` power target:** `N_test = 1,000` (`250` per source). With a balanced `50% / 25% / 25%` train/val/test split, that corresponds to `4,000` total questions (`+2,400` incremental questions beyond the `1,600` already cached in `data/public_eval/raw_outputs.jsonl`).
- **Per-benchmark `80%` power target (every source individually powered at median share):** `N_test = 1,000` per source (`4,000` test items across the 4 sources — note `ai2_arc` `ARC-Challenge` has `~2,590` total public rows across train/val/test, and `commonsense_qa` `validation` has `1,221`, so reaching `1,000` test per source draws cleanly from public `train` + `test` splits with deduplication).
- **Measured per-prompt runtime (`data/public_eval/raw_outputs.jsonl`, local Ollama on Apple M5):**
  - `qwen2.5:0.5b` mean latency: `742.8 ms`
  - `llama3.2:3b` mean latency: `1,393.1 ms`
  - Combined per new prompt (`both tiers`): **`2,135.9 ms` (`2.14 s`)**, **`$0.00` USD API cost** (100% local Ollama on Apple M5 16 GB RAM).
  - Estimated wall-clock time for **`+2,400` new prompts (`4,000` total / `1,000` pooled test)**: `~85 min` sequential (`~45–60 min` at modest concurrency).
  - Estimated wall-clock time for **`+4,800` new prompts (`6,400` total / `1,000` test per source)**: `~170 min` sequential (`~90–120 min` at modest concurrency).
