"""Build 1,600 stratified permissive public questions and cache small/large tier outputs."""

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

from eval.public_router_eval import _norm_number, score_response  # noqa: E402
from gateway.providers import Completion, OllamaProvider, Provider  # noqa: E402

PUBLIC_LICENSES: dict[str, str] = {
    "gsm8k": "MIT License (openai/gsm8k)",
    "mmlu": "MIT License (cais/mmlu)",
    "commonsense_qa": "MIT License (tau/commonsense_qa)",
    "ai2_arc": "CC-BY-SA-4.0 (allenai/ai2_arc, ARC-Challenge)",
}

QUESTIONS_600_PATH = ROOT / "data" / "public_eval" / "questions_600.jsonl"
QUESTIONS_1600_PATH = ROOT / "data" / "public_eval" / "questions_1600.jsonl"
RAW_OUTPUTS_PATH = ROOT / "data" / "public_eval" / "raw_outputs.jsonl"
SMALL_LOGPROBS_PATH = ROOT / "data" / "public_eval" / "small_logprobs.jsonl"


def _fetch_strided_pool(
    client: httpx.Client,
    dataset: str,
    config: str,
    split: str,
    n_needed: int,
    skip_prompts: set[str] | None = None,
) -> list[dict[str, Any]]:
    """Fetch strided 100-row chunks across a HuggingFace split, filtering duplicates."""
    rows_url = "https://datasets-server.huggingface.co/rows"
    r0 = client.get(rows_url, params={"dataset": dataset, "config": config, "split": split, "offset": 0, "length": 1})
    r0.raise_for_status()
    total = int(r0.json()["num_rows_total"])
    n_chunks = min(14, max(5, (n_needed + 79) // 80))
    span = max(1, (total - 100) // max(1, n_chunks - 1))
    offsets = [min(max(0, total - 100), i * span) for i in range(n_chunks)]
    seen_offsets: set[int] = set()
    out: list[dict[str, Any]] = []
    skip = skip_prompts or set()
    for off in offsets:
        if off in seen_offsets:
            continue
        seen_offsets.add(off)
        rp = client.get(
            rows_url,
            params={"dataset": dataset, "config": config, "split": split, "offset": off, "length": 100},
        )
        rp.raise_for_status()
        for wrap in rp.json().get("rows", []):
            row = wrap["row"]
            q_txt = str(row.get("question", "")).strip()
            if not q_txt or q_txt in skip:
                continue
            skip.add(q_txt)
            out.append(row)
            if len(out) >= n_needed:
                return out
    return out


def _assign_splits(items: list[dict[str, Any]], rng: random.Random) -> None:
    rng.shuffle(items)
    n = len(items)
    n_train = n // 2
    n_val = (n - n_train) // 2
    for idx, it in enumerate(items):
        it["split"] = "train" if idx < n_train else ("val" if idx < n_train + n_val else "test")


def _normalize_arc_label(raw: str) -> str:
    m = {"1": "A", "2": "B", "3": "C", "4": "D", "5": "E"}
    up = str(raw).strip().upper()
    return m.get(up, up)


def build_or_load_questions_1600(
    out_path: Path = QUESTIONS_1600_PATH,
    seed: int = 42,
) -> list[dict[str, Any]]:
    """Return 1,600 stratified permissive questions reusing existing 600 cached items."""
    if out_path.exists():
        rows = [json.loads(ln) for ln in out_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
        if len(rows) >= 1500:
            return rows

    base_rows = (
        [json.loads(ln) for ln in QUESTIONS_600_PATH.read_text(encoding="utf-8").splitlines() if ln.strip()]
        if QUESTIONS_600_PATH.exists()
        else []
    )
    gsm_existing = [r for r in base_rows if r["source"] == "gsm8k"]
    mmlu_existing = [r for r in base_rows if r["source"] == "mmlu"]
    seen_gsm = {str(r["raw_question"]).strip() for r in gsm_existing}
    seen_mmlu = {str(r["raw_question"]).split(" (A) ")[0].strip() for r in mmlu_existing}

    rng = random.Random(seed)
    letters = ("A", "B", "C", "D", "E")

    with httpx.Client(timeout=30.0) as client:
        gsm_new_raw = _fetch_strided_pool(client, "openai/gsm8k", "main", "test", 400 - len(gsm_existing), seen_gsm)
        mmlu_new_raw = _fetch_strided_pool(client, "cais/mmlu", "all", "test", 400 - len(mmlu_existing), seen_mmlu)
        csqa_raw = _fetch_strided_pool(client, "tau/commonsense_qa", "default", "validation", 400)
        arc_raw = _fetch_strided_pool(client, "allenai/ai2_arc", "ARC-Challenge", "test", 400)

    gsm_new: list[dict[str, Any]] = []
    start_gsm = len(gsm_existing)
    for i, r in enumerate(gsm_new_raw):
        gm = re.search(r"####\s*([-+]?\$?\d[\d,]*(?:\.\d+)?)", str(r["answer"]))
        gold_val = _norm_number(gm.group(1) if gm else str(r["answer"]))
        prompt = (
            "Solve this grade-school math problem concisely. "
            f"Put your final numeric answer after ####.\n\nQuestion: {r['question']}"
        )
        gsm_new.append(
            {
                "id": f"gsm8k:{start_gsm + i}",
                "source": "gsm8k",
                "license": PUBLIC_LICENSES["gsm8k"],
                "subject": "gsm8k",
                "prompt": prompt,
                "raw_question": str(r["question"]),
                "gold": gold_val,
            }
        )
    _assign_splits(gsm_new, rng)

    mmlu_new: list[dict[str, Any]] = []
    start_mmlu = len(mmlu_existing)
    for i, r in enumerate(mmlu_new_raw):
        choices = r["choices"]
        gold_letter = letters[int(r["answer"])]
        prompt = (
            "Answer this multiple-choice question briefly. End your response with 'Answer: X' "
            "where X is A, B, C, or D.\n\n"
            f"Question: {r['question']}\n"
            f"A. {choices[0]}\nB. {choices[1]}\nC. {choices[2]}\nD. {choices[3]}"
        )
        mmlu_new.append(
            {
                "id": f"mmlu:{start_mmlu + i}",
                "source": "mmlu",
                "license": PUBLIC_LICENSES["mmlu"],
                "subject": str(r.get("subject", "mmlu")),
                "prompt": prompt,
                "raw_question": f"{r['question']} (A) {choices[0]} (B) {choices[1]} (C) {choices[2]} (D) {choices[3]}",
                "gold": gold_letter,
            }
        )
    _assign_splits(mmlu_new, rng)

    csqa_items: list[dict[str, Any]] = []
    for i, r in enumerate(csqa_raw):
        labels = [str(x).upper() for x in r["choices"]["label"]]
        texts = [str(x) for x in r["choices"]["text"]]
        gold_letter = str(r["answerKey"]).strip().upper()
        if gold_letter not in labels:
            continue
        lines = "\n".join(f"{lb}. {tx}" for lb, tx in zip(labels, texts))
        prompt = (
            "Answer this multiple-choice question briefly. End your response with 'Answer: X' "
            f"where X is one of {', '.join(labels)}.\n\nQuestion: {r['question']}\n{lines}"
        )
        flat = " ".join(f"({lb}) {tx}" for lb, tx in zip(labels, texts))
        csqa_items.append(
            {
                "id": f"commonsense_qa:{i}",
                "source": "commonsense_qa",
                "license": PUBLIC_LICENSES["commonsense_qa"],
                "subject": str(r.get("question_concept", "commonsense")),
                "prompt": prompt,
                "raw_question": f"{r['question']} {flat}",
                "gold": gold_letter,
            }
        )
    _assign_splits(csqa_items, rng)

    arc_items: list[dict[str, Any]] = []
    for i, r in enumerate(arc_raw):
        labels = [_normalize_arc_label(x) for x in r["choices"]["label"]]
        texts = [str(x) for x in r["choices"]["text"]]
        gold_letter = _normalize_arc_label(r["answerKey"])
        if gold_letter not in labels:
            continue
        lines = "\n".join(f"{lb}. {tx}" for lb, tx in zip(labels, texts))
        prompt = (
            "Answer this multiple-choice science question briefly. End your response with 'Answer: X' "
            f"where X is one of {', '.join(labels)}.\n\nQuestion: {r['question']}\n{lines}"
        )
        flat = " ".join(f"({lb}) {tx}" for lb, tx in zip(labels, texts))
        arc_items.append(
            {
                "id": f"ai2_arc:{i}",
                "source": "ai2_arc",
                "license": PUBLIC_LICENSES["ai2_arc"],
                "subject": "arc_challenge",
                "prompt": prompt,
                "raw_question": f"{r['question']} {flat}",
                "gold": gold_letter,
            }
        )
    _assign_splits(arc_items, rng)

    all_items = gsm_existing + gsm_new + mmlu_existing + mmlu_new + csqa_items + arc_items
    rng.shuffle(all_items)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as f:
        for it in all_items:
            f.write(json.dumps(it) + "\n")
    return all_items


async def collect_labels_and_logprobs(
    items: list[dict[str, Any]],
    small_model: str = "qwen2.5:0.5b",
    large_model: str = "llama3.2:3b",
    base_url: str = "http://localhost:11434",
    raw_cache_path: Path = RAW_OUTPUTS_PATH,
    lp_cache_path: Path = SMALL_LOGPROBS_PATH,
) -> None:
    """Run uncached small+large tiers sequentially and cache raw outputs + small logprobs."""
    providers: dict[str, Provider] = {
        "small": OllamaProvider(model=small_model, base_url=base_url, timeout=120.0),
        "large": OllamaProvider(model=large_model, base_url=base_url, timeout=120.0),
    }

    existing_raw: dict[tuple[str, str, str], dict[str, Any]] = {}
    if raw_cache_path.exists():
        for ln in raw_cache_path.read_text(encoding="utf-8").splitlines():
            if ln.strip():
                row = json.loads(ln)
                existing_raw[(row["id"], row["tier"], row["model"])] = row

    existing_lp: dict[str, float | None] = {}
    if lp_cache_path.exists():
        for ln in lp_cache_path.read_text(encoding="utf-8").splitlines():
            if ln.strip():
                row = json.loads(ln)
                existing_lp[row["id"]] = row.get("mean_logprob")
    for (qid, tier, mname), row in existing_raw.items():
        if tier == "small" and mname == small_model and row.get("mean_logprob") is not None:
            existing_lp[qid] = float(row["mean_logprob"])

    t0 = time.perf_counter()
    new_calls = 0
    for idx, item in enumerate(items, 1):
        qid = item["id"]
        msgs = [{"role": "user", "content": item["prompt"]}]

        k_sm = (qid, "small", small_model)
        if k_sm not in existing_raw:
            comp: Completion = await providers["small"].complete(
                msgs,
                params={"temperature": 0, "max_tokens": 512, "logprobs": True},
            )
            ok, pred = score_response(item["source"], comp.text, item["gold"])
            rec = {
                "id": qid,
                "source": item["source"],
                "tier": "small",
                "model": small_model,
                "gold": item["gold"],
                "raw_text": comp.text,
                "parsed_pred": pred,
                "correct": ok,
                "input_tokens": comp.input_tokens,
                "output_tokens": comp.output_tokens,
                "latency_ms": round(comp.latency_ms, 2),
                "mean_logprob": round(comp.mean_logprob, 6) if comp.mean_logprob is not None else None,
            }
            with raw_cache_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(rec) + "\n")
            existing_raw[k_sm] = rec
            if rec["mean_logprob"] is not None:
                existing_lp[qid] = float(rec["mean_logprob"])
                with lp_cache_path.open("a", encoding="utf-8") as f:
                    f.write(json.dumps({"id": qid, "mean_logprob": rec["mean_logprob"]}) + "\n")
            new_calls += 1
        elif qid not in existing_lp and item["split"] in ("val", "test"):
            comp = await providers["small"].complete(
                msgs,
                params={"temperature": 0, "max_tokens": 512, "logprobs": True},
            )
            mlp = round(comp.mean_logprob, 6) if comp.mean_logprob is not None else None
            existing_lp[qid] = mlp
            with lp_cache_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps({"id": qid, "mean_logprob": mlp}) + "\n")
            new_calls += 1

        k_lg = (qid, "large", large_model)
        if k_lg not in existing_raw:
            comp_lg: Completion = await providers["large"].complete(
                msgs,
                params={"temperature": 0, "max_tokens": 512},
            )
            ok_lg, pred_lg = score_response(item["source"], comp_lg.text, item["gold"])
            rec_lg = {
                "id": qid,
                "source": item["source"],
                "tier": "large",
                "model": large_model,
                "gold": item["gold"],
                "raw_text": comp_lg.text,
                "parsed_pred": pred_lg,
                "correct": ok_lg,
                "input_tokens": comp_lg.input_tokens,
                "output_tokens": comp_lg.output_tokens,
                "latency_ms": round(comp_lg.latency_ms, 2),
            }
            with raw_cache_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(rec_lg) + "\n")
            existing_raw[k_lg] = rec_lg
            new_calls += 1

        if idx % 50 == 0 or idx == len(items):
            print(
                f"[collect_1600] {idx}/{len(items)} items ({new_calls} new calls, "
                f"{time.perf_counter() - t0:.1f}s elapsed)",
                flush=True,
            )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--prepare-only", action="store_true")
    parser.add_argument("--small", default="qwen2.5:0.5b")
    parser.add_argument("--large", default="llama3.2:3b")
    parser.add_argument("--base-url", default="http://localhost:11434")
    args = parser.parse_args()

    items = build_or_load_questions_1600()
    counts = Counter((it["source"], it["split"]) for it in items)
    print(f"Prepared {len(items)} questions: {dict(sorted(counts.items()))}")
    if not args.prepare_only:
        asyncio.run(collect_labels_and_logprobs(items, args.small, args.large, args.base_url))


if __name__ == "__main__":
    main()
