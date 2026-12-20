"""Train the easy/hard router with strict train/validation/test separation.

Selects the best feature/augmentation setup and fits Platt probability calibration
exclusively on the validation split; test accuracy is measured once for reporting.
"""

from __future__ import annotations

import json
import random
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

from experimental.router import PlattCalibrator, Router, augment, brier_score, load_domain_router_plugin
from gateway.evaluator import load_questions

ROOT = Path(__file__).resolve().parent


def build_splits(
    qs: list[dict[str, Any]],
) -> tuple[list[tuple[str, bool]], list[tuple[str, bool]], list[tuple[str, bool]]]:
    """Split train_variants into train, and split tricky test_variants evenly into val and test."""
    train_rows: list[tuple[str, bool]] = []
    val_rows: list[tuple[str, bool]] = []
    test_rows: list[tuple[str, bool]] = []
    for idx, q in enumerate(qs):
        hard = q["difficulty"] == "hard"
        for t in q["train_variants"]:
            train_rows.append((t, hard))
        target = val_rows if idx % 2 == 0 else test_rows
        for t in q["test_variants"]:
            target.append((t, hard))
    return train_rows, val_rows, test_rows


def evaluate_versions(
    train_rows: list[tuple[str, bool]],
    val_rows: list[tuple[str, bool]],
    test_rows: list[tuple[str, bool]],
    domain_keywords: tuple[str, ...] = (),
    domain_plugin: str | None = None,
    lambda_cost: float = 60.0,
) -> tuple[dict[str, dict[str, Any]], str]:
    texts, labels = [t for t, _ in train_rows], [y for _, y in train_rows]
    val_texts, val_labels = [t for t, _ in val_rows], [y for _, y in val_rows]
    test_texts, test_labels = [t for t, _ in test_rows], [y for _, y in test_rows]
    val_y = np.array(val_labels, dtype=float)
    test_y = np.array(test_labels, dtype=float)

    versions: dict[str, dict[str, Any]] = {}
    for name, use_len, aug in [
        ("v1: n-grams + length/cue features", True, False),
        ("v2: n-grams, no length features", False, False),
        ("v3: v2 + length augmentation", False, True),
    ]:
        r = Router(
            use_length=use_len,
            domain_keywords=domain_keywords,
            domain_plugin=domain_plugin,
            lambda_cost=lambda_cost,
        )
        tt, yy = augment(texts, labels, random.Random(0)) if aug else (texts, labels)
        hist = r.fit(tt, yy, val=(val_texts, val_labels))

        pv_raw = np.array([r.raw_p_hard(t) for t in val_texts])
        cal = PlattCalibrator.fit(pv_raw, val_y)
        pv_cal = cal.predict(pv_raw)
        val_acc = float(np.mean((pv_raw >= 0.5) == val_y))

        pt_raw = np.array([r.raw_p_hard(t) for t in test_texts])
        pt_cal = cal.predict(pt_raw)
        test_acc = float(np.mean((pt_raw >= 0.5) == test_y))

        wrong = [(t, round(float(pp), 2), bool(ty)) for (t, ty), pp in zip(test_rows, pt_raw) if (pp >= 0.5) != ty]
        versions[name] = dict(
            val_accuracy=val_acc,
            val_brier_raw=brier_score(pv_raw, val_y),
            val_brier_cal=brier_score(pv_cal, val_y),
            test_accuracy=test_acc,
            test_brier_cal=brier_score(pt_cal, test_y),
            n_train=len(tt),
            n_val=len(val_rows),
            n_test=len(test_rows),
            misrouted=wrong,
            history=hist,
            easy_sent_to_large=sum(1 for _, _, h in wrong if not h),
            hard_sent_to_small=sum(1 for _, _, h in wrong if h),
        )

    best = max(versions, key=lambda k: (versions[k]["val_accuracy"], -versions[k]["val_brier_raw"]))
    return versions, best


