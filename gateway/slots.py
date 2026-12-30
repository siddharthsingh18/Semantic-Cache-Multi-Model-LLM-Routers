"""Config-driven slot extraction and Stage 1 hard precision/recall normalization."""

from __future__ import annotations

import json
import re
from collections.abc import Collection, Mapping
from decimal import Decimal
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .text import STOP, words

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SLOTS_PATH = ROOT / "domains" / "saas" / "slots.yaml"

_NUM_UNIT_RE = re.compile(
    r"(?:(\$)\s*)?(?<![a-z0-9.])(\d+(?:,\d{3})*(?:\.\d+)?)"
    r"(?:\s*(%)|(?:\s*-\s*|\s*)([a-z]+(?:/[a-z]+)?))?"
)
_PER_UNIT_RE = re.compile(
    r"(?<![a-z0-9.])(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:([a-z]+)\s+)?per\s+(sec|second|seconds|min|minute|minutes|hr|hour|hours)\b"
)
_FROM_PREFIX_RE = re.compile(r"\bfrom\s+$")
_TO_PREFIX_RE = re.compile(r"\bto\s+$")
_GENERIC_FROM_TO_RE = re.compile(
    r"\bfrom\s+([a-z0-9][a-z0-9'_-]*(?:\s+[a-z0-9][a-z0-9'_-]*){0,2}?)\s+to\s+"
    r"([a-z0-9][a-z0-9'_-]*(?:\s+[a-z0-9][a-z0-9'_-]*){0,2}?)(?=\s*(?:[?.,!;]|$|\b(?:in|on|with|by|at|of|and|or)\b))"
)
_EXCHANGE_ORDER_RE = re.compile(
    r"\b(?:exchange|swap|trade|replace)\s+(?:size\s+)?([a-z0-9][a-z0-9._-]*)\s+"
    r"(?:for|to|into)\s+(?:size\s+)?([a-z0-9][a-z0-9._-]*)\b"
)
_DIVIDE_ORDER_RE = re.compile(r"\bdivide\s+([a-z0-9._-]+)\s+by\s+([a-z0-9._-]+)\b")
_SUBTRACT_ORDER_RE = re.compile(r"\bsubtract\s+([a-z0-9._-]+)\s+from\s+([a-z0-9._-]+)\b")

_GREETING_LEAD_RE = re.compile(
    r"^\s*(?:"
    r"hi|hello|hey(?:\s+team|\s+there)?|greetings|good\s+(?:morning|afternoon|evening)|"
    r"dear\s+[a-z]+|quick\s+(?:one|question)(?:\s+from[^:,\n-]+)?|"
    r"sorry\s+to\s+bother[^.!?\n,]*|fyi|please|pls"
    r")\s*[,!.:;-]*\s*",
    re.IGNORECASE,
)
_SIGNOFF_TRAIL_RE = re.compile(
    r"\s*[,;:\-\u2013\u2014]*\s*(?:"
    r"\((?:asking\s+for\s+my\s+manager|urgent|fyi|thanks?)\)|"
    r"(?:thanks?(?:\s+a\s+lot|\s+in\s+advance)?|thank\s+you(?:\s+so\s+much)?|"
    r"thx|ty|please|pls|asap|urgent|appreciate\s+it|no\s+rush[^.!?\n]*)"
    r")[!.\s]*$",
    re.IGNORECASE,
)

_PROPER_STOP_TITLE: frozenset[str] = frozenset(
    {
        "What",
        "Which",
        "Who",
        "When",
        "Where",
        "Why",
        "How",
        "Does",
        "Do",
        "Did",
        "Can",
        "Could",
        "Is",
        "Are",
        "Was",
        "Were",
        "Will",
        "Would",
        "Should",
        "Find",
        "Compute",
        "Calculate",
        "Solve",
        "Evaluate",
        "Tell",
        "Explain",
        "Compare",
        "Recommend",
        "Help",
        "Name",
        "Express",
        "Convert",
        "Multiply",
        "Divide",
        "Subtract",
        "Hi",
        "Hello",
        "Hey",
        "Good",
        "Quick",
        "Sorry",
        "Please",
        "Yes",
        "No",
        "The",
        "This",
        "That",
        "These",
        "Those",
        "Before",
        "After",
        "Between",
        "If",
        "In",
        "On",
        "For",
        "With",
        "From",
        "Without",
        "Rate",
        "Cost",
        "Price",
        "Steps",
        "Storage",
        "Return",
        "Shipping",
        "Total",
        "Warranty",
        "Stock",
        "Carry",
        "Delivery",
        "Customs",
        "Import",
        "Box",
        "Sum",
        "Perimeter",
        "Speed",
        "Boiling",
        "Flight",
        "Train",
        "Greatest",
        "Least",
        "Integers",
        "Monthly",
        "Yearly",
        "Annual",
        "Daily",
        "Bulk",
        "Parcel",
        "Courier",
        "Package",
        "Maximum",
        "Minimum",
        "Need",
        "Backup",
        "Webhook",
        "Job",
        "API",
        "SSO",
        "SCIM",
        "VIP",
        "USD",
        "TB",
        "GB",
        "MB",
        "KB",
        "GCD",
        "LCM",
        "Am",
        "Deleting",
        "Free",
        "Cheapest",
        "Most",
        "Size",
        "Guarantee",
        "Population",
        "Checkout",
        "Capital",
        "Currency",
        "CloudNote",
        "Celsius",
        "Fahrenheit",
        "Check",
        "Verify",
        "Protocol",
        "Difference",
        "Standard",
        "Initial",
        "Typical",
        "Administer",
        "Give",
        "Weight",
        "Cure",
        "Draft",
        "Grant",
        "Indemnify",
        "Hold",
        "Interpret",
        "Confirm",
        "Process",
        "Notice",
        "Written",
        "Binding",
        "Mandatory",
        "Example",
        "Scope",
        "Review",
        "Configure",
        "Sort",
        "Write",
        "Limit",
        "Release",
        "Benchmark",
        "Emergency",
        "Clinical",
        "Legal",
        "Case",
        "Regimen",
        "Schedule",
        "Contract",
        "Clause",
        "Obligation",
        "Avoid",
        "Summarize",
    }
)

# Normalized base units merged only when not overridden by domain YAML.
_UNIVERSAL_UNITS: dict[str, tuple[str, Decimal]] = {
    "%": ("pct", Decimal("1")),
    "percent": ("pct", Decimal("1")),
    "pct": ("pct", Decimal("1")),
    "req/s": ("req/s", Decimal("1")),
    "req/sec": ("req/s", Decimal("1")),
    "rps": ("req/s", Decimal("1")),
    "requests/s": ("req/s", Decimal("1")),
    "requests/sec": ("req/s", Decimal("1")),
    "req/min": ("req/s", Decimal("1") / Decimal("60")),
    "rpm": ("req/s", Decimal("1") / Decimal("60")),
    "requests/min": ("req/s", Decimal("1") / Decimal("60")),
    "req/h": ("req/s", Decimal("1") / Decimal("3600")),
    "req/hr": ("req/s", Decimal("1") / Decimal("3600")),
    "km/h": ("m/s", Decimal("1000") / Decimal("3600")),
    "kph": ("m/s", Decimal("1000") / Decimal("3600")),
    "m/s": ("m/s", Decimal("1")),
    "mph": ("m/s", Decimal("0.44704")),
    "c": ("celsius", Decimal("1")),
    "celsius": ("celsius", Decimal("1")),
    "f": ("fahrenheit", Decimal("1")),
    "fahrenheit": ("fahrenheit", Decimal("1")),
    "ms": ("s", Decimal("0.001")),
    "sec": ("s", Decimal("1")),
    "second": ("s", Decimal("1")),
    "seconds": ("s", Decimal("1")),
    "min": ("s", Decimal("60")),
    "minute": ("s", Decimal("60")),
    "minutes": ("s", Decimal("60")),
    "hr": ("s", Decimal("3600")),
    "hour": ("s", Decimal("3600")),
    "hours": ("s", Decimal("3600")),
    "day": ("day", Decimal("1")),
    "days": ("day", Decimal("1")),
    "wk": ("day", Decimal("7")),
    "week": ("day", Decimal("7")),
    "weeks": ("day", Decimal("7")),
}

