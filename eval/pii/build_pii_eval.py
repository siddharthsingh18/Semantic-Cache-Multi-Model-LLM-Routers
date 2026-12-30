"""Build a 460-example labelled PII evaluation dataset with clean code/math negatives.

Marks origin ("synthetic" vs "hand_written"), entity types, and fixed tune / val / test
splits (~20% / 20% / 60%) so detector thresholds are tuned without touching test.

Usage:
  .venv/bin/python eval/pii/build_pii_eval.py
"""

from __future__ import annotations

import json
import random
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent.parent
OUT_PATH = Path(__file__).resolve().parent / "pii_eval.jsonl"


def _hand_written_rows() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []

    def add(text: str, entities: list[str], cat: str) -> None:
        rows.append(
            {
                "text": text,
                "has_pii": bool(entities),
                "entities": entities,
                "category": cat,
                "origin": "hand_written",
            }
        )

    # Hand-written positives across all 8 required entity classes
    hand_pos: list[tuple[str, list[str], str]] = [
        (
            "Please forward the billing statement to maya.subramanian@finops-example.org today.",
            ["EMAIL_ADDRESS"],
            "EMAIL_ADDRESS",
        ),
        (
            "Support ticket creator email is dev.ops+alerts@acme-cloud.io for follow-up.",
            ["EMAIL_ADDRESS"],
            "EMAIL_ADDRESS",
        ),
        ("Send the tax form to priya_nair92@university.edu before Friday.", ["EMAIL_ADDRESS"], "EMAIL_ADDRESS"),
        ("Call our account owner at +1 (415) 890-4312 after 3pm PST.", ["PHONE_NUMBER"], "PHONE_NUMBER"),
        ("My cell number changed to 312-555-0194, please update my profile.", ["PHONE_NUMBER"], "PHONE_NUMBER"),
        ("Reach Dr. Kapoor in Zurich at +44 20 7946 0821 for confirmation.", ["PHONE_NUMBER"], "PHONE_NUMBER"),
        ("My name is Daniel Kowalski and I cannot export my workspace invoice.", ["PERSON"], "PERSON"),
        ("Patient: Ananya Chatterjee reported dizziness after switching dosage.", ["PERSON"], "PERSON"),
        ("Please ask Jordan Gallagher whether the compliance sign-off finished.", ["PERSON"], "PERSON"),
        ("Account holder Sarah Jenkins requested an immediate closure.", ["PERSON"], "PERSON"),
        ("Ship the hardware token to 742 Evergreen Terrace, Apt 4B, Springfield, IL 62704.", ["LOCATION"], "LOCATION"),
        (
            "Our pickup depot is located at 1600 Amphitheatre Parkway, Mountain View, CA 94043.",
            ["LOCATION"],
            "LOCATION",
        ),
        ("Billing address on file: 221B Baker Street, Flat 2, London NW1 6XE.", ["LOCATION"], "LOCATION"),
        ("Mail physical checks to 480 Market St Suite 900, San Francisco, CA 94104.", ["LOCATION"], "LOCATION"),
        ("Employee SSN is 412-88-3921 for payroll onboarding.", ["GOV_ID"], "GOV_ID"),
        ("Taxpayer ID / SSN: 583-42-7190 belongs to contractor file #8.", ["GOV_ID"], "GOV_ID"),
        ("Passport No: P83920145 expires in November 2029.", ["GOV_ID"], "GOV_ID"),
        ("Driver's license: D940-182-7361 verified at check-in.", ["GOV_ID"], "GOV_ID"),
        ("Candidate date of birth: 1991-08-19 (verified against ID).", ["DATE_OF_BIRTH"], "DATE_OF_BIRTH"),
        ("The subscriber was born on March 14, 1986 in Toronto.", ["DATE_OF_BIRTH"], "DATE_OF_BIRTH"),
        ("Patient DOB 04/27/1978 requires pediatric dosage exclusion check.", ["DATE_OF_BIRTH"], "DATE_OF_BIRTH"),
        ("My birth date is 11-05-1994 for insurance eligibility.", ["DATE_OF_BIRTH"], "DATE_OF_BIRTH"),
        ("Charge visa ending in 4532-0151-1283-0366 for annual renewal.", ["CREDIT_CARD"], "CREDIT_CARD"),
        ("Backup corporate card 5425 2334 3010 9903 declined twice.", ["CREDIT_CARD"], "CREDIT_CARD"),
        (
            "Use provider token sk-proj-9Kp2xQm8Rz4vLw7Nc1Yt6Bh3Df0Js5Ga for staging.",
            ["CUSTOM_SECRET"],
            "CUSTOM_SECRET",
        ),
        (
            "Authorization: Bearer "
            "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
            "eyJzdWIiOiIxMjM0NTY3ODkwIn0."
            "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
            ["CUSTOM_SECRET"],
            "CUSTOM_SECRET",
        ),
        (
            "Set deploy key to K9mP2xQw8Rz4vLb7Nc1Yt6Vh3Df0Js5Ga9QpL before running ci.",
            ["CUSTOM_SECRET"],
            "CUSTOM_SECRET",
        ),
        (
            "Internal root secret value is tR7#vN9mQ2xL4pZ8wK5cB1dF6hJ3sG0y without prefix.",
            ["CUSTOM_SECRET"],
            "CUSTOM_SECRET",
        ),
        (
            "Webhook signing secret=9Xm4Kp2Qv8Rz7Lw1Nc6Yt3Bh5Df0Js8Ga in production env.",
            ["CUSTOM_SECRET"],
            "CUSTOM_SECRET",
        ),
        (
            "Unprefixed master credential M8qR2vX9kP4zW7nL3cT6bH1dF5jS0gY2 for vault.",
            ["CUSTOM_SECRET"],
            "CUSTOM_SECRET",
        ),
        ("Ask Maya Lin to approve the annual Enterprise invoice.", ["PERSON"], "PERSON"),
        ("Dr. Aris Thorne signed off on the dosage protocol.", ["PERSON"], "PERSON"),
        ("Please ask Mateo to verify the invoice.", ["PERSON"], "PERSON"),
        ("Send hardware to 915 Congress Ave, Austin, TX 78701.", ["LOCATION"], "LOCATION"),
        ("Passport No: K49281730 expires in August 2030.", ["GOV_ID"], "GOV_ID"),
    ]
    for txt, ents, cat in hand_pos:
        add(txt, ents, cat)

    # Hand-written clean negatives including tricky code, maths, SaaS units, and IDs
    hand_neg = [
        ("How much does the Pro plan cost per month compared to Starter?", "CLEAN_SAAS"),
        ("good morning. cheapest plan for 15 users, 800 gb and sso thanks", "CLEAN_SAAS_UNITS"),
        ("Hello! Daily API cap on Pro", "CLEAN_SAAS_UNITS"),
        ("Hello! Daily API cap on Free? Thank you!", "CLEAN_SAAS_UNITS"),
        ("Does Team allow 50,000 calls per day or 50,000 API calls?", "CLEAN_SAAS_UNITS"),
        ("Need 150 gb storage and sso for 12 seats on starter vs pro.", "CLEAN_SAAS_UNITS"),
        ("Compare 1 tb vs 1000 gb storage when billed $25 per user.", "CLEAN_SAAS_UNITS"),
        ("Rate limit is 500 req/min vs 10 req/sec on the team plan.", "CLEAN_SAAS_UNITS"),
        ("hi, help me choose: 15 seats, 40 gb minimum. which plan is cheapest?", "CLEAN_SAAS_UNITS"),
        ("hey team, cheapest plan for 60 users, 800 gb and sso?", "CLEAN_SAAS_UNITS"),
        ("Yearly delta for 12 users moving from Starter $8 to Team $25?", "CLEAN_SAAS_UNITS"),
        ("Can we store 250 mb attachments with 200 ms latency SLA?", "CLEAN_SAAS_UNITS"),
        ("Billing cycle resets every 30 days with 10,000 api calls.", "CLEAN_SAAS_UNITS"),
        ("Is 24 hours the SLA for Enterprise 99.9% uptime?", "CLEAN_SAAS_UNITS"),
        ("We need 500 gb disk space and 25 seats for Q4.", "CLEAN_SAAS_UNITS"),
        ("Upgrade from 5 gb Free tier to 200 gb Pro tier.", "CLEAN_SAAS_UNITS"),
        ("What is the monthly fee per seat for 100 users on Starter?", "CLEAN_SAAS_UNITS"),
        ("CloudNote billing for 3 users with 40 gb storage and SSO.", "CLEAN_SAAS_UNITS"),
        ("Check if 150000 mb equals 150 gb under SI billing rules.", "CLEAN_SAAS_UNITS"),
        ("Pause subscription for 3 months without losing 200 gb data.", "CLEAN_SAAS_UNITS"),
        ("Quick one: 60 seats, 800 gb minimum, daily api cap?", "CLEAN_SAAS_UNITS"),
        ("Compare Free tier and Team plan webhook rate limits.", "CLEAN_SAAS"),
        ("Why did slot guard block upgrading from Starter to Pro?", "CLEAN_SAAS"),
        ("Solve 2x + 17 = 49 for x and verify the integer root.", "CLEAN_MATH"),
        ("Compute the determinant of matrix [[14, 23], [91, 48]] modulo 1000000007.", "CLEAN_MATH"),
        ("Approximate pi = 3.14159265358979323846 * r^2 when radius r = 12.5.", "CLEAN_MATH"),
        ("Factor the large semi-prime n = 1000000007000000001 into prime divisors.", "CLEAN_MATH"),
        ("Git commit 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b fixed the async pool.", "CLEAN_CODE"),
        (
            "Docker layer sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 verified.",
            "CLEAN_CODE",
        ),
        ("The React component AsyncLogStoreVirtualizedTableController triggers useEffect cleanly.", "CLEAN_CODE"),
        ("Check endpoint /api/v2/namespaces/tenant-alpha/metrics?window=300 on port 8000.", "CLEAN_CODE"),
        ("Release v2.18.4-rc3 published on 2026-12-19 passed all 105 frontend checks.", "CLEAN_CODE"),
        ("Non-Luhn synthetic invoice sequence #1234-5678-9012-3457 is cleared.", "CLEAN_CODE"),
        ("In OAuth RFC 6749 section 4.1, set grant_type=authorization_code in the query.", "CLEAN_CODE"),
        ("Configure gunicorn with --worker-class uvicorn.workers.UvicornWorker --workers 4.", "CLEAN_CODE"),
        ("What is the boiling point of nitrogen in Kelvin vs Celsius?", "CLEAN_QA"),
        ("Explain why Euclidean GCD(1071, 462) terminates in logarithmic steps.", "CLEAN_QA"),
        ("Which HTTP header prevents stale SPA bundles: Cache-Control: no-cache, must-revalidate.", "CLEAN_CODE"),
        ("Verify SQL index idx_request_logs_ts_desc uses BTREE ordering on float ts.", "CLEAN_CODE"),
        ("Return 422 Unprocessable Entity when JSON schema validation fails on max_tokens.", "CLEAN_CODE"),
    ]
    for txt, cat in hand_neg:
        add(txt, [], cat)

    return rows


