"""Worker ASGI entrypoint for eval/bench_scale.py (single/multi-worker HTTP benchmarking)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import server
from gateway import Gateway
from gateway.providers import Completion
from gateway.text import build_embedder_from_config, verify_embedder_startup

ROOT = Path(__file__).resolve().parent.parent


class _FastMockProvider:
    def __init__(self, tier: str) -> None:
        self.tier = tier

    async def complete(self, messages: list[dict[str, Any]], params: dict[str, Any] | None = None) -> Completion:
        q = str(messages[-1].get("content") or "")
        return Completion(
            text=f"[{self.tier}] ok: {q[:40]}",
            input_tokens=64,
            output_tokens=20,
            latency_ms=0.2,
            finish_reason="stop",
            model=f"mock-{self.tier}",
        )


def _configure() -> None:
    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    cfg["mode"] = "live"
    emb_kind = os.environ.get("BENCH_EMBEDDER_KIND", "onnx").strip()
    device = os.environ.get("BENCH_DEVICE", "").strip() or None
    cache_backend = os.environ.get("BENCH_CACHE_BACKEND", "memory").strip()
    disable_pii_ner = os.environ.get("BENCH_PII_NER", "0").strip() != "1"

    cfg["embedder"]["kind"] = emb_kind
    cfg["embedder"]["device"] = device
    if cache_backend == "disabled":
        cfg["cache"]["enabled"] = False
    else:
        cfg["cache"]["enabled"] = True
        cfg["cache"]["backend"] = cache_backend
    cfg["logging"] = {"enabled": False, "db_url": ""}
    if disable_pii_ner:
        # Keep regex+entropy PII active; isolate embed+HTTP+worker scaling from spaCy NER overhead
        cfg["privacy"]["detector_enabled"] = False

    server.validate_multiworker_config(cfg)
    emb = build_embedder_from_config(cfg, mode="live")
    verify_embedder_startup(emb)
    gw = Gateway(
        providers={"small": _FastMockProvider("small"), "large": _FastMockProvider("large")},
        embedder=emb,
        config=cfg,
        policy="small",
        use_cache=bool(cfg["cache"]["enabled"]),
        persist_logs=False,
    )
    with server.STATE_LOCK:
        old = server.STATE.get("gw")
        server.STATE["mode"] = "live"
        server.STATE["ev"] = None
        server.STATE["gw"] = gw
        server.STATE["key_store"] = None
    if old is not None and hasattr(old, "close"):
        old.close()


_configure()
app = server.app
