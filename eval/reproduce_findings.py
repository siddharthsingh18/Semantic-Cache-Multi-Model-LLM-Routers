"""Reproduce accuracy and correctness findings A-F against the current codebase.

Usage:
    .venv/bin/python eval/reproduce_findings.py
"""

from __future__ import annotations

import asyncio
import json
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import server  # noqa: E402
from gateway import Gateway  # noqa: E402
from gateway.auth import ApiKeyStore  # noqa: E402
from gateway.providers import Completion  # noqa: E402
from gateway.text import TFIDFEmbedder  # noqa: E402


class _MockProvider:
    def __init__(self, name: str = "mock") -> None:
        self.name = name

    async def complete(self, messages: list[dict[str, Any]], params: dict[str, Any] | None = None) -> Completion:
        q = str(messages[-1].get("content") or "")
        return Completion(
            text=f"[{self.name}] answer to: {q}",
            input_tokens=50,
            output_tokens=15,
            latency_ms=5.0,
            finish_reason="stop",
            model=f"mock-{self.name}",
        )


def _bootstrap_ci(vals: list[float], n_boot: int = 2000, seed: int = 42) -> tuple[float, float]:
    rng = np.random.default_rng(seed)
    arr = np.asarray(vals, dtype=float)
    means = np.empty(n_boot, dtype=float)
    n = len(arr)
    for i in range(n_boot):
        idx = rng.integers(0, n, size=n)
        means[i] = float(np.mean(arr[idx]))
    lo, hi = np.percentile(means, [2.5, 97.5])
    return round(float(lo), 4), round(float(hi), 4)


async def reproduce_finding_a() -> dict[str, Any]:
    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    unfitted = TFIDFEmbedder()
    vec = unfitted.embed("How much does Pro cost per month?")
    gw = Gateway(
        providers={"small": _MockProvider("small"), "large": _MockProvider("large")},
        embedder=unfitted,
        config=cfg,
        persist_logs=False,
    )
    r1 = await gw.ask("How much does Pro cost per month?")
    r_exact = await gw.ask("How much does Pro cost per month?")
    r_para = await gw.ask("What does the Pro plan cost each month?")
    emb_res = json.loads((ROOT / "eval" / "embedder_results.json").read_text(encoding="utf-8"))
    return {
        "confirmed": vec.size == 0 and bool(r_exact["cache_hit"]) and not bool(r_para["cache_hit"]),
        "unfitted_vocab_size": len(unfitted.index),
        "embedding_vector_size": int(vec.size),
        "exact_repeat_cache_hit": bool(r_exact["cache_hit"]),
        "paraphrase_cache_hit": bool(r_para["cache_hit"]),
        "paraphrase_similarity": r_para.get("cache_similarity"),
        "paraphrase_reason": r_para.get("cache_reason"),
        "config_cache_threshold": cfg["cache"]["threshold"],
        "eval_thresholds": {k: v["tuned_threshold"] for k, v in emb_res["embedders"].items()},
        "first_call_model": r1["model"],
    }


def reproduce_finding_b() -> dict[str, Any]:
    emb_res = json.loads((ROOT / "eval" / "embedder_results.json").read_text(encoding="utf-8"))
    tf = emb_res["embedders"]["tfidf"]["held_out_with_guard"]
    mn_no = emb_res["embedders"]["all-MiniLM-L6-v2"]["held_out_no_guard"]
    mn_with = emb_res["embedders"]["all-MiniLM-L6-v2"]["held_out_with_guard"]
    return {
        "confirmed": (
            tf["precision"] == 1.0
            and round(tf["recall"], 4) == 0.1829
            and mn_with["wrong_hits"] == 15
            and mn_no["wrong_hits"] == 80
        ),
        "n_held_out": emb_res["n_held_out"],
        "tfidf_with_guard": tf,
        "minilm_no_guard": mn_no,
        "minilm_with_guard": mn_with,
    }


def reproduce_finding_c() -> dict[str, Any]:
    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    pub = json.loads((ROOT / "eval" / "public_router_results.json").read_text(encoding="utf-8"))
    router_src = (ROOT / "gateway" / "router.py").read_text(encoding="utf-8")
    ts = pub["test_summary"]
    n_test = pub["splits"]["test"]
    cur_acc = ts["current_logreg"]["accuracy"]
    emb_acc = ts["embedding_logreg"]["accuracy"]
    # Parametric binomial approximation CI recorded here before row-level CIs in Step 4
    cur_ci = _bootstrap_ci([1.0] * round(cur_acc * n_test) + [0.0] * (n_test - round(cur_acc * n_test)))
    emb_ci = _bootstrap_ci([1.0] * round(emb_acc * n_test) + [0.0] * (n_test - round(emb_acc * n_test)))
    return {
        "confirmed": (
            ts["current_logreg"]["accuracy"] < ts["random_at_current_logreg_share"]["accuracy"]
            and pub["test_at_threshold_0_5"]["current_logreg_th0.5"]["large_share"] == 0.0
            and "enterprise" in router_src
            and not cfg["router"]["cascade"]["enabled"]
        ),
        "splits": pub["splits"],
        "current_logreg": {**ts["current_logreg"], "acc_95_ci": cur_ci},
        "random_at_current_share": ts["random_at_current_logreg_share"],
        "embedding_logreg": {**ts["embedding_logreg"], "acc_95_ci": emb_ci},
        "random_at_embedding_share": ts["random_at_embedding_logreg_share"],
        "isotonic_val_vs_test_brier": {
            "val": pub["calibration_brier"]["embedding_logreg"]["val_brier_isotonic"],
            "test": pub["calibration_brier"]["embedding_logreg"]["test_brier_isotonic"],
        },
        "test_at_threshold_0_5": pub["test_at_threshold_0_5"],
        "config_router_threshold": cfg["router"]["threshold"],
        "cascade_enabled": cfg["router"]["cascade"]["enabled"],
        "saas_keywords_in_router": all(
            kw in router_src for kw in ('" free "', '" starter "', '" pro "', '" team "', '" enterprise "')
        ),
    }