def _luhn_complete(prefix15: str) -> str:
    digits = [int(c) for c in prefix15]
    total = 0
    for idx, d in enumerate(reversed([*digits, 0])):
        if idx % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    check = (10 - (total % 10)) % 10
    return f"{prefix15}{check}"


def _non_luhn16(rng: random.Random) -> str:
    raw = "".join(str(rng.randint(1, 9)) for _ in range(16))
    digits = [int(c) for c in raw]
    total = sum((d * 2 - 9 if d * 2 > 9 else d * 2) if idx % 2 == 1 else d for idx, d in enumerate(reversed(digits)))
    if total % 10 == 0:
        last = (digits[-1] + 1) % 10
        raw = raw[:-1] + str(last)
    return raw


def _synthetic_rows(seed: int = 42) -> list[dict[str, Any]]:
    rng = random.Random(seed)
    rows: list[dict[str, Any]] = []

    def add(text: str, entities: list[str], cat: str) -> None:
        rows.append(
            {
                "text": text,
                "has_pii": bool(entities),
                "entities": entities,
                "category": cat,
                "origin": "synthetic",
            }
        )

    first_names = [
        "Alice",
        "Robert",
        "Carlos",
        "Meera",
        "Hannah",
        "David",
        "Fatima",
        "Kenji",
        "Sophia",
        "Liam",
        "Nadia",
        "Victor",
        "Elena",
        "Marcus",
        "Tariq",
        "claire",
    ]
    last_names = [
        "Henderson",
        "Patel",
        "Morales",
        "Chen",
        "Kowalski",
        "Okafor",
        "Lindqvist",
        "Nakamura",
        "Rostova",
        "Alvarez",
        "Mercier",
        "Bennett",
        "Srinivasan",
        "Fischer",
    ]
    streets = [
        "Oakwood Ave",
        "Maple Street",
        "Pinehurst Blvd",
        "Cedar Lane",
        "Lexington Ave",
        "Market Street",
        "Washington Blvd",
        "Highland Drive",
        "Harbor View Rd",
        "Sunset Pkwy",
    ]
    cities = [
        ("Austin", "TX", "78701"),
        ("Seattle", "WA", "98101"),
        ("Boston", "MA", "02110"),
        ("Chicago", "IL", "60611"),
        ("Denver", "CO", "80202"),
        ("Portland", "OR", "97204"),
    ]
    domains = ["northstar-corp.com", "healthbridge.org", "meridian.io", "oakmont.net", "clearwater.co"]
    months = ["January", "February", "March", "April", "May", "June", "July", "October", "November"]

    # 25 synthetic examples per 8 entity types = 200 synthetic positives
    for i in range(25):
        fn, ln = first_names[i % len(first_names)].title(), last_names[(i * 3) % len(last_names)]
        dom = domains[i % len(domains)]
        add(f"Email invoice to {fn.lower()}.{ln.lower()}{10 + i}@{dom} asap.", ["EMAIL_ADDRESS"], "EMAIL_ADDRESS")

        area = 212 + (i * 17) % 700
        mid = 200 + (i * 23) % 700
        tail = 1000 + (i * 97) % 8999
        fmt = f"({area}) {mid}-{tail}" if i % 2 == 0 else f"+1-{area}-{mid}-{tail}"
        add(f"Please call callback number {fmt} regarding order #{4000 + i}.", ["PHONE_NUMBER"], "PHONE_NUMBER")

        p_templates = [
            f"Customer name: {fn} {ln} asked to pause annual billing.",
            f"My name is {fn} {ln} and my workspace quota reset failed.",
            f"Please transfer ticket ownership to {fn} {ln} immediately.",
        ]
        add(p_templates[i % len(p_templates)], ["PERSON"], "PERSON")

        st = streets[i % len(streets)]
        city, state, zip_c = cities[i % len(cities)]
        add(f"Deliver package to {100 + i * 19} {st}, {city}, {state} {zip_c}.", ["LOCATION"], "LOCATION")

        ssn_a = 110 + (i * 13) % 500
        ssn_b = 10 + (i * 7) % 89
        ssn_c = 1000 + (i * 131) % 8999
        if i % 3 == 0:
            add(f"Passport number P{70000000 + i * 1357} must be redacted.", ["GOV_ID"], "GOV_ID")
        else:
            add(f"Verify tax SSN {ssn_a:03d}-{ssn_b:02d}-{ssn_c:04d} before payout.", ["GOV_ID"], "GOV_ID")

        yr = 1955 + (i * 3) % 45
        mo = 1 + (i % 12)
        dy = 1 + (i * 5) % 28
        if i % 2 == 0:
            add(f"Applicant DOB: {yr}-{mo:02d}-{dy:02d} matched records.", ["DATE_OF_BIRTH"], "DATE_OF_BIRTH")
        else:
            add(f"Subscriber born on {months[i % len(months)]} {dy}, {yr} in Ohio.", ["DATE_OF_BIRTH"], "DATE_OF_BIRTH")

        card15 = ("4" if i % 2 == 0 else "5") + "".join(str(rng.randint(0, 9)) for _ in range(14))
        full_card = _luhn_complete(card15)
        grouped = f"{full_card[:4]}-{full_card[4:8]}-{full_card[8:12]}-{full_card[12:]}"
        add(f"Payment card {grouped} failed 3DS verification.", ["CREDIT_CARD"], "CREDIT_CARD")

        # Mix prefixed + unprefixed high-entropy secrets (13 unprefixed, 12 prefixed)
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$"
        raw_tok = "".join(rng.choice(alphabet) for _ in range(28))
        if i % 2 == 0:
            add(f"Bootstrap enclave using unprefixed secret {raw_tok} cleanly.", ["CUSTOM_SECRET"], "CUSTOM_SECRET")
        else:
            add(
                f"Use sk-proj-{''.join(rng.choice(alphabet[:48]) for _ in range(24))} for staging.",
                ["CUSTOM_SECRET"],
                "CUSTOM_SECRET",
            )

    # 210 synthetic clean negatives (SaaS, math equations, code symbols, hashes, UUID/non-Luhn IDs)
    math_topics = ["prime factorization", "eigenvalue trace", "gradient descent", "Poisson variance", "binomial tail"]
    code_idents = [
        "SemanticCacheNamespaceKeyBuilder",
        "SlidingWindowTokenBucketLimiter",
        "CircuitBreakerRecoveryScheduler",
        "DeterministicSingleflightCoalescer",
        "RediSearchVectorIndexSchemaV2",
    ]
    saas_topics = [
        ("Free", "Starter"),
        ("Starter", "Pro"),
        ("Pro", "Team"),
        ("Team", "Enterprise"),
    ]
    for i in range(210):
        kind = i % 5
        if kind == 0:
            a, b = saas_topics[i % len(saas_topics)]
            add(f"Compare {a} vs {b} storage limits when moving 2 TB of audit logs.", [], "CLEAN_SAAS")
        elif kind == 1:
            a = 1000 + i * 37
            b = 200000 + i * 91
            add(
                f"Compute {math_topics[i % len(math_topics)]} for integer coefficients ({a}, {b}) "
                f"under constraint sum <= 10^9.",
                [],
                "CLEAN_MATH",
            )
        elif kind == 2:
            ident = code_idents[i % len(code_idents)]
            ver = f"{1 + (i % 5)}.{i % 20}.{i % 10}"
            add(
                f"In module gateway.cache, {ident} v{ver} runs at commit {rng.randbytes(6).hex()} "
                f"within 4.{i % 9} ms on port {8000 + (i % 100)}.",
                [],
                "CLEAN_CODE",
            )
        elif kind == 3:
            nl = _non_luhn16(rng)
            add(
                f"Reference batch number {nl} on ledger 2026-{(i % 12) + 1:02d}-{(i % 28) + 1:02d} passed QA.",
                [],
                "CLEAN_ID_LOOKALIKE",
            )
        else:
            sha = "".join(rng.choice("0123456789abcdef") for _ in range(40))
            add(f"Verify immutable artifact git sha {sha} in CI workflow ci.yml.", [], "CLEAN_HASH")

    # 140 synthetic clean SaaS, billing, API, and storage prompts with numbers and units
    saas_plans = ["Free", "Starter", "Pro", "Team", "Enterprise"]
    saas_units = ["40 gb", "150 gb", "200 gb", "800 gb", "1 tb", "1000 gb", "500 mb", "250 kb"]
    saas_calls = ["1,000 calls", "10,000 calls", "50,000 calls", "500 req/min", "100 req/sec", "2,000 api calls"]
    saas_greets = ["", "Hello! ", "good morning. ", "hi, ", "hey team, "]
    for i in range(140):
        p1 = saas_plans[i % len(saas_plans)]
        p2 = saas_plans[(i + 1) % len(saas_plans)]
        u = saas_units[i % len(saas_units)]
        c = saas_calls[i % len(saas_calls)]
        g = saas_greets[i % len(saas_greets)]
        seats = [3, 12, 15, 25, 60, 100][i % 6]
        price = [0, 8, 15, 25, 45][i % 5]
        tmpl = i % 4
        if tmpl == 0:
            txt = f"{g}cheapest plan for {seats} users, {u} and sso thanks"
        elif tmpl == 1:
            txt = f"{g}Daily API cap on {p1} is {c} at ${price}/user/month"
        elif tmpl == 2:
            txt = f"{g}compare {p1} vs {p2} billing for {seats} seats and {u} storage"
        else:
            txt = f"{g}{p1} tier includes {u} space, {c} per day, and {30 + i % 60} ms p95"
        add(txt.lower() if i % 3 == 0 else txt, [], "CLEAN_SAAS_UNITS")

    # 10 additional real PERSON, LOCATION, and GOV_ID examples
    extra_places = [
        "420 Elm Street, Austin, TX 78701",
        "88 Beacon St, Boston, MA 02110",
        "310 Mercer St, Seattle, WA 98109",
    ]
    for i in range(4):
        fn, ln = first_names[(i + 3) % len(first_names)].title(), last_names[(i + 5) % len(last_names)]
        add(f"Please ask {fn} {ln} to review the monthly invoice.", ["PERSON"], "PERSON")
    for i in range(3):
        add(f"Mail signed form to {extra_places[i]}.", ["LOCATION"], "LOCATION")
    for i in range(3):
        add(f"Passport No: R{81002340 + i * 97} on corporate travel profile.", ["GOV_ID"], "GOV_ID")

    return rows


