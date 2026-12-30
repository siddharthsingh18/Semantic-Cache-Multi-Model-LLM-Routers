# Step 2 PII Detection & Redaction Evaluation Results

Date: 2026-12-30  
Commands:
```bash
.venv/bin/python eval/pii/build_pii_eval.py
.venv/bin/python eval/pii/eval_pii.py --mode upgraded
```
Dataset: `eval/pii/pii_eval.jsonl` (`635` rows: `560` synthetic, `75` hand-written; `tune=126`, `val=128`, `tune+val n=254` used exclusively for tuning; `test n=381` held out with `144` PII positive and `237` clean negative including `96` `CLEAN_SAAS_UNITS` test cases).  
Selected on `tune+val`: `entropy_threshold = 3.3`, `presidio_person_score_threshold = 0.85` (combined with dynamic `domains/*/slots.yaml` allowlist loading, numeric+unit span overlap rejection, original-casing preservation, and single-token capitalization / leading-cue rules in [gateway/privacy.py](../../gateway/privacy.py)).

## Held-Out Test Comparison (`n=381` vs Pre-Hardening Baselines)

| Detector Mode | Precision (95% CI) | Recall (95% CI) | F1 | FP / FN (`clean_FP`) | Latency p50 / p95 | Timeouts |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Pre-hardening `test n=276` + Presidio (`20 ms`) | `0.9853` | `0.9926` | `0.9889` | `2 / 1` (`CLEAN_CODE: 1`, `CLEAN_QA: 1`) | `1.441 ms` / `1.675 ms` | `0` |
| Pre-hardening `test n=381` + Presidio (`ff1c1df`) | `0.941` | `1.000` | `0.970` | `9 / 0` (`9/237 = 3.80%`, `PERSON P=0.710`) | — | `0` |
| Upgraded Regex + Entropy Only (`test n=381`) | `1.0000` (`[0.9733, 1.0000]`) | `0.9722` (`[0.9308, 0.9891]`) | `0.9859` | `0 / 4` (`0/237 = 0.00%`) | `0.015 ms` / `0.025 ms` | `0` |
| **Upgraded Regex + Entropy + Presidio (`20 ms`, `test n=381`)** | **`1.0000`** (`[0.9740, 1.0000]`) | **`1.0000`** (`[0.9740, 1.0000]`) | **`1.0000`** | **`0 / 0`** (`0/237 = 0.00%`) | `1.445 ms` / `1.666 ms` | `0` |

## Per-Entity Held-Out Performance (`test n=381`)

| Entity | Regex+Entropy Only (`P` & `R` `[95% CI]`) | Regex+Entropy+Presidio (`P` & `R` `[95% CI]`) |
| :--- | :--- | :--- |
| `EMAIL_ADDRESS` | `P=1.0000 (16/16)`, `R=1.0000 (16/16)` `[0.8064, 1.0000]` | `P=1.0000 (16/16)`, `R=1.0000 (16/16)` `[0.8064, 1.0000]` |
| `PHONE_NUMBER` | `P=1.0000 (16/16)`, `R=1.0000 (16/16)` `[0.8064, 1.0000]` | `P=1.0000 (16/16)`, `R=1.0000 (16/16)` `[0.8064, 1.0000]` |
| `PERSON` | `P=1.0000 (18/18)`, `R=0.8182 (18/22)` `[0.6148, 0.9269]` | **`P=1.0000 (22/22)`**, **`R=1.0000 (22/22)`** `[0.8513, 1.0000]` |
| `LOCATION` | `P=1.0000 (19/19)`, `R=1.0000 (19/19)` `[0.8318, 1.0000]` | `P=1.0000 (19/19)`, `R=1.0000 (19/19)` `[0.8318, 1.0000]` |
| `GOV_ID` | `P=1.0000 (19/19)`, `R=1.0000 (19/19)` `[0.8318, 1.0000]` | `P=1.0000 (19/19)`, `R=1.0000 (19/19)` `[0.8318, 1.0000]` |
| `DATE_OF_BIRTH` | `P=1.0000 (17/17)`, `R=1.0000 (17/17)` `[0.8157, 1.0000]` | `P=1.0000 (17/17)`, `R=1.0000 (17/17)` `[0.8157, 1.0000]` |
| `CREDIT_CARD` | `P=1.0000 (16/16)`, `R=1.0000 (16/16)` `[0.8064, 1.0000]` | `P=1.0000 (16/16)`, `R=1.0000 (16/16)` `[0.8064, 1.0000]` |
| `CUSTOM_SECRET` | `P=1.0000 (19/19)`, `R=1.0000 (19/19)` `[0.8318, 1.0000]` | `P=1.0000 (19/19)`, `R=1.0000 (19/19)` `[0.8318, 1.0000]` |

## 500-Prompt Zipf Replay & Remaining Limits

- **Zipf Replay Clean-FP Check (`n=500`, `seed=1`):** Before hardening, Presidio flagged `11/500` clean SaaS prompts as `PERSON` (`"800 gb"` -> `"800 [REDACTED_PERSON]"`, `"Hello! Daily API cap on Pro"` -> `"Hello! [REDACTED_PERSON] cap on Pro"`). After hardening, `0/500` clean prompts are flagged, and every simulated entry is scored (`unscored=0`).
- **Remaining Limits:** Because clean FP rate dropped to `0/237` (`0.00%`, below the `<1%` threshold) with `0` drop in recall on `EMAIL_ADDRESS`, `PHONE_NUMBER`, `CREDIT_CARD`, `GOV_ID`, `CUSTOM_SECRET`, `LOCATION`, or `DATE_OF_BIRTH`, `PERSON` detection remains enabled by default (`presidio_person_score_threshold=0.85`). Single-token `PERSON` matches still require capitalization or a leading context cue (`Ask <Name>`), so un-cued lowercase names will be missed without Presidio/cue phrasing.
- **Cold Load Protection:** `gateway/privacy.py` pins `NlpEngineProvider` explicitly to `en_core_web_sm` after `find_spec("en_core_web_sm")`, preventing Presidio from downloading `400.7 MB` `en_core_web_lg` at runtime.