_NEG_CANON: dict[str, str] = {
    "not": "not",
    "never": "not",
    "don't": "not",
    "doesn't": "not",
    "didn't": "not",
    "won't": "not",
    "wouldn't": "not",
    "can't": "not",
    "cannot": "not",
    "couldn't": "not",
    "isn't": "not",
    "aren't": "not",
    "wasn't": "not",
    "weren't": "not",
    "shouldn't": "not",
    "haven't": "not",
    "hasn't": "not",
    "hadn't": "not",
    "no": "no",
    "without": "without",
    "instead": "instead",
    "exclude": "exclude",
    "excludes": "exclude",
    "excluding": "exclude",
    "excluded": "exclude",
    "except": "exclude",
    "unless": "unless",
    "disable": "disable",
    "disables": "disable",
    "disabled": "disable",
    "disabling": "disable",
    "restrict": "restrict",
    "restricts": "restrict",
    "block": "block",
    "blocks": "block",
    "avoid": "prohibit",
    "contraindicated": "prohibit",
    "prohibited": "prohibited",
    "unenforceable": "prohibited",
    "only": "only",
}

_EXTRA_NEGATIONS: tuple[str, ...] = (
    "unless",
    "except",
    "excluded",
    "disabling",
    "couldn't",
    "didn't",
    "isn't",
    "aren't",
    "only",
)

_CMP_PHRASES: list[tuple[str, tuple[str, str]]] = [
    ("most affordable", ("cost_dir", "min")),
    ("lowest cost", ("cost_dir", "min")),
    ("lowest-cost", ("cost_dir", "min")),
    ("least expensive", ("cost_dir", "min")),
    ("most expensive", ("cost_dir", "max")),
    ("highest cost", ("cost_dir", "max")),
    ("highest price", ("cost_dir", "max")),
    ("at least", ("bound", "min")),
    ("at most", ("bound", "max")),
    ("strictly greater", ("scale", "high")),
    ("strictly less", ("scale", "low")),
]

_CMP_WORDS: dict[str, tuple[str, str]] = {
    "cheapest": ("cost_dir", "min"),
    "cheaper": ("cost_dir", "min"),
    "pricier": ("cost_dir", "max"),
    "priciest": ("cost_dir", "max"),
    "minimum": ("bound", "min"),
    "min": ("bound", "min"),
    "maximum": ("bound", "max"),
    "max": ("bound", "max"),
    "before": ("time", "before"),
    "earlier": ("time", "before"),
    "prior": ("time", "before"),
    "after": ("time", "after"),
    "later": ("time", "after"),
    "following": ("time", "after"),
    "more": ("scale", "high"),
    "greater": ("scale", "high"),
    "larger": ("scale", "high"),
    "bigger": ("scale", "high"),
    "higher": ("scale", "high"),
    "longer": ("scale", "high"),
    "faster": ("scale", "high"),
    "heavier": ("scale", "high"),
    "older": ("scale", "high"),
    "over": ("scale", "high"),
    "above": ("scale", "high"),
    "most": ("scale", "high"),
    "exceed": ("scale", "high"),
    "exceeds": ("scale", "high"),
    "exceeded": ("scale", "high"),
    "exceeding": ("scale", "high"),
    "highest": ("scale", "high"),
    "largest": ("scale", "high"),
    "biggest": ("scale", "high"),
    "longest": ("scale", "high"),
    "fastest": ("scale", "high"),
    "deepest": ("scale", "high"),
    "hardest": ("scale", "high"),
    "hottest": ("scale", "high"),
    "densest": ("scale", "high"),
    "tallest": ("scale", "high"),
    "heaviest": ("scale", "high"),
    "greatest": ("scale", "high"),
    "less": ("scale", "low"),
    "fewer": ("scale", "low"),
    "smaller": ("scale", "low"),
    "lower": ("scale", "low"),
    "shorter": ("scale", "low"),
    "slower": ("scale", "low"),
    "lighter": ("scale", "low"),
    "under": ("scale", "low"),
    "below": ("scale", "low"),
    "least": ("scale", "low"),
    "lowest": ("scale", "low"),
    "smallest": ("scale", "low"),
    "shortest": ("scale", "low"),
    "slowest": ("scale", "low"),
    "shallowest": ("scale", "low"),
    "softest": ("scale", "low"),
    "coldest": ("scale", "low"),
    "lightest": ("scale", "low"),
    "closest": ("dist", "min"),
    "nearest": ("dist", "min"),
    "closer": ("dist", "min"),
    "nearer": ("dist", "min"),
    "farthest": ("dist", "max"),
    "furthest": ("dist", "max"),
    "farther": ("dist", "max"),
    "further": ("dist", "max"),
}

_PROTECTED_STEM_WORDS: frozenset[str] = frozenset(
    set(_CMP_WORDS) | set(_NEG_CANON) | {"always", "business", "celsius", "express", "less", "status", "us"}
)

_MATH_OP_WORDS: list[tuple[str, str]] = [
    ("greatest common divisor", "math:gcd"),
    ("gcd", "math:gcd"),
    ("least common multiple", "math:lcm"),
    ("lcm", "math:lcm"),
    ("square root", "math:sqrt"),
    ("sqrt", "math:sqrt"),
    ("factorial", "math:factorial"),
    ("perimeter", "geom:perimeter"),
    ("volume", "geom:volume"),
    ("area", "geom:area"),
    ("sum", "op:add"),
    ("plus", "op:add"),
    ("add", "op:add"),
    ("multiply", "op:mul"),
    ("product", "op:mul"),
    ("times", "op:mul"),
    ("divide", "op:div"),
    ("divided", "op:div"),
    ("quotient", "op:div"),
    ("subtract", "op:sub"),
    ("even", "parity:even"),
    ("odd", "parity:odd"),
    ("positive", "sign:positive"),
    ("negative", "sign:negative"),
]

_EXTRA_STOP: frozenset[str] = frozenset(
    STOP
    | {
        "much",
        "many",
        "per",
        "get",
        "give",
        "gives",
        "come",
        "comes",
        "include",
        "includes",
        "included",
        "support",
        "supports",
        "supported",
        "allow",
        "allows",
        "allowed",
        "work",
        "works",
        "work",
        "need",
        "needs",
        "want",
        "tell",
        "explain",
        "compute",
        "calculate",
        "find",
        "solve",
        "evaluate",
        "what",
        "which",
        "when",
        "where",
        "who",
        "whom",
        "whose",
        "there",
        "here",
        "available",
        "possible",
        "able",
        "about",
        "into",
        "from",
        "with",
        "have",
        "has",
        "had",
        "will",
        "would",
        "could",
        "should",
        "may",
        "might",
        "make",
        "makes",
        "used",
        "use",
        "take",
        "takes",
        "mean",
        "serve",
        "serves",
        "being",
        "compare",
        "comparing",
        "choose",
        "pick",
        "recommend",
        "process",
        "steps",
        "option",
        "options",
        "been",
        "during",
    }
)

_QUALIFIER_PREP_RE = re.compile(
    r"(?<![a-z0-9-])(?:for|under|with|without|during|outside|except|unless|in|on|at)\s+"
    r"((?:(?!(?:for|under|with|without|during|outside|except|unless|in|on|at)\b)[a-z0-9][a-z0-9'-]*\s*){1,4})"
)