async def reproduce_finding_d() -> dict[str, Any]:
    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    emb = TFIDFEmbedder().fit(["What is Pro price?", "How much is Pro?"])
    gw = Gateway(
        providers={"small": _MockProvider("small"), "large": _MockProvider("large")},
        embedder=emb,
        config=cfg,
        persist_logs=False,
    )
    rec = await gw.ask("What is Pro price?")
    st = server.stats(gw)
    entry_id = rec["cache_entry_id"]
    quarantined = gw.quarantine_entry(entry_id) if entry_id else False
    # Second instance cannot see in-memory _quarantined set or _responses
    gw2 = Gateway(
        providers={"small": _MockProvider("small"), "large": _MockProvider("large")},
        embedder=emb,
        config=cfg,
        cache_store=gw.cache.store_backend if gw.cache else None,
        persist_logs=False,
    )
    assert gw.cache is not None and gw2.cache is not None
    return {
        "confirmed": rec["correct"] is None and st["accuracy"] is None and quarantined,
        "live_record_correct": rec["correct"],
        "live_stats_accuracy": st["accuracy"],
        "gw1_quarantined_in_memory": len(gw.cache._quarantined),
        "gw2_quarantined_in_memory": len(gw2.cache._quarantined),
        "gw2_knows_response_id": gw2.get_response_meta(rec["response_id"]) is not None,
    }


async def reproduce_finding_e() -> dict[str, Any]:
    from fastapi.testclient import TestClient

    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    emb = TFIDFEmbedder().fit([f"Question number {i}" for i in range(35)])
    gw = Gateway(
        providers={"small": _MockProvider("small"), "large": _MockProvider("large")},
        embedder=emb,
        config=cfg,
        persist_logs=False,
    )
    with tempfile.TemporaryDirectory() as tmpdir:
        db_url = f"sqlite:///{Path(tmpdir) / 'auth.db'}"
        ks1 = ApiKeyStore(db_url=db_url)
        ks2 = ApiKeyStore(db_url=db_url)
        rec = ks1.create_key("sk-test-key", "tenant-a", rate_limit_rpm=2, monthly_spend_cap_usd=10.0)
        k2 = ks2.authenticate("sk-test-key")
        assert k2 is not None
        ks1_ok1, _ = ks1.check_rate_limit(rec)
        ks1_ok2, _ = ks1.check_rate_limit(rec)
        ks1_ok3, _ = ks1.check_rate_limit(rec)
        # Worker 2 does not share worker 1's sliding rate window
        ks2_ok1, _ = ks2.check_rate_limit(k2)
        ks1.close()
        ks2.close()

    with server.STATE_LOCK:
        old_ev, old_gw = server.STATE.get("ev"), server.STATE["gw"]
        server.STATE["ev"] = None
        server.STATE["gw"] = gw
    try:
        for i in range(30):
            await gw.ask(f"Unique log check question {i}")
        with TestClient(server.app) as client:
            log_rows = client.get("/api/log").json()
    finally:
        with server.STATE_LOCK:
            server.STATE["ev"] = old_ev
            server.STATE["gw"] = old_gw

    gw_src = (ROOT / "gateway" / "gateway.py").read_text(encoding="utf-8")
    sync_embed_on_loop = "vec = self.embedder.embed(text)" in gw_src and "to_thread" not in gw_src
    return {
        "confirmed": (ks1_ok1 and ks1_ok2 and not ks1_ok3 and ks2_ok1 and len(log_rows) == 25 and sync_embed_on_loop),
        "rate_limit_worker1_calls": [ks1_ok1, ks1_ok2, ks1_ok3],
        "rate_limit_worker2_first_call": ks2_ok1,
        "api_log_after_30_requests": len(log_rows),
        "sync_embed_on_event_loop": sync_embed_on_loop,
    }


def reproduce_finding_f() -> dict[str, Any]:
    suite = unittest.defaultTestLoader.loadTestsFromName(
        "tests.test_gateway.TestServerAPI.test_dashboard_live_mode_reports_not_measured"
    )
    res = unittest.TextTestRunner(stream=open("/dev/null", "w", encoding="utf-8")).run(suite)
    ov_page = (ROOT / "frontend" / "src" / "features" / "overview" / "OverviewPage.tsx").read_text(encoding="utf-8")
    ov_pop = (ROOT / "frontend" / "src" / "features" / "overview" / "OverviewPopulatedView.tsx").read_text(
        encoding="utf-8"
    )
    return {
        "confirmed": not res.wasSuccessful() and ("not measured" not in ov_page) and ("not measured" in ov_pop),
        "test_failures": len(res.failures),
        "test_errors": len(res.errors),
        "in_OverviewPage_tsx": "not measured" in ov_page,
        "in_OverviewPopulatedView_tsx": "not measured" in ov_pop,
    }


async def main() -> None:
    report = {
        "A_live_embedder": await reproduce_finding_a(),
        "B_cache_precision_recall": reproduce_finding_b(),
        "C_router_accuracy": reproduce_finding_c(),
        "D_live_accuracy_feedback": await reproduce_finding_d(),
        "E_state_concurrency_log": await reproduce_finding_e(),
        "F_failing_frontend_string_test": reproduce_finding_f(),
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
