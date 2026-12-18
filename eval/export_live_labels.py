"""Export durable feedback and shadow outcomes into eval/live/ for offline retraining.

Usage:
  python eval/export_live_labels.py [--db-url sqlite:///data/gateway_logs.db] [--out-dir eval/live]

This script intentionally only exports labelled records for human review and offline
retraining; it NEVER triggers automatic retraining.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from gateway.log_store import AsyncLogStore  # noqa: E402


def export_live_labels(
    db_url: str | None = None,
    out_dir: Path | None = None,
    limit: int = 10_000,
) -> dict[str, Any]:
    """Export durable feedback events and shadow outcomes into eval/live/ JSONL files."""
    if not db_url:
        cfg_path = ROOT / "config.json"
        cfg = json.loads(cfg_path.read_text(encoding="utf-8")) if cfg_path.exists() else {}
        db_url = os.environ.get("GATEWAY_LOG_DB_URL") or (cfg.get("logging") or {}).get(
            "db_url", "sqlite:///data/gateway_logs.db"
        )
    target_dir = out_dir or (ROOT / "eval" / "live")
    target_dir.mkdir(parents=True, exist_ok=True)

    store = AsyncLogStore(db_url=str(db_url))
    try:
        data = store.read_feedback_and_shadow(limit=limit)
    finally:
        store.close()

    cache_pairs: list[dict[str, Any]] = []
    router_examples: list[dict[str, Any]] = []

    for row in data["feedback"]:
        question = row.get("question")
        if row.get("cache_hit") and row.get("cached_from") and question:
            cache_pairs.append(
                {
                    "source": "feedback",
                    "response_id": row.get("response_id"),
                    "cache_entry_id": row.get("cache_entry_id"),
                    "a": row.get("cached_from"),
                    "b": question,
                    "should_hit": not bool(row.get("thumbs_down")),
                    "ts": row.get("ts"),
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
    router_path = target_dir / "router_labels.jsonl"
    manifest_path = target_dir / "manifest.json"

    cache_path.write_text("".join(json.dumps(r) + "\n" for r in cache_pairs), encoding="utf-8")
    router_path.write_text("".join(json.dumps(r) + "\n" for r in router_examples), encoding="utf-8")

    manifest = {
        "exported_at": time.time(),
        "auto_retrained": False,
        "feedback_rows": len(data["feedback"]),
        "shadow_rows": len(data["shadow"]),
        "cache_feedback_examples": len(cache_pairs),
        "router_label_examples": len(router_examples),
        "files": {
            "cache_feedback": str(cache_path.name),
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
