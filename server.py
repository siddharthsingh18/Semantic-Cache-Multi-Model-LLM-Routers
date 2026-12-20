"""Run the dashboard and OpenAI-compatible proxy:  python server.py   then open http://localhost:8000"""

from __future__ import annotations

import asyncio
import csv
import hmac
import io
import json
import mimetypes
import os
import sys
import threading
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal

import numpy as np
import uvicorn
from fastapi import FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from gateway import CircuitOpenError, DeadlineExceededError, Gateway
from gateway.auth import ApiKeyStore, KeyRecord
from gateway.benchmarks import load_benchmarks
from gateway.evaluator import SimulatedEvaluator, load_questions
from gateway.gateway import OverloadedError
from gateway.privacy import PiiBlockedError, warm_presidio
from gateway.providers import build_providers_from_config
from gateway.state_store import resolve_redis_client
from gateway.stream_hub import StreamCapacityError, TelemetryStreamHub, format_sse
from gateway.text import build_embedder_from_config, verify_embedder_startup
from gateway.traffic import make_traffic

ROOT = Path(__file__).resolve().parent
FRONTEND_DIST = ROOT / "frontend" / "dist"

# Ensure webfont and module extensions resolve consistently in minimal container images.
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("font/woff", ".woff")
mimetypes.add_type("font/woff2", ".woff2")

_ALLOWED_CHAT_FIELDS = {"messages", "model", "temperature", "max_tokens", "stream", "n"}


def validate_multiworker_config(
    cfg: dict[str, Any],
    *,
    workers: int | None = None,
    auth_db_url: str | None = None,
) -> int:
    """Refuse multi-worker startup when stateful components use process-local stores."""
    if workers is not None:
        eff_workers = int(workers)
    else:
        raw_w = os.environ.get("GATEWAY_WORKERS") or os.environ.get("WEB_CONCURRENCY") or "1"
        try:
            eff_workers = int(raw_w)
        except ValueError as exc:
            raise RuntimeError(f"Invalid worker count {raw_w!r}: expected integer >= 1") from exc

    if eff_workers <= 1:
        return max(1, eff_workers)

    c_cfg = cfg.get("cache", {}) if isinstance(cfg, dict) else {}
    cache_enabled = bool(c_cfg.get("enabled", True)) and not bool(c_cfg.get("semantic_cache_disabled", False))
    cache_backend = (os.environ.get("GATEWAY_CACHE_BACKEND") or str(c_cfg.get("backend", "memory"))).strip().lower()
    redis_url = (
        os.environ.get("REDIS_URL")
        or ((cfg.get("state") or {}).get("redis_url") if isinstance(cfg, dict) else None)
        or (c_cfg.get("redis_url") if isinstance(c_cfg, dict) else None)
    )

    if cache_enabled:
        if cache_backend in ("memory", "hnsw", "local"):
            raise RuntimeError(
                f"Multi-worker mode (workers={eff_workers}) cannot use process-local cache backend "
                f"{cache_backend!r}. Configure GATEWAY_CACHE_BACKEND=redis with REDIS_URL, or run 1 worker."
            )
        if cache_backend == "redis" and not redis_url:
            raise RuntimeError(
                f"Multi-worker mode (workers={eff_workers}) with cache backend 'redis' requires REDIS_URL."
            )

    l_cfg = cfg.get("logging", {}) if isinstance(cfg, dict) else {}
    persist_logs = bool(l_cfg.get("enabled", True))
    log_db_url = str(os.environ.get("GATEWAY_LOG_DB_URL") or l_cfg.get("db_url") or "").strip()
    if persist_logs and log_db_url.lower().startswith("sqlite"):
        raise RuntimeError(
            f"Multi-worker mode (workers={eff_workers}) cannot use local SQLite log store ({log_db_url!r}). "
            "Configure GATEWAY_LOG_DB_URL=postgresql://... or set logging.enabled=false."
        )

    eff_auth = (os.environ.get("GATEWAY_AUTH_DB_URL", "") if auth_db_url is None else auth_db_url).strip()
    if eff_auth:
        if eff_auth.lower().startswith("sqlite"):
            raise RuntimeError(
                f"Multi-worker mode (workers={eff_workers}) cannot use local SQLite auth store. "
                "Configure GATEWAY_AUTH_DB_URL=postgresql://... with REDIS_URL."
            )
        if not redis_url:
            raise RuntimeError(
                f"Multi-worker mode (workers={eff_workers}) with API key auth enabled requires REDIS_URL "
                "for shared rate limits and budget reservations."
            )
    return eff_workers


