# Step 2 PII Detection & Redaction Evaluation Results

Date: 2026-12-21  
Command:
```bash
.venv/bin/python eval/pii/eval_pii.py --mode upgraded
```
Dataset: `eval/pii/pii_eval.jsonl` (`tune+val n=184` used exclusively for tuning; `test n=276` held out, `135` PII positive, `141` clean negative).  
Selected on `tune+val`: `entropy_threshold = 3.3` (tied with `3.7` on `tune+val` at `F1=1.0`; `config.json` keeps conservative `3.7` default).

## Held-Out Test Comparison (`n=276`)

| Detector Mode | Precision (95% CI) | Recall (95% CI) | F1 | FP / FN | Latency p50 / p95 | Timeouts |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Baseline regex only (`baseline_results.json`) | `1.0000` (`[0.9369, 1.0000]`) | `0.4222` (`[0.3422, 0.5066]`) | `0.5938` | `0 / 78` | `0.004 ms` / `0.007 ms` | `0` |
| Upgraded Regex + Entropy Only (`detector_enabled=False`) | `1.0000` (`[0.9719, 1.0000]`) | `0.9852` (`[0.9476, 0.9959]`) | `0.9925` | `0 / 2` | `0.015 ms` / `0.025 ms` | `0` |
| Upgraded Regex + Entropy + Presidio NER (`20 ms` budget) | `0.9853` (`[0.9480, 0.9960]`) | `0.9926` (`[0.9592, 0.9987]`) | `0.9889` | `2 / 1` | `1.428 ms` / `1.654 ms` | `0` |

## Per-Entity Held-Out Recall (`n=276`)

| Entity | Baseline Recall | Regex + Entropy Only | Regex + Entropy + Presidio |
| :--- | :--- | :--- | :--- |
| `EMAIL_ADDRESS` | `1.0000` (`16/16`) | `1.0000` (`16/16`, `[0.8064, 1.0]`) | `1.0000` (`16/16`, `[0.8064, 1.0]`) |
| `PHONE_NUMBER` | `1.0000` (`16/16`) | `1.0000` (`16/16`, `[0.8064, 1.0]`) | `1.0000` (`16/16`, `[0.8064, 1.0]`) |
| `PERSON` | `0.0000` (`0/17`) | `0.9412` (`16/17`, `[0.7302, 0.9895]`) | `1.0000` (`17/17`, `[0.8157, 1.0]`) |
| `LOCATION` | `0.0000` (`0/17`) | `0.9412` (`16/17`, `[0.7302, 0.9895]`) | `0.9412` (`16/17`, `[0.7302, 0.9895]`) |
| `GOV_ID` | `0.0000` (`0/17`) | `1.0000` (`17/17`, `[0.8157, 1.0]`) | `1.0000` (`17/17`, `[0.8157, 1.0]`) |
| `DATE_OF_BIRTH` | `0.0000` (`0/17`) | `1.0000` (`17/17`, `[0.8157, 1.0]`) | `1.0000` (`17/17`, `[0.8157, 1.0]`) |
| `CREDIT_CARD` | `1.0000` (`16/16`) | `1.0000` (`16/16`, `[0.8064, 1.0]`) | `1.0000` (`16/16`, `[0.8064, 1.0]`) |
| `CUSTOM_SECRET` | `0.4737` (`9/19`) | `1.0000` (`19/19`, `[0.8318, 1.0]`) | `1.0000` (`19/19`, `[0.8318, 1.0]`) |

## Tradeoffs & Remaining Limitations

- **NER vs Regex-Only Tradeoff:** Presidio (`en_core_web_sm`) lifts freeform un-cued `PERSON` detection to `17/17` (`100%`) at `1.428 ms` median / `1.654 ms` p95 (`0` timeouts under the `20 ms` cap), but introduces `2` false positives on `test` (`"What is the boiling point of nitrogen in Kelvin vs Celsius?"` -> `PERSON`, and `"Release v2.18.4-rc3 published on 2026-12-19..."` -> `PERSON`). Presidio ignores `GPE`/`LOC`/`FAC` via `NerModelConfiguration.labels_to_ignore` so country/region modifiers in SaaS queries (e.g., `"in Germany"`) are handled by the cache slot guard rather than flagged as PII, while street addresses continue to be caught by `_ADDRESS_RE`.
- **Remaining False Negative on Test:** House numbers with alphanumeric street-number suffixes (`221B Baker Street, Flat 2, London NW1 6XE`) were missed by both modes (`FN=1` with Presidio, `FN=2` regex-only).
- **Simulated Dataset Zero-FP Check:** Verified `0` false positives across all `load_questions()` prompts and gold answers for both `regex` and `presidio` modes.
- **Cold Load Protection:** `gateway/privacy.py` uses `NlpEngineProvider` pinned explicitly to `en_core_web_sm` after `find_spec("en_core_web_sm")`, preventing Presidio from downloading `400.7 MB` `en_core_web_lg` at runtime.
