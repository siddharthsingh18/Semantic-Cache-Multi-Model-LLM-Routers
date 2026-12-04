"""Run the dashboard and OpenAI-compatible proxy:  python server.py   then open http://localhost:8000"""

from __future__ import annotations

import hmac
import json
import os
import sys
import threading
import time
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any, Literal

import numpy as np
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from gateway import CircuitOpenError, DeadlineExceededError, Gateway
from gateway.evaluator import SimulatedEvaluator, load_questions
from gateway.providers import build_providers_from_config
from gateway.text import TFIDFEmbedder
from gateway.traffic import make_traffic

ROOT = Path(__file__).resolve().parent

_ALLOWED_CHAT_FIELDS = {"messages", "model", "temperature", "max_tokens", "stream", "n"}


def _build_initial_state() -> dict[str, Any]:
    cfg = json.loads((ROOT / "config.json").read_text())
    mode = cfg.get("mode", "simulated")
    if mode == "live":
        return {
            "mode": "live",
            "ev": None,
            "gw": Gateway(providers=build_providers_from_config(cfg), embedder=TFIDFEmbedder(), config=cfg),
            "seed": 1,
        }
    ev = SimulatedEvaluator(config=cfg)
    return {"mode": "simulated", "ev": ev, "gw": ev.build_gateway(), "seed": 1}


STATE_LOCK = threading.Lock()
STATE: dict[str, Any] = _build_initial_state()

app = FastAPI(title="LLM Gateway")


class AskRequest(BaseModel):
    question: str = ""


class ReplayRequest(BaseModel):
    n: int = 200


class ResetRequest(BaseModel):
    guard: bool = True


class FeedbackRequest(BaseModel):
    response_id: str
    thumbs_down: bool | None = None
    rating: str | int | None = None
    cache_entry_id: str | None = None


class AdminPurgeRequest(BaseModel):
    entry_id: str | None = None
    namespace: str | None = None


def _admin_token_status(request: Request) -> Literal["ok", "missing", "invalid"]:
    expected = os.environ.get("GATEWAY_ADMIN_TOKEN", "")
    presented = request.headers.get("X-Admin-Token")
    if presented is None:
        auth = request.headers.get("Authorization", "")
        if auth.lower().startswith("bearer "):
            presented = auth[7:].strip()
    if not presented:
        return "missing"
    if not expected or not hmac.compare_digest(presented, expected):
        return "invalid"
    return "ok"


class ChatMessage(BaseModel):
    model_config = ConfigDict(extra="allow")
    role: Literal["system", "user", "assistant", "tool"]
    content: str | None = None


class ChatCompletionsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    messages: list[ChatMessage] = Field(min_length=1)
    model: str = "auto"
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    max_tokens: int | None = Field(default=None, ge=1)
    n: int | None = Field(default=None, ge=1, le=16)
    stream: bool = False


def stats(gw: Gateway | None = None) -> dict[str, Any]:
    target = gw or STATE["gw"]
    with target._log_lock:
        entries = list(target.log)
    if not entries:
        return dict(n=0)
    lat = np.array([r["latency_ms"] for r in entries], dtype=float)
    cost = float(sum(r["cost_usd"] for r in entries))
    base = float(sum(r["baseline_cost_usd"] for r in entries))
    tier_names = ("cache", *dict.fromkeys(["small", "large", *target.models.keys()]))
    if len(target.models) != 2 or set(target.models) != {"small", "large"}:
        tier_names = ("cache", *target.models.keys())
    split = {m: int(sum(r["model"] == m for r in entries)) for m in tier_names}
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
        cache_errors=target.cache.errors if target.cache else 0,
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
async def post_ask(req: AskRequest, request: Request) -> Any:
    q = req.question.strip()[:500]
    if not q:
        return JSONResponse({"error": "empty question"}, status_code=400)
    tenant_id = request.headers.get("X-Tenant-ID", "default")
    with STATE_LOCK:
        ev = STATE["ev"]
        gw = STATE["gw"]
    if ev is not None:
        return await ev.ask(gw, q, tenant_id=tenant_id)
    return await gw.ask(q, tenant_id=tenant_id)


