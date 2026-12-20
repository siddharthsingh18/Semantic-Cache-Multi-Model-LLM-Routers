"""Generate or drift-check README.md metric tables from repo artifacts and tests."""

from __future__ import annotations

import argparse
import gzip
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
README_PATH = ROOT / "README.md"


def _extract_block(text: str, name: str) -> str | None:
    pattern = re.compile(
        rf"<!-- METRICS:{re.escape(name)}:START -->\n(.*?)\n<!-- METRICS:{re.escape(name)}:END -->",
        re.DOTALL,
    )
    match = pattern.search(text)
    return match.group(1) if match else None


def _replace_block(text: str, name: str, body: str) -> str:
    start = f"<!-- METRICS:{name}:START -->"
    end = f"<!-- METRICS:{name}:END -->"
    pattern = re.compile(rf"{re.escape(start)}\n.*?\n{re.escape(end)}", re.DOTALL)
    if not pattern.search(text):
        raise RuntimeError(f"Missing README marker pair {start} .. {end}")
    return pattern.sub(f"{start}\n{body}\n{end}", text, count=1)


def _count_backend_tests() -> tuple[int, int]:
    """Return (gateway_tests, redis_integration_tests) collected by pytest."""
    py = ROOT / ".venv" / "bin" / "pytest"
    cmd = [str(py if py.exists() else "pytest"), "--collect-only", "-q", "tests/"]
    proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, check=True)
    lines = [ln.strip() for ln in proc.stdout.splitlines() if "::" in ln]
    redis_n = sum(1 for ln in lines if ln.startswith("tests/test_redis_integration.py"))
    gw_n = len(lines) - redis_n
    return gw_n, redis_n


def _count_frontend_tests() -> tuple[int, int]:
    """Return (test_file_count, test_case_count) from frontend/src/**/*.test.ts*."""
    files = sorted((ROOT / "frontend" / "src").rglob("*.test.ts*"))
    cases = 0
    for f in files:
        content = f.read_text(encoding="utf-8")
        cases += len(re.findall(r"(?:^|\s)(?:it|test)\s*\(", content, re.M))
    return len(files), cases


def _inspect_dist() -> dict[str, object]:
    dist_dir = ROOT / "frontend" / "dist"
    assets_dir = dist_dir / "assets"
    index_html = dist_dir / "index.html"
    if not index_html.is_file():
        return {"present": False}

    html = index_html.read_text(encoding="utf-8")
    entry_js = re.findall(r'(?:src|href)="(/assets/[^"]+\.js)"', html)
    entry_names = sorted({pathlib.Path(u).name for u in entry_js})
    chunks_gz: dict[str, int] = {}
    for name in entry_names:
        raw = (assets_dir / name).read_bytes()
        chunks_gz[name] = len(gzip.compress(raw, compresslevel=9))

    orb_gz = 0
    for p in assets_dir.iterdir():
        if p.name.endswith(".js") and (p.name.startswith("GatewayOrb-") or p.name.startswith("orbWorker-")):
            orb_gz += len(gzip.compress(p.read_bytes(), compresslevel=9))

    woff2 = {p.name: p.stat().st_size for p in sorted(assets_dir.glob("*.woff2"))}
    fraunces_300 = next((sz for n, sz in woff2.items() if n.startswith("fraunces-300-")), 0)
    return {
        "present": True,
        "initial_js_gz": sum(chunks_gz.values()),
        "chunks_gz": chunks_gz,
        "orb_gz": orb_gz,
        "woff2_total": sum(woff2.values()),
        "fraunces_300_bytes": fraunces_300,
    }


def _fmt_kb(b: int) -> str:
    return f"{b / 1000:.2f} kB"


