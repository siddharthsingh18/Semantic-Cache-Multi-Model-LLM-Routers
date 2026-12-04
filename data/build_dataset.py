"""Build the question set for a fictional SaaS product ("CloudNote").

    python data/build_dataset.py      # writes data/kb.json and data/questions.json

Every canonical question has several phrasings ("variants"). The LAST variant of each
template is held out as the test set, so the router is evaluated on wording it never saw.
The held-out phrasings are deliberately tricky: short, terse HARD questions ("Pro vs Team storage?")
and long, chatty EASY ones, because real users don't write like the training data.
Difficulty labels (easy = single fact lookup, hard = comparison / arithmetic / multi-step
reasoning) come from the template, not from the text, so the router has to *infer* them.
"""

import itertools
import json
import random
from pathlib import Path

HERE = Path(__file__).resolve().parent

PLANS = {
    "Free": dict(price=0, storage=5, seats=1, sso=False, api=100),
    "Starter": dict(price=8, storage=50, seats=5, sso=False, api=1000),
    "Pro": dict(price=15, storage=200, seats=20, sso=True, api=10000),
    "Team": dict(price=25, storage=1000, seats=100, sso=True, api=50000),
    "Enterprise": dict(price=45, storage=5000, seats=1000, sso=True, api=500000),
}
POLICY = {
    "refund": "You can request a full refund within 30 days of purchase.",
    "cancel": "Go to Settings > Billing > Cancel subscription. Access continues until the end of the billing period.",
    "pause": "Go to Settings > Billing > Pause. You can pause for up to 3 months without losing data.",
    "export": "Go to Settings > Data > Export to download all notes as Markdown or PDF.",
    "upgrade": "Upgrades apply immediately and are prorated for the current month.",
}

# (type, difficulty, param generator, variants, gold answer fn)
EASY, HARD = "easy", "hard"
P = list(PLANS)


def gb(v):
    return f"{v} GB" if v < 1000 else f"{v // 1000} TB"


TEMPLATES = [
    (
        "price",
        EASY,
        [(p,) for p in P],
        [
            "What is the price of the {0} plan?",
            "How much does {0} cost per month?",
            "{0} plan price?",
            "What's the monthly cost for {0}?",
            (
                "Quick question from our finance team, which we need for next year's budget: "
                "what is the monthly price of {0}?"
            ),
        ],
        lambda p: f"The {p} plan costs ${PLANS[p]['price']} per user per month.",
    ),
    (
        "storage",
        EASY,
        [(p,) for p in P],
        [
            "How much storage comes with {0}?",
            "What is the storage limit on the {0} plan?",
            "{0} storage?",
            "How many GB do I get on {0}?",
            (
                "Hi! Our marketing team has been on the {0} plan for a while and we were wondering, "
                "how much storage does it come with?"
            ),
        ],
        lambda p: f"{p} includes {gb(PLANS[p]['storage'])} of storage.",
    ),
    (
        "sso",
        EASY,
        [(p,) for p in P],
        [
            "Does the {0} plan support SSO?",
            "Is single sign-on included in {0}?",
            "Can I use SSO on {0}?",
            "Before we roll it out to the whole company and explain it to IT, can you confirm whether {0} has SSO?",
        ],
        lambda p: (
            f"{'Yes' if PLANS[p]['sso'] else 'No'}, {p} {'includes' if PLANS[p]['sso'] else 'does not include'} SSO."
        ),
    ),
    (
        "api",
        EASY,
        [(p,) for p in P],
        [
            "What is the API limit for {0}?",
            "How many API calls per day on {0}?",
            "{0} API rate limit?",
            "Daily API cap on {0}?",
        ],
        lambda p: f"{p} allows {PLANS[p]['api']:,} API calls per day.",
    ),
    (
        "policy",
        EASY,
        [(k,) for k in POLICY],
        [
            "How do I {0}?",
            "What is the process to {0}?",
            "Steps to {0} my CloudNote subscription?",
            "Can you tell me how to {0}?",
            "I've been a customer for two years and I'm comparing my options, so please explain how to {0}.",
        ],
        lambda k: POLICY[k],
    ),
    (
        "compare_storage",
        HARD,
        [(a, b) for a, b in itertools.combinations(P, 2)],
        [
            "Which plan gives more storage, {0} or {1}, and by how much?",
            "Compare the storage of {0} and {1}. What's the difference?",
            "How much extra storage do I get moving from {0} to {1}?",
            "Between {0} and {1}, which has more storage and what is the gap?",
            "{0} vs {1} storage?",
        ],
        lambda a, b: (
            f"{b if PLANS[b]['storage'] > PLANS[a]['storage'] else a} has more storage: "
            f"{gb(max(PLANS[a]['storage'], PLANS[b]['storage']))} vs "
            f"{gb(min(PLANS[a]['storage'], PLANS[b]['storage']))}."
        ),
    ),
    (
        "yearly_diff",
        HARD,
        [(a, b, n) for a, b in itertools.combinations(P[1:], 2) for n in (5, 12, 40)],
        [
            "For a team of {2} users, how much more per year does {1} cost than {0}?",
            "We have {2} people. What is the annual price difference between {0} and {1}?",
            "If {2} employees switch from {0} to {1}, how much extra do we pay per year?",
            "Calculate the yearly cost gap between {0} and {1} for {2} seats.",
            "{0} to {1}, {2} seats, yearly delta?",
        ],
        lambda a, b, n: (
            f"{b} costs ${(PLANS[b]['price'] - PLANS[a]['price']) * n * 12:,} more per year for {n} users "
            f"(${PLANS[b]['price']} vs ${PLANS[a]['price']} x {n} users x 12 months)."
        ),
    ),
    (
        "recommend",
        HARD,
        [(n, g, s) for n in (3, 15, 60) for g in (40, 150, 800) for s in (True, False)],
        [
            "We are a team of {0}, need at least {1} GB storage{2}. Which is the cheapest plan that fits and why?",
            "Recommend the most affordable plan for {0} users who need {1} GB{2}, and explain the choice.",
            "What plan should a {0}-person company pick if they need {1} GB of storage{2}? Justify it.",
            "Help me choose: {0} seats, {1} GB minimum{2}. Which plan is cheapest and why?",
            "Cheapest plan for {0} users, {1} GB{2}?",
        ],
        None,
    ),
    (
        "troubleshoot",
        HARD,
        [(a, b) for a, b in [("Starter", "Pro"), ("Pro", "Team"), ("Team", "Enterprise"), ("Free", "Starter")]],
        [
            (
                "After upgrading from {0} to {1}, why might some users still be unable to log in with SSO, "
                "and what should we check?"
            ),
            (
                "We moved from {0} to {1} and SSO logins fail for part of the team. "
                "What could cause this and how do we fix it?"
            ),
            "Explain why SSO might break for some accounts after switching from {0} to {1}, step by step.",
            "Our upgrade from {0} to {1} left a few users locked out of SSO. Walk me through likely causes and fixes.",
            "SSO broken after {0} to {1} upgrade?",
        ],
        lambda a, b: (
            (f"{b} supports SSO" if PLANS[b]["sso"] else f"{b} does not support SSO, so SSO cannot work")
            + (
                ". Check that each user was re-provisioned after the upgrade, "
                "that the IdP domain is verified, and that their seat is assigned on the new plan."
            )
        ),
    ),
]


