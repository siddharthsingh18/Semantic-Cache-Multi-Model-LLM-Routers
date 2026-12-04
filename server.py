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
from gateway.evaluator import SimulatedEvaluator, load_questions
from gateway.traffic import make_traffic

ROOT = Path(__file__).resolve().parent

STATE_LOCK = threading.Lock()
_DEFAULT_EV = SimulatedEvaluator()
STATE: dict[str, Any] = {"ev": _DEFAULT_EV, "gw": _DEFAULT_EV.build_gateway(), "seed": 1}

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
    measured = [r["correct"] for r in entries if r["correct"] is not None]
    accuracy = float(np.mean(measured)) if measured else None
    wrong_hits = int(sum(bool(r.get("wrong_cache_hit")) for r in entries)) if measured else None
    return dict(
        n=len(entries),
        cost=cost,
        baseline=base,
        baseline_cost_estimated=any(r.get("baseline_cost_estimated") for r in entries),
        savings=float(1 - cost / base) if base else 0.0,
        hit_rate=float(split["cache"] / len(entries)),
        p50=float(np.percentile(lat, 50)),
        p95=float(np.percentile(lat, 95)),
        accuracy=accuracy,
        split=split,
        wrong_cache_hits=wrong_hits,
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
        ev = STATE["ev"]
        gw = STATE["gw"]
    if ev is not None:
        return await ev.ask(gw, q)
    return await gw.ask(q)


@app.post("/api/replay")
async def post_replay(req: ReplayRequest) -> dict[str, Any]:
    n = max(1, min(req.n, 3000))
    with STATE_LOCK:
        ev = STATE["ev"]
        gw = STATE["gw"]
        STATE["seed"] += 1
        seed = STATE["seed"]
    for t in make_traffic(load_questions(), n=n, seed=seed):
        if ev is not None:
            await ev.ask(gw, t)
        else:
            await gw.ask(t)
    return {"ok": True, "n": n}


@app.post("/api/reset")
def post_reset(req: ResetRequest) -> dict[str, bool]:
    with STATE_LOCK:
        ev = STATE["ev"]
        if ev is not None:
            STATE["gw"] = ev.build_gateway(guard=req.guard)
        else:
            old = STATE["gw"]
            STATE["gw"] = Gateway(
                providers=old.models,
                embedder=old.embedder,
                config=old.cfg,
                router=old.router,
                use_cache=old.cache is not None,
                guard=req.guard,
                policy=old.policy,
            )
    return {"ok": True}


app.mount("/", StaticFiles(directory=str(ROOT / "web"), html=True), name="web")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 8000))
    uvicorn.run(app, host="127.0.0.1", port=port)
