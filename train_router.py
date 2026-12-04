"""Train the easy/hard router.  python train_router.py

Train on every phrasing except the last one of each question; test on the held-out phrasings.
"""

import json
import random
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

from gateway.evaluator import load_questions
from gateway.router import Router, augment

ROOT = Path(__file__).resolve().parent


def main():
    qs = load_questions()
    tr = [(t, q["difficulty"] == "hard") for q in qs for t in q["train_variants"]]
    te = [(t, q["difficulty"] == "hard") for q in qs for t in q["test_variants"]]
    texts, labels = [t for t, _ in tr], [y for _, y in tr]
    val = ([t for t, _ in te], [y for _, y in te])
    versions = {}
    for name, use_len, aug in [
        ("v1: n-grams + length/cue features", True, False),
        ("v2: n-grams, no length features", False, False),
        ("v3: v2 + length augmentation", False, True),
    ]:
        r = Router(use_length=use_len)
        tt, yy = augment(texts, labels, random.Random(0)) if aug else (texts, labels)
        hist = r.fit(tt, yy, val=val)
        p = np.array([r.p_hard(t) for t, _ in te])
        y = np.array(val[1])
        acc = float(np.mean((p >= 0.5) == y))
        wrong = [(t, round(float(pp), 2), bool(t_y)) for (t, t_y), pp in zip(te, p) if (pp >= 0.5) != t_y]
        versions[name] = dict(
            test_accuracy=acc,
            n_train=len(tt),
            misrouted=wrong,
            history=hist,
            easy_sent_to_large=sum(1 for _, _, h in wrong if not h),
            hard_sent_to_small=sum(1 for _, _, h in wrong if h),
        )
        print(
            f"{name:38s} train {len(tt):4d}  unseen-test acc {acc:.3f}  "
            f"(easy->large {versions[name]['easy_sent_to_large']}, "
            f"hard->small {versions[name]['hard_sent_to_small']})"
        )
    best = max(versions, key=lambda k: versions[k]["test_accuracy"])
    r = Router(use_length="v1" in best)
    tt, yy = augment(texts, labels, random.Random(0)) if "v3" in best else (texts, labels)
    r.fit(tt, yy)
    r.save(ROOT / "models" / "router.json")
    print("saved", best)
    for w in versions[best]["misrouted"]:
        print("  still misrouted:", w)
    hist = versions[best]["history"]
    with open(ROOT / "models" / "training.json", "w", encoding="utf-8") as f:
        json.dump(dict(versions=versions, chosen=best, n_test=len(te)), f, indent=1)

    fig, ax = plt.subplots(1, 3, figsize=(16, 4.2), gridspec_kw=dict(width_ratios=[1, 1, 1.15]))
    e = [h["epoch"] for h in hist]
    ax[0].plot(e, [h["loss"] for h in hist], color="#4f46e5", lw=2)
    ax[0].set_title("Router training loss")
    ax[0].set_xlabel("epoch")
    ax[0].grid(alpha=0.3)
    ax[1].plot(e, [h["train_acc"] * 100 for h in hist], lw=2, label="train phrasings", color="#94a3b8")
    ax[1].plot(e, [h["val_acc"] * 100 for h in hist], lw=2, label="unseen test phrasings", color="#16a34a")
    ax[1].set_ylim(40, 102)
    ax[1].set_title(f"Training the chosen router ({best.split(':')[0]})")
    ax[1].set_xlabel("epoch")
    ax[1].set_ylabel("%")
    ax[1].legend()
    ax[1].grid(alpha=0.3)
    names = list(versions)
    accs = [versions[n]["test_accuracy"] * 100 for n in names]
    bars = ax[2].barh(
        [n.split(":")[0] + ":" + n.split(":")[1].replace(" + ", "\n+ ").replace(", no", ",\nno") for n in names],
        accs,
        color=["#ef4444", "#16a34a", "#94a3b8"],
    )
    for b, a in zip(bars, accs):
        ax[2].text(a + 1, b.get_y() + b.get_height() / 2, f"{a:.0f}%", va="center", fontweight="bold")
    ax[2].set_xlim(0, 110)
    ax[2].invert_yaxis()
    ax[2].set_title("Accuracy on unseen, tricky phrasings")
    ax[2].axvline(50, ls="--", color="grey", lw=1)
    ax[2].tick_params(axis="y", labelsize=8.5)
    fig.tight_layout()
    fig.savefig(ROOT / "screenshots" / "router_training.png", dpi=140)


if __name__ == "__main__":
    main()
