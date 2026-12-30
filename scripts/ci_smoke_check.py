"""Fast CI smoke check for multi-domain cache-guard precision and simulated Zipf replay."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from eval.eval_embedders import _metrics_from_records, _pair_records, build_domain_extractors  # noqa: E402
from eval.pairs.eval_new_domains import _compute_records, _score_recs  # noqa: E402
from eval.run_eval import _run_async  # noqa: E402
from gateway.cache import GreyZoneVerifier  # noqa: E402
from gateway.evaluator import load_questions  # noqa: E402
from gateway.slots import SlotExtractor, resolve_slots_path  # noqa: E402
from gateway.text import HashingEmbedder  # noqa: E402
from gateway.traffic import make_traffic  # noqa: E402


def check_guard_precision() -> None:
    """Verify no domain's test precision drops below its recorded value."""
    hashing = HashingEmbedder()
    emb_res = json.loads((ROOT / "eval" / "embedder_results.json").read_text(encoding="utf-8"))
    rec_pairs_p = float(emb_res["embedders"]["hashing"]["test_ablation"]["stage1+stage2"]["precision"])
    pairs_th = float(emb_res["embedders"]["hashing"]["test_ablation"]["stage1+stage2"]["threshold"])

    rows = [json.loads(ln) for ln in (ROOT / "eval" / "pairs" / "pairs.jsonl").read_text().splitlines() if ln.strip()]
    test_rows = [r for r in rows if r["split"] == "test"]
    ext_map = build_domain_extractors()
    all_recs = _pair_records(hashing, test_rows, extractors=ext_map)
    overall = _metrics_from_records(all_recs, threshold=pairs_th, use_stage1=True, use_stage2=True)
    assert overall["precision"] >= rec_pairs_p, f"pairs.jsonl precision {overall['precision']} < {rec_pairs_p}"
    for dom in ("saas", "ecommerce", "general_knowledge", "math"):
        sub = [r for r in all_recs if r["domain"] == dom]
        dm = _metrics_from_records(sub, threshold=pairs_th, use_stage1=True, use_stage2=True)
        if dm["tp"] + dm["fp"] > 0:
            assert dm["precision"] >= rec_pairs_p, f"{dom} test precision {dm['precision']} < {rec_pairs_p}"

    new_res = json.loads((ROOT / "eval" / "pairs" / "new_domain_results.json").read_text(encoding="utf-8"))
    new_rows = [
        json.loads(ln)
        for ln in (ROOT / "eval" / "pairs" / "code_clinical_legal_pairs.jsonl").read_text().splitlines()
        if ln.strip()
    ]
    for dom in ("code", "clinical", "legal"):
        rec_m = new_res["domains"][dom]["embedders"]["hashing"]["modes"]["stage1+stage2_tuned_th"]
        rec_p = float(rec_m["precision"])
        dom_th = float(rec_m["threshold"])
        ext = SlotExtractor.from_yaml(resolve_slots_path(dom))
        gv = GreyZoneVerifier(kind="lexical", extractor=ext)
        dtest = [r for r in new_rows if r["domain"] == dom and r["split"] == "test"]
        recs = _compute_records(hashing, dtest, ext, gv)
        scored = _score_recs(recs, dom_th, use_stage1=True, use_stage2=True)
        assert scored["precision"] >= rec_p, f"{dom} test precision {scored['precision']} < {rec_p}"
        print(
            f"CI guard smoke [{dom:8s}]: P={scored['precision']:.4f} >= {rec_p:.4f} (wrong_hits={scored['wrong_hits']})"
        )


def check_simulated_replay() -> None:
    """Verify simulated replay finishes with zero correct=None entries and zero wrong cache hits."""
    traffic = make_traffic(load_questions(), n=500, seed=1)
    res = asyncio.run(_run_async(traffic, policy="router", use_cache=True, guard=True))
    assert res["unscored_excluded"] == 0, f"Unscored entries: {res['unscored_excluded']}"
    assert all(r.get("correct") is not None for r in res["log"]), "Found correct=None in simulated log"
    assert res["wrong_cache_hits"] == 0, f"Unexpected wrong cache hits: {res['wrong_cache_hits']}"
    assert res["accuracy"] >= 0.90, f"Simulated accuracy too low: {res['accuracy']}"
    print(f"CI replay smoke: n={len(res['log'])}, acc={res['accuracy']:.4f}, unscored=0, wrong_hits=0")


if __name__ == "__main__":
    check_guard_precision()
    check_simulated_replay()
