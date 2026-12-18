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
from gateway.router import (  # noqa: E402
    EmbeddingRouter,
    IsotonicCalibrator,
    PlattCalibrator,
    Router,
    brier_score,
    reliability_bins,
)
from gateway.verifier import HeuristicVerifier, VerificationResult  # noqa: E402

DATASET_LICENSES: dict[str, str] = {
    "gsm8k": "MIT License (openai/gsm8k)",
    "mmlu": "MIT License (cais/mmlu)",
}

DEFAULT_QUESTIONS_PATH = ROOT / "data" / "public_eval" / "questions_600.jsonl"
DEFAULT_CACHE_PATH = ROOT / "data" / "public_eval" / "raw_outputs.jsonl"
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


def _eval_choice(
    rows: list[dict[str, Any]],
    choose_large: Sequence[bool],
    small_cfg: dict[str, Any],
    large_cfg: dict[str, Any],
) -> dict[str, float]:
    n = len(rows)
    correct_sum = 0.0
    total_cost = 0.0
    n_large = 0
    for row, use_lg in zip(rows, choose_large):
        if use_lg:
            n_large += 1
            correct_sum += float(bool(row["large"]["correct"]))
            total_cost += token_cost(large_cfg, row["large"]["input_tokens"], row["large"]["output_tokens"])
        else:
            correct_sum += float(bool(row["small"]["correct"]))
            total_cost += token_cost(small_cfg, row["small"]["input_tokens"], row["small"]["output_tokens"])
    return {
        "accuracy": correct_sum / n if n else 0.0,
        "cost_per_1k": (total_cost / n * 1000.0) if n else 0.0,
        "large_share": n_large / n if n else 0.0,
    }


def _tune_threshold_on_val(
    val_rows: list[dict[str, Any]],
    val_probs: np.ndarray,
    small_cfg: dict[str, Any],
    large_cfg: dict[str, Any],
) -> tuple[float, dict[str, Any]]:
    """Select threshold on validation split balancing accuracy and routing cost."""
    best_th = 0.5
    best_key = (-1.0, -1.0)
    best_metrics: dict[str, Any] = {}
    sm_metrics = _eval_choice(val_rows, [False] * len(val_rows), small_cfg, large_cfg)
    lg_metrics = _eval_choice(val_rows, [True] * len(val_rows), small_cfg, large_cfg)
    cost_span = max(1e-9, lg_metrics["cost_per_1k"] - sm_metrics["cost_per_1k"])

    # Combine coarse fixed cutoffs and validation probability quantiles
    q_pts = [round(float(x), 4) for x in np.quantile(val_probs, np.linspace(0.05, 0.95, 19))]
    candidates = sorted(set([round(s / 100.0, 2) for s in range(5, 96, 5)] + q_pts))
    for th in candidates:
        choices = [bool(p >= th) for p in val_probs]
        m = _eval_choice(val_rows, choices, small_cfg, large_cfg)
        norm_cost = (m["cost_per_1k"] - sm_metrics["cost_per_1k"]) / cost_span
        utility = m["accuracy"] - 0.15 * norm_cost
        key = (round(utility, 6), round(m["accuracy"], 6))
        if key > best_key:
            best_key = key
            best_th = th
            best_metrics = m
    return best_th, best_metrics