_ATTR_WORDS: list[tuple[str, str]] = [
    ("capital", "attr:capital"),
    ("currency", "attr:currency"),
    ("money unit", "attr:currency"),
    ("population", "attr:population"),
    ("language", "attr:language"),
    ("born", "attr:birth"),
    ("birth", "attr:birth"),
    ("died", "attr:death"),
    ("die", "attr:death"),
    ("death", "attr:death"),
]

_RATE_UNIT_CANON: dict[str, str] = {
    "m": "m",
    "meter": "m",
    "meters": "m",
    "metre": "m",
    "metres": "m",
    "km": "km",
    "kilometer": "km",
    "kilometers": "km",
    "kilometre": "km",
    "kilometres": "km",
    "mi": "mi",
    "mile": "mi",
    "miles": "mi",
    "ft": "ft",
    "foot": "ft",
    "feet": "ft",
    "req": "req",
    "request": "req",
    "requests": "req",
    "kb": "kb",
    "mb": "mb",
    "gb": "gb",
    "tb": "tb",
    "mg": "mg",
    "milligram": "mg",
    "milligrams": "mg",
    "mcg": "mcg",
    "ug": "mcg",
    "microgram": "mcg",
    "micrograms": "mcg",
    "g": "g",
    "gram": "g",
    "grams": "g",
    "kg": "kg",
    "kilogram": "kg",
    "kilograms": "kg",
    "ml": "ml",
    "milliliter": "ml",
    "milliliters": "ml",
    "millilitre": "ml",
    "millilitres": "ml",
    "l": "l",
    "liter": "l",
    "liters": "l",
    "litre": "l",
    "litres": "l",
    "dl": "dl",
    "mmol": "mmol",
    "s": "s",
    "sec": "s",
    "secs": "s",
    "second": "s",
    "seconds": "s",
    "min": "min",
    "mins": "min",
    "minute": "min",
    "minutes": "min",
    "h": "h",
    "hr": "h",
    "hrs": "h",
    "hour": "h",
    "hours": "h",
    "d": "d",
    "day": "d",
    "days": "d",
}
_RATE_NUM_ALLOW = frozenset(
    {"m", "km", "mi", "ft", "req", "kb", "mb", "gb", "tb", "mg", "mcg", "g", "kg", "ml", "l", "mmol"}
)
_RATE_DENOM_ALLOW = frozenset({"s", "min", "h", "d", "kg", "ml", "dl", "l"})

_TARGET_UNIT_CANON: dict[str, str] = {
    "celsius": "unit:celsius",
    "fahrenheit": "unit:fahrenheit",
    "kelvin": "unit:kelvin",
    "mph": "rate:mi/h",
    "kph": "rate:km/h",
    "knot": "unit:knot",
    "knots": "unit:knot",
    "meter": "unit:m",
    "meters": "unit:m",
    "metre": "unit:m",
    "metres": "unit:m",
    "kilometer": "unit:km",
    "kilometers": "unit:km",
    "kilometre": "unit:km",
    "kilometres": "unit:km",
    "km": "unit:km",
    "foot": "unit:ft",
    "feet": "unit:ft",
    "ft": "unit:ft",
    "mile": "unit:mi",
    "miles": "unit:mi",
    "inch": "unit:inch",
    "inches": "unit:inch",
    "cm": "unit:cm",
    "centimeter": "unit:cm",
    "centimeters": "unit:cm",
    "mm": "unit:mm",
    "millimeter": "unit:mm",
    "millimeters": "unit:mm",
    "kg": "unit:kg",
    "kilogram": "unit:kg",
    "kilograms": "unit:kg",
    "gram": "unit:g",
    "grams": "unit:g",
    "mg": "unit:mg",
    "milligram": "unit:mg",
    "milligrams": "unit:mg",
    "mcg": "unit:mcg",
    "ug": "unit:mcg",
    "microgram": "unit:mcg",
    "micrograms": "unit:mcg",
    "pound": "unit:lb",
    "pounds": "unit:lb",
    "lb": "unit:lb",
    "lbs": "unit:lb",
    "oz": "unit:oz",
    "ounce": "unit:oz",
    "ounces": "unit:oz",
    "liter": "unit:l",
    "liters": "unit:l",
    "litre": "unit:l",
    "litres": "unit:l",
    "ml": "unit:ml",
    "milliliter": "unit:ml",
    "milliliters": "unit:ml",
    "ms": "unit:ms",
    "msec": "unit:ms",
    "millisecond": "unit:ms",
    "milliseconds": "unit:ms",
    "sec": "unit:s",
    "secs": "unit:s",
    "second": "unit:s",
    "seconds": "unit:s",
    "minute": "unit:min",
    "minutes": "unit:min",
    "min": "unit:min",
    "mins": "unit:min",
    "hour": "unit:h",
    "hours": "unit:h",
    "hr": "unit:h",
    "hrs": "unit:h",
    "usd": "unit:usd",
    "eur": "unit:eur",
    "gbp": "unit:gbp",
    "jpy": "unit:jpy",
    "cad": "unit:cad",
    "aud": "unit:aud",
    "inr": "unit:inr",
    "byte": "unit:byte",
    "bytes": "unit:byte",
    "kb": "unit:kb",
    "mb": "unit:mb",
    "gb": "unit:gb",
    "tb": "unit:tb",
    "kbps": "rate:kb/s",
    "mbps": "rate:mb/s",
    "gbps": "rate:gb/s",
    "hz": "unit:hz",
    "khz": "unit:khz",
    "mhz": "unit:mhz",
    "ghz": "unit:ghz",
}

_SLASH_RATE_RE = re.compile(r"\b([a-z]{1,14})\s*/\s*([a-z]{1,14})\b")
_PER_RATE_WORD_RE = re.compile(r"\b([a-z]{1,12})\s+per\s+([a-z]{1,10})\b")
_TARGET_UNIT_PHRASE_RE = re.compile(r"\b(?:in|into|as|using|to)\s+(?:degrees?\s+)?([a-z]{2,14})\b")

_SEMVER_RE = re.compile(r"\bv?(\d+(?:\.\d+){2,}(?:-[a-z0-9.]+)?)\b")
_PREFIXED_VER_RE = re.compile(r"\bv(\d+(?:\.\d+)?[a-z]?)\b")
_REF_CODE_RE = re.compile(
    r"\b(section|sec|clause|article|subsection|para|paragraph|appendix|schedule|"
    r"rule|regulation|cfr|usc|icd|cpt|loinc|tls|oauth|http|python|node|react|"
    r"postgres|sqlite|rfc)\s*[-#.]?\s*(\d+(?:\.\d+)*(?:\([a-z0-9]+\))?)\b"
)

_EXACT_UNIT_SPELLING: dict[str, str] = {
    "milligram": "mg",
    "milligrams": "mg",
    "mg": "mg",
    "microgram": "mcg",
    "micrograms": "mcg",
    "mcg": "mcg",
    "ug": "mcg",
    "gram": "g",
    "grams": "g",
    "g": "g",
    "kilogram": "kg",
    "kilograms": "kg",
    "kg": "kg",
    "milliliter": "ml",
    "milliliters": "ml",
    "millilitre": "ml",
    "millilitres": "ml",
    "ml": "ml",
    "liter": "l",
    "liters": "l",
    "litre": "l",
    "litres": "l",
    "l": "l",
    "day": "day",
    "days": "day",
    "week": "week",
    "weeks": "week",
    "month": "month",
    "months": "month",
    "year": "year",
    "years": "year",
    "hour": "hour",
    "hours": "hour",
    "hr": "hour",
    "hrs": "hour",
    "minute": "min",
    "minutes": "min",
    "min": "min",
    "mins": "min",
    "second": "sec",
    "seconds": "sec",
    "sec": "sec",
    "secs": "sec",
    "byte": "b",
    "bytes": "b",
    "kb": "kb",
    "mb": "mb",
    "gb": "gb",
    "tb": "tb",
    "ms": "ms",
    "msec": "ms",
    "millisecond": "ms",
    "milliseconds": "ms",
    "worker": "worker",
    "workers": "worker",
    "row": "row",
    "rows": "row",
    "mg/kg": "mg/kg",
    "milligram/kg": "mg/kg",
    "milligrams/kg": "mg/kg",
    "mg/ml": "mg/ml",
    "milligram/ml": "mg/ml",
    "milligrams/ml": "mg/ml",
    "mcg/kg": "mcg/kg",
    "microgram/kg": "mcg/kg",
    "micrograms/kg": "mcg/kg",
}