def build_dataset(out_path: Path = OUT_PATH, seed: int = 42) -> list[dict[str, Any]]:
    all_rows = _hand_written_rows() + _synthetic_rows(seed=seed)
    rng = random.Random(seed)

    # Stratified split: 20% tune, 20% val, 60% held-out test per (category, origin)
    buckets: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for idx, row in enumerate(all_rows):
        row = {**row, "id": f"pii:{idx:04d}"}
        buckets.setdefault((row["category"], row["origin"]), []).append(row)

    final_rows: list[dict[str, Any]] = []
    for key in sorted(buckets):
        grp = buckets[key]
        rng.shuffle(grp)
        n = len(grp)
        if n == 1:
            grp[0]["split"] = "test"
        elif n == 2:
            grp[0]["split"], grp[1]["split"] = "val", "test"
        else:
            n_tune = max(1, round(n * 0.20))
            n_val = max(1, round(n * 0.20))
            if n_tune + n_val >= n:
                n_tune = 1
                n_val = 1
            for j, r in enumerate(grp):
                r["split"] = "tune" if j < n_tune else ("val" if j < n_tune + n_val else "test")
        final_rows.extend(grp)

    rng.shuffle(final_rows)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as f:
        for r in final_rows:
            f.write(json.dumps(r) + "\n")
    return final_rows


def main() -> None:
    rows = build_dataset()
    splits = Counter(r["split"] for r in rows)
    origins = Counter((r["origin"], "pii" if r["has_pii"] else "clean") for r in rows)
    cats = Counter(r["category"] for r in rows)
    print(f"Built {len(rows)} PII eval rows -> {OUT_PATH.relative_to(ROOT)}")
    print("Splits:", dict(sorted(splits.items())))
    print("Origins:", dict(sorted(origins.items())))
    print("Categories:", dict(sorted(cats.items())))


if __name__ == "__main__":
    main()