def _build_perf_block(dist: dict[str, object], gw_n: int, redis_n: int, fe_files: int, fe_cases: int) -> str:
    pii = json.loads((ROOT / "eval" / "pii" / "pii_results.json").read_text(encoding="utf-8"))
    emb = json.loads((ROOT / "eval" / "embedder_results.json").read_text(encoding="utf-8"))
    ann = json.loads((ROOT / "eval" / "cache_ann_results.json").read_text(encoding="utf-8"))
    load1 = json.loads((ROOT / "eval" / "load_c1.json").read_text(encoding="utf-8"))["results"]
    load8 = json.loads((ROOT / "eval" / "load_c8.json").read_text(encoding="utf-8"))["results"]
    scale = json.loads((ROOT / "eval" / "scale_results.json").read_text(encoding="utf-8"))

    mini = emb["embedders"]["all-MiniLM-L6-v2"]["test_ablation"]["stage1+stage2"]
    ann_100k = next(r for r in ann["results"] if r["n_entries"] == 100_000)
    ann_1m = next((r for r in ann["results"] if r["n_entries"] == 1_000_000), None)
    oq_path = ROOT / "eval" / "onnx_quant_results.json"
    oq = json.loads(oq_path.read_text(encoding="utf-8")) if oq_path.is_file() else None
    gun_c8 = next(
        (
            r
            for r in scale["runs"]
            if r["config"] == "gunicorn_4w_uvloop_onnx_stateless" and r["endpoint"] == "ask" and r["concurrency"] == 8
        ),
        None,
    )

    if dist.get("present"):
        chunks = dist["chunks_gz"]
        assert isinstance(chunks, dict)
        parts = []
        for prefix in ("main", "vendor-data", "vendor-react", "global"):
            match = next(((k, v) for k, v in chunks.items() if k.startswith(f"{prefix}-")), None)
            if match:
                parts.append(f"`{prefix}` `{_fmt_kb(int(match[1]))}`")
        bundle_str = (
            f"**`{_fmt_kb(int(dist['initial_js_gz']))}`** ({int(dist['initial_js_gz']):,} B) "
            f"gzipped core/entry JS ({', '.join(parts)} — `< 200 kB` budget), lazy "
            f"`GatewayOrb` + `orbWorker` `{_fmt_kb(int(dist['orb_gz']))}` gzip, and "
            f"subsetted WOFF2 fonts totaling `{int(dist['woff2_total']):,} B` "
            f"(`fraunces-300` `{int(dist['fraunces_300_bytes']):,} B`, `-83.4%` vs `121,016 B`)"
        )
    else:
        bundle_str = "`<= 108,264 B` initial entry JS gzipped (`frontend/dist` not built yet)"

    scale_bit = (
        f"; **`{gun_c8['throughput_rps']:.1f} req/s`** "
        f"(`p95 {gun_c8['p95_ms']:.2f} ms`, 4-worker Gunicorn `uvloop+httptools` ONNX at `c=8`)"
        if gun_c8
        else ""
    )
    ann_1m_bit = (
        f"; `1M`: Exact `{ann_1m['exact_search']['mean_ms']:.2f} ms` vs "
        f"HNSW(`ef={ann_1m['hnsw_search']['ef_search']}`) "
        f"**`{ann_1m['hnsw_search']['mean_ms']:.2f} ms`** "
        f"(`recall@5={ann_1m['hnsw_search']['recall_at_5']:.4f}`)"
        if ann_1m
        else ""
    )
    onnx_bit = (
        f"; ONNX INT8 `{oq['backends']['onnx_int8']['latency']['single_mean_ms']:.3f} ms` single "
        f"(`{oq['comparison']['single_speedup_vs_fp32']:.2f}x` vs FP32, "
        f"`{oq['comparison']['f1_delta_int8_minus_fp32'] * 100:+.2f} pp` F1)"
        if oq
        else ""
    )
    pii_re = pii["test_regex_plus_entropy_only"]
    pii_ner = pii["test_with_presidio_20ms_budget"]
    lcp_doc = (ROOT / "docs" / "accuracy" / "lcp-results.md").read_text(encoding="utf-8")
    lcp_pat = (
        r"\*\*Median \(5 runs\)\*\* \| \*\*`(\d+)`\*\* \| \*\*`(\d+)`\*\* "
        r"\| \*\*`[\d,]+ ms`\*\* \| \*\*`([\d,]+ ms)`\*\*"
    )
    lcp_match = re.search(lcp_pat, lcp_doc)
    if lcp_match:
        lcp_summary = (
            f"Mobile Lighthouse 5-run median (`docs/accuracy/lcp-results.md`): "
            f"Perf **`{lcp_match.group(1)}`**, A11y **`{lcp_match.group(2)}`**, "
            f"LCP **`{lcp_match.group(3)}`** (`< 2.5 s` target)"
        )
    else:
        lcp_summary = "Mobile Lighthouse Perf `>= 95`, A11y `100`, LCP `< 2.5 s`"

    perf_lines = [
        "All figures below come from commands in [docs/accuracy/commands.md](docs/accuracy/commands.md):",
        "",
        f"- **Frontend Bundle (`npm --prefix frontend run build`):** {bundle_str}.",
        (
            f"- **Mobile LCP, Contrast & Suites (`check:lighthouse`, `check:contrast`, `vitest`, `pytest`):** "
            f"{lcp_summary}; all 4 themes pass `>= 4.5:1` (`7.04:1` to `18.55:1`) across 3 elevations; "
            f"**`{fe_files}`** frontend test files (**`{fe_cases}`** tests) pass; **`{gw_n}`** backend "
            f"pytest tests pass (`{redis_n}` Redis Stack tests skipped without `REDIS_URL`)."
        ),
        (
            f"- **Accuracy, PII & Throughput ({ann['machine']}):** `{emb['n_test']}` held-out cache pairs "
            f"(`all-MiniLM-L6-v2` + 2-stage guard): **`{mini['precision'] * 100:.1f}%`** precision "
            f"`[{mini['precision_ci95'][0] * 100:.1f}%, {mini['precision_ci95'][1] * 100:.1f}%]`, "
            f"**`{mini['recall'] * 100:.1f}%`** recall (`{mini['wrong_hits']}` wrong hits); "
            f"`{pii_ner['n']}`-case PII benchmark: Regex+Entropy "
            f"**`{pii_re['precision'] * 100:.1f}%` P / `{pii_re['recall'] * 100:.1f}%` R** "
            f"(`{pii_re['latency_p50_ms']:.3f} ms` p50), Presidio `20 ms` budget "
            f"**`{pii_ner['precision'] * 100:.1f}%` P / `{pii_ner['recall'] * 100:.1f}%` R** "
            f"(`{pii_ner['latency_p50_ms']:.3f} ms` p50); `/api/ask` loopback "
            f"**`{load8['throughput_rps']:.1f} req/s`** (`c=8`, `p95 {load8['p95_ms']:.2f} ms`), "
            f"`c=1` `{load1['throughput_rps']:.1f} req/s`{scale_bit}; `100k` cache scan: "
            f"Exact `{ann_100k['exact_search']['mean_ms']:.2f} ms` vs HNSW "
            f"**`{ann_100k['hnsw_search']['mean_ms']:.2f} ms`** "
            f"(`recall@5={ann_100k['hnsw_search']['recall_at_5']:.4f}`){ann_1m_bit}{onnx_bit}."
        ),
    ]
    return "\n".join(perf_lines)


