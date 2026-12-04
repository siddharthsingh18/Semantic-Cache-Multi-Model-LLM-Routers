"""Run the dashboard:  python server.py   then open http://localhost:8000"""

from __future__ import annotations

import os
import sys
import threading
from pathlib import Path
from typing import Any

import numpy as np
import uvicorn
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from gateway import Gateway
from gateway.gateway import load_questions
from gateway.traffic import make_traffic

ROOT = Path(__file__).resolve().parent

STATE_LOCK = threading.Lock()
STATE: dict[str, Any] = {"gw": Gateway(), "seed": 1}

app = FastAPI(title="LLM Gateway")


class AskRequest(BaseModel):
    question: str = ""


class ReplayRequest(BaseModel):
    n: int = 200


class ResetRequest(BaseModel):
    guard: bool = True


def stats(gw: Gateway | None = None) -> dict[str, Any]:
    target = gw or STATE["gw"]
    with target._log_lock:
        entries = list(target.log)
    if not entries:
        return dict(n=0)
    lat = np.array([r["latency_ms"] for r in entries], dtype=float)
    cost = float(sum(r["cost_usd"] for r in entries))
    base = float(sum(r["baseline_cost_usd"] for r in entries))
    split = {m: int(sum(r["model"] == m for r in entries)) for m in ("cache", "small", "large")}
    step = max(1, len(entries) // 200)
    cum_cost = [float(x) for x in np.cumsum([r["cost_usd"] for r in entries])[::step]]
    cum_base = [float(x) for x in np.cumsum([r["baseline_cost_usd"] for r in entries])[::step]]
    return dict(
        n=len(entries),
        cost=cost,
        baseline=base,
        savings=float(1 - cost / base) if base else 0.0,
        hit_rate=float(split["cache"] / len(entries)),
        p50=float(np.percentile(lat, 50)),
        p95=float(np.percentile(lat, 95)),
        accuracy=float(np.mean([r["correct"] for r in entries])),
        split=split,
        wrong_cache_hits=int(sum(r["wrong_cache_hit"] for r in entries)),
        blocked=int(sum(r.get("cache_reason") == "blocked by slot guard" for r in entries)),
        cum_cost=cum_cost,
        cum_base=cum_base,
        latencies=[int(round(x)) for x in lat[-500:]],
        guard=target.cache.guard if target.cache else None,
    )


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/stats")
def get_stats() -> dict[str, Any]:
    with STATE_LOCK:
        gw = STATE["gw"]
    return stats(gw)


@app.get("/api/log")
def get_log() -> list[dict[str, Any]]:
    with STATE_LOCK:
        gw = STATE["gw"]
    with gw._log_lock:
        entries = list(gw.log)
    return entries[-25:][::-1]


@app.get("/api/examples")
def get_examples() -> list[str]:
    qs = load_questions()
    return [q["train_variants"][0] for q in qs][:40]


@app.post("/api/ask")
async def post_ask(req: AskRequest) -> Any:
    q = req.question.strip()[:500]
    if not q:
        return JSONResponse({"error": "empty question"}, status_code=400)
    with STATE_LOCK:
        gw = STATE["gw"]
    return await gw.ask(q)


@app.post("/api/replay")
async def post_replay(req: ReplayRequest) -> dict[str, Any]:
    n = max(1, min(req.n, 3000))
    with STATE_LOCK:
        gw = STATE["gw"]
        STATE["seed"] += 1
        seed = STATE["seed"]
    for t in make_traffic(load_questions(), n=n, seed=seed):
        await gw.ask(t)
    return {"ok": True, "n": n}


@app.post("/api/reset")
def post_reset(req: ResetRequest) -> dict[str, bool]:
    with STATE_LOCK:
        STATE["gw"] = Gateway(guard=req.guard)
    return {"ok": True}


app.mount("/", StaticFiles(directory=str(ROOT / "web"), html=True), name="web")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 8000))
    uvicorn.run(app, host="127.0.0.1", port=port)