_CLINICAL_PER_WEIGHT_RE = re.compile(
    r"(?<![a-z0-9.])(\d+(?:,\d{3})*(?:\.\d+)?)\s*"
    r"(mg|milligram|milligrams|mcg|ug|microgram|micrograms|g|gram|grams|ml|milliliter|milliliters)\s+per\s+"
    r"(kg|kilogram|kilograms|ml|dl|l|liter|liters)\b"
)

Slots = tuple[
    frozenset[str],
    frozenset[tuple[str, str]],
    frozenset[str],
    frozenset[tuple[str, str]],
    frozenset[str],
    frozenset[str],
]


def strip_greetings_and_signoffs(text: str, filler_words: Collection[str] | None = None) -> str:
    """Strip leading greetings and trailing conversational sign-offs while keeping core intent text."""
    cur = text.strip()
    for _ in range(3):
        nxt = _GREETING_LEAD_RE.sub("", cur).strip()
        nxt = _SIGNOFF_TRAIL_RE.sub("", nxt).strip()
        if nxt == cur:
            break
        cur = nxt
    if filler_words:
        # Preserve original text if stripping leaves nothing
        return cur or text.strip()
    return cur


def stem_word(word: str) -> str:
    """Lightweight inflectional stemmer preserving comparatives, negations, and short words."""
    w = word.lower().strip()
    if len(w) <= 3 or w in _PROTECTED_STEM_WORDS or w.isdigit():
        return w
    if len(w) > 5 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 5 and w.endswith("ied"):
        return w[:-3] + "y"
    if len(w) > 6 and w.endswith("sses"):
        return w[:-2]
    if len(w) > 5 and w.endswith("ing"):
        base = w[:-3]
        if len(base) >= 4 and base[-1] == base[-2]:
            base = base[:-1]
        elif base in {"upgrad", "downgrad", "pric", "rat", "compar", "stor", "exchang", "calculat", "us"}:
            base = base + "e"
        return base
    if len(w) > 5 and w.endswith("ed"):
        base = w[:-2]
        if len(base) >= 4 and base[-1] == base[-2]:
            base = base[:-1]
        elif base in {"upgrad", "downgrad", "pric", "rat", "compar", "stor", "exchang", "calculat", "us"}:
            base = base + "e"
        return base
    if len(w) > 4 and w.endswith(("ches", "shes", "xes", "zes")):
        return w[:-2]
    if len(w) > 4 and w.endswith("s") and not w.endswith(("ss", "us", "is")):
        return w[:-1]
    return w


_SYMBOL_PHRASE_EQUIV: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bless\s+than\s+or\s+equal\s+to\b"), " <= "),
    (re.compile(r"\bgreater\s+than\s+or\s+equal\s+to\b"), " >= "),
    (re.compile(r"\bnot\s+equal\s+to\b"), " != "),
    (re.compile(r"\bequal\s+to\b"), " == "),
    (re.compile(r"\bstrictly\s+less\s+than\b|\bless\s+than\b"), " < "),
    (re.compile(r"\bstrictly\s+greater\s+than\b|\bgreater\s+than\b"), " > "),
)
_SYMBOL_TOKEN_EQUIV: dict[str, str] = {
    "===": "==",
    "!==": "!=",
    "≠": "!=",
    "<>": "!=",
    "≤": "<=",
    "≥": ">=",
    "equals": "==",
}


def _apply_symbol_equivalences(text: str) -> str:
    out = text
    for pat, repl in _SYMBOL_PHRASE_EQUIV:
        out = pat.sub(repl, out)
    return out


def canonicalize_tokens(
    text: str,
    *,
    synonyms: Mapping[str, str] | None = None,
    filler_words: Collection[str] | None = None,
    drop_stop: bool = True,
) -> list[str]:
    """Strip greetings/sign-offs, normalize synonyms/symbols, and stem tokens cleanly."""
    cleaned = _apply_symbol_equivalences(strip_greetings_and_signoffs(text, filler_words=filler_words).lower())
    syn = {k.lower(): v.lower() for k, v in (synonyms or {}).items()}
    fillers = {f.lower() for f in (filler_words or ())}
    out: list[str] = []
    for raw_w in words(cleaned):
        raw_w = _SYMBOL_TOKEN_EQUIV.get(raw_w, raw_w)
        if drop_stop and (raw_w in _EXTRA_STOP or raw_w in fillers):
            continue
        mapped = syn.get(raw_w, raw_w)
        stemmed = stem_word(mapped)
        canon = syn.get(stemmed, stemmed)
        if drop_stop and (canon in _EXTRA_STOP or canon in fillers):
            continue
        out.append(canon)
    return out


def extract_proper_entities(text: str, *, ignore_terms: Collection[str] = ()) -> frozenset[str]:
    """Extract likely named entities / acronyms outside sentence-initial question words."""
    cleaned = strip_greetings_and_signoffs(text)
    ignored = {t.lower() for t in ignore_terms}
    entities: set[str] = set()
    # Match TitleCase tokens, possessive roots, or acronyms (e.g. HIPAA, Germany, Paris, Australia)
    for m in re.finditer(r"\b([A-Z][a-zA-Z0-9]{1,}(?:'s)?)\b", cleaned):
        tok = m.group(1)
        base = tok[:-2] if tok.endswith(("'s", "'s")) else tok
        if base in _PROPER_STOP_TITLE:
            continue
        low = base.lower()
        if low in ignored or low in _EXTRA_STOP:
            continue
        if len(base) >= 2:
            entities.add(stem_word(low))
    return frozenset(entities)


def extract_comparatives(text: str) -> frozenset[tuple[str, str]]:
    """Extract comparative and superlative polarity signals per semantic axis."""
    low = " " + strip_greetings_and_signoffs(text).lower() + " "
    out: set[tuple[str, str]] = set()
    masked = re.sub(
        r"\b(?:greatest common divisor|least common multiple|(?:less|greater)\s+than\s+or\s+equal\s+to)\b",
        " ",
        low,
    )
    # Suppress non-numeric legal/authority attribution "under <Law/Section/Agreement>".
    masked = re.sub(
        r"\bunder\s+(?:the\s+)?(?:section|sec|clause|article|subsection|law|laws|statute|"
        r"gdpr|hipaa|contract|agreement|msa|nda|california|delaware|new\s+york|texas|"
        r"uk|us|federal|clinical|protocol|[a-z]+\s+law)\b",
        " ",
        masked,
    )
    for phrase, tag in _CMP_PHRASES:
        pat = re.compile(rf"(?<![a-z0-9]){re.escape(phrase)}(?![a-z0-9])")
        if pat.search(masked):
            out.add(tag)
            masked = pat.sub(lambda m: " " * len(m.group(0)), masked)
    for w in words(masked):
        tag = _CMP_WORDS.get(w)
        if tag is not None:
            out.add(tag)
    return frozenset(out)


def extract_attribute_tags(text: str) -> frozenset[str]:
    """Extract mutually exclusive factual question attributes (capital vs currency vs population vs birth/death)."""
    low = strip_greetings_and_signoffs(text).lower()
    return frozenset(
        tag for phrase, tag in _ATTR_WORDS if re.search(rf"(?<![a-z0-9]){re.escape(phrase)}(?![a-z0-9])", low)
    )