def _attach_stream_sink(gw: Gateway, hub: TelemetryStreamHub) -> None:
    def _sink(event_type: str, payload: dict[str, Any], tenant_id: str | None) -> None:
        hub.publish(event_type, payload, tenant_id=tenant_id)
        if event_type == "log":
            hub.publish("stats", {"stats": stats(gw), "entry": payload}, tenant_id=tenant_id)

    gw.set_event_sink(_sink)


def _build_initial_state() -> dict[str, Any]:
    cfg_file = Path(os.environ.get("GATEWAY_CONFIG_PATH") or (ROOT / "config.json"))
    cfg = json.loads(cfg_file.read_text())
    auth_url = os.environ.get("GATEWAY_AUTH_DB_URL", "").strip()
    validate_multiworker_config(cfg, auth_db_url=auth_url)
    redis_cli = resolve_redis_client(cfg) if auth_url else None
    key_store = ApiKeyStore(db_url=auth_url, redis_client=redis_cli) if auth_url else None
    max_request_bytes = int(cfg.get("server", {}).get("max_request_bytes", 65536))
    srv_cfg = cfg.get("server", {}) if isinstance(cfg, dict) else {}
    hub_redis = resolve_redis_client(cfg)
    stream_hub = TelemetryStreamHub(
        max_connections=int(srv_cfg.get("sse_max_connections", 64)),
        subscriber_queue_size=int(srv_cfg.get("sse_queue_size", 64)),
        heartbeat_s=float(srv_cfg.get("sse_heartbeat_s", 15.0)),
        redis_client=hub_redis,
    )
    persist_logs = bool((cfg.get("logging") or {}).get("enabled", True))
    mode = cfg.get("mode", "simulated")
    if mode == "live":
        emb = build_embedder_from_config(cfg, mode="live")
        verify_embedder_startup(emb)
        r_cfg = cfg.get("router", {})
        live_policy = str(r_cfg.get("default_live_policy") or r_cfg.get("default_policy") or "large")
        gw_live = Gateway(
            providers=build_providers_from_config(cfg),
            embedder=emb,
            config=cfg,
            policy=live_policy,
            persist_logs=persist_logs,
        )
        _attach_stream_sink(gw_live, stream_hub)
        return {
            "mode": "live",
            "ev": None,
            "gw": gw_live,
            "key_store": key_store,
            "stream_hub": stream_hub,
            "max_request_bytes": max_request_bytes,
            "seed": 1,
        }
    ev = SimulatedEvaluator(config=cfg)
    r_cfg = cfg.get("router", {})
    dash_policy = os.environ.get("GATEWAY_POLICY") or str(
        r_cfg.get("default_policy") or r_cfg.get("default_live_policy") or "large"
    )
    gw_sim = ev.build_gateway(policy=dash_policy)
    if not persist_logs and gw_sim.log_store is not None:
        gw_sim.log_store.close()
        gw_sim.log_store = None
    _attach_stream_sink(gw_sim, stream_hub)
    return {
        "mode": "simulated",
        "ev": ev,
        "gw": gw_sim,
        "key_store": key_store,
        "stream_hub": stream_hub,
        "max_request_bytes": max_request_bytes,
        "seed": 1,
    }


STATE_LOCK = threading.Lock()
STATE: dict[str, Any] = _build_initial_state()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    with STATE_LOCK:
        gw_start = STATE.get("gw")
        hub_start = STATE.get("stream_hub")
    if hub_start is not None:
        hub_start.start_redis_listener()
    if (
        gw_start is not None
        and gw_start.privacy_policy.detector_enabled
        and gw_start.privacy_policy.detector_backend == "presidio"
    ):
        await asyncio.to_thread(warm_presidio)
    try:
        yield
    finally:
        with STATE_LOCK:
            gw = STATE.get("gw")
            ks = STATE.get("key_store")
            hub = STATE.get("stream_hub")
        if hub is not None:
            hub.stop()
        if gw is not None and hasattr(gw, "close"):
            gw.close()
        if ks is not None and hasattr(ks, "close"):
            ks.close()


app = FastAPI(title="LLM Gateway", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=500)


def _max_request_bytes() -> int:
    env_limit = os.environ.get("GATEWAY_MAX_REQUEST_BYTES")
    if env_limit is not None and env_limit.strip():
        return max(1, int(env_limit))
    return max(1, int(STATE.get("max_request_bytes", 65536)))


