"""Assemble 4,000 deduplicated public QA questions and run two-stage Ollama labeling.

Usage:
  .venv/bin/python eval/collect_4000_labels.py --prepare-only
  .venv/bin/python eval/collect_4000_labels.py --small qwen2.5:0.5b --large llama3.2:3b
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
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from eval.collect_public_labels import (  # noqa: E402
    PUBLIC_LICENSES,
    QUESTIONS_1600_PATH,
    RAW_OUTPUTS_PATH,
    SMALL_LOGPROBS_PATH,
    _normalize_arc_label,
)
from eval.dedup_splits import IncrementalNearDupIndex, find_cross_split_leaks  # noqa: E402
from eval.public_router_eval import _norm_number, score_response  # noqa: E402
from gateway.providers import Completion, OllamaProvider  # noqa: E402

QUESTIONS_4000_PATH = ROOT / "data" / "public_eval" / "questions_4000.jsonl"
TARGET_PER_SOURCE_SPLITS = {"train": 500, "val": 250, "test": 250}


def _get_json_with_backoff(client: httpx.Client, url: str, params: dict[str, Any]) -> dict[str, Any]:
    for attempt in range(8):
        resp = client.get(url, params=params)
        if resp.status_code == 429:
            retry_after = float(resp.headers.get("Retry-After") or min(20.0, 2.5 * (attempt + 1)))
            print(f"[hf-rate-limit] 429 on {params.get('dataset')}; sleeping {retry_after:.1f}s", flush=True)
            time.sleep(retry_after)
            continue
        resp.raise_for_status()
        return resp.json()
    resp.raise_for_status()
    return {}


def _fetch_split_rows(
    client: httpx.Client,
    dataset: str,
    config: str,
    split: str,
    limit_needed: int,
    seed: int = 42,
) -> list[dict[str, Any]]:
    """Fetch strided 100-row batches across a HuggingFace dataset split with polite rate limiting."""
    url = "https://datasets-server.huggingface.co/rows"
    head_payload = _get_json_with_backoff(
        client, url, {"dataset": dataset, "config": config, "split": split, "offset": 0, "length": 1}
    )
    total = int(head_payload["num_rows_total"])
    offsets = list(range(0, total, 100))
    rng = random.Random(f"{seed}:{dataset}:{config}:{split}")
    rng.shuffle(offsets)
    rows: list[dict[str, Any]] = []
    for off in offsets:
        time.sleep(0.8)
        payload = _get_json_with_backoff(
            client, url, {"dataset": dataset, "config": config, "split": split, "offset": off, "length": 100}
        )
        for wrap in payload.get("rows", []):
            rows.append(wrap["row"])
        if len(rows) >= limit_needed:
            break
    return rows


def _format_candidate(source: str, row: dict[str, Any], idx: int) -> dict[str, Any] | None:
    if source == "gsm8k":
        gm = re.search(r"####\s*([-+]?\$?\d[\d,]*(?:\.\d+)?)", str(row["answer"]))
        gold_val = _norm_number(gm.group(1) if gm else str(row["answer"]))
        q = str(row["question"]).strip()
        return {
            "id": f"gsm8k:{idx}",
            "source": "gsm8k",
            "license": PUBLIC_LICENSES["gsm8k"],
            "subject": "gsm8k",
            "prompt": (
                "Solve this grade-school math problem concisely. "
                f"Put your final numeric answer after ####.\n\nQuestion: {q}"
            ),
            "raw_question": q,
            "gold": gold_val,
        }
    if source == "mmlu":
        letters = ("A", "B", "C", "D")
        choices = row["choices"]
        if len(choices) < 4:
            return None
        gold_letter = letters[int(row["answer"])]
        q = str(row["question"]).strip()
        return {
            "id": f"mmlu:{idx}",
            "source": "mmlu",
            "license": PUBLIC_LICENSES["mmlu"],
            "subject": str(row.get("subject", "mmlu")),
            "prompt": (
                "Answer this multiple-choice question briefly. End your response with 'Answer: X' "
                f"where X is A, B, C, or D.\n\nQuestion: {q}\n"
                f"A. {choices[0]}\nB. {choices[1]}\nC. {choices[2]}\nD. {choices[3]}"
            ),
            "raw_question": f"{q} (A) {choices[0]} (B) {choices[1]} (C) {choices[2]} (D) {choices[3]}",
            "gold": gold_letter,
        }
    if source == "commonsense_qa":
        labels = [str(x).upper() for x in row["choices"]["label"]]
        texts = [str(x) for x in row["choices"]["text"]]
        gold_letter = str(row["answerKey"]).strip().upper()
        if gold_letter not in labels:
            return None
        q = str(row["question"]).strip()
        lines = "\n".join(f"{lb}. {tx}" for lb, tx in zip(labels, texts))
        flat = " ".join(f"({lb}) {tx}" for lb, tx in zip(labels, texts))
        return {
            "id": f"commonsense_qa:{idx}",
            "source": "commonsense_qa",
            "license": PUBLIC_LICENSES["commonsense_qa"],
            "subject": str(row.get("question_concept", "commonsense")),
            "prompt": (
                "Answer this multiple-choice question briefly. End your response with 'Answer: X' "
                f"where X is one of {', '.join(labels)}.\n\nQuestion: {q}\n{lines}"
            ),
            "raw_question": f"{q} {flat}",
            "gold": gold_letter,
        }
    labels = [_normalize_arc_label(x) for x in row["choices"]["label"]]
    texts = [str(x) for x in row["choices"]["text"]]
    gold_letter = _normalize_arc_label(row["answerKey"])
    if gold_letter not in labels:
        return None
    q = str(row["question"]).strip()
    lines = "\n".join(f"{lb}. {tx}" for lb, tx in zip(labels, texts))
    flat = " ".join(f"({lb}) {tx}" for lb, tx in zip(labels, texts))
    return {
        "id": f"ai2_arc:{idx}",
        "source": "ai2_arc",
        "license": PUBLIC_LICENSES["ai2_arc"],
        "subject": "arc_challenge",
        "prompt": (
            "Answer this multiple-choice science question briefly. End your response with 'Answer: X' "
            f"where X is one of {', '.join(labels)}.\n\nQuestion: {q}\n{lines}"
        ),
        "raw_question": f"{q} {flat}",
        "gold": gold_letter,
    }


def build_or_load_questions_4000(out_path: Path = QUESTIONS_4000_PATH, seed: int = 42) -> list[dict[str, Any]]:
    """Build 4,000 stratified questions (500 train / 250 val / 250 test per source) with zero fuzzy split leaks."""
    if out_path.exists():
        rows = [json.loads(ln) for ln in out_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
        if len(rows) >= 4000 and not find_cross_split_leaks(rows):
            return rows

    base_items = [json.loads(ln) for ln in QUESTIONS_1600_PATH.read_text(encoding="utf-8").splitlines() if ln.strip()]
    index = IncrementalNearDupIndex(word_jaccard_th=0.80, char_jaccard_th=0.85)
    kept: list[dict[str, Any]] = []
    used_ids: set[str] = set()
    max_idx: dict[str, int] = {s: 0 for s in ("gsm8k", "mmlu", "commonsense_qa", "ai2_arc")}
    split_counts: dict[tuple[str, str], int] = Counter()

    for it in base_items:
        src, sp = str(it["source"]), str(it["split"])
        raw_q = str(it.get("raw_question") or it.get("prompt") or "")
        # Drop any rare exact/fuzzy cross-split leak present in base_items
        if index.find_match(raw_q, ignore_tag=sp) is not None:
            continue
        index.add(raw_q, sp)
        kept.append(it)
        used_ids.add(str(it["id"]))
        split_counts[(src, sp)] += 1
        try:
            num = int(str(it["id"]).split(":")[-1])
            max_idx[src] = max(max_idx[src], num + 1)
        except ValueError:
            pass

    pool_specs: dict[str, list[tuple[str, str, str]]] = {
        "gsm8k": [("openai/gsm8k", "main", "test"), ("openai/gsm8k", "main", "train")],
        "mmlu": [("cais/mmlu", "all", "test"), ("cais/mmlu", "all", "validation")],
        "commonsense_qa": [("tau/commonsense_qa", "default", "validation"), ("tau/commonsense_qa", "default", "train")],
        "ai2_arc": [
            ("allenai/ai2_arc", "ARC-Challenge", "test"),
            ("allenai/ai2_arc", "ARC-Challenge", "train"),
            ("allenai/ai2_arc", "ARC-Challenge", "validation"),
        ],
    }

    rng = random.Random(seed)
    with httpx.Client(timeout=30.0) as client:
        for src, hf_splits in pool_specs.items():
            needed = {
                sp: max(0, TARGET_PER_SOURCE_SPLITS[sp] - split_counts[(src, sp)]) for sp in ("train", "val", "test")
            }
            needed_slots = [sp for sp, cnt in needed.items() for _ in range(cnt)]
            rng.shuffle(needed_slots)
            if not needed_slots:
                continue
            cand_rows: list[dict[str, Any]] = []
            want_raw = len(needed_slots) + 350
            for ds, cfg_name, hf_sp in hf_splits:
                remaining_need = want_raw - len(cand_rows)
                if remaining_need <= 0:
                    break
                cand_rows.extend(_fetch_split_rows(client, ds, cfg_name, hf_sp, remaining_need, seed=seed))
            slot_pos = 0
            for raw_row in cand_rows:
                if slot_pos >= len(needed_slots):
                    break
                sp = needed_slots[slot_pos]
                cand = _format_candidate(src, raw_row, max_idx[src])
                if cand is None or cand["id"] in used_ids:
                    continue
                if index.find_match(cand["raw_question"]) is not None:
                    continue
                cand["split"] = sp
                index.add(cand["raw_question"], sp)
                kept.append(cand)
                used_ids.add(cand["id"])
                max_idx[src] += 1
                split_counts[(src, sp)] += 1
                slot_pos += 1

    leaks = find_cross_split_leaks(kept)
    if leaks:
        raise RuntimeError(f"Cross-split fuzzy duplicate leak detected: {leaks[:3]}")

    rng.shuffle(kept)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as f:
        for it in kept:
            f.write(json.dumps(it) + "\n")
    return kept


async def collect_two_stage(
    items: list[dict[str, Any]],
    *,
    small_model: str = "qwen2.5:0.5b",
    large_model: str = "llama3.2:3b",
    base_url: str = "http://localhost:11434",
    raw_cache_path: Path = RAW_OUTPUTS_PATH,
    lp_cache_path: Path = SMALL_LOGPROBS_PATH,
    small_conc: int = 4,
    large_conc: int = 2,
) -> None:
    """Run all missing small prompts first (resident in VRAM), then all missing large prompts."""
    existing_raw: dict[tuple[str, str, str], dict[str, Any]] = {}
    if raw_cache_path.exists():
        for ln in raw_cache_path.read_text(encoding="utf-8").splitlines():
            if ln.strip():
                row = json.loads(ln)
                existing_raw[(str(row["id"]), str(row["tier"]), str(row["model"]))] = row

    existing_lp: dict[str, float | None] = {}
    if lp_cache_path.exists():
        for ln in lp_cache_path.read_text(encoding="utf-8").splitlines():
            if ln.strip():
                row = json.loads(ln)
                if row.get("mean_logprob") is not None:
                    existing_lp[str(row["id"])] = float(row["mean_logprob"])
    for (qid, tier, mname), row in existing_raw.items():
        if tier == "small" and mname == small_model and row.get("mean_logprob") is not None:
            existing_lp[qid] = float(row["mean_logprob"])

    write_lock = asyncio.Lock()

    async def _run_stage(tier: str, model: str, conc: int, need_lp: bool) -> None:
        provider = OllamaProvider(model=model, base_url=base_url, timeout=180.0)
        sem = asyncio.Semaphore(max(1, conc))
        todo = [
            it
            for it in items
            if (it["id"], tier, model) not in existing_raw or (need_lp and it["id"] not in existing_lp)
        ]
        if not todo:
            print(f"[{tier}] all {len(items)} cached.")
            return
        t0 = time.perf_counter()
        done = 0

        async def _one(item: dict[str, Any]) -> None:
            nonlocal done
            qid = str(item["id"])
            have_raw = (qid, tier, model) in existing_raw
            have_lp = qid in existing_lp
            params: dict[str, Any] = {"temperature": 0, "max_tokens": 512}
            if need_lp:
                params["logprobs"] = True
            async with sem:
                comp: Completion = await provider.complete([{"role": "user", "content": item["prompt"]}], params=params)
            async with write_lock:
                if not have_raw:
                    ok, pred = score_response(item["source"], comp.text, item["gold"])
                    rec: dict[str, Any] = {
                        "id": qid,
                        "source": item["source"],
                        "tier": tier,
                        "model": model,
                        "gold": item["gold"],
                        "raw_text": comp.text,
                        "parsed_pred": pred,
                        "correct": ok,
                        "input_tokens": comp.input_tokens,
                        "output_tokens": comp.output_tokens,
                        "latency_ms": round(comp.latency_ms, 2),
                    }
                    if need_lp and comp.mean_logprob is not None:
                        rec["mean_logprob"] = round(comp.mean_logprob, 6)
                    with raw_cache_path.open("a", encoding="utf-8") as f:
                        f.write(json.dumps(rec) + "\n")
                    existing_raw[(qid, tier, model)] = rec
                if need_lp and not have_lp and comp.mean_logprob is not None:
                    mlp = round(comp.mean_logprob, 6)
                    existing_lp[qid] = mlp
                    with lp_cache_path.open("a", encoding="utf-8") as f:
                        f.write(json.dumps({"id": qid, "mean_logprob": mlp}) + "\n")
                done += 1
                if done % 100 == 0 or done == len(todo):
                    elapsed = time.perf_counter() - t0
                    rate = done / max(0.1, elapsed)
                    print(f"[{tier}] {done}/{len(todo)} ({elapsed:.1f}s elapsed, {rate:.2f} prompts/s)", flush=True)

        await asyncio.gather(*(_one(it) for it in todo))

    await _run_stage("small", small_model, small_conc, need_lp=True)
    await _run_stage("large", large_model, large_conc, need_lp=False)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--prepare-only", action="store_true")
    parser.add_argument("--small", default="qwen2.5:0.5b")
    parser.add_argument("--large", default="llama3.2:3b")
    parser.add_argument("--base-url", default="http://localhost:11434")
    parser.add_argument("--small-conc", type=int, default=4)
    parser.add_argument("--large-conc", type=int, default=2)
    args = parser.parse_args()

    items = build_or_load_questions_4000()
    counts = Counter((it["source"], it["split"]) for it in items)
    leaks = find_cross_split_leaks(items)
    print(f"Prepared {len(items)} questions (leaks={len(leaks)}): {dict(sorted(counts.items()))}")
    if not args.prepare_only:
        asyncio.run(
            collect_two_stage(
                items,
                small_model=args.small,
                large_model=args.large,
                base_url=args.base_url,
                small_conc=args.small_conc,
                large_conc=args.large_conc,
            )
        )


if __name__ == "__main__":
    main()