def extract_math_ops(text: str) -> frozenset[str]:
    """Extract explicit arithmetic operators and mathematical/geometric target terms."""
    cleaned = strip_greetings_and_signoffs(text)
    low = cleaned.lower()
    ops: set[str] = set()
    if re.search(r"\d\s*\+\s*\d|\bx\s*\+", low):
        ops.add("op:add")
    if re.search(r"\d\s*\*\s*\d", low):
        ops.add("op:mul")
    if re.search(r"(?<![a-z])(?:\d+\s*/\s*\d+)", low):
        ops.add("op:div")
    if re.search(r"\d\s*\^\s*\d|\braised to\b", low):
        ops.add("op:pow")
    if re.search(r"\d\s*-\s*\d|\bx\^2\s*-\s*\d", low):
        ops.add("op:sub")
    # Comparison operators in code/clinical/legal predicates
    if "<=" in text or "≤" in text or "less than or equal" in low or "at most" in low:
        ops.add("cmp:le")
    elif "<" in text and not re.search(r"<[a-z/]", low):
        ops.add("cmp:lt")
    if ">=" in text or "≥" in text or "greater than or equal" in low or "at least" in low:
        ops.add("cmp:ge")
    elif ">" in text and not re.search(r"[a-z-]\s*>", low):
        ops.add("cmp:gt")
    if "!=" in text or "≠" in text or "!==" in text:
        ops.add("cmp:ne")
    elif "==" in text or "===" in text:
        ops.add("cmp:eq")
    for phrase, tag in _MATH_OP_WORDS:
        if re.search(rf"(?<![a-z0-9]){re.escape(phrase)}(?![a-z0-9])", low):
            ops.add(tag)
    return frozenset(ops)


def extract_requested_units(text: str) -> frozenset[str]:
    """Extract target measurement, rate, or reporting units requested even without numbers."""
    low = strip_greetings_and_signoffs(text).lower()
    found: set[str] = set()
    rate_spans: list[tuple[int, int]] = []
    for m in _SLASH_RATE_RE.finditer(low):
        num = _RATE_UNIT_CANON.get(m.group(1))
        den = _RATE_UNIT_CANON.get(m.group(2))
        if num in _RATE_NUM_ALLOW and den in _RATE_DENOM_ALLOW:
            found.add(f"rate:{num}/{den}")
            rate_spans.append((m.start(), m.end()))
    for m in _PER_RATE_WORD_RE.finditer(low):
        num = _RATE_UNIT_CANON.get(m.group(1))
        den = _RATE_UNIT_CANON.get(m.group(2))
        if num in _RATE_NUM_ALLOW and den in _RATE_DENOM_ALLOW:
            found.add(f"rate:{num}/{den}")
            rate_spans.append((m.start(), m.end()))
    for m in _TARGET_UNIT_PHRASE_RE.finditer(low):
        # Skip standalone unit token inside a multi-word rate like "in meters per second"
        if any(rs <= m.start(1) < re_pos for rs, re_pos in rate_spans):
            continue
        tag = _TARGET_UNIT_CANON.get(m.group(1))
        if tag is not None:
            found.add(tag)
    return frozenset(found)


def extract_version_or_section_refs(text: str) -> frozenset[str]:
    """Extract software version numbers and statutory/contractual clause citations as exact tokens."""
    low = strip_greetings_and_signoffs(text).lower()
    refs: set[str] = set()
    for m in _SEMVER_RE.finditer(low):
        refs.add(f"semver:{m.group(1)}")
    for m in _PREFIXED_VER_RE.finditer(low):
        refs.add(f"v:{m.group(1)}")
    for m in _REF_CODE_RE.finditer(low):
        head = "section" if m.group(1) in ("sec", "section") else m.group(1)
        refs.add(f"{head}:{m.group(2)}")
    return frozenset(refs)


def extract_exact_raw_num_units(text: str, currency_unit: str = "usd") -> frozenset[tuple[str, str]]:
    """Extract unscaled number + spelling-normalized unit tuples for strict high-stakes equality."""
    low = strip_greetings_and_signoffs(text).lower()
    out: set[tuple[str, str]] = set()
    per_weight_spans: list[tuple[int, int]] = []
    for m in _CLINICAL_PER_WEIGHT_RE.finditer(low):
        formatted = _format_decimal(Decimal(m.group(1).replace(",", "")))
        n_u = _RATE_UNIT_CANON.get(m.group(2), m.group(2))
        d_u = _RATE_UNIT_CANON.get(m.group(3), m.group(3))
        out.add((formatted, f"{n_u}/{d_u}"))
        per_weight_spans.append((m.start(), m.end()))
    for m in _NUM_UNIT_RE.finditer(low):
        if any(s <= m.start() < e for s, e in per_weight_spans):
            continue
        cur, num, pct, raw_unit = m.group(1), m.group(2), m.group(3), m.group(4) or ""
        clean_num = num.replace(",", "")
        formatted = _format_decimal(Decimal(clean_num))
        if pct:
            out.add((formatted, "pct"))
        elif cur:
            out.add((formatted, currency_unit))
        else:
            canon_u = _EXACT_UNIT_SPELLING.get(raw_unit, raw_unit)
            out.add((formatted, canon_u))
    return frozenset(out)


def _compile_terms_regex(terms: list[str]) -> re.Pattern[str] | None:
    cleaned = sorted({t.strip().lower() for t in terms if t.strip()}, key=len, reverse=True)
    if not cleaned:
        return None
    alt = "|".join(re.escape(t) for t in cleaned)
    return re.compile(rf"(?<![a-z0-9])(?:{alt})(?![a-z0-9])")


def _format_decimal(d: Decimal) -> str:
    norm = d.normalize()
    txt = format(norm, "f")
    if "." in txt:
        txt = txt.rstrip("0").rstrip(".")
    return "0" if txt in ("-0", "") else txt


class EntityValueSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    aliases: list[str] = Field(default_factory=list)
    exclude_patterns: list[str] = Field(default_factory=list)

    @field_validator("exclude_patterns")
    @classmethod
    def _validate_regexes(cls, patterns: list[str]) -> list[str]:
        for pat in patterns:
            try:
                re.compile(pat, re.IGNORECASE)
            except re.error as exc:
                raise ValueError(f"Invalid exclude_pattern {pat!r}: {exc}") from exc
        return patterns


class EntityGroupSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    values: dict[str, list[str] | EntityValueSpec] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _normalize_values(self) -> EntityGroupSpec:
        if not self.values:
            raise ValueError("Entity group 'values' must not be empty")
        return self


class OrderedPairsSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    entity_types: list[str] = Field(default_factory=list)


class UnitAliasSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    unit: str = ""
    factor: float = Field(default=1.0, gt=0.0)


class UnitsSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    convention: str = Field(min_length=1)
    currency_symbol: str = "usd"
    aliases: dict[str, UnitAliasSpec] = Field(default_factory=dict)


class NegationsSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    words: list[str] = Field(default_factory=list)
    aliases: dict[str, str] = Field(default_factory=dict)


class RelationSpec(BaseModel):
    """Schema-driven ordered or symmetric relation pattern with {A} and {B} placeholders."""

    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1)
    kind: Literal["ordered", "symmetric"] = "ordered"
    patterns: list[str] = Field(default_factory=list)
    pattern: str | None = None

    @model_validator(mode="after")
    def _validate_patterns(self) -> RelationSpec:
        pats = list(self.patterns)
        if self.pattern:
            pats.append(self.pattern)
        if not pats:
            raise ValueError("RelationSpec requires 'pattern' or non-empty 'patterns'")
        for p in pats:
            if "{A}" not in p or "{B}" not in p:
                raise ValueError(f"Relation pattern {p!r} must contain {{A}} and {{B}}")
        self.patterns = pats
        return self


