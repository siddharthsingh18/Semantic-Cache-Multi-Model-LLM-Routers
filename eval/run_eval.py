"""Replay simulated traffic through different gateway setups.  python eval/run_eval.py

Traffic: 3,000 requests. Question popularity follows a Zipf curve (a few questions are asked
a lot, most rarely) and easy look-ups are 3x as common as hard questions, as in typical
support traffic. Each request uses a random phrasing of its question.
"""

import asyncio
import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from gateway.evaluator import SimulatedEvaluator, load_questions  # noqa: E402
from gateway.text import normalise  # noqa: E402
from gateway.traffic import make_traffic  # noqa: E402

N_REQ = 3000
SHOTS = ROOT / "screenshots"


def _compute_accuracy(entries, *, fail_on_unscored: bool = True) -> tuple[float, int]:
    """Compute mean accuracy over scored entries and reject unscored simulated entries by default."""
    scored = [r["correct"] for r in entries if r.get("correct") is not None]
    excluded = len(entries) - len(scored)
    if excluded > 0:
        msg = f"Excluded {excluded} unscored entries (correct is None) out of {len(entries)}"
        if fail_on_unscored:
            raise RuntimeError(msg)
        print(f"WARNING: {msg}")
    acc = float(np.mean(scored)) if scored else 0.0
    return acc, excluded


async def _run_async(traffic, **kw):
    ev = SimulatedEvaluator(questions=load_questions())
    g = ev.build_gateway(**kw)
    for t in traffic:
        await ev.ask(g, t)
    L = g.log
    lat = np.array([r["latency_ms"] for r in L])
    routed = [r for r in L if r["model"] != "cache"]
    accuracy, unscored_excluded = _compute_accuracy(L, fail_on_unscored=True)
    accuracy_easy, _ = _compute_accuracy([r for r in L if r["difficulty"] == "easy"], fail_on_unscored=True)
    accuracy_hard, _ = _compute_accuracy([r for r in L if r["difficulty"] == "hard"], fail_on_unscored=True)
    return dict(
        cost_per_1k=1000 * sum(r["cost_usd"] for r in L) / len(L),
        accuracy=accuracy,
        unscored_excluded=unscored_excluded,
        p50_ms=float(np.percentile(lat, 50)),
        p95_ms=float(np.percentile(lat, 95)),
        cache_hit_rate=float(np.mean([r["cache_hit"] for r in L])),
        wrong_cache_hits=int(sum(r["wrong_cache_hit"] for r in L)),
        share_large=float(np.mean([r["model"] == "large" for r in routed])) if routed else 0.0,
        accuracy_easy=accuracy_easy,
        accuracy_hard=accuracy_hard,
        log=L,
    )


def run(traffic, **kw):
    return asyncio.run(_run_async(traffic, **kw))