@app.middleware("http")
async def enforce_request_size_limit(request: Request, call_next: Any) -> Any:
    limit = _max_request_bytes()
    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            if int(content_length) > limit:
                return JSONResponse({"error": "Payload too large"}, status_code=413)
        except ValueError:
            return JSONResponse({"error": "Invalid Content-Length header"}, status_code=400)

    if request.method in {"POST", "PUT", "PATCH"}:
        chunks: list[bytes] = []
        total = 0
        async for chunk in request.stream():
            total += len(chunk)
            if total > limit:
                return JSONResponse({"error": "Payload too large"}, status_code=413)
            chunks.append(chunk)
        request._body = b"".join(chunks)

    return await call_next(request)


class AskRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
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


class ReviewRequest(BaseModel):
    response_id: str | None = None
    cache_entry_id: str | None = None
    verdict: Literal["valid_hit", "wrong_hit", "small_ok", "needs_large", "dismiss"]
    unquarantine: bool = False
    purge: bool = False
    notes: str = ""
    reviewer: str = "operator"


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
    bucket_count = min(24, len(entries))
    hit_series: list[float] = []
    for i in range(bucket_count):
        start = (i * len(entries)) // bucket_count
        end = max(start + 1, ((i + 1) * len(entries)) // bucket_count)
        window = entries[start:end]
        hits = sum(1 for r in window if r.get("cache_hit") or r.get("model") == "cache")
        hit_series.append(round(hits / len(window), 4))
    measured = [r["correct"] for r in entries if r["correct"] is not None]
    accuracy = float(np.mean(measured)) if measured else None
    wrong_hits = int(sum(bool(r.get("wrong_cache_hit")) for r in entries)) if measured else None
    accuracy_estimate = target.get_shadow_summary()
    return dict(
        n=len(entries),
        cost=cost,
        baseline=base,
        baseline_cost_estimated=any(r.get("baseline_cost_estimated") for r in entries),
        savings=float(1 - cost / base) if base else 0.0,
        hit_rate=float(split["cache"] / len(entries)),
        hit_series=hit_series,
        p50=float(np.percentile(lat, 50)),
        p95=float(np.percentile(lat, 95)),
        accuracy=accuracy,
        accuracy_estimate=accuracy_estimate,
        split=split,
        wrong_cache_hits=wrong_hits,
        blocked=int(sum(r.get("cache_reason") == "blocked by slot guard" for r in entries)),
        cache_errors=target.cache.errors if target.cache else 0,
        cum_cost=cum_cost,
        cum_base=cum_base,
        latencies=[int(round(x)) for x in lat[-500:]],
        guard=target.cache.guard if target.cache else None,
    )


def _extract_api_key(request: Request) -> str | None:
    presented = request.headers.get("X-API-Key")
    if presented:
        return presented.strip() or None
    auth = request.headers.get("Authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip() or None
    return None


def _is_auth_required(ks: ApiKeyStore | None) -> bool:
    require_env = os.environ.get("GATEWAY_REQUIRE_AUTH", "").strip().lower() in {"1", "true", "yes"}
    return require_env or (ks is not None and ks.has_keys())


def _authorize_request(
    request: Request,
    ks: ApiKeyStore | None,
    *,
    enforce_rate_limit: bool = True,
) -> tuple[str, KeyRecord | None, JSONResponse | None]:
    if not _is_auth_required(ks):
        return request.headers.get("X-Tenant-ID", "default"), None, None
    if ks is None:
        return "", None, JSONResponse({"error": "API key required"}, status_code=401)
    raw_key = _extract_api_key(request)
    if not raw_key:
        return "", None, JSONResponse({"error": "API key required"}, status_code=401)
    rec = ks.authenticate(raw_key)
    if rec is None:
        return "", None, JSONResponse({"error": "Invalid or inactive API key"}, status_code=403)
    if enforce_rate_limit:
        allowed, retry_after = ks.check_rate_limit(rec)
        if not allowed:
            return (
                "",
                None,
                JSONResponse(
                    {"error": "Rate limit exceeded"},
                    status_code=429,
                    headers={"Retry-After": str(retry_after)},
                ),
            )
    return rec.tenant_id, rec, None


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/metrics")
def metrics() -> PlainTextResponse:
    with STATE_LOCK:
        gw: Gateway = STATE["gw"]
    return PlainTextResponse(
        gw.metrics.render_prometheus(),
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )


@app.get("/api/stats")
def get_stats() -> dict[str, Any]:
    with STATE_LOCK:
        gw = STATE["gw"]
    return stats(gw)


@app.get("/api/stream")
async def stream_telemetry(request: Request, last_event_id: str | None = None) -> Any:
    with STATE_LOCK:
        ks: ApiKeyStore | None = STATE.get("key_store")
        hub: TelemetryStreamHub | None = STATE.get("stream_hub")
    if hub is None:
        return JSONResponse({"error": "Stream hub unavailable"}, status_code=503)

    admin_status = _admin_token_status(request)
    if admin_status == "invalid":
        return JSONResponse({"error": "Invalid admin credentials"}, status_code=403)
    is_admin = admin_status == "ok"

    tenant_id: str | None = None
    if not is_admin:
        tid, _, err_resp = _authorize_request(request, ks, enforce_rate_limit=False)
        if err_resp is not None:
            return err_resp
        tenant_id = tid
    elif request.query_params.get("tenant_id"):
        tenant_id = request.query_params.get("tenant_id")

    raw_last = request.headers.get("Last-Event-ID") or last_event_id
    parsed_last: int | None = None
    if raw_last is not None and str(raw_last).strip():
        try:
            parsed_last = int(str(raw_last).strip())
        except ValueError:
            parsed_last = None

    try:
        sub, replay = hub.subscribe(
            last_event_id=parsed_last,
            tenant_id=tenant_id,
            is_admin=is_admin,
        )
    except StreamCapacityError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503, headers={"Retry-After": "5"})

    async def event_generator() -> AsyncIterator[str]:
        try:
            if sub.missed_history or not replay:
                with STATE_LOCK:
                    cur_gw = STATE["gw"]
                yield format_sse(
                    hub.next_event_id(),
                    "snapshot",
                    {"stats": stats(cur_gw), "ts": time.time()},
                )
            if not sub.missed_history and replay:
                for eid, ev_type, payload in replay:
                    yield format_sse(eid, ev_type, payload)

            while True:
                if await request.is_disconnected():
                    break
                try:
                    item = await asyncio.wait_for(sub.queue.get(), timeout=hub.heartbeat_s)
                except asyncio.TimeoutError:
                    yield ": heartbeat\n\n"
                    continue
                if item is None:
                    break
                if sub.overflow:
                    while not sub.queue.empty():
                        try:
                            sub.queue.get_nowait()
                        except asyncio.QueueEmpty:
                            break
                    sub.overflow = False
                    with STATE_LOCK:
                        cur_gw = STATE["gw"]
                    yield format_sse(
                        hub.next_event_id(),
                        "snapshot",
                        {"stats": stats(cur_gw), "ts": time.time(), "backpressure_snapshot": True},
                    )
                    continue
                eid, ev_type, payload = item
                yield format_sse(eid, ev_type, payload)
        finally:
            hub.unsubscribe(sub.sub_id)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/benchmarks")
def get_benchmarks() -> dict[str, Any]:
    return load_benchmarks(ROOT)


def _filter_memory_logs(
    entries: list[dict[str, Any]],
    *,
    cursor: int | None,
    limit: int,
    tier: str | None,
    cache_status: str | None,
    error: bool | None,
    tenant: str | None,
    since: float | None,
    until: float | None,
    search: str | None,
) -> dict[str, Any]:
    """Filter and cursor-paginate in-memory gateway logs when no durable DB store is attached."""
    indexed = list(enumerate(entries, start=1))
    matched: list[tuple[int, dict[str, Any]]] = []
    q_low = search.strip().lower() if search else None
    cs = cache_status.strip().lower() if cache_status else None
    for idx, rec in reversed(indexed):
        if tier and rec.get("model") != tier:
            continue
        if cs == "hit" and not rec.get("cache_hit"):
            continue
        if cs == "blocked" and rec.get("cache_reason") != "blocked by slot guard":
            continue
        if cs == "miss" and rec.get("cache_hit"):
            continue
        has_err = bool(rec.get("error"))
        if error is True and not has_err:
            continue
        if error is False and has_err:
            continue
        if tenant and rec.get("tenant_id", "default") != tenant:
            continue
        ts_val = float(rec.get("ts") or 0.0)
        if since is not None and ts_val < since:
            continue
        if until is not None and ts_val > until:
            continue
        if (
            q_low
            and q_low not in str(rec.get("question") or "").lower()
            and q_low not in str(rec.get("answer") or "").lower()
        ):
            continue
        matched.append((idx, rec))
    total = len(matched)
    if cursor is not None:
        matched = [(idx, rec) for idx, rec in matched if idx < cursor]
    has_more = len(matched) > limit
    page = matched[:limit]
    items = [{**rec, "log_id": idx} for idx, rec in page]
    next_cursor = page[-1][0] if has_more and page else None
    return {"items": items, "next_cursor": next_cursor, "has_more": has_more, "total_matched": total}


@app.get("/api/log")
def get_log(
    cursor: int | None = None,
    limit: int = 25,
    tier: str | None = None,
    cache_status: str | None = None,
    error: bool | None = None,
    tenant: str | None = None,
    since: float | None = None,
    until: float | None = None,
    q: str | None = None,
    search: str | None = None,
    format: Literal["json", "paginated", "csv", "ndjson"] = "json",
    paginated: bool = False,
) -> Any:
    capped_limit = max(1, min(int(limit), 200))
    query_text = q if q is not None else search
    with STATE_LOCK:
        gw: Gateway = STATE["gw"]
    if gw.log_store is not None:
        try:
            gw.log_store.flush(timeout=0.5)
            page = gw.log_store.query_logs(
                cursor=cursor,
                limit=capped_limit,
                tier=tier,
                cache_status=cache_status,
                error_only=error,
                tenant_id=tenant,
                since_ts=since,
                until_ts=until,
                search=query_text,
            )
        except Exception:
            with gw._log_lock:
                mem_entries = list(gw.log)
            page = _filter_memory_logs(
                mem_entries,
                cursor=cursor,
                limit=capped_limit,
                tier=tier,
                cache_status=cache_status,
                error=error,
                tenant=tenant,
                since=since,
                until=until,
                search=query_text,
            )
    else:
        with gw._log_lock:
            mem_entries = list(gw.log)
        page = _filter_memory_logs(
            mem_entries,
            cursor=cursor,
            limit=capped_limit,
            tier=tier,
            cache_status=cache_status,
            error=error,
            tenant=tenant,
            since=since,
            until=until,
            search=query_text,
        )

    items = page["items"]
    if format == "csv":
        buf = io.StringIO()
        fieldnames = [
            "log_id",
            "ts",
            "tenant_id",
            "response_id",
            "cache_entry_id",
            "model",
            "provider_model",
            "cache_hit",
            "cache_similarity",
            "cache_reason",
            "p_hard",
            "cost_usd",
            "baseline_cost_usd",
            "latency_ms",
            "question",
            "answer",
            "error",
        ]
        writer = csv.DictWriter(buf, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()
        for row in items:
            writer.writerow(row)
        return Response(
            content=buf.getvalue(),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="gateway_logs.csv"'},
        )
    if format == "ndjson":
        body = "".join(json.dumps(row) + "\n" for row in items)
        return Response(
            content=body,
            media_type="application/x-ndjson; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="gateway_logs.ndjson"'},
        )

    headers = {"X-Total-Count": str(page["total_matched"])}
    if page["next_cursor"] is not None:
        headers["X-Next-Cursor"] = str(page["next_cursor"])
    if paginated or format == "paginated":
        return JSONResponse(page, headers=headers)
    return JSONResponse(items, headers=headers)


@app.get("/api/examples")
def get_examples() -> list[str]:
    qs = load_questions()
    return [q["train_variants"][0] for q in qs][:40]


@app.get("/api/config")
def get_config() -> dict[str, Any]:
    with STATE_LOCK:
        gw: Gateway = STATE["gw"]
    cfg_models = gw.cfg.get("models", {})
    router_cfg = gw.cfg.get("router", {})
    tiers = []
    for name in gw.models.keys():
        spec = cfg_models.get(name, {}) if isinstance(cfg_models, dict) else {}
        tiers.append(
            {
                "key": name,
                "label": name.replace("_", " ").replace("-", " ").title(),
                "provider_model": str(spec.get("model") or getattr(gw.models[name], "model_name", "") or name),
                "usd_per_m_input": float(spec.get("usd_per_m_input", 0.0)),
                "usd_per_m_output": float(spec.get("usd_per_m_output", 0.0)),
            }
        )
    return {
        "mode": str(gw.cfg.get("mode", "simulated")),
        "policy": gw.policy,
        "router_experimental": bool(router_cfg.get("experimental", True)),
        "guard": bool(gw.cache.guard) if gw.cache is not None else None,
        "cache_enabled": gw.cache is not None,
        "cache_domain": gw.slot_extractor.domain,
        "domain_warning": gw.domain_cache_warning,
        "cache_threshold": float(gw.cache.threshold) if gw.cache is not None else None,
        "router_threshold": float(router_cfg.get("threshold", 0.5)),
        "embedder_name": gw.embedder_name,
        "embedder_version": gw.embedder_version,
        "privacy": {
            "detector_enabled": gw.privacy_policy.detector_enabled,
            "detector_backend": gw.privacy_policy.detector_backend,
            "detector_budget_ms": gw.privacy_policy.detector_budget_ms,
            "block_before_provider": gw.privacy_policy.block_before_provider,
            "mask_before_provider": gw.privacy_policy.mask_before_provider,
            "redact_logs": gw.privacy_policy.redact_logs,
        },
        "shadow_eval": {
            "enabled": gw.shadow_eval_enabled,
            "sample_rate": gw.shadow_sample_rate,
            "daily_spend_cap_usd": gw.shadow_daily_spend_cap_usd,
            "judge_tier": gw.shadow_judge_tier,
            "estimated_call_cost_usd": round(
                gw.estimate_request_cost("Representative prompt for shadow estimation", requested_model="large"),
                6,
            ),
        },
        "tiers": tiers,
    }


@app.post("/api/ask")
async def post_ask(req: AskRequest, request: Request) -> Any:
    q = req.question.strip()[:500]
    if not q:
        return JSONResponse({"error": "empty question"}, status_code=400)
    with STATE_LOCK:
        ev = STATE["ev"]
        gw: Gateway = STATE["gw"]
        ks: ApiKeyStore | None = STATE.get("key_store")

    tenant_id, key_rec, err_resp = _authorize_request(request, ks, enforce_rate_limit=True)
    if err_resp is not None:
        return err_resp

    res_id: str | None = None
    if ks is not None and key_rec is not None:
        est_cost = gw.estimate_request_cost(q, requested_model="auto")
        res_id, ok = ks.reserve_spend(key_rec, est_cost)
        if not ok:
            return JSONResponse({"error": "Monthly spend cap exceeded"}, status_code=402)

    actual_cost = 0.0
    try:
        if ev is not None:
            rec = await ev.ask(gw, q, tenant_id=tenant_id)
        else:
            rec = await gw.ask(q, tenant_id=tenant_id)
        actual_cost = float(rec.get("cost_usd", 0.0))
        return rec
    except PiiBlockedError as exc:
        return JSONResponse({"error": str(exc), "entities": exc.entities}, status_code=422)
    except OverloadedError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503, headers={"Retry-After": "1"})
    finally:
        if ks is not None and res_id is not None:
            ks.settle_spend(res_id, actual_cost)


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
        ks: ApiKeyStore | None = STATE.get("key_store")

    admin_status = _admin_token_status(request)
    caller_tenant: str | None = None
    meta = gw.get_response_meta(req.response_id)

    if admin_status == "invalid":
        return JSONResponse({"error": "Invalid admin credentials"}, status_code=403)
    if admin_status != "ok":
        if _is_auth_required(ks):
            caller_tenant, _, err_resp = _authorize_request(request, ks, enforce_rate_limit=False)
            if err_resp is not None:
                return err_resp
        else:
            caller_tenant = request.headers.get("X-Tenant-ID")
        if caller_tenant is None:
            return JSONResponse({"error": "Authentication or X-Tenant-ID required"}, status_code=401)
        if meta is None:
            return JSONResponse({"error": "Unknown response_id"}, status_code=404)
        if caller_tenant != meta["tenant_id"]:
            return JSONResponse({"error": "Tenant mismatch"}, status_code=403)

    if meta is None:
        if req.cache_entry_id:
            fb_res = gw.record_feedback(
                req.response_id,
                is_down,
                cache_entry_id=req.cache_entry_id,
                tenant_id=caller_tenant or "default",
            )
            return {
                "ok": True,
                "quarantined": fb_res["quarantined"],
                "response_id": req.response_id,
                "cache_entry_id": fb_res["cache_entry_id"],
            }
        return JSONResponse({"error": "Unknown response_id"}, status_code=404)

    if req.cache_entry_id is not None and req.cache_entry_id != meta["cache_entry_id"]:
        return JSONResponse({"error": "cache_entry_id does not match response_id"}, status_code=400)

    fb_res = gw.record_feedback(
        req.response_id,
        is_down,
        cache_entry_id=meta["cache_entry_id"],
        tenant_id=meta["tenant_id"],
    )
    return {
        "ok": True,
        "quarantined": fb_res["quarantined"],
        "response_id": req.response_id,
        "cache_entry_id": fb_res["cache_entry_id"],
    }


@app.get("/api/review")
def get_review_queue(request: Request, limit: int = 50) -> Any:
    with STATE_LOCK:
        gw: Gateway = STATE["gw"]
        ks: ApiKeyStore | None = STATE.get("key_store")

    admin_status = _admin_token_status(request)
    if admin_status == "invalid":
        return JSONResponse({"error": "Invalid admin credentials"}, status_code=403)

    scope_tenant: str | None = None
    if admin_status != "ok":
        if _is_auth_required(ks):
            caller_tenant, _, err_resp = _authorize_request(request, ks, enforce_rate_limit=False)
            if err_resp is not None:
                return err_resp
            scope_tenant = caller_tenant
        else:
            scope_tenant = request.headers.get("X-Tenant-ID")

    queue_items = gw.get_review_queue(limit=limit, tenant_id=scope_tenant)
    history_items = gw.get_review_history(limit=limit, tenant_id=scope_tenant)
    return {
        "queue": queue_items,
        "history": history_items,
        "pending_count": len(queue_items),
        "accuracy_estimate": gw.get_shadow_summary(),
    }


@app.post("/api/review")
def post_review_decision(req: ReviewRequest, request: Request) -> Any:
    if not req.cache_entry_id and not req.response_id:
        return JSONResponse({"error": "Provide cache_entry_id or response_id"}, status_code=400)

    with STATE_LOCK:
        gw: Gateway = STATE["gw"]
        ks: ApiKeyStore | None = STATE.get("key_store")
        hub: TelemetryStreamHub | None = STATE.get("stream_hub")

    admin_status = _admin_token_status(request)
    caller_tenant = "default"
    if admin_status == "invalid":
        return JSONResponse({"error": "Invalid admin credentials"}, status_code=403)
    if admin_status != "ok":
        if _is_auth_required(ks):
            tid, _, err_resp = _authorize_request(request, ks, enforce_rate_limit=False)
            if err_resp is not None:
                return err_resp
            caller_tenant = tid
        else:
            hdr_t = request.headers.get("X-Tenant-ID")
            if hdr_t:
                caller_tenant = hdr_t

    try:
        saved = gw.submit_review(
            verdict=req.verdict,
            cache_entry_id=req.cache_entry_id,
            response_id=req.response_id,
            tenant_id=caller_tenant,
            reviewer=req.reviewer,
            notes=req.notes,
            unquarantine=req.unquarantine,
            purge=req.purge,
        )
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)

    acc_est = gw.get_shadow_summary()
    if hub is not None:
        hub.publish("review", {"review": saved, "accuracy_estimate": acc_est}, tenant_id=saved.get("tenant_id"))
        hub.publish("stats", {"stats": stats(gw)}, tenant_id=saved.get("tenant_id"))
    return {"ok": True, "review": saved, "accuracy_estimate": acc_est}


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
async def post_replay(req: ReplayRequest, request: Request) -> Any:
    admin_status = _admin_token_status(request)
    if admin_status == "missing":
        return JSONResponse({"error": "Admin credentials required"}, status_code=401)
    if admin_status == "invalid":
        return JSONResponse({"error": "Invalid admin credentials"}, status_code=403)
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
def post_reset(req: ResetRequest, request: Request) -> Any:
    admin_status = _admin_token_status(request)
    if admin_status == "missing":
        return JSONResponse({"error": "Admin credentials required"}, status_code=401)
    if admin_status == "invalid":
        return JSONResponse({"error": "Invalid admin credentials"}, status_code=403)
    with STATE_LOCK:
        ev = STATE["ev"]
        old = STATE["gw"]
        hub = STATE.get("stream_hub")
        if ev is not None:
            new_gw = ev.build_gateway(guard=req.guard, policy=old.policy)
        else:
            new_gw = Gateway(
                providers=old.models,
                embedder=old.embedder,
                config=old.cfg,
                router=old.router,
                use_cache=old.cache is not None,
                guard=req.guard,
                policy=old.policy,
            )
        if hub is not None:
            _attach_stream_sink(new_gw, hub)
        STATE["gw"] = new_gw
    if old is not None and getattr(old, "log_store", None) is not None:
        try:
            old.log_store.flush(timeout=0.5)
            old.log_store.clear_logs()
        except Exception:
            pass
    if old is not None and hasattr(old, "close"):
        old.close()
    if hub is not None:
        hub.publish("snapshot", {"stats": stats(new_gw), "ts": time.time()})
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
        ks: ApiKeyStore | None = STATE.get("key_store")

    if req.model != "auto" and req.model not in gw.models:
        return JSONResponse(
            {"error": f"Unknown model '{req.model}'. Choose 'auto' or one of: {', '.join(sorted(gw.models))}"},
            status_code=400,
        )

    tenant_id, key_rec, err_resp = _authorize_request(request, ks, enforce_rate_limit=True)
    if err_resp is not None:
        return err_resp

    messages = [m.model_dump(exclude_none=True) for m in req.messages]
    prompt_text = "\n".join(str(m.get("content") or "") for m in messages if m.get("content"))

    res_id: str | None = None
    if ks is not None and key_rec is not None:
        est_cost = gw.estimate_request_cost(prompt_text, requested_model=req.model)
        res_id, ok = ks.reserve_spend(key_rec, est_cost)
        if not ok:
            return JSONResponse({"error": "Monthly spend cap exceeded"}, status_code=402)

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
        actual_cost = 0.0
        try:
            rec = await gw.chat_completions(messages, model=req.model, params=params or None, tenant_id=tenant_id)
            actual_cost = float(rec.get("cost_usd", 0.0))
        except PiiBlockedError as exc:
            return JSONResponse({"error": str(exc), "entities": exc.entities}, status_code=422)
        except DeadlineExceededError as exc:
            return JSONResponse({"error": str(exc)}, status_code=504)
        except TimeoutError as exc:
            return JSONResponse({"error": str(exc) or "Upstream timeout"}, status_code=504)
        except OverloadedError as exc:
            return JSONResponse({"error": str(exc)}, status_code=503, headers={"Retry-After": "1"})
        except CircuitOpenError as exc:
            return JSONResponse({"error": str(exc)}, status_code=503)
        except Exception as exc:
            return JSONResponse({"error": str(exc)}, status_code=502)
        finally:
            if ks is not None and res_id is not None:
                ks.settle_spend(res_id, actual_cost)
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

    try:
        prepared_privacy = await gw.prepare_input_privacy(messages, tenant_id=tenant_id)
    except PiiBlockedError as exc:
        if ks is not None and res_id is not None:
            ks.settle_spend(res_id, 0.0)
        return JSONResponse({"error": str(exc), "entities": exc.entities}, status_code=422)
    except OverloadedError as exc:
        if ks is not None and res_id is not None:
            ks.settle_spend(res_id, 0.0)
        return JSONResponse({"error": str(exc)}, status_code=503, headers={"Retry-After": "1"})

    async def sse_stream() -> AsyncIterator[str]:
        sent_role = False
        final_rec: dict[str, Any] | None = None
        try:
            async for ev in gw.stream_chat_completions(
                messages,
                model=req.model,
                params=params or None,
                tenant_id=tenant_id,
                prepared_privacy=prepared_privacy,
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
        finally:
            if ks is not None and res_id is not None:
                ks.settle_spend(res_id, float((final_rec or {}).get("cost_usd", 0.0)))

    return StreamingResponse(sse_stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


def _frontend_index_response(dist_root: Path) -> Response:
    index_file = dist_root / "index.html"
    if not index_file.is_file():
        return JSONResponse(
            {"error": "Frontend build not found; run 'npm --prefix frontend run build'."},
            status_code=503,
        )
    return FileResponse(
        index_file,
        media_type="text/html; charset=utf-8",
        headers={"Cache-Control": "no-cache, must-revalidate"},
    )


@app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False, response_model=None)
@app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False, response_model=None)
def serve_frontend(full_path: str = "") -> Response:
    rel = full_path.lstrip("/")
    if rel == "api" or rel.startswith("api/") or rel == "v1" or rel.startswith("v1/"):
        return JSONResponse({"error": "Not found"}, status_code=404)

    dist_root = FRONTEND_DIST.resolve()
    if rel in ("welcome", "welcome/"):
        try:
            welcome_file = (dist_root / "welcome.html").resolve()
            welcome_file.relative_to(dist_root)
        except ValueError:
            return JSONResponse({"error": "Forbidden"}, status_code=403)
        if welcome_file.is_file():
            return FileResponse(
                welcome_file,
                media_type="text/html; charset=utf-8",
                headers={"Cache-Control": "no-cache, must-revalidate"},
            )

    if rel and rel != "index.html":
        try:
            candidate = (dist_root / rel).resolve()
            candidate.relative_to(dist_root)
        except ValueError:
            return JSONResponse({"error": "Forbidden"}, status_code=403)

        if candidate.is_file():
            cache_control = (
                "public, max-age=31536000, immutable" if rel.startswith("assets/") else "no-cache, must-revalidate"
            )
            return FileResponse(candidate, headers={"Cache-Control": cache_control})

        if rel.startswith("assets/"):
            return JSONResponse({"error": "Asset not found"}, status_code=404)

    return _frontend_index_response(dist_root)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 8000))
    uvicorn.run(app, host="127.0.0.1", port=port)