_DEFAULT_RELATION_SPECS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("from_to", "ordered", (r"\bfrom\s+{A}\s+to\s+{B}",)),
    ("instead_of", "ordered", (r"{A}\s+instead\s+of\s+{B}",)),
    ("rather_than", "ordered", (r"{A}\s+rather\s+than\s+{B}",)),
    ("versus", "symmetric", (r"{A}\s+(?:versus|vs\.?)\s+{B}",)),
    ("greater_than", "ordered", (r"{A}\s+(?:is\s+)?(?:strictly\s+)?greater\s+than\s+{B}",)),
    ("before", "ordered", (r"{A}\s+before\s+(?:it\s+|they\s+|the\s+|an?\s+)?{B}",)),
    ("over", "ordered", (r"{A}\s+over\s+{B}",)),
    ("toward", "ordered", (r"\bof\s+{A}\s+toward\s+{B}", r"{A}\s+toward\s+{B}")),
    ("against", "ordered", (r"{A}\s+against\s+{B}",)),
)
_REL_OP_PAT = r"(?:===|!==|==|!=|<=|>=|<>|≤|≥|≠|(?<!-)(?<!\w)[<>](?!/?[a-zA-Z]))"
_REL_TOK_PAT = r"[a-z0-9][a-z0-9'_-]*"
_REL_ARG_PAT = rf"(?:{_REL_OP_PAT}|{_REL_TOK_PAT})"
_PHRASAL_OVER_VERBS: frozenset[str] = frozenset(
    "go went going get got take took hand turn come came look think talk check run start carry hold pass".split()
)


def _compile_relation_regex(template: str) -> re.Pattern[str]:
    escaped = template.replace("{A}", f"(?P<A>{_REL_ARG_PAT})").replace("{B}", f"(?P<B>{_REL_ARG_PAT})")
    return re.compile(escaped, re.IGNORECASE)


class CachePolicySpec(BaseModel):
    """Per-domain cache guardrails for high-stakes or unvalidated domains."""

    model_config = ConfigDict(extra="forbid")
    recommended_enabled: bool = True
    min_threshold: float | None = Field(default=None, ge=0.0, le=1.0)
    require_exact_unit_match: bool = False
    production_validated: bool = True
    safety_warning: str = ""


class SlotConfig(BaseModel):
    """Startup-validated per-domain slot guard schema loaded from slots.yaml."""

    model_config = ConfigDict(extra="forbid")
    domain: str = Field(min_length=1)
    version: int = Field(default=1, ge=1)
    description: str = ""
    filler_words: list[str] = Field(default_factory=list)
    entities: dict[str, EntityGroupSpec]
    ordered_pairs: OrderedPairsSpec = Field(default_factory=OrderedPairsSpec)
    intents: dict[str, list[str]]
    synonyms: dict[str, str] = Field(default_factory=dict)
    negations: NegationsSpec
    units: UnitsSpec
    relations: list[RelationSpec] = Field(default_factory=list)
    cache_policy: CachePolicySpec = Field(default_factory=CachePolicySpec)

    @model_validator(mode="after")
    def _check_ordered_pair_refs(self) -> SlotConfig:
        for etype in self.ordered_pairs.entity_types:
            if etype not in self.entities:
                raise ValueError(f"ordered_pairs references unknown entity_type {etype!r}")
        return self


