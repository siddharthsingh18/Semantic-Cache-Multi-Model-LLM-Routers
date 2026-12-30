"""Export durable feedback and shadow outcomes into eval/live/ for offline retraining.

Usage:
  python eval/export_live_labels.py [--db-url sqlite:///data/gateway_logs.db] [--out-dir eval/live]

This script intentionally only exports labelled records for human review and offline
retraining; it NEVER triggers automatic retraining.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from gateway.cache import GreyZoneVerifier  # noqa: E402
from gateway.log_store import AsyncLogStore  # noqa: E402
from gateway.slots import SlotExtractor, resolve_slots_path, stage1_compatible  # noqa: E402


def _assign_train_val_split(key: str) -> str:
    """Assign exported live review items deterministically to train or val (never test)."""
    digest = hashlib.sha256(key.encode("utf-8")).digest()[0]
    return "train" if (digest % 2 == 0) else "val"


def export_live_labels(
    db_url: str | None = None,
    out_dir: Path | None = None,
    limit: int = 10_000,
    domain: str | None = None,
) -> dict[str, Any]:
    """Export durable feedback events, quarantined pairs, and candidate guard proposals for human review.

    Targets train/val splits strictly; never writes to held-out test and never auto-edits slots.yaml.
    """
    cfg_path = ROOT / "config.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8")) if cfg_path.exists() else {}
    if not db_url:
        db_url = os.environ.get("GATEWAY_LOG_DB_URL") or (cfg.get("logging") or {}).get(
            "db_url", "sqlite:///data/gateway_logs.db"
        )
    target_dir = out_dir or (ROOT / "eval" / "live")
    target_dir.mkdir(parents=True, exist_ok=True)

    c_cfg = cfg.get("cache", {})
    dom_ref = domain or c_cfg.get("slots_path") or c_cfg.get("domain")
    extractor = SlotExtractor.from_yaml(resolve_slots_path(dom_ref))
    verifier = GreyZoneVerifier(kind=str(c_cfg.get("guard_verifier", "lexical")), extractor=extractor)

    store = AsyncLogStore(db_url=str(db_url))
    try:
        data = store.read_feedback_and_shadow(limit=limit)
        quarantined_ids = set(store.load_quarantined_entries())
    finally:
        store.close()

    cache_pairs: list[dict[str, Any]] = []
    quarantined_pairs: list[dict[str, Any]] = []
    candidate_must_not_hit: list[dict[str, Any]] = []
    proposals: list[dict[str, Any]] = []
    router_examples: list[dict[str, Any]] = []

    for row in data["feedback"]:
        question = row.get("question")
        cached_from = row.get("cached_from")
        if row.get("cache_hit") and cached_from and question:
            s1_ok = stage1_compatible(
                extractor.extract(cached_from),
                extractor.extract(question),
                text_a=cached_from,
                text_b=question,
                extractor=extractor,
            )
            gres = verifier.verify(cached_from, question)
            guard_verdict = "pass" if (s1_ok and gres.verified) else "blocked"
            guard_reason = "ok" if guard_verdict == "pass" else ("stage1_blocked" if not s1_ok else gres.reason)
            thumbs_down = bool(row.get("thumbs_down"))
            entry_id = row.get("cache_entry_id")
            is_quarantined = thumbs_down or (entry_id in quarantined_ids if entry_id else False)
            split = _assign_train_val_split(str(row.get("response_id") or question))
            rec_item = {
                "source": "feedback",
                "response_id": row.get("response_id"),
                "cache_entry_id": entry_id,
                "a": cached_from,
                "b": question,
                "cached_query": cached_from,
                "query": question,
                "should_hit": not thumbs_down,
                "quarantined": is_quarantined,
                "guard_verdict": guard_verdict,
                "guard_reason": guard_reason,
                "target_split": split,
                "review_status": "pending_human_review",
                "ts": row.get("ts"),
            }
            cache_pairs.append(rec_item)
            if is_quarantined:
                quarantined_pairs.append(rec_item)
                assert split in ("train", "val"), f"Candidate split must never be test, got {split!r}"
                candidate_must_not_hit.append(
                    {
                        "id": f"cand-{entry_id or row.get('response_id') or len(candidate_must_not_hit)}",
                        "domain": extractor.domain,
                        "category": "live_quarantined_candidate",
                        "should_hit": False,
                        "a": cached_from,
                        "b": question,
                        "generated": False,
                        "provenance": "quarantined_candidate",
                        "split": split,
                        "never_targets_test": True,
                        "review_status": "pending_human_review",
                        "guard_verdict": guard_verdict,
                        "guard_reason": guard_reason,
                        "cache_entry_id": entry_id,
                        "response_id": row.get("response_id"),
                    }
                )
                if guard_verdict == "pass":
                    tok_a = set(extractor.canonical_tokens(cached_from))
                    tok_b = set(extractor.canonical_tokens(question))
                    proposals.append(
                        {
                            "domain": extractor.domain,
                            "response_id": row.get("response_id"),
                            "cache_entry_id": entry_id,
                            "target_split": split,
                            "query": question,
                            "cached_query": cached_from,
                            "guard_verdict": guard_verdict,
                            "token_diff": sorted(tok_a ^ tok_b),
                            "suggested_action": (
                                "Review token_diff; consider adding discriminating entities/negations/synonyms "
                                f"to domains/{extractor.domain}/slots.yaml and adding pair to {split} split."
                            ),
                            "auto_applied": False,
                        }
                    )
        if question and row.get("model") and row.get("model") != "cache":
            thumbs_down = bool(row.get("thumbs_down"))
            tier = str(row["model"])
            router_examples.append(
                {
                    "source": "feedback",
                    "response_id": row.get("response_id"),
                    "question": question,
                    "served_tier": tier,
                    "served_correct": not thumbs_down,
                    "needs_large": bool(thumbs_down and tier != "large"),
                    "p_hard": row.get("p_hard"),
                    "ts": row.get("ts"),
                }
            )

    for srow in data["shadow"]:
        question = srow.get("question")
        if not question:
            continue
        served_tier = str(srow.get("served_tier") or "")
        served_ok = bool(srow.get("served_ok"))
        router_examples.append(
            {
                "source": "shadow_eval",
                "request_id": srow.get("request_id"),
                "question": question,
                "served_tier": served_tier,
                "shadow_tier": srow.get("shadow_tier"),
                "judge_verdict": srow.get("judge_verdict"),
                "served_correct": served_ok,
                "needs_large": bool((not served_ok) and served_tier != "large"),
                "cost_usd": srow.get("cost_usd"),
                "p_hard": srow.get("p_hard"),
                "ts": srow.get("ts"),
            }
        )

    cache_path = target_dir / "cache_feedback.jsonl"
    quarantined_path = target_dir / "quarantined_pairs.jsonl"
    candidates_path = target_dir / "candidate_must_not_hit.jsonl"
    proposals_path = target_dir / "guard_rule_proposals.json"
    router_path = target_dir / "router_labels.jsonl"
    manifest_path = target_dir / "manifest.json"

    cache_path.write_text("".join(json.dumps(r) + "\n" for r in cache_pairs), encoding="utf-8")
    quarantined_path.write_text("".join(json.dumps(r) + "\n" for r in quarantined_pairs), encoding="utf-8")
    candidates_path.write_text("".join(json.dumps(r) + "\n" for r in candidate_must_not_hit), encoding="utf-8")
    proposals_path.write_text(
        json.dumps(
            {
                "auto_applied": False,
                "requires_human_review": True,
                "never_targets_test": True,
                "target_splits": ["train", "val"],
                "proposals": proposals,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    router_path.write_text("".join(json.dumps(r) + "\n" for r in router_examples), encoding="utf-8")

    manifest = {
        "exported_at": time.time(),
        "auto_retrained": False,
        "never_targets_test": True,
        "feedback_rows": len(data["feedback"]),
        "shadow_rows": len(data["shadow"]),
        "cache_feedback_examples": len(cache_pairs),
        "quarantined_pair_examples": len(quarantined_pairs),
        "candidate_must_not_hit_examples": len(candidate_must_not_hit),
        "guard_rule_proposals": len(proposals),
        "router_label_examples": len(router_examples),
        "files": {
            "cache_feedback": str(cache_path.name),
            "quarantined_pairs": str(quarantined_path.name),
            "candidate_must_not_hit": str(candidates_path.name),
            "guard_rule_proposals": str(proposals_path.name),
            "router_labels": str(router_path.name),
        },
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db-url", default=None)
    parser.add_argument("--out-dir", type=Path, default=None)
    parser.add_argument("--limit", type=int, default=10_000)
    args = parser.parse_args()
    summary = export_live_labels(db_url=args.db_url, out_dir=args.out_dir, limit=args.limit)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