def compare_models_on_records(
    rows: list[dict[str, Any]],
    small_cfg: dict[str, Any],
    large_cfg: dict[str, Any],
    probs_by_id: dict[str, dict[str, float]],
    thresholds: dict[str, float],
    seed: int = 42,
) -> dict[str, dict[str, Any]]:
    """Compute test metrics for always_small, always_large, oracle, routers, and random@share."""
    out: dict[str, dict[str, Any]] = {
        "always_small": _eval_choice(rows, [False] * len(rows), small_cfg, large_cfg),
        "always_large": _eval_choice(rows, [True] * len(rows), small_cfg, large_cfg),
        "oracle": _eval_choice(
            rows,
            [(not r["small"]["correct"]) and bool(r["large"]["correct"]) for r in rows],
            small_cfg,
            large_cfg,
        ),
    }
    y_true = np.array([float(r["y_hard"]) for r in rows], dtype=float)
    for name, id_to_prob in probs_by_id.items():
        th = thresholds[name]
        p_arr = np.array([id_to_prob[r["id"]] for r in rows], dtype=float)
        choices = [bool(p >= th) for p in p_arr]
        m = _eval_choice(rows, choices, small_cfg, large_cfg)
        m["threshold"] = th
        m["brier_score"] = brier_score(p_arr, y_true)
        out[name] = m

        # Random baseline matched to the exact same large share (averaged over 500 draws)
        target_share = m["large_share"]
        rng = random.Random(seed)
        k_large = int(round(target_share * len(rows)))
        rand_accs: list[float] = []
        rand_costs: list[float] = []
        indices = list(range(len(rows)))
        for _ in range(500):
            chosen = set(rng.sample(indices, k_large)) if k_large > 0 else set()
            rm = _eval_choice(rows, [i in chosen for i in indices], small_cfg, large_cfg)
            rand_accs.append(rm["accuracy"])
            rand_costs.append(rm["cost_per_1k"])
        out[f"random_at_{name}_share"] = {
            "accuracy": float(np.mean(rand_accs)),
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
    ax2.set_title("Cost vs Accuracy on Public Test Split (GSM8K + MMLU)")
    ax2.legend(fontsize=8.5, loc="lower right")
    ax2.grid(alpha=0.3)
    fig2.tight_layout()
    fig2.savefig(ROOT / "screenshots" / "public_router_comparison.png", dpi=140)
    plt.close(fig2)


async def run_pipeline(
    n_per_source: int = 300,
    small_model: str = "qwen2.5:0.5b",
    large_model: str = "llama3.2:3b",
    base_url: str = "http://localhost:11434",
) -> dict[str, Any]:
    from gateway.text import SentenceTransformerEmbedder

    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    small_cfg = cfg["models"]["small"]
    large_cfg = cfg["models"]["large"]

    print(f"Fetching/loading {n_per_source * 2} MIT-licensed questions (GSM8K + MMLU)...")
    items = fetch_or_load_public_questions(n_per_source=n_per_source)
    print("Split counts:", dict(Counter((it["source"], it["split"]) for it in items)))

    providers: dict[str, Provider] = {
        "small": OllamaProvider(model=small_model, base_url=base_url, timeout=120.0),
        "large": OllamaProvider(model=large_model, base_url=base_url, timeout=120.0),
    }
    labeler = CachedLabeler(providers=providers, model_names={"small": small_model, "large": large_model})
    labeled = await labeler.label_all(items)

    train_rows = [r for r in labeled if r["split"] == "train"]
    val_rows = [r for r in labeled if r["split"] == "val"]
    test_rows = [r for r in labeled if r["split"] == "test"]

    tr_x = [r["raw_question"] for r in train_rows]
    tr_y = np.array([r["y_hard"] for r in train_rows], dtype=float)
    va_x = [r["raw_question"] for r in val_rows]
    va_y = np.array([r["y_hard"] for r in val_rows], dtype=float)
    te_x = [r["raw_question"] for r in test_rows]
    te_y = np.array([r["y_hard"] for r in test_rows], dtype=float)

    # 1. Current hashed n-gram logistic regression router
    cur_router = Router(use_length=False)
    cur_router.fit(tr_x, tr_y, epochs=400, lr=0.6, l2=1e-3)
    cur_val_raw = np.array([cur_router.raw_p_hard(t) for t in va_x])
    cur_platt = PlattCalibrator.fit(cur_val_raw, va_y)
    cur_iso = IsotonicCalibrator.fit(cur_val_raw, va_y)
    cur_val_platt = cur_platt.predict(cur_val_raw)
    cur_val_iso = cur_iso.predict(cur_val_raw)
    cur_router.calibrator = cur_platt

    cur_test_raw = np.array([cur_router.raw_p_hard(t) for t in te_x])
    cur_test_platt = cur_platt.predict(cur_test_raw)
    cur_th, _ = _tune_threshold_on_val(val_rows, cur_val_platt, small_cfg, large_cfg)

    # 2. Embedding (all-MiniLM-L6-v2) + logistic regression router
    embedder = SentenceTransformerEmbedder("all-MiniLM-L6-v2")
    X_tr = np.vstack([embedder.embed(t) for t in tr_x])
    X_va = np.vstack([embedder.embed(t) for t in va_x])
    X_te = np.vstack([embedder.embed(t) for t in te_x])

    emb_router = EmbeddingRouter(embedder=embedder)
    emb_router.fit(tr_x, tr_y, epochs=500, lr=1.0, l2=1e-3, X_precomputed=X_tr)
    emb_val_raw = np.array([emb_router.raw_p_hard(t, vec=X_va[i]) for i, t in enumerate(va_x)])
    emb_platt = PlattCalibrator.fit(emb_val_raw, va_y)
    emb_iso = IsotonicCalibrator.fit(emb_val_raw, va_y)
    emb_val_platt = emb_platt.predict(emb_val_raw)
    emb_val_iso = emb_iso.predict(emb_val_raw)
    emb_router.calibrator = emb_platt

    emb_test_raw = np.array([emb_router.raw_p_hard(t, vec=X_te[i]) for i, t in enumerate(te_x)])
    emb_test_platt = emb_platt.predict(emb_test_raw)
    emb_test_iso = emb_iso.predict(emb_test_raw)
    emb_th, _ = _tune_threshold_on_val(val_rows, emb_val_platt, small_cfg, large_cfg)

    probs_by_id = {
        "current_logreg": {r["id"]: float(cur_test_platt[i]) for i, r in enumerate(test_rows)},
        "embedding_logreg": {r["id"]: float(emb_test_platt[i]) for i, r in enumerate(test_rows)},
    }
    thresholds = {"current_logreg": cur_th, "embedding_logreg": emb_th}
    test_summary = compare_models_on_records(test_rows, small_cfg, large_cfg, probs_by_id, thresholds)

    # Also evaluate default 0.5 threshold & per-dataset test breakdown
    default_05 = {
        "current_logreg_th0.5": _eval_choice(test_rows, [bool(p >= 0.5) for p in cur_test_platt], small_cfg, large_cfg),
        "embedding_logreg_th0.5": _eval_choice(
            test_rows, [bool(p >= 0.5) for p in emb_test_platt], small_cfg, large_cfg
        ),
    }

    per_source: dict[str, Any] = {}
    for src in ("gsm8k", "mmlu"):
        sub_rows = [r for r in test_rows if r["source"] == src]
        per_source[src] = compare_models_on_records(sub_rows, small_cfg, large_cfg, probs_by_id, thresholds)

    cascade_cmp = {
        name: tune_and_compare_cascade(
            val_rows,
            test_rows,
            {
                r["id"]: float((cur_val_platt if name == "current_logreg" else emb_val_platt)[i])
                for i, r in enumerate(val_rows)
            },
            probs_by_id[name],
            small_cfg,
            large_cfg,
            single_shot_th=thresholds[name],
        )
        for name in ("current_logreg", "embedding_logreg")
    }

    sweeps = {}
    for name, p_arr, vp_arr in (
        ("current_logreg", cur_test_platt, cur_val_platt),
        ("embedding_logreg", emb_test_platt, emb_val_platt),
    ):
        pts = sorted(
            set(
                [round(s / 100.0, 2) for s in range(5, 96, 5)]
                + [round(float(x), 4) for x in np.quantile(vp_arr, np.linspace(0.05, 0.95, 19))]
            )
        )
        sweeps[name] = [
            {
                "threshold": th,
                **_eval_choice(test_rows, [bool(p >= th) for p in p_arr], small_cfg, large_cfg),
            }
            for th in pts
        ]

    cal_metrics = {
        "current_logreg": {
            "val_brier_raw": brier_score(cur_val_raw, va_y),
            "val_brier_platt": brier_score(cur_val_platt, va_y),
            "val_brier_isotonic": brier_score(cur_val_iso, va_y),
            "test_brier_raw": brier_score(cur_test_raw, te_y),
            "test_brier_platt": brier_score(cur_test_platt, te_y),
        },
        "embedding_logreg": {
            "val_brier_raw": brier_score(emb_val_raw, va_y),
            "val_brier_platt": brier_score(emb_val_platt, va_y),
            "val_brier_isotonic": brier_score(emb_val_iso, va_y),
            "test_brier_raw": brier_score(emb_test_raw, te_y),
            "test_brier_platt": brier_score(emb_test_platt, te_y),
            "test_brier_isotonic": brier_score(emb_test_iso, te_y),
        },
    }

    _plot_calibration_and_cost(
        test_rows,
        {
            "current_logreg (raw)": (cur_test_raw, cal_metrics["current_logreg"]["test_brier_raw"]),
            "current_logreg (Platt)": (cur_test_platt, cal_metrics["current_logreg"]["test_brier_platt"]),
            "embedding_logreg (raw)": (emb_test_raw, cal_metrics["embedding_logreg"]["test_brier_raw"]),
            "embedding_logreg (Platt)": (emb_test_platt, cal_metrics["embedding_logreg"]["test_brier_platt"]),
            "embedding_logreg (Isotonic)": (emb_test_iso, cal_metrics["embedding_logreg"]["test_brier_isotonic"]),
        },
        test_summary,
        sweeps,
    )

    output = {
        "licenses": DATASET_LICENSES,
        "models": {"small": small_model, "large": large_model},
        "splits": {"train": len(train_rows), "val": len(val_rows), "test": len(test_rows)},
        "positive_rate_y_hard": {
            "train": float(np.mean(tr_y)),
            "val": float(np.mean(va_y)),
            "test": float(np.mean(te_y)),
        },
        "calibration_brier": cal_metrics,
        "test_summary": test_summary,
        "test_at_threshold_0_5": default_05,
        "per_source_test": per_source,
        "cascade_comparison": cascade_cmp,
        "threshold_sweeps": sweeps,
    }
    DEFAULT_RESULTS_PATH.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")

    print("\n=== Public Test Split Results (GSM8K + MMLU) ===")
    for k, m in test_summary.items():
        print(
            f"  {k:32s} acc={m['accuracy'] * 100:5.1f}%  cost=${m['cost_per_1k']:.3f}/1k  "
            f"large={m['large_share'] * 100:5.1f}%"
        )
    print("\n=== Single-Shot vs Cascade (Test) ===")
    print(json.dumps(cascade_cmp, indent=2))
    print("\n=== Calibration Brier Scores (lower is better) ===")
    print(json.dumps(cal_metrics, indent=2))
    return output


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--n-per-source", type=int, default=300)
    parser.add_argument("--small", default="qwen2.5:0.5b")
    parser.add_argument("--large", default="llama3.2:3b")
    parser.add_argument("--base-url", default="http://localhost:11434")
    args = parser.parse_args()
    asyncio.run(run_pipeline(args.n_per_source, args.small, args.large, args.base_url))


if __name__ == "__main__":
    main()