def main() -> None:
    cfg_path = ROOT / "config.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8")) if cfg_path.exists() else {}
    r_cfg = cfg.get("router", {})
    plugin_ref = r_cfg.get("domain_plugin")
    _, domain_kws = load_domain_router_plugin(plugin_ref)
    lambda_cost = float(r_cfg.get("lambda_cost", 60.0))

    qs = load_questions()
    train_rows, val_rows, test_rows = build_splits(qs)
    versions, best = evaluate_versions(
        train_rows,
        val_rows,
        test_rows,
        domain_keywords=domain_kws,
        domain_plugin=plugin_ref,
        lambda_cost=lambda_cost,
    )

    for name, info in versions.items():
        print(
            f"{name:38s} train {info['n_train']:4d}  val acc {info['val_accuracy']:.3f}  "
            f"test acc {info['test_accuracy']:.3f}  "
            f"(easy->large {info['easy_sent_to_large']}, hard->small {info['hard_sent_to_small']})"
        )

    # Fit selected version on train, calibrate Platt scaling on validation, then save.
    texts, labels = [t for t, _ in train_rows], [y for _, y in train_rows]
    val_texts, val_labels = [t for t, _ in val_rows], [y for _, y in val_rows]
    r = Router(
        threshold=float(r_cfg.get("threshold", 0.5)),
        use_length="v1" in best,
        domain_keywords=domain_kws,
        domain_plugin=plugin_ref,
        lambda_cost=lambda_cost,
    )
    tt, yy = augment(texts, labels, random.Random(0)) if "v3" in best else (texts, labels)
    r.fit(tt, yy)
    pv_raw = np.array([r.raw_p_hard(t) for t in val_texts])
    r.calibrator = PlattCalibrator.fit(pv_raw, np.array(val_labels, dtype=float))
    r.save(ROOT / "models" / "router.json")
    print("saved (selected on validation only):", best)
    for w in versions[best]["misrouted"]:
        print("  still misrouted:", w)

    hist = versions[best]["history"]
    with open(ROOT / "models" / "training.json", "w", encoding="utf-8") as f:
        json.dump(dict(versions=versions, chosen=best, selected_on="validation", n_test=len(test_rows)), f, indent=1)

    fig, ax = plt.subplots(1, 3, figsize=(16, 4.2), gridspec_kw=dict(width_ratios=[1, 1, 1.15]))
    e = [h["epoch"] for h in hist]
    ax[0].plot(e, [h["loss"] for h in hist], color="#4f46e5", lw=2)
    ax[0].set_title("Router training loss")
    ax[0].set_xlabel("epoch")
    ax[0].grid(alpha=0.3)
    ax[1].plot(e, [h["train_acc"] * 100 for h in hist], lw=2, label="train phrasings", color="#94a3b8")
    ax[1].plot(e, [h["val_acc"] * 100 for h in hist], lw=2, label="validation phrasings", color="#16a34a")
    ax[1].set_ylim(40, 102)
    ax[1].set_title(f"Training the chosen router ({best.split(':')[0]})")
    ax[1].set_xlabel("epoch")
    ax[1].set_ylabel("%")
    ax[1].legend()
    ax[1].grid(alpha=0.3)
    names = list(versions)
    accs = [versions[n]["val_accuracy"] * 100 for n in names]
    bars = ax[2].barh(
        [n.split(":")[0] + ":" + n.split(":")[1].replace(" + ", "\n+ ").replace(", no", ",\nno") for n in names],
        accs,
        color=["#ef4444", "#16a34a", "#94a3b8"],
    )
    for b, a in zip(bars, accs):
        ax[2].text(a + 1, b.get_y() + b.get_height() / 2, f"{a:.0f}%", va="center", fontweight="bold")
    ax[2].set_xlim(0, 110)
    ax[2].invert_yaxis()
    ax[2].set_title("Validation accuracy (model selection split)")
    ax[2].axvline(50, ls="--", color="grey", lw=1)
    ax[2].tick_params(axis="y", labelsize=8.5)
    fig.tight_layout()
    fig.savefig(ROOT / "screenshots" / "router_training.png", dpi=140)


if __name__ == "__main__":
    main()
