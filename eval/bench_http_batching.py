"""Benchmark live-mode dense-embedder HTTP concurrency: sync event loop vs CPU pool + batching.

Runs real FastAPI `server:app` over loopback HTTP (`uvicorn`) with `all-MiniLM-L6-v2`,
two-stage slot guard, and an instant async mock provider (isolating gateway + CPU cost).

Usage:
    .venv/bin/python eval/bench_http_batching.py --json-out eval/http_batching_results.json
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import httpx
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from eval.load_test import _free_port, get_machine_specs, run_load_test  # noqa: E402
from gateway.evaluator import load_questions  # noqa: E402
from gateway.traffic import make_traffic  # noqa: E402


def _build_live_gateway(mode: str, preload_db: str, emb: Any = None) -> Any:
    import server
    from gateway import Gateway
    from gateway.providers import Completion
    from gateway.text import SentenceTransformerEmbedder

    class _FastMockProvider:
        def __init__(self, tier: str) -> None:
            self.tier = tier

        async def complete(self, messages: list[dict[str, Any]], params: dict[str, Any] | None = None) -> Completion:
            q = str(messages[-1].get("content") or "")
            return Completion(
                text=f"[{self.tier}] ok: {q[:40]}",
                input_tokens=64,
                output_tokens=20,
                latency_ms=0.5,
                finish_reason="stop",
                model=f"mock-{self.tier}",
            )

    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    cfg["mode"] = "live"
    cfg["logging"] = {"db_url": f"sqlite:///{preload_db}"}
    if emb is None:
        emb = SentenceTransformerEmbedder(str(cfg["embedder"]["model_name"]), max_length=256)
        emb.embed("warmup embedding")
    gw = Gateway(
        providers={"small": _FastMockProvider("small"), "large": _FastMockProvider("large")},
        embedder=emb,
        config=cfg,
        policy="small",
        persist_logs=False,
    )

    if mode == "sync":

        async def _sync_embed(text: str) -> np.ndarray:
            return gw.embedder.embed(text)

        async def _sync_cpu(fn: Any, *args: Any) -> Any:
            return fn(*args)

        gw._embed_async = _sync_embed  # type: ignore[method-assign]
        gw._run_cpu = _sync_cpu  # type: ignore[method-assign]

    with server.STATE_LOCK:
        server.STATE["mode"] = "live"
        server.STATE["ev"] = None
        server.STATE["gw"] = gw
        server.STATE["key_store"] = None
    return gw


def _serve_worker(mode: str, port: int, preload_db: str) -> None:
    """Entry point invoked in a clean child process to host FastAPI over uvicorn."""
    import uvicorn

    import server

    _build_live_gateway(mode, preload_db)
    uvicorn.run(server.app, host="127.0.0.1", port=port, log_level="warning")


def _spawn_bench_server(mode: str, port: int, db_path: Path) -> subprocess.Popen[str]:
    env = os.environ.copy()
    env["GATEWAY_REQUIRE_AUTH"] = "false"
    proc = subprocess.Popen(
        [sys.executable, str(Path(__file__).resolve()), "--_worker", mode, "--_port", str(port), "--_db", str(db_path)],
        cwd=str(ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    deadline = time.perf_counter() + 45.0
    url = f"http://127.0.0.1:{port}/healthz"
    while time.perf_counter() < deadline:
        if proc.poll() is not None:
            err = proc.stderr.read() if proc.stderr else ""
            raise RuntimeError(f"bench server exited early ({proc.returncode}): {err}")
        try:
            if httpx.get(url, timeout=1.0).status_code == 200:
                return proc
        except Exception:
            time.sleep(0.15)
    proc.terminate()
    raise TimeoutError("Timed out waiting for bench server")


async def _run_asgi_bench(prompts: list[str], *, concurrency: int, warmup: int) -> dict[str, Any]:
    import server

    transport = httpx.ASGITransport(app=server.app)
    lats: list[float] = []
    errors = 0
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver", timeout=30.0) as client:
        for q in prompts[:warmup]:
            await client.post("/api/ask", json={"question": q})
        sem = asyncio.Semaphore(max(1, concurrency))

        async def _one(q: str) -> None:
            nonlocal errors
            async with sem:
                t0 = time.perf_counter()
                r = await client.post("/api/ask", json={"question": q})
                dt = (time.perf_counter() - t0) * 1000.0
                if r.status_code != 200:
                    errors += 1
                    return
                lats.append(dt)

        t_start = time.perf_counter()
        await asyncio.gather(*(_one(q) for q in prompts))
        elapsed = max(1e-6, time.perf_counter() - t_start)

    arr = np.array(lats, dtype=float)
    return {
        "requests": len(prompts),
        "concurrency": concurrency,
        "ok": len(lats),
        "errors": errors,
        "elapsed_s": round(elapsed, 3),
        "throughput_rps": round(len(lats) / elapsed, 1),
        "p50_ms": round(float(np.percentile(arr, 50)), 2) if lats else None,
        "p95_ms": round(float(np.percentile(arr, 95)), 2) if lats else None,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--json-out", default="eval/http_batching_results.json")
    parser.add_argument("--concurrencies", default="1,8,64")
    parser.add_argument("--requests-c1", type=int, default=200)
    parser.add_argument("--requests-multi", type=int, default=400)
    parser.add_argument("--_worker", choices=["sync", "pool"], default=None)
    parser.add_argument("--_port", type=int, default=0)
    parser.add_argument("--_db", default="")
    args = parser.parse_args()

    if args._worker is not None:
        _serve_worker(args._worker, args._port, args._db)
        return

    from gateway.text import SentenceTransformerEmbedder

    specs = get_machine_specs()
    concurrencies = [int(x.strip()) for x in args.concurrencies.split(",") if x.strip()]
    questions = load_questions()
    report: dict[str, Any] = {"machine_specs": specs, "modes": {}, "asgi": {}}

    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    shared_emb = SentenceTransformerEmbedder(str(cfg["embedder"]["model_name"]), max_length=256)
    shared_emb.embed("warmup embedding")

    for mode in ("sync", "pool"):
        report["asgi"][mode] = {}
        for c in concurrencies:
            n_req = args.requests_c1 if c == 1 else args.requests_multi
            prompts = make_traffic(questions, n=n_req, seed=42)
            with tempfile.TemporaryDirectory() as tmp:
                gw = _build_live_gateway(mode, str(Path(tmp) / "asgi_logs.db"), emb=shared_emb)
                try:
                    res = asyncio.run(_run_asgi_bench(prompts, concurrency=c, warmup=30))
                finally:
                    gw.close()
            report["asgi"][mode][str(c)] = res
            print(
                f"[asgi-{mode:4s}] c={c:2d} n={n_req}: {res['throughput_rps']:7.1f} req/s  "
                f"p50={res['p50_ms']:6.2f}ms  p95={res['p95_ms']:6.2f}ms  errors={res['errors']}",
                flush=True,
            )

    for mode in ("sync", "pool"):
        report["modes"][mode] = {}
        for c in concurrencies:
            n_req = args.requests_c1 if c == 1 else args.requests_multi
            prompts = make_traffic(questions, n=n_req, seed=42)
            with tempfile.TemporaryDirectory() as tmp:
                port = _free_port()
                proc = _spawn_bench_server(mode, port, Path(tmp) / "logs.db")
                try:
                    res = asyncio.run(
                        run_load_test(
                            f"http://127.0.0.1:{port}",
                            prompts,
                            concurrency=c,
                            warmup=30,
                            endpoint="ask",
                        )
                    )
                finally:
                    proc.terminate()
                    try:
                        proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        proc.kill()
            report["modes"][mode][str(c)] = res
            print(
                f"[http-{mode:4s}] c={c:2d} n={n_req}: {res['throughput_rps']:7.1f} req/s  "
                f"p50={res['p50_ms']:6.2f}ms  p95={res['p95_ms']:6.2f}ms  errors={res['errors']}",
                flush=True,
            )

    out_path = ROOT / args.json_out
    out_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"Saved -> {out_path}")


if __name__ == "__main__":
    main()