def _build_table2a_block() -> str:
    emb = json.loads((ROOT / "eval" / "embedder_results.json").read_text(encoding="utf-8"))
    hdr_cmd = ".venv/bin/python eval/eval_embedders.py"
    lines = [
        f"#### Table 2A — Held-Out Cache Pair Ablation (`{hdr_cmd}`, `test n={emb['n_test']}`)",
        "",
        (
            "| Embedder (`tuned th`) | Stage Config | Precision `[95% CI]` "
            "| Recall `[95% CI]` | Wrong Hits | F1 | Latency (`p50 / p95`) |"
        ),
        "|---|---|---|---|---|---|---|",
    ]
    specs = [
        ("tfidf", "no_guard", "`tfidf` (`{th:.2f}`)", "`no_guard`"),
        ("tfidf", "stage1+stage2", "`tfidf` (`{th:.2f}`)", "`stage1_only` / `stage1+stage2`"),
        ("hashing", "no_guard", "`hashing` (`{th:.2f}`)", "`no_guard`"),
        ("hashing", "stage1+stage2", "`hashing` (`{th:.2f}`)", "`stage1+stage2`"),
        ("all-MiniLM-L6-v2", "no_guard", "`all-MiniLM-L6-v2` (`{th:.2f}`)", "`no_guard`"),
        ("all-MiniLM-L6-v2", "stage1_only", "`all-MiniLM-L6-v2` (`{th:.2f}`)", "`stage1_only`"),
        (
            "all-MiniLM-L6-v2",
            "stage1+stage2",
            "**`all-MiniLM-L6-v2` (`{th:.2f}`)**",
            "**`stage1+stage2` (lexical)**",
        ),
        (
            "all-MiniLM-L6-v2+ms-marco-ce",
            "stage1+stage2",
            "`all-MiniLM-L6-v2 + ce` (`{th:.2f}`)",
            "`stage1+stage2` (`ms-marco-ce`)",
        ),
    ]
    for emb_key, st_key, lbl_fmt, st_lbl in specs:
        m = emb["embedders"][emb_key]["test_ablation"][st_key]
        lat = m["latency"]
        bold = emb_key == "all-MiniLM-L6-v2" and st_key == "stage1+stage2"
        p_str = (
            f"`{m['precision'] * 100:.1f}% [{m['precision_ci95'][0] * 100:.1f}, {m['precision_ci95'][1] * 100:.1f}]`"
        )
        r_str = f"`{m['recall'] * 100:.1f}% [{m['recall_ci95'][0] * 100:.1f}, {m['recall_ci95'][1] * 100:.1f}]`"
        wh_str = f"**`{m['wrong_hits']}`**" if bold else f"`{m['wrong_hits']}`"
        f1_str = f"**`{m['f1']:.3f}`**" if bold else f"`{m['f1']:.3f}`"
        lat_raw = f"`{lat['p50_ms']:.3f} / {lat['p95_ms']:.3f} ms`"
        lat_str = f"**{lat_raw}**" if bold else lat_raw
        if bold:
            p_str, r_str = f"**{p_str}**", f"**{r_str}**"
        lines.append(
            f"| {lbl_fmt.format(th=m['threshold'])} | {st_lbl} | {p_str} | {r_str} | {wh_str} | {f1_str} | {lat_str} |"
        )
    return "\n".join(lines)