@app.post("/api/feedback")
def post_feedback(req: FeedbackRequest, request: Request) -> Any:
    if req.thumbs_down is not None:
        is_down = req.thumbs_down
    elif req.rating in ("down", "thumbs_down", -1):
        is_down = True
    elif req.rating in ("up", "thumbs_up", 1):
        is_down = False
    else:
        return JSONResponse({"error": "Provide thumbs_down (bool) or rating ('up'/'down')"}, status_code=400)

    with STATE_LOCK:
        gw: Gateway = STATE["gw"]

    admin_status = _admin_token_status(request)
    caller_tenant = request.headers.get("X-Tenant-ID")
    meta = gw.get_response_meta(req.response_id)

    if admin_status == "invalid":
        return JSONResponse({"error": "Invalid admin credentials"}, status_code=403)
    if admin_status != "ok":
        if caller_tenant is None:
            return JSONResponse({"error": "Authentication or X-Tenant-ID required"}, status_code=401)
        if meta is None:
            return JSONResponse({"error": "Unknown response_id"}, status_code=404)
        if caller_tenant != meta["tenant_id"]:
            return JSONResponse({"error": "Tenant mismatch"}, status_code=403)

    if meta is None:
        if is_down and req.cache_entry_id:
            quarantined = gw.quarantine_entry(req.cache_entry_id)
            return {
                "ok": True,
                "quarantined": quarantined,
                "response_id": req.response_id,
                "cache_entry_id": req.cache_entry_id,
            }
        return JSONResponse({"error": "Unknown response_id"}, status_code=404)

    if req.cache_entry_id is not None and req.cache_entry_id != meta["cache_entry_id"]:
        return JSONResponse({"error": "cache_entry_id does not match response_id"}, status_code=400)

    entry_id = meta["cache_entry_id"]
    quarantined = bool(is_down and entry_id and gw.quarantine_entry(entry_id))
    return {
        "ok": True,
        "quarantined": quarantined,
        "response_id": req.response_id,
        "cache_entry_id": entry_id,
    }


@app.post("/api/admin/purge")
def post_admin_purge(req: AdminPurgeRequest, request: Request) -> Any:
    admin_status = _admin_token_status(request)
    if admin_status == "missing":
        return JSONResponse({"error": "Admin credentials required"}, status_code=401)
    if admin_status == "invalid":
        return JSONResponse({"error": "Invalid admin credentials"}, status_code=403)
    if not req.entry_id and not req.namespace:
        return JSONResponse({"error": "Provide entry_id and/or namespace"}, status_code=400)

    with STATE_LOCK:
        gw: Gateway = STATE["gw"]

    deleted = 0
    if req.entry_id:
        deleted += 1 if gw.purge_entry(req.entry_id) else 0
    if req.namespace:
        deleted += gw.purge_namespace(req.namespace)
    return {
        "ok": True,
        "deleted_entries": deleted,
        "entry_id": req.entry_id,
        "namespace": req.namespace,
    }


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


