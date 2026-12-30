# Baseline Measurements & Finding Verification

Date: 2026-12-30  
Commit: `4674402` (`HEAD -> main` before fixes)

## 1. Baseline Suite & Eval Measurements

| Check | Exact Command | Observed Result |
|---|---|---|
| Backend tests | `.venv/bin/pytest -W error::ResourceWarning -rs -q` | `105 passed, 3 skipped` (`tests/test_redis_integration.py`, `REDIS_URL` unset) |
| Frontend tests | `npm --prefix frontend test` | `35` test files, `110 passed` |
| Lint & format | `.venv/bin/ruff check . && .venv/bin/ruff format --check .` | All checks passed (`77` files formatted) |
| README drift | `.venv/bin/python scripts/update_readme_metrics.py --check` | Verified OK |
| Held-out pairs (`n=207`) | `.venv/bin/python eval/eval_embedders.py` | `all-MiniLM-L6-v2` (`th=0.30`, `stage1+stage2`): `P=1.000`, `R=0.938`, `F1=0.968`, `wrong_hits=0`, `p50=3.162ms`, `p95=3.842ms` |
| New domains (`n=78` each) | `.venv/bin/python eval/pairs/eval_new_domains.py` | `code` (`th=0.45`): `P=0.969` `[0.8426, 0.9945]`, `R=0.795` `[0.6447, 0.8922]`, `F1=0.873`, `wrong_hits=1`; `clinical` (`th=0.45`): `P=1.000` `[0.8620, 1.0000]`, `R=0.615` `[0.4590, 0.7511]`, `F1=0.762`, `wrong_hits=0`; `legal` (`th=0.45`): `P=0.971` `[0.8547, 0.9949]`, `R=0.872` `[0.7329, 0.9440]`, `F1=0.919`, `wrong_hits=1` (policy `0.85`/`0.92` recalls: `code 0.179`, `clinical 0.000`, `legal 0.000`) |
| PII benchmark (`n=276`) | `.venv/bin/python eval/pii/eval_pii.py --mode upgraded` | Regex+Entropy: `P=1.000`, `R=0.985`, `FP=0`, `FN=2`; +Presidio (`20ms`): `P=0.985`, `R=0.993`, `FP=2` (`CLEAN_CODE: 1`, `CLEAN_QA: 1`), `FN=1`, `p50=1.441ms`, `p95=1.675ms` |

## 2. Finding Confirmation (File & Line Evidence)

1. **CONFIRMED — Crash in `eval/run_eval.py` (`TypeError` on `None` in `gw.log`):**
   - `eval/run_eval.py:39,136,152` executes `np.mean([r["correct"] for r in L])`.
   - `gateway/gateway.py:1067-1068` (`_redact_log_record`) builds `copy_rec = dict(rec)` when PII redaction triggers, and `gateway/gateway.py:1098` appends `log_rec` (`copy_rec`) to `self.log`, while `gw.ask()` returns the original `rec`.
   - `gateway/evaluator.py:112` (`SimulatedEvaluator.ask`) calls `self.score(rec)` after `gw.ask()`, leaving the copy inside `gw.log` with `correct=None` and stale `baseline_cost_usd`. `server.py:318` hides this by filtering `if r["correct"] is not None`.
   - Repro on `make_traffic(load_questions(), n=500, seed=1)`: `eval.run_eval._run_async` fails with `TypeError: unsupported operand type(s) for +: 'int' and 'NoneType'` (`11/500` prompts affected).

2. **CONFIRMED — Presidio `PERSON` false positives on clean SaaS prompts:**
   - `gateway/privacy.py:193` sets `presidio_score_threshold: float = 0.45`; `gateway/privacy.py:447-478` (`_run_presidio_sync`) uses a static `_PRESIDIO_ALLOW_LIST` (`lines 126-175`) and skips uppercase acronyms `<= 5` chars (`line 466`), so lowercased units (from `gateway/traffic.py:18`) and TitleCase domain terms fail.
   - Repro on 500 Zipf prompts (`seed=1`): `11/500` (`2.2%`) flagged as `PERSON`, e.g., `'good morning. cheapest plan for 15 users, 800 gb and sso thanks'` -> `'800 [REDACTED_PERSON]'` and `'Hello! Daily API cap on Pro'` -> `'Hello! [REDACTED_PERSON] cap on Pro'`.

3. **CONFIRMED — Code-domain false hit (`d3-0025`, `eval/pairs/code_clinical_legal_pairs.jsonl:25`):**
   - `"Why use == instead of != in SQL filter?"` vs `"Why use != instead of == in SQL filter?"` has cosine similarity `0.9958` (`all-MiniLM-L6-v2`) and `stage1_compatible=True` (`pairs=frozenset()`). `gateway/text.py:42` (`words()`) strips `==`/`!=`, and `gateway/slots.py:913-926` stores `{cmp:eq, cmp:ne}` unordered with no `instead of` relation pattern.

4. **CONFIRMED — Legal-domain false hit (`d3-0283`, `eval/pairs/code_clinical_legal_pairs.jsonl:283`):**
   - `"Indemnification obligations of vendor toward customer"` vs `"Indemnification obligations of customer toward vendor"` has cosine similarity `0.9971` and `stage1_compatible=True` (`pairs=frozenset()`). `gateway/slots.py:29-32,1261-1293` only handles `from ... to ...`, `exchange/swap`, `divide`, and `subtract`, not `of X toward Y`.

5. **CONFIRMED — Low test recall in new domains (`eval/pairs/eval_new_domains.py`, `test n=78` each):**
   - Tuned threshold (`0.45`): `clinical 61.5%` (`[0.4590, 0.7511]`, `0` wrong hits), `code 79.5%` (`[0.6447, 0.8922]`, `1` wrong hit), `legal 87.2%` (`[0.7329, 0.9440]`, `1` wrong hit). Policy thresholds (`0.85`/`0.92`) yield `code 17.9%`, `clinical 0.0%`, `legal 0.0%`.