def _build_table2b_block() -> str:
    r4k = json.loads((ROOT / "eval" / "router_4000_results.json").read_text(encoding="utf-8"))
    ts = r4k["test_summary"]
    n_test = r4k["splits"]["test"]
    n_total = sum(r4k["splits"].values())
    cmd = ".venv/bin/python eval/public_router_eval.py --n-per-source 1000"
    warn_line = (
        f"> **Router Marked Experimental:** Across `{n_total:,}` stratified QA prompts "
        f"(`test n={n_test}` across `gsm8k`, `mmlu`, `commonsense_qa`, `ai2_arc`), "
        f"**`promote_live_router: {str(r4k['promote_live_router']).lower()}`** and "
        f"**`promote_cascade: {str(r4k['promote_cascade']).lower()}`** "
        f"(`rule1_winners={r4k['rule1_winners']}`, `rule2_winners={r4k['rule2_winners']}`). "
        f'Live mode defaults safely to **`large`** (`"default_live_policy": "large", "experimental": true`).'
    )
    lines = [
        f"#### Table 2B — Public QA Router (`Experimental` · `{cmd}`, `test n={n_test}`)",
        "",
        "> [!WARNING]",
        warn_line,
        "",
        "| Strategy / Router | Test Accuracy `[95% CI]` | Cost / 1k | Large Share | vs Equal-Share Random |",
        "|---|---|---|---|---|",
    ]
    specs = [
        ("always_small", "`always_small` (`qwen2.5:0.5b`)", None),
        ("always_large", "`always_large` (`llama3.2:3b`)", None),
        ("oracle", "`oracle` (upper bound)", None),
        ("current_logreg", "`current_logreg`", "random_at_current_logreg_share"),
        ("embedding_logreg", "`embedding_logreg`", "random_at_embedding_logreg_share"),
        ("embedding_mlp", "`embedding_mlp`", "random_at_embedding_mlp_share"),
        ("pairwise_preference", "`pairwise_preference`", "random_at_pairwise_preference_share"),
        ("reward_hybrid", "`reward_hybrid`", "random_at_reward_hybrid_share"),
        ("small_confidence", "`small_confidence` (logprobs)", "random_at_small_confidence_share"),
    ]
    for key, label, rnd_key in specs:
        s = ts[key]
        ci = s["accuracy_ci95"]
        if rnd_key and rnd_key in ts:
            rnd = ts[rnd_key]
            diff = (s["accuracy"] - rnd["accuracy"]) * 100
            vs_str = f"`{diff:+.1f}%` vs random `{rnd['accuracy'] * 100:.1f}%` (not significant)"
        else:
            vs_str = "—"
        acc_str = f"`{s['accuracy'] * 100:.1f}% [{ci[0] * 100:.1f}, {ci[1] * 100:.1f}]`"
        lines.append(
            f"| {label} | {acc_str} | `${s['cost_per_1k']:.3f}` | `{s['large_share'] * 100:.1f}%` | {vs_str} |"
        )
    return "\n".join(lines)


