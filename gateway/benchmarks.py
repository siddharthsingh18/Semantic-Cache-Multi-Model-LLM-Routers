"""Cached loader and payload trimmer for saved evaluation and benchmark files."""

from __future__ import annotations

import json
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

MAX_BENCHMARK_BYTES = 295_000


@dataclass(frozen=True)
class BenchmarkSpec:
    key: str
    rel_path: str
    simulated: bool
    measured_on: str


BENCHMARK_SPECS: tuple[BenchmarkSpec, ...] = (
    BenchmarkSpec("simulated_eval", "eval/results.json", True, "simulated"),
    BenchmarkSpec("embedder_pairs", "eval/embedder_results.json", False, "public_data"),
    BenchmarkSpec("public_router", "eval/public_router_results.json", False, "public_data"),
    BenchmarkSpec("http_batching", "eval/http_batching_results.json", False, "live_hardware"),
    BenchmarkSpec("load_c1", "eval/load_c1.json", False, "live_hardware"),
    BenchmarkSpec("load_c8", "eval/load_c8.json", False, "live_hardware"),
    BenchmarkSpec("load_c64", "eval/load_c64.json", False, "live_hardware"),
    BenchmarkSpec("router_training", "models/training.json", True, "simulated"),
    BenchmarkSpec("scale_benchmarks", "eval/scale_results.json", False, "live_hardware"),
    BenchmarkSpec("cache_ann", "eval/cache_ann_results.json", False, "live_hardware"),
    BenchmarkSpec("onnx_quant", "eval/onnx_quant_results.json", False, "public_data"),
)

_CACHE_LOCK = threading.Lock()
_MTIME_CACHE: dict[tuple[str, str], tuple[int | None, dict[str, Any]]] = {}


def _stride(items: list[Any], limit: int) -> list[Any]:
    if len(items) <= limit or limit < 2:
        return items
    step = (len(items) - 1) / (limit - 1)
    idxs = sorted({round(i * step) for i in range(limit)} | {0, len(items) - 1})
    return [items[i] for i in idxs]


def _trim_source_data(key: str, data: Any) -> Any:
    if not isinstance(data, dict):
        return data
    if key == "simulated_eval":
        return {k: v for k, v in data.items() if k != "wrong_hit_examples"}
    if key == "router_training":
        versions_out: dict[str, Any] = {}
        for name, info in (data.get("versions") or {}).items():
            if not isinstance(info, dict):
                continue
            cleaned = {k: v for k, v in info.items() if k != "misrouted"}
            if isinstance(cleaned.get("history"), list):
                cleaned["history"] = _stride(cleaned["history"], 25)
            versions_out[name] = cleaned
        return {**data, "versions": versions_out}
    if key == "public_router" and isinstance(data.get("threshold_sweeps"), dict):
        sweeps = {m: _stride(pts, 25) if isinstance(pts, list) else pts for m, pts in data["threshold_sweeps"].items()}
        return {**data, "threshold_sweeps": sweeps}
    if key == "cache_ann":
        rows = data.get("results")
        if isinstance(rows, list):
            slim_rows = [{k: v for k, v in r.items() if k != "candidates"} if isinstance(r, dict) else r for r in rows]
            return {**data, "results": slim_rows}
    return data


def _extract_sample_n(key: str, data: Any) -> int | None:
    if not isinstance(data, dict):
        return None
    if key == "simulated_eval":
        return data.get("n_requests")
    if key == "embedder_pairs":
        return data.get("n_test") or data.get("n_total_pairs")
    if key == "public_router":
        splits = data.get("splits")
        return splits.get("test") if isinstance(splits, dict) else None
    if key == "router_training":
        return data.get("n_test")
    if key.startswith("load_") and isinstance(data.get("results"), dict):
        return data["results"].get("requests")
    if key == "http_batching":
        modes = data.get("modes") or {}
        pool = modes.get("pool") if isinstance(modes, dict) else None
        c64 = pool.get("64") if isinstance(pool, dict) else None
        return c64.get("requests") if isinstance(c64, dict) else None
    if key == "scale_benchmarks":
        runs = data.get("runs")
        if isinstance(runs, list) and runs:
            return sum(int(r.get("requests") or 0) for r in runs if isinstance(r, dict))
        return None
    if key == "cache_ann":
        rows = data.get("results")
        if isinstance(rows, list) and rows:
            return max(int(r.get("n_entries") or 0) for r in rows if isinstance(r, dict))
        return None
    if key == "onnx_quant":
        splits = data.get("splits")
        return splits.get("test") if isinstance(splits, dict) else None
    return None