def load_slot_config(path: str | Path | None = None) -> SlotConfig:
    """Read and validate a slots.yaml file against SlotConfig at startup."""
    target = Path(path) if path is not None else DEFAULT_SLOTS_PATH
    if not target.exists():
        raise ValueError(f"Slots config file not found: {target}")
    try:
        raw = yaml.safe_load(target.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise ValueError(f"Malformed YAML in {target}: {exc}") from exc
    if not isinstance(raw, dict):
        raise ValueError(f"Slots config must be a YAML mapping: {target}")
    return SlotConfig.model_validate(raw)


def resolve_slots_path(domain_or_path: str | Path | None = None) -> Path:
    """Resolve an explicit path, domain name (domains/<name>/slots.yaml), or default."""
    if domain_or_path is None:
        return DEFAULT_SLOTS_PATH
    p = Path(domain_or_path)
    if p.suffix in (".yaml", ".yml") or p.exists():
        return p
    return ROOT / "domains" / str(domain_or_path) / "slots.yaml"


class _CompiledEntityValue:
    __slots__ = ("etype", "canonical", "alias_re", "exclude_res", "alias_words")

    def __init__(self, etype: str, canonical: str, spec: EntityValueSpec) -> None:
        self.etype = etype
        self.canonical = canonical
        terms = spec.aliases or [canonical]
        self.alias_re = _compile_terms_regex(terms)
        self.exclude_res = [re.compile(p, re.IGNORECASE) for p in spec.exclude_patterns]
        self.alias_words = frozenset(w for t in terms for w in words(t))


class SlotExtractor:
    """Compiled rule-based slot extractor parameterized by a validated SlotConfig."""

    def __init__(self, config: SlotConfig) -> None:
        self.config = config
        self.domain = config.domain
        self.filler_words: frozenset[str] = frozenset(w.strip().lower() for w in config.filler_words if w.strip())
        self.synonyms: dict[str, str] = {k.strip().lower(): v.strip().lower() for k, v in config.synonyms.items()}

        self._entity_rules: list[_CompiledEntityValue] = []
        self._entity_alias_words: set[str] = set()
        for etype, group in config.entities.items():
            for canonical, raw_spec in group.values.items():
                spec = (
                    EntityValueSpec(aliases=list(raw_spec) or [canonical]) if isinstance(raw_spec, list) else raw_spec
                )
                compiled = _CompiledEntityValue(etype, canonical, spec)
                self._entity_rules.append(compiled)
                self._entity_alias_words.update(compiled.alias_words)

        self._pair_types: frozenset[str] = frozenset(config.ordered_pairs.entity_types)

        self._intent_rules: list[tuple[str, re.Pattern[str]]] = []
        for canonical, terms in config.intents.items():
            pat = _compile_terms_regex(terms or [canonical])
            if pat is not None:
                self._intent_rules.append((canonical, pat))

        all_neg = list(dict.fromkeys([*config.negations.words, *_EXTRA_NEGATIONS]))
        self._neg_re = _compile_terms_regex(all_neg)
        self._neg_canon: dict[str, str] = {
            k.strip().lower(): v.strip().lower() for k, v in config.negations.aliases.items()
        }

        aliases: dict[str, tuple[str, Decimal]] = {
            k.strip().lower(): (v.unit, Decimal(str(v.factor))) for k, v in config.units.aliases.items()
        }
        # Merge universal rate/SI/temperature/percent units without overriding domain-specific entries.
        for uk, (u_canon, u_fac) in _UNIVERSAL_UNITS.items():
            if uk not in aliases:
                aliases[uk] = (u_canon, u_fac)
        # Ensure kilometer adapts consistently to either meter or centimeter depending on domain YAML.
        if "km" not in aliases:
            if "m" in aliases:
                m_unit, m_fac = aliases["m"]
                aliases["km"] = (m_unit, m_fac * Decimal("1000"))
                aliases["kilometers"] = aliases["km"]
                aliases["kilometer"] = aliases["km"]
            else:
                aliases["m"] = ("m", Decimal("1"))
                aliases["cm"] = ("m", Decimal("0.01"))
                aliases["km"] = ("m", Decimal("1000"))
                aliases["meter"] = ("m", Decimal("1"))
                aliases["meters"] = ("m", Decimal("1"))
                aliases["kilometer"] = ("m", Decimal("1000"))
                aliases["kilometers"] = ("m", Decimal("1000"))
        self._unit_aliases = aliases
        self._currency_unit = config.units.currency_symbol
        merged_rels = {n: RelationSpec(name=n, kind=k, patterns=list(ps)) for n, k, ps in _DEFAULT_RELATION_SPECS}
        for spec in config.relations:
            merged_rels[spec.name] = spec
        self._relations: list[tuple[str, str, list[re.Pattern[str]]]] = [
            (spec.name, spec.kind, [_compile_relation_regex(p) for p in spec.patterns]) for spec in merged_rels.values()
        ]

    def _normalize_rel_arg(self, raw_arg: str) -> str:
        txt = _apply_symbol_equivalences(raw_arg.strip().lower())
        toks = [_SYMBOL_TOKEN_EQUIV.get(w, w) for w in words(txt)]
        if not toks:
            return txt
        normed: list[str] = []
        for t in toks:
            mapped = self.synonyms.get(t, t)
            stemmed = stem_word(mapped)
            canon = self.synonyms.get(stemmed, stemmed)
            normed.append(canon)
        return " ".join(normed)

    @classmethod
    def from_yaml(cls, path: str | Path | None = None) -> SlotExtractor:
        return cls(load_slot_config(path))

    def canonical_tokens(self, text: str) -> list[str]:
        return canonicalize_tokens(text, synonyms=self.synonyms, filler_words=self.filler_words)

    def extract(self, text: str, vocab: Collection[str] | None = None) -> Slots:
        cleaned = strip_greetings_and_signoffs(text, filler_words=self.filler_words)
        low = cleaned.lower()

        entities: set[str] = set()
        group_candidates: dict[str, list[tuple[int, int, str]]] = {}

        for rule in self._entity_rules:
            if rule.alias_re is None:
                continue
            masked = low
            for ex_re in rule.exclude_res:
                masked = ex_re.sub(lambda m: " " * len(m.group(0)), masked)
            for m in rule.alias_re.finditer(masked):
                tag = f"{rule.etype}:{rule.canonical}"
                group_candidates.setdefault(rule.etype, []).append((m.start(), m.end(), tag))

        pairs: set[tuple[str, str]] = set()
        for etype, raw_spans in group_candidates.items():
            raw_spans.sort(key=lambda sp: (sp[0], -(sp[1] - sp[0])))
            deduped: list[tuple[int, int, str]] = []
            for st, en, tag in raw_spans:
                if deduped and st < deduped[-1][1]:
                    continue
                deduped.append((st, en, tag))
                entities.add(tag)

            if etype not in self._pair_types:
                continue
            for idx, (st, _en, tag) in enumerate(deduped):
                prefix = low[:st]
                if _FROM_PREFIX_RE.search(prefix):
                    pairs.add(("from", tag))
                if _TO_PREFIX_RE.search(prefix) and len(deduped) >= 2:
                    pairs.add(("to", tag))
                    if idx > 0:
                        _prev_st, prev_en, prev_tag = deduped[idx - 1]
                        between = low[prev_en:st]
                        if re.fullmatch(r"\s+to\s+", between):
                            pairs.add(("from", prev_tag))

        # Generic ordered pairs ("from Cairo to Oslo", "from Mexico City to Buenos Aires",
        # "exchange M for XL", "divide 100 by 4").
        if not pairs:
            for a_tok, b_tok in _GENERIC_FROM_TO_RE.findall(low):
                a_norm = " ".join(self.synonyms.get(stem_word(w), stem_word(w)) for w in words(a_tok)) or a_tok.strip()
                b_norm = " ".join(self.synonyms.get(stem_word(w), stem_word(w)) for w in words(b_tok)) or b_tok.strip()
                if a_norm and b_norm and a_norm not in _EXTRA_STOP and b_norm not in _EXTRA_STOP:
                    pairs.add(("from", a_norm))
                    pairs.add(("to", b_norm))
        for a_tok, b_tok in _EXCHANGE_ORDER_RE.findall(low):
            ca = self.synonyms.get(stem_word(a_tok), stem_word(a_tok))
            cb = self.synonyms.get(stem_word(b_tok), stem_word(b_tok))
            if ca not in _EXTRA_STOP and cb not in _EXTRA_STOP:
                pairs.add(("from", ca))
                pairs.add(("to", cb))
        for a_tok, b_tok in _DIVIDE_ORDER_RE.findall(low):
            pairs.add(("div_a", stem_word(a_tok)))
            pairs.add(("div_b", stem_word(b_tok)))
        for sub_val, sub_base in _SUBTRACT_ORDER_RE.findall(low):
            pairs.add(("sub_val", stem_word(sub_val)))
            pairs.add(("sub_base", stem_word(sub_base)))
        for rname, rkind, rpatterns in self._relations:
            if rname == "from_to" and pairs:
                continue
            for rpat in rpatterns:
                for rm in rpat.finditer(low):
                    raw_a, raw_b = rm.group("A").strip(), rm.group("B").strip()
                    if rname == "over" and raw_a.lower() in _PHRASAL_OVER_VERBS:
                        continue
                    norm_a = self._normalize_rel_arg(raw_a)
                    norm_b = self._normalize_rel_arg(raw_b)
                    if not norm_a or not norm_b or norm_a == norm_b:
                        continue
                    if rkind == "symmetric":
                        lo, hi = sorted((norm_a, norm_b))
                        pairs.add((f"rel_sym:{rname}", f"{lo}<->{hi}"))
                    else:
                        pairs.add((f"rel:{rname}", f"{norm_a}->{norm_b}"))

        # Numbers & compound rates ("500 req/sec", "500 req per min", "10 GB per hour", "20%", "1 TB").
        numbers: set[tuple[str, str]] = set()
        per_spans: list[tuple[int, int]] = []
        _per_secs = {
            "sec": Decimal("1"),
            "second": Decimal("1"),
            "seconds": Decimal("1"),
            "min": Decimal("60"),
            "minute": Decimal("60"),
            "minutes": Decimal("60"),
            "hr": Decimal("3600"),
            "hour": Decimal("3600"),
            "hours": Decimal("3600"),
        }
        for m in _PER_UNIT_RE.finditer(low):
            num_txt, raw_num_u, per_u = m.group(1).replace(",", ""), (m.group(2) or "").lower(), m.group(3).lower()
            per_factor = _per_secs.get(per_u)
            if per_factor is None:
                continue
            num_u_info = self._unit_aliases.get(raw_num_u) if raw_num_u else None
            if num_u_info is not None:
                num_canon, num_fac = num_u_info
                num_tag = f"{num_canon}/s" if num_canon else "req/s"
                scaled_val = Decimal(num_txt) * Decimal(str(num_fac)) / per_factor
                scaled = _format_decimal(scaled_val.quantize(Decimal("0.000001")))
                numbers.add((scaled, num_tag))
            else:
                # e.g. "500 req per min" vs "500 req per sec"
                prefix = raw_num_u if raw_num_u in ("req", "request", "requests", "call", "calls") else "req"
                scaled_val = Decimal(num_txt) / per_factor
                scaled = _format_decimal(scaled_val.quantize(Decimal("0.000001")))
                numbers.add((scaled, f"{prefix}/s"))
            per_spans.append((m.start(), m.end()))

        for m in _CLINICAL_PER_WEIGHT_RE.finditer(low):
            if any(ps <= m.start() < pe for ps, pe in per_spans):
                continue
            formatted = _format_decimal(Decimal(m.group(1).replace(",", "")))
            n_u = _RATE_UNIT_CANON.get(m.group(2), m.group(2))
            d_u = _RATE_UNIT_CANON.get(m.group(3), m.group(3))
            numbers.add((formatted, f"{n_u}/{d_u}"))
            per_spans.append((m.start(), m.end()))

        for m in _NUM_UNIT_RE.finditer(low):
            if any(ps <= m.start() < pe for ps, pe in per_spans):
                continue
            cur, num, pct, raw_unit = m.group(1), m.group(2), m.group(3), m.group(4) or ""
            clean_num = num.replace(",", "")
            if pct:
                numbers.add((_format_decimal(Decimal(clean_num)), "pct"))
            elif cur:
                numbers.add((_format_decimal(Decimal(clean_num)), self._currency_unit))
            else:
                unit_info = self._unit_aliases.get(raw_unit)
                if unit_info is None:
                    numbers.add((_format_decimal(Decimal(clean_num)), ""))
                else:
                    canon_unit, factor = unit_info
                    raw_scaled = Decimal(clean_num) * factor
                    if factor != Decimal(str(int(factor))) if factor >= 1 else "/" in str(factor) or factor < 1:
                        raw_scaled = raw_scaled.quantize(Decimal("0.000001")) if "/" in raw_unit else raw_scaled
                    numbers.add((_format_decimal(raw_scaled), canon_unit))

        intents = {canon for canon, pat in self._intent_rules if pat.search(low)}

        negations: set[str] = set()
        if self._neg_re is not None:
            for m in self._neg_re.finditer(low):
                raw_neg = m.group(0).lower()
                negations.add(self._neg_canon.get(raw_neg, _NEG_CANON.get(raw_neg, raw_neg)))

        oov: frozenset[str] = frozenset()
        if vocab is not None:
            vocab_low = {v.lower() for v in vocab}
            oov_items: set[str] = set()
            for raw_tok in words(cleaned):
                stem_tok = stem_word(raw_tok)
                syn_tok = self.synonyms.get(stem_tok, stem_tok)
                if (
                    raw_tok not in vocab_low
                    and stem_tok not in vocab_low
                    and syn_tok not in vocab_low
                    and raw_tok not in STOP
                    and raw_tok not in _EXTRA_STOP
                    and raw_tok not in self.filler_words
                    and not raw_tok.isdigit()
                    and len(raw_tok) > 1
                ):
                    oov_items.add(syn_tok)
            oov = frozenset(oov_items)

        return (
            frozenset(entities),
            frozenset(numbers),
            frozenset(intents),
            frozenset(pairs),
            oov,
            frozenset(negations),
        )


def _asymmetric_qualifiers(
    text_a: str,
    text_b: str,
    extractor: SlotExtractor,
) -> bool:
    """Detect extra scoping conditions ('for nonprofits', 'under HIPAA', 'in Germany', 'final sale only')
    present in only one text even when vocab is None (dense/hashing embedders)."""
    ca = set(extractor.canonical_tokens(text_a))
    cb = set(extractor.canonical_tokens(text_b))
    diff_a = ca - cb
    diff_b = cb - ca

    def _has_scoping_addition(text: str, other_text: str, unmatched: set[str]) -> bool:
        if not unmatched:
            return False
        benign = (
            set(extractor._entity_alias_words)
            | {stem_word(w) for w in extractor._entity_alias_words}
            | {
                "plan",
                "price",
                "storage",
                "api",
                "ship",
                "scale",
                "size",
                "limit",
                "quota",
                "request",
                "user",
                "month",
                "year",
                "day",
                "unit",
                "setting",
                "settings",
                "account",
                "tier",
                "backup",
                "order",
                "weight",
                "length",
                "exchange",
                "warranty",
                "refund",
                "return",
                "discount",
            }
            | set(_RATE_UNIT_CANON)
        )
        other_canon = set(
            canonicalize_tokens(other_text, synonyms=extractor.synonyms, filler_words=extractor.filler_words)
        )
        low = strip_greetings_and_signoffs(text).lower()
        for m in _QUALIFIER_PREP_RE.finditer(low):
            phrase_toks = {
                extractor.synonyms.get(stem_word(w), stem_word(w))
                for w in words(m.group(1))
                if w not in _EXTRA_STOP
                and w not in extractor.filler_words
                and w not in extractor._unit_aliases
                and not w.replace(".", "", 1).isdigit()
            }
            phrase_toks -= benign
            if phrase_toks and (phrase_toks & unmatched) and not (phrase_toks & other_canon):
                if len(phrase_toks & unmatched) == len(phrase_toks):
                    return True
        scoping_flags = {
            "only",
            "hipaa",
            "nonprofit",
            "student",
            "collaborator",
            "guest",
            "clearance",
            "final",
            "sale",
            "gift",
            "wrapping",
            "business",
            "hours",
            "outside",
            "holiday",
            "vip",
            "altitude",
            "vacuum",
            "women",
            "cricket",
            "worn",
            "outdoor",
            "suspended",
            "negative",
            "positive",
            "legacy",
            "beta",
            "alaska",
            "germany",
        }
        return bool(unmatched & scoping_flags)

    return _has_scoping_addition(text_a, text_b, diff_a) or _has_scoping_addition(text_b, text_a, diff_b)


def stage1_compatible(
    a: Slots,
    b: Slots,
    *,
    text_a: str = "",
    text_b: str = "",
    extractor: SlotExtractor | None = None,
) -> bool:
    """Stage 1 hard checks: entities, normalized numbers+units, ordered pairs, OOV, negations,
    plus comparatives, math operators, factual attributes, proper entities, and scoping qualifiers."""
    if (a[0], a[1], a[3], a[4], a[5]) != (b[0], b[1], b[3], b[4], b[5]):
        return False
    if a[2] != b[2]:
        sym_diff = a[2] ^ b[2]
        strict_intents = {
            "cancel",
            "pause",
            "refund",
            "export",
            "upgrade",
            "downgrade",
            "sso",
            "storage",
            "api",
            "return",
            "exchange",
            "track",
            "warranty",
            "discount",
        }
        if sym_diff & strict_intents:
            return False
    if not text_a or not text_b:
        return True
    if extractor is None:
        extractor = SlotExtractor.from_yaml(DEFAULT_SLOTS_PATH)
    cmp_a = extract_comparatives(text_a)
    cmp_b = extract_comparatives(text_b)
    if cmp_a != cmp_b:
        axes_a = {ax: d for ax, d in cmp_a}
        axes_b = {ax: d for ax, d in cmp_b}
        for ax in set(axes_a) | set(axes_b):
            if ax == "cost_dir":
                if ax in axes_a and ax in axes_b and axes_a[ax] != axes_b[ax]:
                    return False
            elif axes_a.get(ax) != axes_b.get(ax):
                return False
    if extract_math_ops(text_a) != extract_math_ops(text_b):
        return False
    if extract_requested_units(text_a) != extract_requested_units(text_b):
        return False
    if extract_version_or_section_refs(text_a) != extract_version_or_section_refs(text_b):
        return False
    if extractor.config.cache_policy.require_exact_unit_match:
        curr_u = extractor.config.units.currency_symbol
        if extract_exact_raw_num_units(text_a, curr_u) != extract_exact_raw_num_units(text_b, curr_u):
            return False
    if extract_attribute_tags(text_a) != extract_attribute_tags(text_b):
        return False
    pe_a = extract_proper_entities(text_a, ignore_terms=extractor._entity_alias_words)
    pe_b = extract_proper_entities(text_b, ignore_terms=extractor._entity_alias_words)
    if pe_a != pe_b:
        wa = {stem_word(w) for w in words(text_a)}
        wb = {stem_word(w) for w in words(text_b)}
        if (pe_a - pe_b - wb) or (pe_b - pe_a - wa):
            return False
    if _asymmetric_qualifiers(text_a, text_b, extractor):
        return False
    return True


def slots_to_json(s: Slots) -> str:
    neg = sorted(s[5]) if len(s) > 5 else []
    return json.dumps(
        [
            sorted(s[0]),
            [list(x) for x in sorted(s[1])],
            sorted(s[2]),
            [list(x) for x in sorted(s[3])],
            sorted(s[4]),
            neg,
        ]
    )


def slots_from_json(raw: str) -> Slots:
    arr = json.loads(raw)
    neg = frozenset(arr[5]) if len(arr) > 5 else frozenset()
    return (
        frozenset(arr[0]),
        frozenset((x[0], x[1]) for x in arr[1]),
        frozenset(arr[2]),
        frozenset((x[0], x[1]) for x in arr[3]),
        frozenset(arr[4]),
        neg,
    )