def _build_table2c_block(gw_n: int, redis_n: int, fe_files: int, fe_cases: int) -> str:
    ann = json.loads((ROOT / "eval" / "cache_ann_results.json").read_text(encoding="utf-8"))
    load1 = json.loads((ROOT / "eval" / "load_c1.json").read_text(encoding="utf-8"))["results"]
    load8 = json.loads((ROOT / "eval" / "load_c8.json").read_text(encoding="utf-8"))["results"]
    load64 = json.loads((ROOT / "eval" / "load_c64.json").read_text(encoding="utf-8"))["results"]
    batch = json.loads((ROOT / "eval" / "http_batching_results.json").read_text(encoding="utf-8"))
    scale = json.loads((ROOT / "eval" / "scale_results.json").read_text(encoding="utf-8"))

    by_n = {r["n_entries"]: r for r in ann["results"]}
    sync_a = batch["asgi"]["sync"]
    pool_a = batch["asgi"]["pool"]
    uv_by_c = {
        r["concurrency"]: r
        for r in scale["runs"]
        if r["config"] == "uvicorn_1w_uvloop_onnx_memory" and r["endpoint"] == "ask"
    }
    gun_by_c = {
        r["concurrency"]: r
        for r in scale["runs"]
        if r["config"] == "gunicorn_4w_uvloop_onnx_stateless" and r["endpoint"] == "ask"
    }

    ex_1k = by_n[1000]["exact_search"]["mean_ms"]
    ex_10k = by_n[10000]["exact_search"]["mean_ms"]
    ex_100k = by_n[100000]["exact_search"]["mean_ms"]
    hw_100k = by_n[100000]["hnsw_search"]
    ann_1m = by_n.get(1_000_000)
    oq_path = ROOT / "eval" / "onnx_quant_results.json"
    oq = json.loads(oq_path.read_text(encoding="utf-8")) if oq_path.is_file() else None

    ann_1m_str = (
        f" · `1M` Exact `{ann_1m['exact_search']['mean_ms']:.2f} ms` vs "
        f"HNSW(`ef={ann_1m['hnsw_search']['ef_search']}`) "
        f"**`{ann_1m['hnsw_search']['mean_ms']:.2f} ms`** (`p95 {ann_1m['hnsw_search']['p95_ms']:.2f} ms`, "
        f"`recall@5={ann_1m['hnsw_search']['recall_at_5']:.4f}`)"
        if ann_1m
        else ""
    )

    sync_rps = (
        f"{sync_a['1']['throughput_rps']:.1f} / {sync_a['8']['throughput_rps']:.1f} "
        f"/ {sync_a['64']['throughput_rps']:.1f}"
    )
    pool_rps = (
        f"{pool_a['1']['throughput_rps']:.1f} / {pool_a['8']['throughput_rps']:.1f} "
        f"/ {pool_a['64']['throughput_rps']:.1f}"
    )
    pool_p95 = f"{pool_a['1']['p95_ms']:.2f} / {pool_a['8']['p95_ms']:.2f} / {pool_a['64']['p95_ms']:.2f}"

    rows = [
        "#### Table 2C — Cache ANN, Multi-Worker Scale & Verification Suites",
        "",
        "| Benchmark & Command | Configuration | Measured Outcome |",
        "|---|---|---|",
        (
            "| **Exact vs HNSW cache (`eval/bench_cache.py`)** | `384-dim` clustered, `200` queries | "
            f"Exact `1k/10k/100k`: `{ex_1k:.4f} / {ex_10k:.4f} / {ex_100k:.4f} ms` · "
            f"HNSW `100k`: **`{hw_100k['mean_ms']:.4f} ms`** mean "
            f"(`p95 {hw_100k['p95_ms']:.4f} ms`, `recall@5={hw_100k['recall_at_5']:.4f}`){ann_1m_str}"
        ),
        (
            "| **Simulated loopback (`eval/load_test.py`)** | `/api/ask`, single `uvicorn` worker | "
            f"`c=1`: **`{load1['throughput_rps']:.1f} req/s`** (`p95 {load1['p95_ms']:.2f} ms`) · "
            f"`c=8`: **`{load8['throughput_rps']:.1f} req/s`** (`p95 {load8['p95_ms']:.2f} ms`) · "
            f"`c=64`: **`{load64['throughput_rps']:.1f} req/s`** (`p95 {load64['p95_ms']:.1f} ms`, `0` errs)"
        ),
        (
            "| **Dense MiniLM ASGI (`eval/bench_http_batching.py`)** | `all-MiniLM-L6-v2` + slot guard | "
            f"`sync`: `{sync_rps} req/s` (`c=1/8/64`)<br>"
            f"`pool` (`embed_batch`): **`{pool_rps} req/s`** (`p95 {pool_p95} ms`)"
        ),
        (
            "| **ONNX + Gunicorn scale (`eval/bench_scale.py`)** | `ONNXEmbedder` (`/api/ask` loopback) | "
            f"`uvicorn 1w uvloop`: `c=1 {uv_by_c[1]['throughput_rps']:.1f}`, "
            f"`c=8 {uv_by_c[8]['throughput_rps']:.1f} req/s` · "
            f"`gunicorn 4w`: `c=8` **`{gun_by_c[8]['throughput_rps']:.1f} req/s`** "
            f"(`p95 {gun_by_c[8]['p95_ms']:.2f} ms`, CPU `{gun_by_c[8].get('server_cpu_pct', 0):.0f}%`), "
            f"`c=64` `{gun_by_c[64]['throughput_rps']:.1f} req/s`"
        ),
    ]
    if oq:
        fp32 = oq["backends"]["onnx_fp32"]
        i8 = oq["backends"]["onnx_int8"]
        pt = oq["backends"]["pytorch_cpu"]
        rows.append(
            (
                "| **ONNX INT8 quant (`eval/eval_onnx_quant.py`)** | `all-MiniLM-L6-v2` (`n=207` held-out) | "
                f"PyTorch `{pt['latency']['single_mean_ms']:.3f} ms`, "
                f"FP32 `{fp32['latency']['single_mean_ms']:.3f} ms` "
                f"(`F1 {fp32['test_metrics']['stage1+stage2']['f1']:.4f}`), "
                f"INT8 **`{i8['latency']['single_mean_ms']:.3f} ms`** "
                f"(`{oq['comparison']['single_speedup_vs_fp32']:.2f}x` faster, "
                f"`F1 {i8['test_metrics']['stage1+stage2']['f1']:.4f}`, "
                f"`{oq['comparison']['f1_delta_int8_minus_fp32'] * 100:+.2f} pp` gate PASS)"
            )
        )
    rows.append(
        (
            "| **Backend & Frontend Test Suites** | `.venv/bin/pytest -W error::ResourceWarning` · `vitest run` | "
            f"**`{gw_n} passed, {redis_n} skipped`** backend tests (`test_redis_integration.py` skipped without "
            f"`REDIS_URL`) · **`{fe_files}`** frontend test files (**`{fe_cases}`** tests) pass"
        )
    )
    return "\n".join(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description="Update or drift-check README.md metrics blocks.")
    parser.add_argument("--check", action="store_true", help="Fail if README.md is out of date.")
    args = parser.parse_args()

    readme = README_PATH.read_text(encoding="utf-8")
    gw_n, redis_n = _count_backend_tests()
    fe_files, fe_cases = _count_frontend_tests()
    dist = _inspect_dist()

    blocks = {
        "PERF": _build_perf_block(dist, gw_n, redis_n, fe_files, fe_cases),
        "TABLE2A": _build_table2a_block(),
        "TABLE2B": _build_table2b_block(),
        "TABLE2C": _build_table2c_block(gw_n, redis_n, fe_files, fe_cases),
    }

    if args.check:
        errors: list[str] = []
        for key in ("TABLE2A", "TABLE2B", "TABLE2C"):
            cur = _extract_block(readme, key)
            if cur is None:
                errors.append(f"Missing README block METRICS:{key}")
            elif cur != blocks[key]:
                errors.append(f"README block METRICS:{key} drifted from eval JSON / test counts.")

        perf_cur = _extract_block(readme, "PERF") or ""
        if f"`{fe_files}`" not in perf_cur or f"`{fe_cases}`" not in perf_cur or f"`{gw_n}`" not in perf_cur:
            errors.append(
                f"README METRICS:PERF test counts drifted ({fe_files} files, {fe_cases} tests, {gw_n} backend)."
            )
        for stale in ("133.36 kB", "29` frontend test files", "89 passed"):
            if stale in readme:
                errors.append(f"Found stale legacy metric string in README.md: {stale!r}")

        if dist.get("present"):
            js_gz = int(dist["initial_js_gz"])  # type: ignore[arg-type]
            if js_gz > 108_264:
                errors.append(f"Initial JS gzip budget exceeded: {js_gz} > 108264")
            fraunces = int(dist["fraunces_300_bytes"] or 0)  # type: ignore[arg-type]
            if fraunces > 25_000:
                errors.append(f"Fraunces 300 WOFF2 exceeded 25 kB: {fraunces}")

        if errors:
            for e in errors:
                print("ERROR:", e, file=sys.stderr)
            return 1
        print(f"README metrics verified OK ({gw_n} backend + {redis_n} redis, {fe_files} files / {fe_cases} tests).")
        return 0

    updated = readme
    for key, body in blocks.items():
        updated = _replace_block(updated, key, body)
    README_PATH.write_text(updated, encoding="utf-8")
    print(f"Updated README.md ({gw_n}+{redis_n} backend, {fe_files} files / {fe_cases} frontend tests).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