def _format_utc(mtime_ns: int | None) -> str | None:
    if mtime_ns is None:
        return None
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(mtime_ns / 1_000_000_000))


def _read_spec(root: Path, spec: BenchmarkSpec) -> dict[str, Any]:
    path = root / spec.rel_path
    cache_key = (str(root), spec.key)
    try:
        st = path.stat()
        mtime_ns: int | None = st.st_mtime_ns
    except OSError:
        mtime_ns = None

    with _CACHE_LOCK:
        cached = _MTIME_CACHE.get(cache_key)
        if cached is not None and cached[0] == mtime_ns:
            return cached[1]

    if mtime_ns is None:
        entry: dict[str, Any] = {
            "data": None,
            "simulated": spec.simulated,
            "measured_on": spec.measured_on,
            "n": None,
            "file": spec.rel_path,
            "updated_at": None,
            "error": f"File not found: {spec.rel_path}",
        }
    else:
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            trimmed = _trim_source_data(spec.key, raw)
            entry = {
                "data": trimmed,
                "simulated": spec.simulated,
                "measured_on": spec.measured_on,
                "n": _extract_sample_n(spec.key, trimmed),
                "file": spec.rel_path,
                "updated_at": _format_utc(mtime_ns),
                "error": None,
            }
        except Exception as exc:
            entry = {
                "data": None,
                "simulated": spec.simulated,
                "measured_on": spec.measured_on,
                "n": None,
                "file": spec.rel_path,
                "updated_at": _format_utc(mtime_ns),
                "error": f"Invalid JSON in {spec.rel_path}: {exc}",
            }

    with _CACHE_LOCK:
        _MTIME_CACHE[cache_key] = (mtime_ns, entry)
    return entry


def load_benchmarks(root: Path, *, max_bytes: int = MAX_BENCHMARK_BYTES) -> dict[str, Any]:
    """Return mtime-cached evaluation & hardware benchmark payloads under a strict byte ceiling."""
    sources: dict[str, dict[str, Any]] = {spec.key: dict(_read_spec(root, spec)) for spec in BENCHMARK_SPECS}
    machine_specs: dict[str, Any] | None = None
    for k in ("scale_benchmarks", "http_batching", "load_c64", "load_c8", "load_c1"):
        data = sources.get(k, {}).get("data")
        if isinstance(data, dict) and isinstance(data.get("machine_specs"), dict):
            machine_specs = data["machine_specs"]
            break

    payload: dict[str, Any] = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "sources": sources,
        "machine_specs": machine_specs,
    }
    raw_len = len(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    if raw_len > max_bytes:
        pub = sources.get("public_router", {}).get("data")
        if isinstance(pub, dict) and "threshold_sweeps" in pub:
            sources["public_router"] = {
                **sources["public_router"],
                "data": {k: v for k, v in pub.items() if k != "threshold_sweeps"},
            }
        raw_len = len(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
        if raw_len > max_bytes:
            rt = sources.get("router_training", {}).get("data")
            if isinstance(rt, dict) and isinstance(rt.get("versions"), dict):
                sources["router_training"] = {
                    **sources["router_training"],
                    "data": {
                        **rt,
                        "versions": {
                            vn: {vk: vv for vk, vv in vdata.items() if vk != "history"}
                            for vn, vdata in rt["versions"].items()
                        },
                    },
                }
    return payload


def clear_benchmark_cache() -> None:
    with _CACHE_LOCK:
        _MTIME_CACHE.clear()
