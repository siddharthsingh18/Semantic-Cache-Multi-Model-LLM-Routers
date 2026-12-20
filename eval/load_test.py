"""HTTP load test against the FastAPI gateway (live URL or managed local uvicorn server)."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import platform
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import httpx
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from gateway.evaluator import load_questions  # noqa: E402
from gateway.traffic import make_traffic  # noqa: E402


def get_machine_specs() -> dict[str, Any]:
    cpu_model = platform.processor() or platform.machine()
    ram_gb: float | None = None
    system = platform.system()
    if system == "Darwin":
        try:
            brand = subprocess.check_output(["sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
            if brand:
                cpu_model = brand
        except Exception:
            pass
        try:
            mem_bytes = int(subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True).strip())
            ram_gb = round(mem_bytes / (1024**3), 1)
        except Exception:
            pass
    elif system == "Linux":
        try:
            for line in Path("/proc/cpuinfo").read_text().splitlines():
                if line.startswith("model name"):
                    cpu_model = line.split(":", 1)[1].strip()
                    break
        except Exception:
            pass
        try:
            for line in Path("/proc/meminfo").read_text().splitlines():
                if line.startswith("MemTotal:"):
                    kb = int(line.split()[1])
                    ram_gb = round(kb / (1024**2), 1)
                    break
        except Exception:
            pass

    return {
        "os": platform.platform(),
        "cpu": cpu_model,
        "cpu_cores": os.cpu_count() or 1,
        "ram_gb": ram_gb,
        "python": platform.python_version(),
    }


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _start_local_server(port: int, db_dir: str) -> subprocess.Popen[str]:
    env = os.environ.copy()
    env["GATEWAY_LOG_DB_URL"] = f"sqlite:///{Path(db_dir) / 'load_logs.db'}"
    env["GATEWAY_REQUIRE_AUTH"] = "false"
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "server:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--log-level",
            "warning",
        ],
        cwd=str(ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    deadline = time.perf_counter() + 20.0
    url = f"http://127.0.0.1:{port}/healthz"
    while time.perf_counter() < deadline:
        if proc.poll() is not None:
            err = proc.stderr.read() if proc.stderr else ""
            raise RuntimeError(f"uvicorn exited early ({proc.returncode}): {err}")
        try:
            r = httpx.get(url, timeout=1.0)
            if r.status_code == 200:
                return proc
        except Exception:
            time.sleep(0.1)
    proc.terminate()
    raise TimeoutError("Timed out waiting for local uvicorn server to become ready")


def _parse_ps_cputime_seconds(raw: str) -> float:
    """Parse ps `cputime` / `time` output like MM:SS.cc or HH:MM:SS or D-HH:MM:SS."""
    val = raw.strip()
    if not val:
        return 0.0
    days = 0
    if "-" in val:
        d_part, val = val.split("-", 1)
        days = int(d_part)
    parts = val.split(":")
    if len(parts) == 3:
        sec = int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
    elif len(parts) == 2:
        sec = int(parts[0]) * 60 + float(parts[1])
    else:
        sec = float(parts[0])
    return days * 86400.0 + sec


def _sample_process_tree_cpu_s(root_pid: int) -> float:
    """Sum accumulated user+sys CPU seconds across root_pid and its direct child workers."""
    try:
        out = subprocess.check_output(["ps", "-eo", "pid=,ppid=,time="], text=True)
    except Exception:
        return 0.0
    total = 0.0
    for line in out.splitlines():
        cols = line.split()
        if len(cols) < 3:
            continue
        try:
            pid = int(cols[0])
            ppid = int(cols[1])
        except ValueError:
            continue
        if pid == root_pid or ppid == root_pid:
            total += _parse_ps_cputime_seconds(cols[2])
    return total


async def run_load_test(
    base_url: str,
    prompts: list[str],
    *,
    concurrency: int,
    warmup: int,
    endpoint: str,
    monitor_pid: int | None = None,
) -> dict[str, Any]:
    url = f"{base_url.rstrip('/')}{'/v1/chat/completions' if endpoint == 'chat' else '/api/ask'}"
    limits = httpx.Limits(max_connections=max(concurrency * 2, 32), max_keepalive_connections=concurrency)

    def _payload(q: str) -> dict[str, Any]:
        if endpoint == "chat":
            return {"model": "auto", "messages": [{"role": "user", "content": q}], "temperature": 0}
        return {"question": q}

    async with httpx.AsyncClient(timeout=30.0, limits=limits) as client:
        for q in prompts[:warmup]:
            await client.post(url, json=_payload(q))

        idx = 0
        lock = asyncio.Lock()
        latencies_ms: list[float] = []
        hit_latencies_ms: list[float] = []
        miss_latencies_ms: list[float] = []
        errors = 0

        async def worker() -> None:
            nonlocal idx, errors
            while True:
                async with lock:
                    if idx >= len(prompts):
                        return
                    q = prompts[idx]
                    idx += 1
                t0 = time.perf_counter()
                try:
                    resp = await client.post(url, json=_payload(q))
                    dt = (time.perf_counter() - t0) * 1000.0
                    if resp.status_code != 200:
                        errors += 1
                        continue
                    latencies_ms.append(dt)
                    if endpoint == "chat":
                        is_hit = resp.headers.get("X-Gateway-Cache") == "hit"
                    else:
                        is_hit = bool(resp.json().get("cache_hit"))
                    if is_hit:
                        hit_latencies_ms.append(dt)
                    else:
                        miss_latencies_ms.append(dt)
                except Exception:
                    errors += 1

        cpu_before = _sample_process_tree_cpu_s(monitor_pid) if monitor_pid is not None else None
        t_start = time.perf_counter()
        await asyncio.gather(*(worker() for _ in range(max(1, concurrency))))
        elapsed_s = max(1e-6, time.perf_counter() - t_start)
        cpu_after = _sample_process_tree_cpu_s(monitor_pid) if monitor_pid is not None else None

    arr = np.array(latencies_ms, dtype=float)
    hits_arr = np.array(hit_latencies_ms, dtype=float)
    miss_arr = np.array(miss_latencies_ms, dtype=float)
    ok_count = len(latencies_ms)
    out_report: dict[str, Any] = {
        "endpoint": endpoint,
        "requests": len(prompts),
        "concurrency": concurrency,
        "ok": ok_count,
        "errors": errors,
        "elapsed_s": round(elapsed_s, 3),
        "throughput_rps": round(ok_count / elapsed_s, 1),
        "cache_hit_rate": round(len(hit_latencies_ms) / ok_count, 4) if ok_count else 0.0,
        "p50_ms": round(float(np.percentile(arr, 50)), 2) if ok_count else None,
        "p95_ms": round(float(np.percentile(arr, 95)), 2) if ok_count else None,
        "p99_ms": round(float(np.percentile(arr, 99)), 2) if ok_count else None,
        "mean_ms": round(float(np.mean(arr)), 2) if ok_count else None,
        "cache_hit_p50_ms": round(float(np.percentile(hits_arr, 50)), 2) if hits_arr.size else None,
        "cache_hit_p95_ms": round(float(np.percentile(hits_arr, 95)), 2) if hits_arr.size else None,
        "cache_miss_p50_ms": round(float(np.percentile(miss_arr, 50)), 2) if miss_arr.size else None,
        "cache_miss_p95_ms": round(float(np.percentile(miss_arr, 95)), 2) if miss_arr.size else None,
    }
    if cpu_before is not None and cpu_after is not None:
        cpu_s = max(0.0, cpu_after - cpu_before)
        out_report["server_cpu_seconds"] = round(cpu_s, 3)
        out_report["server_cpu_pct"] = round(100.0 * cpu_s / elapsed_s, 1)
    return out_report


def main() -> None:
    parser = argparse.ArgumentParser(description="Load test the LLM Gateway HTTP server.")
    parser.add_argument("--url", default="", help="Base URL of running server; if omitted, spawns local uvicorn")
    parser.add_argument("-n", "--requests", type=int, default=1000, help="Number of timed requests (default: 1000)")
    parser.add_argument("-c", "--concurrency", type=int, default=16, help="Concurrent clients (default: 16)")
    parser.add_argument("--warmup", type=int, default=50, help="Warmup requests before timing (default: 50)")
    parser.add_argument("--endpoint", choices=["ask", "chat"], default="ask", help="Target endpoint (default: ask)")
    parser.add_argument("--json-out", default="", help="Optional path to save JSON report")
    args = parser.parse_args()

    specs = get_machine_specs()
    prompts = make_traffic(load_questions(), n=args.requests, seed=42)

    proc: subprocess.Popen[str] | None = None
    tmp_dir: tempfile.TemporaryDirectory[str] | None = None
    base_url = args.url
    try:
        if not base_url:
            tmp_dir = tempfile.TemporaryDirectory()
            port = _free_port()
            proc = _start_local_server(port, tmp_dir.name)
            base_url = f"http://127.0.0.1:{port}"

        res = asyncio.run(
            run_load_test(
                base_url,
                prompts,
                concurrency=args.concurrency,
                warmup=args.warmup,
                endpoint=args.endpoint,
            )
        )
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
        if tmp_dir is not None:
            tmp_dir.cleanup()

    report = {"machine_specs": specs, "results": res}
    print(
        f"Machine: {specs['cpu']} | {specs['cpu_cores']} cores | "
        f"{specs['ram_gb']} GB RAM | Python {specs['python']} | {specs['os']}"
    )
    print(
        f"Load test ({res['endpoint']}, n={res['requests']}, c={res['concurrency']}): "
        f"{res['throughput_rps']} req/s | elapsed {res['elapsed_s']}s | "
        f"errors {res['errors']} | cache hit {res['cache_hit_rate']:.1%}"
    )
    print(
        f"Latency (ms): p50={res['p50_ms']}  p95={res['p95_ms']}  p99={res['p99_ms']}  mean={res['mean_ms']} | "
        f"hit p95={res['cache_hit_p95_ms']}  miss p95={res['cache_miss_p95_ms']}"
    )
    if args.json_out:
        Path(args.json_out).write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
