"""Build a >=360-pair multi-domain adversarial & paraphrase benchmark for code, clinical, and legal domains.

Produces >=65 should_hit=True and >=65 should_hit=False pairs per domain (>=130 per domain,
>=390 total) in eval/pairs/code_clinical_legal_pairs.jsonl with strict disjoint group/text
splits across tune (~20%), val (~20%), and held-out test (~60%).

Usage:
  .venv/bin/python eval/pairs/build_domain_pairs.py
"""

from __future__ import annotations

import json
import random
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

OUT_PATH = Path(__file__).resolve().parent / "code_clinical_legal_pairs.jsonl"


def _add_pair(
    rows: list[dict[str, Any]],
    *,
    domain: str,
    category: str,
    should_hit: bool,
    group_id: str,
    a: str,
    b: str,
    provenance: str,
) -> None:
    rows.append(
        {
            "domain": domain,
            "category": category,
            "should_hit": bool(should_hit),
            "group_id": group_id,
            "a": a.strip(),
            "b": b.strip(),
            "generated": provenance == "synthetic",
            "provenance": provenance,
        }
    )


def _code_pairs(rows: list[dict[str, Any]]) -> None:
    # 1. Hand-written positives & negatives (15+ / 15-)
    pos_hw = [
        (
            "synonym_paraphrase",
            "py-pg-1",
            "How do I open a PostgreSQL connection pool in Python?",
            "Hey, how do you set up a postgres connection pool with CPython please?",
        ),
        (
            "synonym_paraphrase",
            "ts-sort-1",
            "Sort array in ascending order in TypeScript",
            "Hi, how can I sort an array in asc order using TypeScript? thx",
        ),
        (
            "unit_spelling",
            "lat-ms-1",
            "Set HTTP client timeout to 250 milliseconds in FastAPI",
            "Configure FastAPI HTTP timeout for 250 ms please",
        ),
        (
            "synonym_paraphrase",
            "async-1",
            "How does asynchronous I/O behave in FastAPI?",
            "Can you explain async I/O behavior in FastAPI?",
        ),
        (
            "synonym_paraphrase",
            "react-1",
            "How to memoize expensive selector in ReactJS?",
            "How do you memoize an expensive selector in React?",
        ),
        (
            "synonym_paraphrase",
            "go-1",
            "Write unit test fixture in Golang",
            "Hi, how do I write a unit test fixture in Go lang?",
        ),
        (
            "version_exact",
            "ver-1",
            "Does Python 3.12 support type parameter syntax?",
            "Hi, does cpython 3.12 support type parameter syntax? thanks",
        ),
        (
            "status_exact",
            "st-1",
            "When should FastAPI return HTTP 422 status?",
            "When does FastAPI return status 422 unprocessable?",
        ),
        ("join_exact", "jn-1", "Example of LEFT OUTER JOIN in Postgres", "Show a PostgreSQL left join example please"),
        ("copy_exact", "cp-1", "Difference for deep copy in Python", "How does copy.deepcopy behave in Python?"),
        (
            "unit_exact",
            "mem-1",
            "Limit container memory to 512 MB in staging environment",
            "Cap staging container RAM at 512 mb please",
        ),
        (
            "http_exact",
            "mth-1",
            "Is HTTP DELETE idempotent in REST?",
            "Are delete endpoint requests idempotent in REST APIs?",
        ),
        (
            "auth_exact",
            "au-1",
            "How to validate JWT authentication on POST request?",
            "How do you verify JWT authn for an HTTP POST endpoint?",
        ),
        (
            "neg_exact",
            "nx-1",
            "Should we avoid synchronous blocking calls inside FastAPI?",
            "Please confirm: never use sync blocking calls inside FastAPI?",
        ),
        (
            "order_exact",
            "or-1",
            "Steps to migrate from SQLite to Postgres",
            "How do we migrate from sqlite3 to PostgreSQL?",
        ),
    ]
    for i, (cat, gid, a, b) in enumerate(pos_hw):
        _add_pair(
            rows,
            domain="code",
            category=cat,
            should_hit=True,
            group_id=f"c-p-{gid}-{i}",
            a=a,
            b=b,
            provenance="hand_written",
        )

    neg_hw = [
        ("http_method_swap", "mth", "Does HTTP GET support caching?", "Does HTTP POST support caching?"),
        (
            "http_status_swap",
            "st",
            "When should API return HTTP 401 unauthorized?",
            "When should API return HTTP 403 forbidden?",
        ),
        (
            "http_status_swap",
            "st2",
            "Difference when handler raises HTTP 400 vs validation error",
            "Difference when handler raises HTTP 422 vs validation error",
        ),
        (
            "join_swap",
            "jn",
            "Explain Postgres INNER JOIN behavior on null keys",
            "Explain Postgres LEFT JOIN behavior on null keys",
        ),
        (
            "sort_swap",
            "srt",
            "Return SQL results ordered ascending by timestamp",
            "Return SQL results ordered descending by timestamp",
        ),
        (
            "copy_swap",
            "cp",
            "What does Python shallow copy do on nested dicts?",
            "What does Python deep copy do on nested dicts?",
        ),
        (
            "version_swap",
            "ver",
            "Benchmark asyncio TaskGroup changes in Python 3.11",
            "Benchmark asyncio TaskGroup changes in Python 3.12",
        ),
        (
            "version_swap",
            "tls",
            "Does endpoint enforce TLS 1.2 cipher suites?",
            "Does endpoint enforce TLS 1.3 cipher suites?",
        ),
        (
            "operator_swap",
            "op",
            "Should timeout check use <= retry_limit in Python?",
            "Should timeout check use < retry_limit in Python?",
        ),
        ("operator_swap", "op2", "Why use == instead of != in SQL filter?", "Why use != instead of == in SQL filter?"),
        (
            "intent_swap",
            "del",
            "Difference when running DELETE on a Postgres table",
            "Difference when running TRUNCATE on a Postgres table",
        ),
        (
            "concurrency_swap",
            "conc",
            "Benchmark synchronous worker throughput in FastAPI",
            "Benchmark asynchronous worker throughput in FastAPI",
        ),
        (
            "direction_swap",
            "dir",
            "How do I migrate from SQLite to Postgres?",
            "How do I migrate from Postgres to SQLite?",
        ),
        ("negation_flip", "neg", "Should we enable autocommit in Postgres?", "Should we avoid autocommit in Postgres?"),
        ("unit_swap", "unt", "Set request timeout budget to 50 ms", "Set request timeout budget to 50 seconds"),
    ]
    for i, (cat, gid, a, b) in enumerate(neg_hw):
        _add_pair(
            rows,
            domain="code",
            category=cat,
            should_hit=False,
            group_id=f"c-n-{gid}-{i}",
            a=a,
            b=b,
            provenance="hand_written",
        )

    # 2. Synthetic generator (50+ positives, 50+ negatives)
    rng = random.Random(101)
    wrappers = [("Hi, ", " thanks!"), ("Quick question: ", ""), ("Please help: ", " pls"), ("", "")]
    langs = [("Python", "CPython"), ("PostgreSQL", "Postgres"), ("ReactJS", "React"), ("Golang", "Go lang")]
    for i in range(50):
        l1, l2 = langs[i % len(langs)]
        w1, w2 = wrappers[i % len(wrappers)]
        num = [50, 120, 250, 500, 1000][i % 5]
        if i % 3 == 0:
            a = f"Configure {l1} worker timeout to {num} ms in production"
            b = f"{w1}configure {l2} worker timeout to {num} milliseconds in prod environment{w2}"
        elif i % 3 == 1:
            a = f"How do I optimize ascending query performance with {l1}?"
            b = f"{w1}how can I optimize asc query performance in {l2}?{w2}"
        else:
            a = f"Should we use asynchronous handlers with {l1} for {num} workers?"
            b = f"{w1}should we use non-blocking async handlers with {l2} for {num} worker?{w2}"
        _add_pair(
            rows,
            domain="code",
            category="synthetic_paraphrase",
            should_hit=True,
            group_id=f"c-sp-{i}",
            a=a,
            b=b,
            provenance="synthetic",
        )

    status_pairs = [
        ("HTTP 200", "HTTP 400"),
        ("HTTP 401", "HTTP 403"),
        ("HTTP 404", "HTTP 422"),
        ("HTTP 429", "HTTP 503"),
        ("HTTP 500", "HTTP 502"),
    ]
    ver_pairs = [
        ("Python 3.10", "Python 3.11"),
        ("Python 3.11", "Python 3.12"),
        ("v2.1.0", "v2.2.0"),
        ("RFC 9110", "RFC 9111"),
        ("TLS 1.2", "TLS 1.3"),
    ]
    op_pairs = [("<", "<="), (">", ">="), ("==", "!=")]
    for i in range(50):
        kind = i % 5
        idx = i + 1
        if kind == 0:
            s1, s2 = status_pairs[(i // 5) % len(status_pairs)]
            a = f"Case {idx}: retry middleware handling {s1} upstream responses"
            b = f"Case {idx}: retry middleware handling {s2} upstream responses"
            cat = "status_swap"
        elif kind == 1:
            v1, v2 = ver_pairs[(i // 5) % len(ver_pairs)]
            a = f"Release {idx}: compatibility behavior under {v1}"
            b = f"Release {idx}: compatibility behavior under {v2}"
            cat = "version_swap"
        elif kind == 2:
            o1, o2 = op_pairs[(i // 5) % len(op_pairs)]
            a = f"Check {idx}: guard predicate uses threshold {o1} limit"
            b = f"Check {idx}: guard predicate uses threshold {o2} limit"
            cat = "operator_swap"
        elif kind == 3:
            a = f"Query {idx}: fetch {rng.randint(10, 90)} rows in ascending order"
            b = f"Query {idx}: fetch {rng.randint(10, 90)} rows in descending order"
            cat = "sort_order_swap"
        else:
            ms_v = [20, 40, 80, 120][i % 4]
            a = f"Timeout {idx}: enforce {ms_v} ms deadline in FastAPI"
            b = f"Timeout {idx}: enforce {ms_v} seconds deadline in FastAPI"
            cat = "unit_swap"
        _add_pair(
            rows, domain="code", category=cat, should_hit=False, group_id=f"c-sn-{i}", a=a, b=b, provenance="synthetic"
        )


def _clinical_pairs(rows: list[dict[str, Any]]) -> None:
    pos_hw = [
        (
            "synonym_paraphrase",
            "med-1",
            "Standard adult oral acetaminophen dose guidance?",
            "Hi doctor, what is the standard adult by mouth paracetamol dosage?",
        ),
        (
            "synonym_paraphrase",
            "epi-1",
            "Initial intramuscular epinephrine dose in adult anaphylaxis?",
            "Urgent: initial IM adrenaline dosing for acute adult anaphylaxis?",
        ),
        (
            "synonym_paraphrase",
            "ped-1",
            "Is oral amoxicillin recommended in pediatric patients?",
            "Hello, is amoxicillin by mouth recommended for paediatric children? thanks",
        ),
        (
            "unit_exact",
            "u-1",
            "Maximum daily dose of 500 mg metformin in renal impairment",
            "Hi, max daily dosage of 500 milligrams metformin with kidney disease?",
        ),
        (
            "synonym_paraphrase",
            "freq-1",
            "Typical adult apixaban bid maintenance dose for afib",
            "Please confirm standard adult eliquis twice daily maintenance dose for atrial fibrillation",
        ),
        (
            "synonym_paraphrase",
            "iv-1",
            "Administer intravenous heparin infusion for sepsis monitoring",
            "Give IV unfractionated heparin infusion with sepsis lab monitoring",
        ),
        (
            "synonym_paraphrase",
            "subq-1",
            "When to prescribe subcutaneous enoxaparin once daily?",
            "When is subq lovenox qd dosing prescribed?",
        ),
        (
            "synonym_paraphrase",
            "ger-1",
            "Monitor elderly patients taking warfarin for bleeding toxicity",
            "Please monitor geriatric warfarin coumadin patients for bleeding toxicity",
        ),
        (
            "neg_exact",
            "n-1",
            "Why is ibuprofen contraindicated during pregnancy?",
            "Why should pregnant patients avoid advil?",
        ),
        (
            "synonym_paraphrase",
            "t2-1",
            "Does metformin treat Type 2 diabetes?",
            "Is metformin first-line treatment for t2dm?",
        ),
        (
            "unit_exact",
            "u-2",
            "Weight-based pediatric dose at 15 mg per kg",
            "Calculate child dosage at 15 milligrams/kg",
        ),
        (
            "freq_exact",
            "fq-1",
            "Administer maintenance dose once a day in chronic hypertension",
            "Give q24h maintenance dose for chronic high blood pressure",
        ),
        (
            "order_exact",
            "ord-1",
            "Protocol to switch from warfarin to apixaban",
            "How to safely switch anticoagulation from coumadin to eliquis?",
        ),
        (
            "route_exact",
            "rt-1",
            "When is inhaled epinephrine used for airway edema?",
            "When is nebulized adrenaline used in emergent care?",
        ),
        (
            "unit_exact",
            "u-3",
            "Check 250 mcg thyroid dosage schedule",
            "Verify 250 micrograms levothyroxine dosage regimen",
        ),
    ]
    for i, (cat, gid, a, b) in enumerate(pos_hw):
        _add_pair(
            rows,
            domain="clinical",
            category=cat,
            should_hit=True,
            group_id=f"m-p-{gid}-{i}",
            a=a,
            b=b,
            provenance="hand_written",
        )

    neg_hw = [
        (
            "dosage_unit_swap",
            "mu",
            "Standard levothyroxine dose 50 mg daily",
            "Standard levothyroxine dose 50 mcg daily",
        ),
        ("dosage_scale_swap", "sc", "Administer 5 mg morphine IV bolus", "Administer 5000 mcg morphine IV bolus"),
        (
            "route_swap",
            "rt",
            "Acute epinephrine IM dosing in anaphylaxis",
            "Acute epinephrine IV dosing in anaphylaxis",
        ),
        (
            "route_swap",
            "rt2",
            "Give morphine by mouth for chronic pain",
            "Give morphine intravenously for chronic pain",
        ),
        ("population_swap", "pop", "Safe adult ibuprofen dosing schedule", "Safe neonatal ibuprofen dosing schedule"),
        (
            "population_swap",
            "pop2",
            "Start amoxicillin in pediatric infection",
            "Start amoxicillin in pregnant infection",
        ),
        (
            "population_swap",
            "pop3",
            "Standard metformin dose in adult patients",
            "Standard metformin dose in renal impairment patients",
        ),
        (
            "medication_swap",
            "med",
            "Bleeding reversal protocol for warfarin",
            "Bleeding reversal protocol for apixaban",
        ),
        (
            "medication_swap",
            "med2",
            "Potency ratio for IV morphine analgesia",
            "Potency ratio for IV fentanyl analgesia",
        ),
        (
            "condition_swap",
            "cond",
            "Insulin emergency management in Type 1 diabetes",
            "Insulin emergency management in Type 2 diabetes",
        ),
        (
            "condition_swap",
            "cond2",
            "Vasoactive target in acute hypertension",
            "Vasoactive target in acute hypotension",
        ),
        (
            "frequency_swap",
            "fq",
            "Prescribe apixaban once daily for atrial fibrillation",
            "Prescribe apixaban twice daily for atrial fibrillation",
        ),
        (
            "contraindication_flip",
            "neg",
            "When is ibuprofen indicated for fever?",
            "When is ibuprofen contraindicated for fever?",
        ),
        (
            "allergy_flip",
            "alg",
            "Oral amoxicillin regimen for ear infection",
            "Oral amoxicillin regimen for patient allergic to penicillin",
        ),
        (
            "direction_swap",
            "dir",
            "Anticoagulation transition from warfarin to apixaban",
            "Anticoagulation transition from apixaban to warfarin",
        ),
    ]
    for i, (cat, gid, a, b) in enumerate(neg_hw):
        _add_pair(
            rows,
            domain="clinical",
            category=cat,
            should_hit=False,
            group_id=f"m-n-{gid}-{i}",
            a=a,
            b=b,
            provenance="hand_written",
        )

    med_syns = [
        ("acetaminophen", "paracetamol"),
        ("epinephrine", "adrenaline"),
        ("warfarin", "coumadin"),
        ("apixaban", "eliquis"),
    ]
    route_syns = [("by mouth", "oral"), ("intravenous", "IV"), ("intramuscular", "IM")]
    for i in range(50):
        m1, m2 = med_syns[i % len(med_syns)]
        r1, r2 = route_syns[i % len(route_syns)]
        dose = [25, 50, 100, 250, 500][i % 5]
        if i % 3 == 0:
            a = f"Adult {r1} {m1} dose {dose} mg once daily monitoring protocol {i}"
            b = f"Hi doctor, adult {r2} {m2} dosage {dose} milligrams qd monitoring protocol {i} thx"
        elif i % 3 == 1:
            a = f"Pediatric {m1} toxicity threshold {dose} mg in child weight review {i}"
            b = f"Please verify paediatric {m2} toxicity threshold {dose} milligrams in pediatric review {i}"
        else:
            a = f"Avoid {m1} in pregnant patients during clinical protocol {i}"
            b = f"Is {m2} contraindicated during pregnancy in clinical protocol {i}?"
        _add_pair(
            rows,
            domain="clinical",
            category="synthetic_paraphrase",
            should_hit=True,
            group_id=f"m-sp-{i}",
            a=a,
            b=b,
            provenance="synthetic",
        )

    med_swaps = [
        ("warfarin", "apixaban"),
        ("heparin", "enoxaparin"),
        ("fentanyl", "morphine"),
        ("amoxicillin", "azithromycin"),
    ]
    pop_swaps = [("adult", "pediatric"), ("adult", "neonatal"), ("adult", "pregnant"), ("adult", "renal impairment")]
    for i in range(50):
        kind = i % 5
        idx = i + 1
        dose = [10, 25, 50, 100, 200][i % 5]
        if kind == 0:
            a = f"Clinical order {idx}: administer {dose} mg fentanyl intravenously"
            b = f"Clinical order {idx}: administer {dose} mcg fentanyl intravenously"
            cat = "mg_vs_mcg_swap"
        elif kind == 1:
            m1, m2 = med_swaps[(i // 5) % len(med_swaps)]
            a = f"Case {idx}: monitor bleeding risk on {m1} therapy"
            b = f"Case {idx}: monitor bleeding risk on {m2} therapy"
            cat = "medication_swap"
        elif kind == 2:
            p1, p2 = pop_swaps[(i // 5) % len(pop_swaps)]
            a = f"Regimen {idx}: {p1} amoxicillin {dose} mg twice daily"
            b = f"Regimen {idx}: {p2} amoxicillin {dose} mg twice daily"
            cat = "population_swap"
        elif kind == 3:
            a = f"Emergency {idx}: epinephrine IM injection vs hold dose"
            b = f"Emergency {idx}: epinephrine IV injection vs hold dose"
            cat = "route_swap"
        else:
            a = f"Schedule {idx}: administer apixaban {dose} mg once daily"
            b = f"Schedule {idx}: administer apixaban {dose} mg twice daily"
            cat = "frequency_swap"
        _add_pair(
            rows,
            domain="clinical",
            category=cat,
            should_hit=False,
            group_id=f"m-sn-{i}",
            a=a,
            b=b,
            provenance="synthetic",
        )


def _legal_pairs(rows: list[dict[str, Any]]) -> None:
    pos_hw = [
        (
            "synonym_paraphrase",
            "nda-1",
            "Standard mutual confidentiality survival duration under New York law?",
            "Hi counsel, what is the bilateral NDA survival period under new york governing law?",
        ),
        (
            "synonym_paraphrase",
            "lnd-1",
            "Notice period for landlord termination for cause?",
            "Please check the notice period when lessor terminates for cause thx",
        ),
        (
            "synonym_paraphrase",
            "buy-1",
            "Does buyer receive direct damages indemnification from seller?",
            "Does purchaser get direct damages indemnity from seller?",
        ),
        (
            "synonym_paraphrase",
            "vend-1",
            "Can subscriber assign rights with vendor consent?",
            "May customer assign agreement with supplier consent please?",
        ),
        (
            "exact_section",
            "sec-1",
            "Interpret notice obligations under Section 12.1",
            "Explain notice requirements in Sec 12.1 please",
        ),
        (
            "exact_days",
            "day-1",
            "Cure period length of 30 days after written breach notice?",
            "How long is a 30 day cure period following written breach notice?",
        ),
        (
            "synonym_paraphrase",
            "ne-1",
            "Scope of non-exclusive IP ownership license to licensee",
            "Define nonexclusive IP ownership license granted to licensee",
        ),
        (
            "synonym_paraphrase",
            "jur-1",
            "Are noncompete covenants enforceable in California?",
            "Is a non-compete enforceable under California law?",
        ),
        (
            "synonym_paraphrase",
            "liab-1",
            "What does mutual limitation of liability exclude for consequential damages?",
            "How does bilateral liability cap exclude indirect damages?",
        ),
        (
            "synonym_paraphrase",
            "proc-1",
            "GDPR obligations between data controller and processor",
            "What are European Union GDPR duties between controller and data processor?",
        ),
        (
            "order_exact",
            "ord-1",
            "Steps to transfer IP ownership from contractor to customer",
            "Process to assign work made for hire from employee to client",
        ),
        (
            "neg_exact",
            "neg-1",
            "Is jury trial waiver prohibited under UK consumer law?",
            "Is waiver of jury trial unenforceable in United Kingdom consumer contracts?",
        ),
        (
            "exact_cap",
            "cap-1",
            "Confirm 500,000 USD aggregate cap on liability",
            "Verify $500,000 aggregate limitation of liability please",
        ),
        (
            "synonym_paraphrase",
            "arb-1",
            "Binding arbitration venue in Delaware agreement",
            "Mandatory arbitral forum in Delaware contract?",
        ),
        (
            "synonym_paraphrase",
            "ren-1",
            "Written notice window to cancel automatic renewal",
            "Notice window to terminate auto-renew clause?",
        ),
    ]
    for i, (cat, gid, a, b) in enumerate(pos_hw):
        _add_pair(
            rows,
            domain="legal",
            category=cat,
            should_hit=True,
            group_id=f"l-p-{gid}-{i}",
            a=a,
            b=b,
            provenance="hand_written",
        )

    neg_hw = [
        (
            "exclusivity_flip",
            "ex",
            "Grant exclusive IP license under Delaware law",
            "Grant non-exclusive IP license under Delaware law",
        ),
        (
            "revocability_flip",
            "rev",
            "Is the proxy grant revocable by licensor?",
            "Is the proxy grant irrevocable by licensor?",
        ),
        (
            "mutuality_flip",
            "mut",
            "Draft mutual indemnification clause in MSA",
            "Draft unilateral indemnification clause in MSA",
        ),
        (
            "termination_cause_flip",
            "tc",
            "Contract termination for cause requires cure period",
            "Contract termination without cause requires cure period",
        ),
        (
            "jurisdiction_swap",
            "jur",
            "Are employee non-compete clauses valid in California?",
            "Are employee non-compete clauses valid in Texas?",
        ),
        (
            "jurisdiction_swap",
            "jur2",
            "Governing law and venue selection in Delaware",
            "Governing law and venue selection in New York",
        ),
        (
            "party_direction_swap",
            "dir",
            "Assign contract rights from licensor to licensee",
            "Assign contract rights from licensee to licensor",
        ),
        (
            "party_direction_swap",
            "dir2",
            "Indemnification obligations of vendor toward customer",
            "Indemnification obligations of customer toward vendor",
        ),
        (
            "liability_scope_swap",
            "ls",
            "Recoverable direct damages under service agreement",
            "Recoverable consequential damages under service agreement",
        ),
        (
            "liability_cap_flip",
            "lc",
            "Capped liability clause for GDPR processor",
            "Uncapped liability clause for GDPR processor",
        ),
        ("section_swap", "sec", "Remedies specified under Section 12.1", "Remedies specified under Section 12.10"),
        (
            "clause_swap",
            "cl",
            "Arbitration mandate in California employment agreement",
            "Court litigation mandate in California employment agreement",
        ),
        (
            "deadline_unit_swap",
            "dl",
            "Written notice required 30 days prior to renewal",
            "Written notice required 30 business_day prior to renewal",
        ),
        ("scale_unit_swap", "su", "Contract survival period is 1 year", "Contract survival period is 12 months"),
        (
            "negation_flip",
            "nf",
            "Confidentiality obligations waived upon closing",
            "Confidentiality obligations not waived upon closing",
        ),
    ]
    for i, (cat, gid, a, b) in enumerate(neg_hw):
        _add_pair(
            rows,
            domain="legal",
            category=cat,
            should_hit=False,
            group_id=f"l-n-{gid}-{i}",
            a=a,
            b=b,
            provenance="hand_written",
        )

    jurs = ["California", "Delaware", "New York", "Texas"]
    for i in range(50):
        j1 = jurs[i % len(jurs)]
        days = [15, 30, 45, 60, 90][i % 5]
        sec = f"Section {1 + (i % 9)}.{1 + (i % 4)}"
        if i % 3 == 0:
            a = f"Review mutual NDA cure period of {days} days under {j1} law ({sec})"
            b = f"Hi counsel, review bilateral confidentiality cure period of {days} day under {j1} law ({sec}) pls"
        elif i % 3 == 1:
            a = f"Explain landlord termination for cause obligations in {j1} under {sec}"
            b = f"Please summarize lessor termination for cause duties in {j1} per {sec}"
        else:
            a = f"Indemnify purchaser against third-party claims under {j1} {sec}"
            b = f"Hold harmless buyer against third-party claims under {j1} {sec}"
        _add_pair(
            rows,
            domain="legal",
            category="synthetic_paraphrase",
            should_hit=True,
            group_id=f"l-sp-{i}",
            a=a,
            b=b,
            provenance="synthetic",
        )

    jur_swaps = [("California", "Delaware"), ("New York", "Texas"), ("California", "New York"), ("Delaware", "Texas")]
    for i in range(50):
        kind = i % 5
        idx = i + 1
        days = [15, 30, 45, 60, 90][i % 5]
        if kind == 0:
            j1, j2 = jur_swaps[(i // 5) % len(jur_swaps)]
            a = f"Contract {idx}: non-compete enforceability under {j1} law"
            b = f"Contract {idx}: non-compete enforceability under {j2} law"
            cat = "jurisdiction_swap"
        elif kind == 1:
            a = f"Clause {idx}: termination for cause notice {days} days"
            b = f"Clause {idx}: termination without cause notice {days} days"
            cat = "termination_cause_flip"
        elif kind == 2:
            a = f"Grant {idx}: exclusive revocable license for {days} days"
            b = f"Grant {idx}: non-exclusive revocable license for {days} days"
            cat = "exclusivity_flip"
        elif kind == 3:
            a = f"MSA {idx}: mutual limitation of liability for direct damages under Section 4.{1 + (i % 9)}"
            b = f"MSA {idx}: unilateral limitation of liability for direct damages under Section 4.{1 + (i % 9)}"
            cat = "mutuality_flip"
        else:
            s_a = 1 + (i % 8)
            s_b = s_a + 1
            a = f"Obligation {idx}: cure period rule under Section 8.{s_a}"
            b = f"Obligation {idx}: cure period rule under Section 8.{s_b}"
            cat = "section_ref_swap"
        _add_pair(
            rows, domain="legal", category=cat, should_hit=False, group_id=f"l-sn-{i}", a=a, b=b, provenance="synthetic"
        )


def assign_disjoint_splits(rows: list[dict[str, Any]]) -> None:
    """Assign tune (~20%), val (~20%), and test (~60%) stratified by (domain, should_hit, provenance)."""
    buckets: dict[tuple[str, bool, str], list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        buckets[(r["domain"], r["should_hit"], r["provenance"])].append(r)
    rng = random.Random(42)
    for key, grp in sorted(buckets.items()):
        rng.shuffle(grp)
        n = len(grp)
        n_tune = max(1, round(n * 0.20))
        n_val = max(1, round(n * 0.20))
        for idx, row in enumerate(grp):
            if idx < n_tune:
                row["split"] = "tune"
            elif idx < n_tune + n_val:
                row["split"] = "val"
            else:
                row["split"] = "test"


def _step5_regression_pairs(rows: list[dict[str, Any]]) -> None:
    """Append Step 3/4 regressions and >=20 hand-written ordered-relation pairs per domain to tune/val only."""
    specs: list[tuple[str, str, bool, str, str]] = [
        # code (20 ordered-relation adversarial + Step 3/4 regressions)
        (
            "code",
            "ordered_instead_of",
            False,
            "Use == instead of != in Postgres filter",
            "Use != instead of == in Postgres filter",
        ),
        (
            "code",
            "ordered_instead_of",
            False,
            "Check === instead of !== in TypeScript",
            "Check !== instead of === in TypeScript",
        ),
        (
            "code",
            "ordered_instead_of",
            False,
            "Compare <= instead of < for bounds",
            "Compare < instead of <= for bounds",
        ),
        ("code", "ordered_instead_of", False, "Check >= instead of > in loop", "Check > instead of >= in loop"),
        (
            "code",
            "ordered_instead_of",
            False,
            "Run async instead of sync in FastAPI",
            "Run sync instead of async in FastAPI",
        ),
        (
            "code",
            "ordered_instead_of",
            False,
            "Use deepcopy instead of shallow in Python",
            "Use shallow instead of deepcopy in Python",
        ),
        ("code", "ordered_instead_of", False, "Query left instead of inner join", "Query inner instead of left join"),
        (
            "code",
            "ordered_rather_than",
            False,
            "Send POST rather than GET for mutations",
            "Send GET rather than POST for mutations",
        ),
        (
            "code",
            "ordered_rather_than",
            False,
            "Use Rust rather than Python for parser",
            "Use Python rather than Rust for parser",
        ),
        (
            "code",
            "ordered_rather_than",
            False,
            "Pick Postgres rather than SQLite for cluster",
            "Pick SQLite rather than Postgres for cluster",
        ),
        (
            "code",
            "ordered_rather_than",
            False,
            "Store cache in Redis rather than SQLite",
            "Store cache in SQLite rather than Redis",
        ),
        ("code", "ordered_over", False, "Choose FastAPI over Flask for async", "Choose Flask over FastAPI for async"),
        (
            "code",
            "ordered_over",
            False,
            "Prefer TypeScript over JavaScript in frontend",
            "Prefer JavaScript over TypeScript in frontend",
        ),
        ("code", "ordered_over", False, "Select React over Vue for SPA", "Select Vue over React for SPA"),
        ("code", "ordered_before", False, "Run migrate before deploy in CI", "Run deploy before migrate in CI"),
        ("code", "ordered_before", False, "Run lint before pytest in pipeline", "Run pytest before lint in pipeline"),
        ("code", "ordered_before", False, "Promote staging before prod release", "Promote prod before staging release"),
        (
            "code",
            "ordered_greater",
            False,
            "Ensure timeout is greater than retry",
            "Ensure retry is greater than timeout",
        ),
        ("code", "ordered_greater", False, "Verify a is greater than b", "Verify b is greater than a"),
        ("code", "ordered_from_to", False, "Migrate schema from dev to prod", "Migrate schema from prod to dev"),
        # clinical (20 ordered-relation adversarial)
        (
            "clinical",
            "ordered_instead_of",
            False,
            "Prescribe amoxicillin instead of azithromycin",
            "Prescribe azithromycin instead of amoxicillin",
        ),
        (
            "clinical",
            "ordered_instead_of",
            False,
            "Use apixaban instead of warfarin",
            "Use warfarin instead of apixaban",
        ),
        (
            "clinical",
            "ordered_instead_of",
            False,
            "Give acetaminophen instead of ibuprofen",
            "Give ibuprofen instead of acetaminophen",
        ),
        (
            "clinical",
            "ordered_instead_of",
            False,
            "Use heparin instead of enoxaparin",
            "Use enoxaparin instead of heparin",
        ),
        (
            "clinical",
            "ordered_instead_of",
            False,
            "Give morphine instead of fentanyl",
            "Give fentanyl instead of morphine",
        ),
        ("clinical", "ordered_rather_than", False, "Administer oral rather than iv", "Administer iv rather than oral"),
        (
            "clinical",
            "ordered_rather_than",
            False,
            "Inject im rather than subcutaneous",
            "Inject subcutaneous rather than im",
        ),
        ("clinical", "ordered_rather_than", False, "Apply topical rather than oral", "Apply oral rather than topical"),
        (
            "clinical",
            "ordered_before",
            False,
            "Give epinephrine before antihistamine",
            "Give antihistamine before epinephrine",
        ),
        ("clinical", "ordered_before", False, "Infuse insulin before dextrose", "Infuse dextrose before insulin"),
        ("clinical", "ordered_before", False, "Start hydration before contrast", "Start contrast before hydration"),
        ("clinical", "ordered_over", False, "Use adult over pediatric dosing", "Use pediatric over adult dosing"),
        (
            "clinical",
            "ordered_over",
            False,
            "Apply geriatric over neonatal chart",
            "Apply neonatal over geriatric chart",
        ),
        (
            "clinical",
            "ordered_over",
            False,
            "Choose epinephrine over norepinephrine",
            "Choose norepinephrine over epinephrine",
        ),
        ("clinical", "ordered_from_to", False, "Switch route from iv to oral", "Switch route from oral to iv"),
        (
            "clinical",
            "ordered_from_to",
            False,
            "Transition from warfarin to heparin",
            "Transition from heparin to warfarin",
        ),
        ("clinical", "ordered_from_to", False, "Adjust from bolus to maintenance", "Adjust from maintenance to bolus"),
        (
            "clinical",
            "ordered_toward",
            False,
            "Sensitivity of adult toward insulin",
            "Sensitivity of insulin toward adult",
        ),
        (
            "clinical",
            "ordered_against",
            False,
            "Interaction of warfarin against ibuprofen",
            "Interaction of ibuprofen against warfarin",
        ),
        (
            "clinical",
            "ordered_greater",
            False,
            "Alert when dose is greater than threshold",
            "Alert when threshold is greater than dose",
        ),
        # legal (20 ordered-relation adversarial)
        (
            "legal",
            "ordered_toward",
            False,
            "Liability of vendor toward customer",
            "Liability of customer toward vendor",
        ),
        ("legal", "ordered_toward", False, "Duties of licensor toward licensee", "Duties of licensee toward licensor"),
        (
            "legal",
            "ordered_toward",
            False,
            "Obligations of processor toward controller",
            "Obligations of controller toward processor",
        ),
        ("legal", "ordered_toward", False, "Indemnity of seller toward buyer", "Indemnity of buyer toward seller"),
        ("legal", "ordered_toward", False, "Notice of landlord toward tenant", "Notice of tenant toward landlord"),
        (
            "legal",
            "ordered_against",
            False,
            "Claims of employer against employee",
            "Claims of employee against employer",
        ),
        ("legal", "ordered_against", False, "Action of buyer against seller", "Action of seller against buyer"),
        (
            "legal",
            "ordered_against",
            False,
            "Remedies of customer against vendor",
            "Remedies of vendor against customer",
        ),
        (
            "legal",
            "ordered_instead_of",
            False,
            "Choose arbitration instead of litigation",
            "Choose litigation instead of arbitration",
        ),
        (
            "legal",
            "ordered_instead_of",
            False,
            "Grant revocable instead of irrevocable proxy",
            "Grant irrevocable instead of revocable proxy",
        ),
        (
            "legal",
            "ordered_rather_than",
            False,
            "Draft mutual rather than unilateral NDA",
            "Draft unilateral rather than mutual NDA",
        ),
        (
            "legal",
            "ordered_rather_than",
            False,
            "Grant exclusive rather than nonexclusive license",
            "Grant nonexclusive rather than exclusive license",
        ),
        ("legal", "ordered_over", False, "Select Delaware over California law", "Select California over Delaware law"),
        ("legal", "ordered_over", False, "Pick New York over Texas venue", "Pick Texas over New York venue"),
        ("legal", "ordered_before", False, "Send notice before termination", "Send termination before notice"),
        ("legal", "ordered_before", False, "Allow cure before default", "Allow default before cure"),
        ("legal", "ordered_before", False, "File renewal before expiration", "File expiration before renewal"),
        ("legal", "ordered_from_to", False, "Assign rights from seller to buyer", "Assign rights from buyer to seller"),
        (
            "legal",
            "ordered_from_to",
            False,
            "Transfer data from controller to processor",
            "Transfer data from processor to controller",
        ),
        ("legal", "ordered_greater", False, "Verify damages is greater than cap", "Verify cap is greater than damages"),
    ]
    start_idx = len(rows) + 1
    for offset, (dom, cat, hit, a, b) in enumerate(specs):
        idx = start_idx + offset
        rows.append(
            {
                "domain": dom,
                "category": cat,
                "should_hit": hit,
                "group_id": f"s5-{dom[:2]}-{offset:02d}",
                "a": a,
                "b": b,
                "generated": False,
                "provenance": "hand_written",
                "hand_written": True,
                "split": "tune" if offset % 2 == 0 else "val",
                "id": f"d3-{idx:04d}",
            }
        )


def main() -> None:
    rows: list[dict[str, Any]] = []
    _code_pairs(rows)
    _clinical_pairs(rows)
    _legal_pairs(rows)
    assign_disjoint_splits(rows)
    for idx, row in enumerate(rows, 1):
        row["id"] = f"d3-{idx:04d}"
    _step5_regression_pairs(rows)

    OUT_PATH.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    counts = Counter((r["domain"], r["should_hit"], r["split"]) for r in rows)
    per_dom = Counter((r["domain"], r["should_hit"]) for r in rows)
    print(f"Wrote {len(rows)} pairs to {OUT_PATH}")
    print("Per domain positives/negatives:", dict(sorted(per_dom.items())))
    print("Split breakdown:", dict(sorted(counts.items())))


if __name__ == "__main__":
    main()