async def _main_async():
    qs = load_questions()
    ev = SimulatedEvaluator(questions=qs)
    traffic = make_traffic(qs)
    res = {
        "n_requests": N_REQ,
        "n_unique_phrasings": len(set(traffic)),
        "share_easy": float(np.mean([ev.lookup[normalise(t)]["difficulty"] == "easy" for t in traffic])),
    }
    print(f"{N_REQ} requests, {res['n_unique_phrasings']} unique phrasings, {res['share_easy']:.0%} easy")

    configs = {
        "Always large model": dict(policy="large", use_cache=False),
        "Always small model": dict(policy="small", use_cache=False),
        "Router": dict(policy="router", use_cache=False),
        "Router + cache (no guard)": dict(policy="router", use_cache=True, guard=False),
        "Router + cache + slot guard": dict(policy="router", use_cache=True, guard=True),
        "Perfect router (upper bound)": dict(policy="oracle", use_cache=False),
    }
    out = {}
    for name, kw in configs.items():
        r = await _run_async(traffic, **kw)
        out[name] = {k: v for k, v in r.items() if k != "log"}
        if name == "Router + cache + slot guard":
            hits = np.cumsum([x["cache_hit"] for x in r["log"]])
            res["warmup"] = [
                dict(n=int(n), hit_rate=float(hits[n - 1] / n))
                for n in [10, 25, 50, 100, 200, 400, 700, 1000, 1500, 2000, 3000]
            ]
        print(
            f"{name:30s} ${r['cost_per_1k']:.3f}/1k  acc {r['accuracy']:.3f}  "
            f"p50 {r['p50_ms']:.0f}ms  p95 {r['p95_ms']:.0f}ms  "
            f"cache {r['cache_hit_rate']:.2f}  wrong-cache {r['wrong_cache_hits']}  large {r['share_large']:.2f}"
        )
    res["configs"] = out

    # robustness: repeat the main comparison over 10 different traffic samples
    seeds = list(range(1, 11))
    multi = {}
    for name, kw in configs.items():
        runs = [await _run_async(make_traffic(qs, seed=sd), **kw) for sd in seeds]
        multi[name] = {
            k: dict(
                mean=float(np.mean([r[k] for r in runs])),
                min=float(np.min([r[k] for r in runs])),
                max=float(np.max([r[k] for r in runs])),
            )
            for k in ["cost_per_1k", "accuracy", "p50_ms", "p95_ms", "cache_hit_rate", "wrong_cache_hits"]
        }
        m = multi[name]
        print(
            f"{name:30s} over 10 samples: ${m['cost_per_1k']['mean']:.2f} "
            f"(${m['cost_per_1k']['min']:.2f}-{m['cost_per_1k']['max']:.2f})  "
            f"acc {m['accuracy']['mean'] * 100:.1f}% "
            f"({m['accuracy']['min'] * 100:.1f}-{m['accuracy']['max'] * 100:.1f})  "
            f"cache {m['cache_hit_rate']['mean'] * 100:.0f}%"
        )
    res["multi_seed"] = multi

    # examples of wrong cache hits without the guard
    g = ev.build_gateway(use_cache=True, guard=False)
    ex = []
    for t in traffic:
        r = await ev.ask(g, t)
        if r["wrong_cache_hit"] and len(ex) < 6 and (r["question"], r["cached_from"]) not in [(a, b) for a, b, _ in ex]:
            ex.append((r["question"], r["cached_from"], r["cache_similarity"]))
    res["wrong_hit_examples"] = ex
    for e in ex:
        print("  wrong hit:", e)

    # router threshold sweep: cost vs quality
    sweep = []
    for th in [0.02, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.98]:
        g = ev.build_gateway(use_cache=False)
        g.router.threshold = th
        for t in traffic:
            await ev.ask(g, t)
        sweep_acc, _ = _compute_accuracy(g.log, fail_on_unscored=True)
        sweep.append(
            dict(
                threshold=th,
                cost_per_1k=1000 * sum(r["cost_usd"] for r in g.log) / N_REQ,
                accuracy=sweep_acc,
            )
        )
    res["router_sweep"] = sweep

    # cache threshold sweep, with and without guard
    csweep = {"thresholds": [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 0.99]}
    for guard in (False, True):
        hits, wrong, acc = [], [], []
        for th in csweep["thresholds"]:
            g = ev.build_gateway(use_cache=True, guard=guard)
            g.cache.threshold = th
            for t in traffic:
                await ev.ask(g, t)
            hits.append(float(np.mean([r["cache_hit"] for r in g.log])))
            wrong.append(int(sum(r["wrong_cache_hit"] for r in g.log)))
            c_acc, _ = _compute_accuracy(g.log, fail_on_unscored=True)
            acc.append(c_acc)
        csweep["guard" if guard else "no_guard"] = dict(hit_rate=hits, wrong_hits=wrong, accuracy=acc)
    res["cache_sweep"] = csweep
    res["router_training"] = {
        k: {kk: vv for kk, vv in v.items() if kk not in ("history", "misrouted")}
        for k, v in json.loads((ROOT / "models" / "training.json").read_text())["versions"].items()
    }
    (ROOT / "eval" / "results.json").write_text(json.dumps(res, indent=1))
    charts(res)


def main():
    asyncio.run(_main_async())