def recommend_answer(n, g, s):
    for name, p in PLANS.items():
        if p["seats"] >= n and p["storage"] >= g and (p["sso"] or not s):
            return (
                f"{name} (${p['price']}/user/month) is the cheapest plan with at least {n} seats, "
                f"{g} GB storage{' and SSO' if s else ''}."
            )
    return "No plan fits; contact sales."


def build():
    rng = random.Random(3)
    questions = []
    for typ, diff, params, variants, gold in TEMPLATES:
        for prm in params:
            fmt = prm
            if typ == "policy":
                fmt = (
                    {
                        "refund": "get a refund",
                        "cancel": "cancel my subscription",
                        "pause": "pause my subscription instead of cancelling",
                        "export": "export my data",
                        "upgrade": "upgrade my plan",
                    }[prm[0]],
                )
            if typ == "recommend":
                fmt = (prm[0], prm[1], " and SSO" if prm[2] else "")
            texts = [v.format(*fmt) for v in variants]
            questions.append(
                dict(
                    id=f"{typ}:{'/'.join(map(str, prm))}",
                    type=typ,
                    difficulty=diff,
                    train_variants=texts[:-1],
                    test_variants=texts[-1:],
                    gold=recommend_answer(*prm) if typ == "recommend" else gold(*prm),
                    slots=dict(
                        plans=[x for x in prm if x in PLANS],
                        numbers=[x for x in prm if isinstance(x, int) and not isinstance(x, bool)],
                    ),
                )
            )
    rng.shuffle(questions)
    return questions


if __name__ == "__main__":
    qs = build()
    (HERE / "questions.json").write_text(json.dumps(qs, indent=1))
    (HERE / "kb.json").write_text(json.dumps(dict(plans=PLANS, policy=POLICY), indent=1))
    from collections import Counter

    print(len(qs), "canonical questions", Counter(q["difficulty"] for q in qs), Counter(q["type"] for q in qs))
    print(
        sum(len(q["train_variants"]) for q in qs),
        "train phrasings,",
        sum(len(q["test_variants"]) for q in qs),
        "test phrasings",
    )
