"""Run the dashboard:  python server.py   then open http://localhost:8000"""
import json
import random
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

from gateway import Gateway
from gateway.gateway import load_questions

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "eval"))
from run_eval import make_traffic  # noqa: E402

LOCK = threading.Lock()
STATE = {"gw": Gateway(), "seed": 1}


def stats():
    L = STATE["gw"].log
    if not L:
        return dict(n=0)
    lat = np.array([r["latency_ms"] for r in L])
    cost, base = sum(r["cost_usd"] for r in L), sum(r["baseline_cost_usd"] for r in L)
    split = {m: sum(r["model"] == m for r in L) for m in ("cache", "small", "large")}
    return dict(n=len(L), cost=cost, baseline=base, savings=1 - cost / base if base else 0,
                hit_rate=split["cache"] / len(L), p50=float(np.percentile(lat, 50)), p95=float(np.percentile(lat, 95)),
                accuracy=float(np.mean([r["correct"] for r in L])), split=split, wrong_cache_hits=sum(r["wrong_cache_hit"] for r in L),
                blocked=sum(r.get("cache_reason") == "blocked by slot guard" for r in L),
                cum_cost=list(np.cumsum([r["cost_usd"] for r in L])[:: max(1, len(L) // 200)]),
                cum_base=list(np.cumsum([r["baseline_cost_usd"] for r in L])[:: max(1, len(L) // 200)]),
                latencies=[round(x) for x in lat[-500:]], guard=STATE["gw"].cache.guard if STATE["gw"].cache else None)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT / "web"), **kw)

    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj, default=float).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/stats":
            with LOCK:
                return self._json(stats())
        if self.path.startswith("/api/log"):
            with LOCK:
                return self._json(STATE["gw"].log[-25:][::-1])
        if self.path == "/api/examples":
            qs = load_questions()
            return self._json([q["train_variants"][0] for q in qs][:40])
        return super().do_GET()

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        with LOCK:
            if self.path == "/api/ask":
                q = str(data.get("question", "")).strip()[:500]
                if not q:
                    return self._json({"error": "empty question"}, 400)
                return self._json(STATE["gw"].ask(q))
            if self.path == "/api/replay":
                n = max(1, min(int(data.get("n", 200)), 3000))
                STATE["seed"] += 1
                for t in make_traffic(load_questions(), n=n, seed=STATE["seed"]):
                    STATE["gw"].ask(t)
                return self._json({"ok": True, "n": n})
            if self.path == "/api/reset":
                STATE["gw"] = Gateway(guard=bool(data.get("guard", True)))
                return self._json({"ok": True})
        self._json({"error": "not found"}, 404)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    print(f"llm-gateway dashboard on http://localhost:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