@app.post("/v1/chat/completions")
async def post_chat_completions(request: Request) -> Any:
    try:
        raw = await request.json()
    except Exception:
        return JSONResponse({"error": "Invalid JSON body"}, status_code=400)
    if not isinstance(raw, dict):
        return JSONResponse({"error": "Request body must be a JSON object"}, status_code=400)

    unsupported = sorted(set(raw) - _ALLOWED_CHAT_FIELDS)
    if unsupported:
        return JSONResponse({"error": f"Unsupported field(s): {', '.join(unsupported)}"}, status_code=400)

    try:
        req = ChatCompletionsRequest.model_validate(raw)
    except ValidationError as exc:
        return JSONResponse({"error": f"Invalid request: {exc.errors()[0]['msg']}"}, status_code=400)

    with STATE_LOCK:
        gw: Gateway = STATE["gw"]

    if req.model != "auto" and req.model not in gw.models:
        return JSONResponse(
            {"error": f"Unknown model '{req.model}'. Choose 'auto' or one of: {', '.join(sorted(gw.models))}"},
            status_code=400,
        )

    messages = [m.model_dump(exclude_none=True) for m in req.messages]
    tenant_id = request.headers.get("X-Tenant-ID", "default")
    params: dict[str, Any] = {}
    if req.temperature is not None:
        params["temperature"] = req.temperature
    if req.max_tokens is not None:
        params["max_tokens"] = req.max_tokens
    if req.n is not None:
        params["n"] = req.n

    completion_id = f"chatcmpl-{uuid.uuid4().hex[:12]}"
    created = int(time.time())

    if not req.stream:
        try:
            rec = await gw.chat_completions(messages, model=req.model, params=params or None, tenant_id=tenant_id)
        except DeadlineExceededError as exc:
            return JSONResponse({"error": str(exc)}, status_code=504)
        except TimeoutError as exc:
            return JSONResponse({"error": str(exc) or "Upstream timeout"}, status_code=504)
        except CircuitOpenError as exc:
            return JSONResponse({"error": str(exc)}, status_code=503)
        except Exception as exc:
            return JSONResponse({"error": str(exc)}, status_code=502)
        body = {
            "id": completion_id,
            "object": "chat.completion",
            "created": created,
            "model": rec["model"],
            "response_id": rec["response_id"],
            "cache_entry_id": rec["cache_entry_id"],
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": rec["answer"]},
                    "finish_reason": rec.get("finish_reason", "stop"),
                }
            ],
            "usage": {
                "prompt_tokens": int(rec["input_tokens"]),
                "completion_tokens": int(rec["output_tokens"]),
                "total_tokens": int(rec["input_tokens"] + rec["output_tokens"]),
            },
        }
        headers = {
            "X-Gateway-Cache": "hit" if rec["cache_hit"] else "miss",
            "X-Gateway-Model": str(rec["model"]),
            "X-Gateway-Tokens-Estimated": str(bool(rec.get("tokens_estimated", False))).lower(),
            "X-Gateway-Response-ID": str(rec["response_id"]),
        }
        if rec.get("cache_entry_id") is not None:
            headers["X-Gateway-Cache-Entry-ID"] = str(rec["cache_entry_id"])
        return JSONResponse(body, headers=headers)

    async def sse_stream() -> AsyncIterator[str]:
        sent_role = False
        final_rec: dict[str, Any] | None = None
        async for ev in gw.stream_chat_completions(
            messages, model=req.model, params=params or None, tenant_id=tenant_id
        ):
            if ev["type"] == "delta":
                delta: dict[str, str] = {"content": ev["delta"]}
                if not sent_role:
                    delta["role"] = "assistant"
                    sent_role = True
                chunk = {
                    "id": completion_id,
                    "object": "chat.completion.chunk",
                    "created": created,
                    "model": req.model,
                    "choices": [{"index": 0, "delta": delta, "finish_reason": None}],
                    "usage": None,
                }
                yield f"data: {json.dumps(chunk)}\n\n"
            elif ev["type"] == "done":
                final_rec = ev["record"]

        assert final_rec is not None
        finish_chunk = {
            "id": completion_id,
            "object": "chat.completion.chunk",
            "created": created,
            "model": final_rec["model"],
            "choices": [{"index": 0, "delta": {}, "finish_reason": final_rec.get("finish_reason", "stop")}],
            "usage": None,
        }
        yield f"data: {json.dumps(finish_chunk)}\n\n"

        usage_chunk = {
            "id": completion_id,
            "object": "chat.completion.chunk",
            "created": created,
            "model": final_rec["model"],
            "response_id": final_rec["response_id"],
            "cache_entry_id": final_rec["cache_entry_id"],
            "choices": [],
            "usage": {
                "prompt_tokens": int(final_rec["input_tokens"]),
                "completion_tokens": int(final_rec["output_tokens"]),
                "total_tokens": int(final_rec["input_tokens"] + final_rec["output_tokens"]),
            },
        }
        yield f"data: {json.dumps(usage_chunk)}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(sse_stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


app.mount("/", StaticFiles(directory=str(ROOT / "web"), html=True), name="web")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 8000))
    uvicorn.run(app, host="127.0.0.1", port=port)
