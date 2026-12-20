"""Public dataset (GSM8K + MMLU) real-tier labeling, calibration, and router evaluation.

Datasets used:
  - GSM8K (openai/gsm8k, MIT License)
  - MMLU (cais/mmlu, MIT License)
TriviaQA is excluded by default because its dataset card notes mixed/unknown
copyright on the underlying third-party web documents.

Usage:
  python eval/public_router_eval.py [--n-per-source 300] [--small qwen2.5:0.5b] [--large llama3.2:3b]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import random
import re
import sys
import time
from collections import Counter
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import httpx
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from gateway.providers import Completion, OllamaProvider, Provider, token_cost  # noqa: E402
from experimental.router import (  # noqa: E402
    EmbeddingMLPRouter,
    EmbeddingRouter,
    PairwisePreferenceRouter,
    Router,
    bootstrap_diff_ci,
    bootstrap_metric_ci,
    brier_score,
    cross_val_select_calibrator,
    log_loss,
    reliability_bins,
)
from experimental.verifier import HeuristicVerifier, VerificationResult  # noqa: E402

DATASET_LICENSES: dict[str, str] = {
    "gsm8k": "MIT License (openai/gsm8k)",
    "mmlu": "MIT License (cais/mmlu)",
    "commonsense_qa": "MIT License (tau/commonsense_qa)",
    "ai2_arc": "CC-BY-SA-4.0 (allenai/ai2_arc, ARC-Challenge)",
}

DEFAULT_QUESTIONS_PATH = ROOT / "data" / "public_eval" / "questions_600.jsonl"
DEFAULT_QUESTIONS_1600_PATH = ROOT / "data" / "public_eval" / "questions_1600.jsonl"
DEFAULT_CACHE_PATH = ROOT / "data" / "public_eval" / "raw_outputs.jsonl"
DEFAULT_LOGPROBS_PATH = ROOT / "data" / "public_eval" / "small_logprobs.jsonl"
DEFAULT_RESULTS_PATH = ROOT / "eval" / "public_router_results.json"


def _norm_number(raw: str) -> str:
    cleaned = raw.strip().replace(",", "").replace("$", "")
    if cleaned.endswith("."):
        cleaned = cleaned[:-1]
    try:
        val = float(cleaned)
    except ValueError:
        return cleaned.lower()
    if abs(val - round(val)) < 1e-9:
        return str(int(round(val)))
    return f"{val:g}"


def score_gsm8k(response_text: str, gold_answer: str) -> tuple[bool, str | None]:
    """Extract final numeric answer from GSM8K completion and compare against gold."""
    gold_m = re.search(r"####\s*([-+]?\$?\d[\d,]*(?:\.\d+)?)", str(gold_answer))
    gold_norm = _norm_number(gold_m.group(1) if gold_m else str(gold_answer))

    hash_matches = re.findall(r"####\s*([-+]?\$?\d[\d,]*(?:\.\d+)?)", response_text)
    if hash_matches:
        pred = _norm_number(hash_matches[-1])
        return pred == gold_norm, pred

    boxed = re.findall(r"\\boxed\{([^{}]+)\}", response_text)
    if boxed:
        nums = re.findall(r"[-+]?\$?\d[\d,]*(?:\.\d+)?", boxed[-1])
        if nums:
            pred = _norm_number(nums[-1])
            return pred == gold_norm, pred

    all_nums = re.findall(r"[-+]?\$?\d[\d,]*(?:\.\d+)?", response_text)
    if not all_nums:
        return False, None
    pred = _norm_number(all_nums[-1])
    return pred == gold_norm, pred


def score_mcq(response_text: str, gold_letter: str, letters: str = "ABCDE") -> tuple[bool, str | None]:
    """Extract final multiple-choice answer letter (A-D or A-E) and compare against gold."""
    gold = str(gold_letter).strip().upper()
    cls = f"[{letters}]"
    explicit = re.findall(rf"(?i)\b(?:answer|choice|option)\s*(?:is|:)?\s*\(?({cls})\)?\b", response_text)
    if explicit:
        pred = explicit[-1].upper()
        return pred == gold, pred

    lines = [ln.strip() for ln in response_text.splitlines() if ln.strip()]
    for ln in reversed(lines):
        m_full = re.fullmatch(rf"\(?({cls})\)?[.)]?", ln, flags=re.IGNORECASE)
        if m_full:
            pred = m_full.group(1).upper()
            return pred == gold, pred
        m_paren = re.findall(rf"\(({cls})\)", ln, flags=re.IGNORECASE)
        if m_paren:
            pred = m_paren[-1].upper()
            return pred == gold, pred

    lead = re.match(rf"^\s*\(?({cls})\)?[.):\s]", response_text, flags=re.IGNORECASE)
    if lead:
        pred = lead.group(1).upper()
        return pred == gold, pred

    any_letter = re.findall(rf"\b({cls})\b", response_text)
    if not any_letter:
        return False, None
    pred = any_letter[-1].upper()
    return pred == gold, pred


def score_mmlu(response_text: str, gold_letter: str) -> tuple[bool, str | None]:
    """Extract final A/B/C/D answer letter from MMLU completion and compare against gold."""
    return score_mcq(response_text, gold_letter, letters="ABCD")


def score_response(source: str, response_text: str, gold: str) -> tuple[bool, str | None]:
    if source == "gsm8k":
        return score_gsm8k(response_text, gold)
    if source == "mmlu":
        return score_mcq(response_text, gold, letters="ABCD")
    if source in ("commonsense_qa", "ai2_arc"):
        return score_mcq(response_text, gold, letters="ABCDE")
    raise ValueError(f"Unsupported public dataset source: {source}")


def _fetch_hf_strided_rows(
    client: httpx.Client,
    dataset: str,
    config: str,
    split: str,
    n_rows: int,
) -> list[dict[str, Any]]:
    rows_url = "https://datasets-server.huggingface.co/rows"
    r0 = client.get(rows_url, params={"dataset": dataset, "config": config, "split": split, "offset": 0, "length": 1})
    r0.raise_for_status()
    total_rows = int(r0.json()["num_rows_total"])

    n_chunks = max(1, (n_rows + 99) // 100)
    # Sample evenly spaced 100-row chunks across the full split so diverse subjects are included.
    if n_rows <= 100:
        chunk_offsets = [0]
        per_chunk = n_rows
    else:
        n_chunks = min(6, max(3, n_chunks))
        per_chunk = (n_rows + n_chunks - 1) // n_chunks
        span = max(1, (total_rows - 100) // max(1, n_chunks - 1))
        chunk_offsets = [min(total_rows - 100, i * span) for i in range(n_chunks)]

    collected: list[dict[str, Any]] = []
    for off in chunk_offsets:
        r_page = client.get(
            rows_url,
            params={"dataset": dataset, "config": config, "split": split, "offset": off, "length": min(100, per_chunk)},
        )
        r_page.raise_for_status()
        for row_wrap in r_page.json().get("rows", []):
            collected.append(row_wrap["row"])
            if len(collected) >= n_rows:
                return collected
    return collected[:n_rows]


def fetch_or_load_public_questions(
    path: Path = DEFAULT_QUESTIONS_PATH,
    n_per_source: int = 300,
    seed: int = 42,
) -> list[dict[str, Any]]:
    """Load cached public GSM8K + MMLU questions or download strided samples cleanly."""
    if path.exists():
        rows = [json.loads(ln) for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]
        if len(rows) >= n_per_source * 2:
            return rows[: n_per_source * 2]

    path.parent.mkdir(parents=True, exist_ok=True)
    items: list[dict[str, Any]] = []
    rng = random.Random(seed)
    letters = ("A", "B", "C", "D")

    with httpx.Client(timeout=30.0) as client:
        gsm_rows = _fetch_hf_strided_rows(client, "openai/gsm8k", "main", "test", n_per_source)
        mmlu_rows = _fetch_hf_strided_rows(client, "cais/mmlu", "all", "test", n_per_source)

    def _assign_splits(source_items: list[dict[str, Any]]) -> None:
        rng.shuffle(source_items)
        n = len(source_items)
        n_train = n // 2
        n_val = (n - n_train) // 2
        for i, it in enumerate(source_items):
            if i < n_train:
                it["split"] = "train"
            elif i < n_train + n_val:
                it["split"] = "val"
            else:
                it["split"] = "test"

    gsm_items: list[dict[str, Any]] = []
    for i, r in enumerate(gsm_rows):
        gold_m = re.search(r"####\s*([-+]?\$?\d[\d,]*(?:\.\d+)?)", str(r["answer"]))
        gold_val = _norm_number(gold_m.group(1) if gold_m else str(r["answer"]))
        prompt = (
            "Solve this grade-school math problem concisely. "
            f"Put your final numeric answer after ####.\n\nQuestion: {r['question']}"
        )
        gsm_items.append(
            {
                "id": f"gsm8k:{i}",
                "source": "gsm8k",
                "license": DATASET_LICENSES["gsm8k"],
                "subject": "gsm8k",
                "prompt": prompt,
                "raw_question": str(r["question"]),
                "gold": gold_val,
            }
        )
    _assign_splits(gsm_items)

    mmlu_items: list[dict[str, Any]] = []
    for i, r in enumerate(mmlu_rows):
        choices = r["choices"]
        gold_idx = int(r["answer"])
        gold_letter = letters[gold_idx]
        prompt = (
            "Answer this multiple-choice question briefly. End your response with 'Answer: X' "
            "where X is A, B, C, or D.\n\n"
            f"Question: {r['question']}\n"
            f"A. {choices[0]}\nB. {choices[1]}\nC. {choices[2]}\nD. {choices[3]}"
        )
        mmlu_items.append(
            {
                "id": f"mmlu:{i}",
                "source": "mmlu",
                "license": DATASET_LICENSES["mmlu"],
                "subject": str(r.get("subject", "mmlu")),
                "prompt": prompt,
                "raw_question": f"{r['question']} (A) {choices[0]} (B) {choices[1]} (C) {choices[2]} (D) {choices[3]}",
                "gold": gold_letter,
            }
        )
    _assign_splits(mmlu_items)

    items = gsm_items + mmlu_items
    rng.shuffle(items)
    with path.open("w", encoding="utf-8") as f:
        for it in items:
            f.write(json.dumps(it) + "\n")
    return items


class CachedLabeler:
    """Runs small + large real tiers on public items with append-only JSONL caching."""

    def __init__(
        self,
        providers: dict[str, Provider],
        cache_path: Path = DEFAULT_CACHE_PATH,
        model_names: dict[str, str] | None = None,
        params: dict[str, Any] | None = None,
    ) -> None:
        self.providers = providers
        self.cache_path = cache_path
        self.model_names = model_names or {t: str(getattr(p, "model", t)) for t, p in providers.items()}
        self.params = params or {"temperature": 0, "max_tokens": 512}
        self._cache: dict[tuple[str, str, str], dict[str, Any]] = {}
        self._load_existing()

    def _load_existing(self) -> None:
        if not self.cache_path.exists():
            return
        for ln in self.cache_path.read_text(encoding="utf-8").splitlines():
            if not ln.strip():
                continue
            row = json.loads(ln)
            self._cache[(row["id"], row["tier"], row["model"])] = row

    async def _run_tier(self, item: dict[str, Any], tier: str) -> dict[str, Any]:
        model_name = self.model_names[tier]
        key = (item["id"], tier, model_name)
        cached = self._cache.get(key)
        if cached is not None:
            return cached

        comp: Completion = await self.providers[tier].complete(
            [{"role": "user", "content": item["prompt"]}],
            params=self.params,
        )
        ok, pred = score_response(item["source"], comp.text, item["gold"])
        rec = {
            "id": item["id"],
            "source": item["source"],
            "tier": tier,
            "model": model_name,
            "gold": item["gold"],
            "raw_text": comp.text,
            "parsed_pred": pred,
            "correct": ok,
            "input_tokens": comp.input_tokens,
            "output_tokens": comp.output_tokens,
            "latency_ms": round(comp.latency_ms, 2),
        }
        self.cache_path.parent.mkdir(parents=True, exist_ok=True)
        with self.cache_path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec) + "\n")
        self._cache[key] = rec
        return rec

    async def label_all(
        self,
        items: list[dict[str, Any]],
        progress_every: int = 50,
    ) -> list[dict[str, Any]]:
        t0 = time.perf_counter()
        labeled: list[dict[str, Any]] = []
        new_calls = 0
        for idx, item in enumerate(items, 1):
            had_small = (item["id"], "small", self.model_names["small"]) in self._cache
            had_large = (item["id"], "large", self.model_names["large"]) in self._cache
            sm = await self._run_tier(item, "small")
            lg = await self._run_tier(item, "large")
            new_calls += int(not had_small) + int(not had_large)
            # Target: 1 iff large fixes a question that small missed
            y_hard = int((not sm["correct"]) and bool(lg["correct"]))
            labeled.append(
                {
                    **item,
                    "small": sm,
                    "large": lg,
                    "y_hard": y_hard,
                }
            )
            if progress_every and (idx % progress_every == 0 or idx == len(items)):
                elapsed = time.perf_counter() - t0
                print(
                    f"[labeler] {idx}/{len(items)} items ({new_calls} new calls, {elapsed:.1f}s elapsed)",
                    flush=True,
                )
        return labeled


def _eval_choice_vectors(
    rows: list[dict[str, Any]],
    choose_large: Sequence[bool],
    small_cfg: dict[str, Any],
    large_cfg: dict[str, Any],
) -> tuple[np.ndarray, np.ndarray]:
    accs = np.zeros(len(rows), dtype=float)
    costs = np.zeros(len(rows), dtype=float)
    for i, (row, use_lg) in enumerate(zip(rows, choose_large)):
        if use_lg:
            accs[i] = float(bool(row["large"]["correct"]))
            costs[i] = token_cost(large_cfg, row["large"]["input_tokens"], row["large"]["output_tokens"])
        else:
            accs[i] = float(bool(row["small"]["correct"]))
            costs[i] = token_cost(small_cfg, row["small"]["input_tokens"], row["small"]["output_tokens"])
    return accs, costs


def _eval_choice(
    rows: list[dict[str, Any]],
    choose_large: Sequence[bool],
    small_cfg: dict[str, Any],
    large_cfg: dict[str, Any],
) -> dict[str, float]:
    n = len(rows)
    if not n:
        return {"accuracy": 0.0, "cost_per_1k": 0.0, "large_share": 0.0}
    accs, costs = _eval_choice_vectors(rows, choose_large, small_cfg, large_cfg)
    n_large = sum(1 for u in choose_large if u)
    return {
        "accuracy": float(np.mean(accs)),
        "cost_per_1k": float(np.mean(costs) * 1000.0),
        "large_share": n_large / n,
    }


def _tune_threshold_on_val(
    val_rows: list[dict[str, Any]],
    val_probs: np.ndarray,
    small_cfg: dict[str, Any],
    large_cfg: dict[str, Any],
    lambda_cost: float = 60.0,
) -> tuple[float, dict[str, Any]]:
    """Select threshold on validation split maximizing utility = accuracy - lambda_cost * cost_usd."""
    best_th = 0.5
    best_key = (-1e9, -1.0)
    best_metrics: dict[str, Any] = {}

    q_pts = [round(float(x), 4) for x in np.quantile(val_probs, np.linspace(0.05, 0.95, 19))]
    candidates = sorted(set([round(s / 100.0, 2) for s in range(5, 96, 5)] + q_pts))
    for th in candidates:
        choices = [bool(p >= th) for p in val_probs]
        m = _eval_choice(val_rows, choices, small_cfg, large_cfg)
        mean_cost_usd = m["cost_per_1k"] / 1000.0
        utility = m["accuracy"] - float(lambda_cost) * mean_cost_usd
        key = (round(utility, 6), round(m["accuracy"], 6))
        if key > best_key:
            best_key = key
            best_th = th
            best_metrics = {**m, "utility": round(float(utility), 6), "lambda_cost": float(lambda_cost)}
    return best_th, best_metrics


def compare_models_on_records(
    rows: list[dict[str, Any]],
    small_cfg: dict[str, Any],
    large_cfg: dict[str, Any],
    probs_by_id: dict[str, dict[str, float]],
    thresholds: dict[str, float],
    seed: int = 42,
    n_boot: int = 2000,
) -> dict[str, dict[str, Any]]:
    """Compute test metrics + 95% bootstrap CIs for baselines, routers, and matched random."""
    sm_choices = [False] * len(rows)
    lg_choices = [True] * len(rows)
    or_choices = [(not r["small"]["correct"]) and bool(r["large"]["correct"]) for r in rows]

    def _with_ci(choices: Sequence[bool], base: dict[str, Any]) -> dict[str, Any]:
        accs, costs = _eval_choice_vectors(rows, choices, small_cfg, large_cfg)
        acc_ci = bootstrap_metric_ci(accs, n_boot=n_boot, seed=seed)
        cost_ci = bootstrap_metric_ci(costs * 1000.0, n_boot=n_boot, seed=seed)
        return {
            **base,
            "accuracy_ci95": [round(acc_ci["ci_low"], 4), round(acc_ci["ci_high"], 4)],
            "cost_per_1k_ci95": [round(cost_ci["ci_low"], 4), round(cost_ci["ci_high"], 4)],
        }

    out: dict[str, dict[str, Any]] = {
        "always_small": _with_ci(sm_choices, _eval_choice(rows, sm_choices, small_cfg, large_cfg)),
        "always_large": _with_ci(lg_choices, _eval_choice(rows, lg_choices, small_cfg, large_cfg)),
        "oracle": _with_ci(or_choices, _eval_choice(rows, or_choices, small_cfg, large_cfg)),
    }
    y_true = np.array([float(r["y_hard"]) for r in rows], dtype=float)
    for name, id_to_prob in probs_by_id.items():
        th = thresholds[name]
        p_arr = np.array([id_to_prob[r["id"]] for r in rows], dtype=float)
        choices = [bool(p >= th) for p in p_arr]
        accs_r, _ = _eval_choice_vectors(rows, choices, small_cfg, large_cfg)
        m = _with_ci(choices, _eval_choice(rows, choices, small_cfg, large_cfg))
        m["threshold"] = th
        m["brier_score"] = brier_score(p_arr, y_true)
        m["log_loss"] = log_loss(p_arr, y_true)

        # Random baseline matched to the exact same large share (averaged over 500 draws + per-item expectation)
        target_share = m["large_share"]
        rng = random.Random(seed)
        k_large = int(round(target_share * len(rows)))
        rand_accs: list[float] = []
        rand_costs: list[float] = []
        rand_item_acc = np.zeros(len(rows), dtype=float)
        indices = list(range(len(rows)))
        for _ in range(500):
            chosen = set(rng.sample(indices, k_large)) if k_large > 0 else set()
            mask = [i in chosen for i in indices]
            rm = _eval_choice(rows, mask, small_cfg, large_cfg)
            rand_accs.append(rm["accuracy"])
            rand_costs.append(rm["cost_per_1k"])
            ia, _ = _eval_choice_vectors(rows, mask, small_cfg, large_cfg)
            rand_item_acc += ia
        rand_item_acc /= 500.0
        diff_ci = bootstrap_diff_ci(accs_r, rand_item_acc, n_boot=n_boot, seed=seed)
        m["vs_random_diff_ci95"] = {
            "mean_diff": round(float(diff_ci["mean_diff"]), 4),
            "ci_low": round(float(diff_ci["ci_low"]), 4),
            "ci_high": round(float(diff_ci["ci_high"]), 4),
            "beats_random_with_ci": bool(diff_ci["beats_baseline_ci"]),
        }
        out[name] = m
        rand_ci = bootstrap_metric_ci(rand_item_acc, n_boot=n_boot, seed=seed)
        out[f"random_at_{name}_share"] = {
            "accuracy": float(np.mean(rand_accs)),
            "accuracy_ci95": [round(rand_ci["ci_low"], 4), round(rand_ci["ci_high"], 4)],
            "cost_per_1k": float(np.mean(rand_costs)),
            "large_share": k_large / len(rows) if rows else 0.0,
        }
    return out


def _eval_cascade_band(
    rows: list[dict[str, Any]],
    probs_by_id: dict[str, float],
    band_low: float,
    band_high: float,
    small_cfg: dict[str, Any],
    large_cfg: dict[str, Any],
    verifier_map: dict[str, VerificationResult],
) -> dict[str, float]:
    costs: list[float] = []
    lats: list[float] = []
    corrects: list[float] = []
    n_large = 0
    n_verified = 0
    for row in rows:
        p = float(probs_by_id[row["id"]])
        sm = row["small"]
        lg = row["large"]
        c_sm = token_cost(small_cfg, sm["input_tokens"], sm["output_tokens"])
        c_lg = token_cost(large_cfg, lg["input_tokens"], lg["output_tokens"])
        if p < band_low:
            costs.append(c_sm)
            lats.append(float(sm.get("latency_ms", 0.0)))
            corrects.append(float(bool(sm["correct"])))
        elif p > band_high:
            n_large += 1
            costs.append(c_lg)
            lats.append(float(lg.get("latency_ms", 0.0)))
            corrects.append(float(bool(lg["correct"])))
        else:
            n_verified += 1
            vr = verifier_map[row["id"]]
            if vr.confident:
                costs.append(c_sm + vr.cost_usd)
                lats.append(float(sm.get("latency_ms", 0.0)) + vr.latency_ms)
                corrects.append(float(bool(sm["correct"])))
            else:
                n_large += 1
                costs.append(c_sm + vr.cost_usd + c_lg)
                lats.append(float(sm.get("latency_ms", 0.0)) + vr.latency_ms + float(lg.get("latency_ms", 0.0)))
                corrects.append(float(bool(lg["correct"])))
    lat_arr = np.asarray(lats, dtype=float) if lats else np.array([0.0])
    n = max(1, len(rows))
    return {
        "accuracy": float(np.mean(corrects)) if corrects else 0.0,
        "cost_per_1k": float(np.sum(costs) / n * 1000.0),
        "p50_ms": float(np.percentile(lat_arr, 50)),
        "p95_ms": float(np.percentile(lat_arr, 95)),
        "large_share": n_large / n,
        "verify_rate": n_verified / n,
    }


def _eval_single_shot_stats(
    rows: list[dict[str, Any]],
    probs_by_id: dict[str, float],
    threshold: float,
    small_cfg: dict[str, Any],
    large_cfg: dict[str, Any],
) -> dict[str, float]:
    costs: list[float] = []
    lats: list[float] = []
    corrects: list[float] = []
    n_large = 0
    for row in rows:
        use_lg = float(probs_by_id[row["id"]]) >= threshold
        if use_lg:
            n_large += 1
            lg = row["large"]
            costs.append(token_cost(large_cfg, lg["input_tokens"], lg["output_tokens"]))
            lats.append(float(lg.get("latency_ms", 0.0)))
            corrects.append(float(bool(lg["correct"])))
        else:
            sm = row["small"]
            costs.append(token_cost(small_cfg, sm["input_tokens"], sm["output_tokens"]))
            lats.append(float(sm.get("latency_ms", 0.0)))
            corrects.append(float(bool(sm["correct"])))
    lat_arr = np.asarray(lats, dtype=float) if lats else np.array([0.0])
    n = max(1, len(rows))
    return {
        "accuracy": float(np.mean(corrects)) if corrects else 0.0,
        "cost_per_1k": float(np.sum(costs) / n * 1000.0),
        "p50_ms": float(np.percentile(lat_arr, 50)),
        "p95_ms": float(np.percentile(lat_arr, 95)),
        "large_share": n_large / n,
        "verify_rate": 0.0,
    }


def _heuristic_verify_rows(rows: list[dict[str, Any]]) -> dict[str, VerificationResult]:
    hv = HeuristicVerifier()
    out: dict[str, VerificationResult] = {}
    for row in rows:
        sm = row["small"]
        comp = Completion(
            text=str(sm.get("raw_text") or ""),
            input_tokens=int(sm.get("input_tokens", 0)),
            output_tokens=int(sm.get("output_tokens", 0)),
            latency_ms=float(sm.get("latency_ms", 0.0)),
            finish_reason="length" if int(sm.get("output_tokens", 0)) >= 512 else "stop",
            model="small",
        )
        out[row["id"]] = hv.verify_sync([{"role": "user", "content": row["prompt"]}], comp, "small")
    return out


def tune_and_compare_cascade(
    val_rows: list[dict[str, Any]],
    test_rows: list[dict[str, Any]],
    val_probs: dict[str, float],
    test_probs: dict[str, float],
    small_cfg: dict[str, Any],
    large_cfg: dict[str, Any],
    single_shot_th: float = 0.5,
    verifier_map_val: dict[str, VerificationResult] | None = None,
    verifier_map_test: dict[str, VerificationResult] | None = None,
) -> dict[str, Any]:
    """Tune cascade borderline band [band_low, band_high] on validation and compare vs single-shot on test."""
    v_val = verifier_map_val if verifier_map_val is not None else _heuristic_verify_rows(val_rows)
    v_test = verifier_map_test if verifier_map_test is not None else _heuristic_verify_rows(test_rows)

    ss_val = _eval_single_shot_stats(val_rows, val_probs, single_shot_th, small_cfg, large_cfg)
    max_val_cost = max(1e-9, _eval_single_shot_stats(val_rows, val_probs, 0.0, small_cfg, large_cfg)["cost_per_1k"])
    max_val_p95 = max(1.0, ss_val["p95_ms"])

    best_band = (max(0.0, single_shot_th - 0.05), min(1.0, single_shot_th + 0.05))
    best_util = (-1e9, -1e9)
    vp_arr = np.asarray([val_probs[r["id"]] for r in val_rows], dtype=float)
    q_vals = [round(float(x), 4) for x in np.quantile(vp_arr, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9])]
    grid = sorted(set([round(x / 100.0, 2) for x in range(5, 96, 5)] + q_vals))
    for lo in grid:
        for hi in grid:
            if not (lo <= single_shot_th <= hi and hi > lo):
                continue
            m = _eval_cascade_band(val_rows, val_probs, lo, hi, small_cfg, large_cfg, v_val)
            util = m["accuracy"] - 0.15 * (m["cost_per_1k"] / max_val_cost) - 0.01 * (m["p95_ms"] / max_val_p95)
            key = (round(util, 6), round(m["accuracy"], 6))
            if key > best_util:
                best_util = key
                best_band = (lo, hi)

    ss_test = _eval_single_shot_stats(test_rows, test_probs, single_shot_th, small_cfg, large_cfg)
    cas_test = _eval_cascade_band(test_rows, test_probs, best_band[0], best_band[1], small_cfg, large_cfg, v_test)
    # Keep cascade off unless it improves accuracy at <= cost or delivers strictly better accuracy-cost trade-off
    cascade_wins = (
        cas_test["accuracy"] > ss_test["accuracy"] + 1e-6 and cas_test["cost_per_1k"] <= ss_test["cost_per_1k"] * 1.15
    ) or (
        cas_test["accuracy"] >= ss_test["accuracy"] - 1e-6 and cas_test["cost_per_1k"] < ss_test["cost_per_1k"] - 1e-6
    )
    return {
        "tuned_band": {"band_low": best_band[0], "band_high": best_band[1]},
        "single_shot": ss_test,
        "cascade": cas_test,
        "cascade_wins": bool(cascade_wins),
        "default_cascade_enabled": False,
    }


def _plot_calibration_and_cost(
    test_rows: list[dict[str, Any]],
    cal_curves: dict[str, tuple[np.ndarray, float]],
    summary: dict[str, dict[str, Any]],
    sweeps: dict[str, list[dict[str, float]]],
) -> None:
    y_test = np.array([float(r["y_hard"]) for r in test_rows], dtype=float)

    # 1. Reliability / calibration figure
    fig, ax = plt.subplots(1, 2, figsize=(12.5, 4.8))
    ax[0].plot([0, 1], [0, 1], "k--", lw=1.2, label="Perfect calibration")
    colors = {
        "current_logreg (raw)": "#94a3b8",
        "current_logreg (Platt)": "#2563eb",
        "embedding_logreg (raw)": "#f59e0b",
        "embedding_logreg (Platt)": "#16a34a",
        "embedding_logreg (Isotonic)": "#dc2626",
    }
    for label, (probs, brier) in cal_curves.items():
        bins = reliability_bins(probs, y_test, n_bins=8)
        if not bins:
            continue
        xs = [b["mean_pred"] for b in bins]
        ys = [b["frac_pos"] for b in bins]
        ax[0].plot(xs, ys, marker="o", lw=2, color=colors.get(label), label=f"{label} (Brier={brier:.3f})")
    ax[0].set_xlim(0, 1)
    ax[0].set_ylim(0, 1)
    ax[0].set_xlabel("Predicted P(large helps)")
    ax[0].set_ylabel("Empirical fraction (large fixes small miss)")
    ax[0].set_title("Reliability Curve on Public Test Split")
    ax[0].legend(fontsize=8.5)
    ax[0].grid(alpha=0.3)

    for label, (probs, _) in cal_curves.items():
        if "Platt" in label or "raw" in label:
            ax[1].hist(probs, bins=10, range=(0, 1), histtype="step", lw=1.8, color=colors.get(label), label=label)
    ax[1].set_xlabel("Predicted probability")
    ax[1].set_ylabel("Test query count")
    ax[1].set_title("Predicted Probability Distribution (Test)")
    ax[1].legend(fontsize=8.5)
    ax[1].grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(ROOT / "screenshots" / "router_calibration.png", dpi=140)
    plt.close(fig)

    # 2. Cost vs Accuracy frontier figure
    fig2, ax2 = plt.subplots(figsize=(8.2, 5.2))
    sm = summary["always_small"]
    lg = summary["always_large"]

    # Random baseline line between always_small and always_large
    ax2.plot(
        [sm["cost_per_1k"], lg["cost_per_1k"]],
        [sm["accuracy"] * 100, lg["accuracy"] * 100],
        "--",
        color="#64748b",
        lw=1.5,
        label="Random routing (expected)",
    )
    for name, pts in sweeps.items():
        ax2.plot(
            [p["cost_per_1k"] for p in pts],
            [p["accuracy"] * 100 for p in pts],
            "-",
            alpha=0.55,
            lw=1.8,
            label=f"{name} threshold sweep",
        )

    markers = [
        ("always_small", "Always small (qwen2.5:0.5b)", "#0284c7", "s"),
        ("always_large", "Always large (llama3.2:3b)", "#dc2626", "D"),
        ("current_logreg", "Current logreg (val-tuned)", "#2563eb", "o"),
        ("embedding_logreg", "Embedding + logreg (val-tuned)", "#16a34a", "^"),
        ("embedding_mlp", "Embedding + MLP (val-tuned)", "#d97706", "P"),
        ("pairwise_preference", "Pairwise preference (val-tuned)", "#9333ea", "X"),
        ("small_confidence", "Small answer confidence", "#0d9488", "v"),
        ("oracle", "Oracle (upper bound)", "#7c3aed", "*"),
    ]
    for key, label, col, mk in markers:
        if key in summary:
            m = summary[key]
            ax2.scatter(
                m["cost_per_1k"],
                m["accuracy"] * 100,
                s=110 if mk == "*" else 80,
                color=col,
                marker=mk,
                zorder=5,
                label=label,
            )
    ax2.set_xlabel("Model cost per 1,000 requests (USD)")
    ax2.set_ylabel("Accuracy on held-out public test (%)")
    ax2.set_title("Cost vs Accuracy on Held-Out Public Test Split")
    ax2.legend(fontsize=8.0, loc="lower right")
    ax2.grid(alpha=0.3)
    fig2.tight_layout()
    fig2.savefig(ROOT / "screenshots" / "public_router_comparison.png", dpi=140)
    plt.close(fig2)


def _load_cached_logprobs(lp_path: Path = DEFAULT_LOGPROBS_PATH) -> dict[str, float]:
    out: dict[str, float] = {}
    if not lp_path.exists():
        return out
    for ln in lp_path.read_text(encoding="utf-8").splitlines():
        if not ln.strip():
            continue
        row = json.loads(ln)
        if row.get("mean_logprob") is not None:
            out[str(row["id"])] = float(row["mean_logprob"])
    return out


async def run_pipeline(
    n_per_source: int = 400,
    small_model: str = "qwen2.5:0.5b",
    large_model: str = "llama3.2:3b",
    base_url: str = "http://localhost:11434",
) -> dict[str, Any]:
    import math

    from gateway.text import SentenceTransformerEmbedder

    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    small_cfg = cfg["models"]["small"]
    large_cfg = cfg["models"]["large"]
    lambda_cost = float(cfg.get("router", {}).get("lambda_cost", 60.0))

    if DEFAULT_QUESTIONS_1600_PATH.exists() and n_per_source >= 400:
        items = [
            json.loads(ln) for ln in DEFAULT_QUESTIONS_1600_PATH.read_text(encoding="utf-8").splitlines() if ln.strip()
        ]
    else:
        items = fetch_or_load_public_questions(n_per_source=n_per_source)
    print(f"Loaded {len(items)} public questions across {sorted({it['source'] for it in items})}")
    print("Split counts:", dict(sorted(Counter((it["source"], it["split"]) for it in items).items())))

    providers: dict[str, Provider] = {
        "small": OllamaProvider(model=small_model, base_url=base_url, timeout=120.0),
        "large": OllamaProvider(model=large_model, base_url=base_url, timeout=120.0),
    }
    labeler = CachedLabeler(providers=providers, model_names={"small": small_model, "large": large_model})
    labeled = await labeler.label_all(items)
    lp_map = _load_cached_logprobs()
    for row in labeled:
        if row["small"].get("mean_logprob") is None and row["id"] in lp_map:
            row["small"]["mean_logprob"] = lp_map[row["id"]]

    train_rows = [r for r in labeled if r["split"] == "train"]
    val_rows = [r for r in labeled if r["split"] == "val"]
    test_rows = [r for r in labeled if r["split"] == "test"]

    tr_x = [r["raw_question"] for r in train_rows]
    tr_y = np.array([r["y_hard"] for r in train_rows], dtype=float)
    tr_sm = np.array([float(bool(r["small"]["correct"])) for r in train_rows], dtype=float)
    tr_lg = np.array([float(bool(r["large"]["correct"])) for r in train_rows], dtype=float)

    va_x = [r["raw_question"] for r in val_rows]
    va_y = np.array([r["y_hard"] for r in val_rows], dtype=float)
    te_x = [r["raw_question"] for r in test_rows]
    te_y = np.array([r["y_hard"] for r in test_rows], dtype=float)

    # 1. General hashed n-gram logistic regression router (no SaaS keywords)
    cur_router = Router(use_length=False, lambda_cost=lambda_cost)
    cur_router.fit(tr_x, tr_y, epochs=400, lr=0.6, l2=1e-3)
    cur_val_raw = np.array([cur_router.raw_p_hard(t) for t in va_x])
    cur_test_raw = np.array([cur_router.raw_p_hard(t) for t in te_x])

    # 2. Frozen sentence-embedding models (all-MiniLM-L6-v2)
    embedder = SentenceTransformerEmbedder("all-MiniLM-L6-v2")
    X_tr = np.vstack([embedder.embed(t) for t in tr_x])
    X_va = np.vstack([embedder.embed(t) for t in va_x])
    X_te = np.vstack([embedder.embed(t) for t in te_x])

    emb_router = EmbeddingRouter(embedder=embedder)
    emb_router.fit(tr_x, tr_y, epochs=500, lr=1.0, l2=1e-3, X_precomputed=X_tr)
    emb_val_raw = np.array([emb_router.raw_p_hard(t, vec=X_va[i]) for i, t in enumerate(va_x)])
    emb_test_raw = np.array([emb_router.raw_p_hard(t, vec=X_te[i]) for i, t in enumerate(te_x)])

    mlp_router = EmbeddingMLPRouter(embedder=embedder, hidden_dim=48, seed=42)
    mlp_router.fit(tr_x, tr_y, epochs=350, lr=0.04, l2=5e-3, X_precomputed=X_tr)
    mlp_val_raw = np.array([mlp_router.raw_p_hard(t, vec=X_va[i]) for i, t in enumerate(va_x)])
    mlp_test_raw = np.array([mlp_router.raw_p_hard(t, vec=X_te[i]) for i, t in enumerate(te_x)])

    pair_router = PairwisePreferenceRouter(embedder=embedder)
    pair_router.fit(tr_x, tr_sm, tr_lg, epochs=500, lr=0.8, l2=1e-3, pairwise_weight=1.0, X_precomputed=X_tr)
    pair_val_raw = np.array([pair_router.raw_p_hard(t, vec=X_va[i]) for i, t in enumerate(va_x)])
    pair_test_raw = np.array([pair_router.raw_p_hard(t, vec=X_te[i]) for i, t in enumerate(te_x)])

    raw_models: dict[str, tuple[np.ndarray, np.ndarray]] = {
        "current_logreg": (cur_val_raw, cur_test_raw),
        "embedding_logreg": (emb_val_raw, emb_test_raw),
        "embedding_mlp": (mlp_val_raw, mlp_test_raw),
        "pairwise_preference": (pair_val_raw, pair_test_raw),
    }

    # Optional native confidence baseline from small model logprobs
    has_lp_val = all(r["small"].get("mean_logprob") is not None for r in val_rows)
    has_lp_test = all(r["small"].get("mean_logprob") is not None for r in test_rows)
    if has_lp_val and has_lp_test:
        conf_val = np.array([1.0 - math.exp(min(0.0, float(r["small"]["mean_logprob"]))) for r in val_rows])
        conf_test = np.array([1.0 - math.exp(min(0.0, float(r["small"]["mean_logprob"]))) for r in test_rows])
        raw_models["small_confidence"] = (conf_val, conf_test)

    cal_metrics: dict[str, Any] = {}
    val_cal_probs: dict[str, np.ndarray] = {}
    test_cal_probs: dict[str, np.ndarray] = {}
    thresholds: dict[str, float] = {}
    cal_curves: dict[str, tuple[np.ndarray, float]] = {}

    for mname, (v_raw, t_raw) in raw_models.items():
        chosen_cal, cal_obj, cv_rep = cross_val_select_calibrator(v_raw, va_y, n_splits=5, seed=42)
        v_cal = cal_obj.predict(v_raw) if cal_obj is not None else v_raw
        t_cal = cal_obj.predict(t_raw) if cal_obj is not None else t_raw
        val_cal_probs[mname] = v_cal
        test_cal_probs[mname] = t_cal

        th, val_util = _tune_threshold_on_val(val_rows, v_cal, small_cfg, large_cfg, lambda_cost=lambda_cost)
        thresholds[mname] = th
        cal_metrics[mname] = {
            **cv_rep,
            "val_utility_at_threshold": val_util,
            "test_brier_raw": round(brier_score(t_raw, te_y), 6),
            "test_brier_calibrated": round(brier_score(t_cal, te_y), 6),
            "test_logloss_raw": round(log_loss(t_raw, te_y), 6),
            "test_logloss_calibrated": round(log_loss(t_cal, te_y), 6),
        }
        if mname == "current_logreg":
            cur_router.calibrator = cal_obj
            cur_router.threshold = th
        if mname in ("current_logreg", "embedding_logreg", "pairwise_preference"):
            cal_curves[f"{mname} (raw)"] = (t_raw, cal_metrics[mname]["test_brier_raw"])
            cal_curves[f"{mname} ({chosen_cal})"] = (t_cal, cal_metrics[mname]["test_brier_calibrated"])

    probs_by_id = {
        mname: {r["id"]: float(p_arr[i]) for i, r in enumerate(test_rows)} for mname, p_arr in test_cal_probs.items()
    }
    test_summary = compare_models_on_records(test_rows, small_cfg, large_cfg, probs_by_id, thresholds)

    default_05 = {
        f"{mname}_th0.5": _eval_choice(test_rows, [bool(p >= 0.5) for p in p_arr], small_cfg, large_cfg)
        for mname, p_arr in test_cal_probs.items()
    }

    per_source: dict[str, Any] = {}
    for src in sorted({r["source"] for r in test_rows}):
        sub_rows = [r for r in test_rows if r["source"] == src]
        per_source[src] = compare_models_on_records(sub_rows, small_cfg, large_cfg, probs_by_id, thresholds)

    cascade_cmp = {
        mname: tune_and_compare_cascade(
            val_rows,
            test_rows,
            {r["id"]: float(val_cal_probs[mname][i]) for i, r in enumerate(val_rows)},
            probs_by_id[mname],
            small_cfg,
            large_cfg,
            single_shot_th=thresholds[mname],
        )
        for mname in raw_models
    }

    sweeps = {}
    for mname in ("current_logreg", "embedding_logreg", "pairwise_preference"):
        p_arr = test_cal_probs[mname]
        vp_arr = val_cal_probs[mname]
        pts = sorted(
            set(
                [round(s / 100.0, 2) for s in range(5, 96, 5)]
                + [round(float(x), 4) for x in np.quantile(vp_arr, np.linspace(0.05, 0.95, 19))]
            )
        )
        sweeps[mname] = [
            {
                "threshold": th,
                **_eval_choice(test_rows, [bool(p >= th) for p in p_arr], small_cfg, large_cfg),
            }
            for th in pts
        ]

    _plot_calibration_and_cost(test_rows, cal_curves, test_summary, sweeps)

    router_names = [k for k in raw_models if k != "small_confidence"]
    any_beats_random_ci = any(
        bool(test_summary[k].get("vs_random_diff_ci95", {}).get("beats_random_with_ci")) for k in router_names
    )

    # Save standalone public logistic router artifact with persisted threshold + lambda_cost
    cur_router.save(ROOT / "models" / "public_router.json")

    output = {
        "licenses": DATASET_LICENSES,
        "models": {"small": small_model, "large": large_model},
        "lambda_cost": lambda_cost,
        "splits": {"train": len(train_rows), "val": len(val_rows), "test": len(test_rows)},
        "positive_rate_y_hard": {
            "train": float(np.mean(tr_y)),
            "val": float(np.mean(va_y)),
            "test": float(np.mean(te_y)),
        },
        "calibration_cv": cal_metrics,
        "test_summary": test_summary,
        "any_router_beats_random_with_ci": any_beats_random_ci,
        "test_at_threshold_0_5": default_05,
        "per_source_test": per_source,
        "cascade_comparison": cascade_cmp,
        "threshold_sweeps": sweeps,
    }
    DEFAULT_RESULTS_PATH.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")

    print(f"\n=== Public Test Split Results (n={len(test_rows)}, lambda={lambda_cost}) ===")
    for k, m in test_summary.items():
        ci = m.get("accuracy_ci95", [0.0, 0.0])
        diff = m.get("vs_random_diff_ci95")
        diff_str = (
            f"  diff_vs_rand={diff['mean_diff']:+.3f} [{diff['ci_low']:+.3f},{diff['ci_high']:+.3f}] "
            f"win={diff['beats_random_with_ci']}"
            if diff
            else ""
        )
        print(
            f"  {k:32s} acc={m['accuracy'] * 100:5.1f}% [{ci[0] * 100:4.1f},{ci[1] * 100:4.1f}] "
            f"cost=${m['cost_per_1k']:.3f}/1k large={m['large_share'] * 100:5.1f}%{diff_str}"
        )
    print(f"\nAny trained router beats random@share with 95% CI: {any_beats_random_ci}")
    return output


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--n-per-source", type=int, default=400)
    parser.add_argument("--small", default="qwen2.5:0.5b")
    parser.add_argument("--large", default="llama3.2:3b")
    parser.add_argument("--base-url", default="http://localhost:11434")
    args = parser.parse_args()
    asyncio.run(run_pipeline(args.n_per_source, args.small, args.large, args.base_url))


if __name__ == "__main__":
    main()