def charts(res):
    C = res["configs"]
    # 1. cost vs quality
    fig, ax = plt.subplots(figsize=(8.5, 5))
    sw = res["router_sweep"]
    ax.plot(
        [s["cost_per_1k"] for s in sw],
        [s["accuracy"] * 100 for s in sw],
        "o-",
        color="#94a3b8",
        lw=1.5,
        ms=4,
        label="router at different thresholds",
    )
    pts = [
        ("Always small model", "#ef4444"),
        ("Always large model", "#1e293b"),
        ("Router", "#4f46e5"),
        ("Router + cache + slot guard", "#16a34a"),
        ("Perfect router (upper bound)", "#f59e0b"),
    ]
    for name, col in pts:
        c = C[name]
        ax.scatter(
            c["cost_per_1k"], c["accuracy"] * 100, s=140, color=col, zorder=5, edgecolor="white", lw=1.5, label=name
        )
    ax.set_xlabel("cost per 1,000 requests (USD, illustrative prices)")
    ax.set_ylabel("answers correct (%)")
    ax.set_title("Cost vs answer quality")
    ax.grid(alpha=0.3)
    ax.legend(fontsize=8.5, loc="lower right")
    fig.tight_layout()
    fig.savefig(SHOTS / "cost_vs_quality.png", dpi=140)
    plt.close(fig)

    # 2. cache threshold sweep
    cs = res["cache_sweep"]
    th = cs["thresholds"]
    fig, ax = plt.subplots(1, 2, figsize=(12, 4.3))
    for key, col, lab in [("no_guard", "#ef4444", "similarity only"), ("guard", "#16a34a", "similarity + slot guard")]:
        ax[0].plot(th, [h * 100 for h in cs[key]["hit_rate"]], "o-", color=col, lw=2, label=lab)
        ax[1].plot(th, cs[key]["wrong_hits"], "o-", color=col, lw=2, label=lab)
    ax[0].set_title("Cache hit rate")
    ax[0].set_ylabel("% of requests served from cache")
    ax[1].set_title(f"Wrong answers served from cache (out of {res['n_requests']:,})")
    ax[1].set_ylabel("count")
    for a in ax:
        a.set_xlabel("similarity threshold")
        a.grid(alpha=0.3)
        a.legend()
    fig.tight_layout()
    fig.savefig(SHOTS / "cache_threshold.png", dpi=140)
    plt.close(fig)

    # 2b. cache warm-up
    fig, ax = plt.subplots(figsize=(7.5, 4))
    w = res["warmup"]
    ax.plot([x["n"] for x in w], [x["hit_rate"] * 100 for x in w], "o-", color="#16a34a", lw=2.5)
    for x in w:
        if x["n"] in (50, 300, 1000, 3000) or x["n"] == 100:
            ax.annotate(
                f"{x['hit_rate'] * 100:.0f}%",
                (x["n"], x["hit_rate"] * 100),
                textcoords="offset points",
                xytext=(0, 8),
                ha="center",
                fontsize=9,
                fontweight="bold",
            )
    ax.set_xscale("log")
    ax.set_xlabel("requests served so far (log scale)")
    ax.set_ylabel("cumulative cache hit rate (%)")
    ax.set_ylim(0, 100)
    ax.set_title("The cache only pays off once it has seen enough traffic")
    ax.grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(SHOTS / "cache_warmup.png", dpi=140)
    plt.close(fig)

    # 3. config comparison
    names = [
        "Always large model",
        "Always small model",
        "Router",
        "Router + cache (no guard)",
        "Router + cache + slot guard",
    ]
    short = ["Always\nlarge", "Always\nsmall", "Router", "Router +\ncache\n(no guard)", "Router +\ncache +\nguard"]
    cols = ["#1e293b", "#ef4444", "#4f46e5", "#f59e0b", "#16a34a"]
    fig, ax = plt.subplots(1, 3, figsize=(15, 4.5))
    for a, key, title, fmt in [
        (ax[0], "cost_per_1k", "Cost per 1,000 requests ($)", "${:.2f}"),
        (ax[1], "accuracy", "Answers correct (%)", "{:.1f}%"),
        (ax[2], "p95_ms", "p95 latency (ms)", "{:.0f}"),
    ]:
        vals = [C[n][key] * (100 if key == "accuracy" else 1) for n in names]
        bars = a.bar(short, vals, color=cols)
        for b, v in zip(bars, vals):
            a.text(
                b.get_x() + b.get_width() / 2,
                v * 1.01,
                fmt.format(v),
                ha="center",
                va="bottom",
                fontsize=9,
                fontweight="bold",
            )
        a.set_title(title)
        a.tick_params(axis="x", labelsize=8.5)
        a.grid(axis="y", alpha=0.3)
        a.set_ylim(0, max(vals) * 1.15)
    ax[1].set_ylim(0, 105)
    fig.tight_layout()
    fig.savefig(SHOTS / "config_comparison.png", dpi=140)
    plt.close(fig)


if __name__ == "__main__":
    main()
