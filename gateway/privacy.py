"""Multi-layer PII and secret detection and redaction utilities.

Combines:
1. Fast compiled structured patterns (emails, formatted/international phone
   numbers, Luhn-validated cards, provider API keys, Bearer/JWT tokens,
   credential assignments, US SSNs, contextual passports/driver licenses,
   contextual dates of birth, street addresses, and explicit person cues).
2. Configurable Shannon-entropy detection for unprefixed high-entropy secrets
   with allow-list filters for URLs, hex hashes/commits, UUIDs, and code symbols.
3. Optional lazy-loaded Microsoft Presidio + spaCy NER stage guarded by a strict
   timeout budget (default 20 ms) with deterministic regex+entropy fallback when
   Presidio is unavailable, disabled, or exceeds the latency budget.
"""

from __future__ import annotations

import math
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeoutError
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

# Provider tokens, Bearer auth, JWTs, and explicit secret assignments
_PROVIDER_TOKEN_RE = re.compile(
    r"(?:"
    r"sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}"
    r"|AIza[0-9A-Za-z_-]{30,}"
    r"|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}"
    r"|github_pat_[A-Za-z0-9_]{20,}"
    r"|xox[baprs]-[0-9A-Za-z-]{10,}"
    r"|AKIA[0-9A-Z]{16}"
    r"|hf_[A-Za-z0-9]{20,}"
    r"|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"
    r")"
)
_BEARER_RE = re.compile(r"\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*", re.IGNORECASE)
_ASSIGN_SECRET_RE = re.compile(
    r"(?i)\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key|client[_-]?secret|password|passwd)"
    r"\s*[:=]\s*['\"]?[A-Za-z0-9_.$/+~@-]{12,}['\"]?"
)

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_CARD_RE = re.compile(r"(?<![\w.])\d(?:[ -]?\d){12,18}(?!\d)")
_PHONE_RE = re.compile(
    r"(?:"
    r"(?<!\w)(?:\+\d{1,3}[-.\s]?)?(?:\(\d{3}\)[-.\s]?|\d{3}[-.\s])\d{3}[-.\s]\d{4}(?!\d)"
    r"|(?<!\w)\+[1-9](?:[\s.-]*\(?\d\)?){6,14}(?!\d)"
    r")"
)

# Structured government IDs
_SSN_RE = re.compile(r"\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b")
_GOV_ID_CTX_RE = re.compile(
    r"(?i)\b(?:ssn|social\s+security|passport(?:\s+(?:number|no|num|#))?|"
    r"driver'?s?\s+licen[cs]e(?:\s+(?:number|no|num|#))?|aadhaar|national\s+id|tax\s+id)"
    r"(?:\s+number|\s+no|\s+#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{5,15})\b"
)
_AADHAAR_CTX_RE = re.compile(r"(?i)\b(?:aadhaar|uidai)\b[^.\n]{0,24}?\b([2-9]\d{3}[ -]\d{4}[ -]\d{4})\b")

# Contextual Date of Birth (prevents false positives on release dates or SLA dates)
_MONTH_NAMES = (
    r"January|February|March|April|May|June|July|August|September|October|November|December|"
    r"Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec"
)
_DATE_BODY = (
    r"(?:"
    r"\d{4}[-/]\d{1,2}[-/]\d{1,2}"
    r"|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}"
    rf"|(?:{_MONTH_NAMES})\s+\d{{1,2}}(?:st|nd|rd|th)?,?\s+\d{{4}}"
    rf"|\d{{1,2}}\s+(?:{_MONTH_NAMES}),?\s+\d{{4}}"
    r")"
)
_DOB_RE = re.compile(
    rf"(?i)\b(?:dob|date\s+of\s+birth|birth\s*date|birthday|born(?:\s+on)?)\b(?:\s*[:=-]|\s+is|\s+was)?\s*({_DATE_BODY})\b"
)

# Street addresses (e.g. "518 Pinehurst Blvd, Denver, CO 80202")
_STREET_SUFFIX = (
    r"Street|St|Avenue|Ave|Boulevard|Blvd|Road|Rd|Drive|Dr|Lane|Ln|Court|Ct|"
    r"Way|Parkway|Pkwy|Circle|Cir|Place|Pl|Terrace|Ter|Square|Sq|Trail|Trl"
)
_ADDRESS_RE = re.compile(
    rf"\b\d{{1,6}}\s+(?:[NSEW]\.?\s+)?(?:[A-Z][A-Za-z0-9'.-]+\s+){{1,4}}(?:{_STREET_SUFFIX})\.?"
    r"(?:,\s*[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,2}"
    r"(?:,\s*[A-Z]{2}(?:\s+\d{5}(?:-\d{4})?)?)?)?\b"
)

# Explicit person name phrases as zero-dependency fallback when Presidio is unavailable or timed out
_PERSON_CTX_RE = re.compile(
    r"(?i)\b(?:my\s+name\s+is|customer\s+name|applicant\s+name|patient\s+name|full\s+name|"
    r"contact\s+person|signed\s+by|transfer(?:\s+ticket)?\s+ownership\s+to|assign(?:ed)?\s+to|hello\s+from|"
    r"account\s+holder|patient|subscriber|requester|applicant|recipient|beneficiary|employee|doctor)"
    r"\s*[:=-]?\s*\b([A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20}){1,2})\b"
)

_TOKEN_SCAN_RE = re.compile(r"\S+")
_URL_SCHEME_RE = re.compile(r"^(?:https?|wss?|ftp|s3|gs|postgresql|postgres|mysql|sqlite|redis|file)://", re.IGNORECASE)
_PATH_QUERY_RE = re.compile(r"^/[A-Za-z0-9_./-]+(?:\?[A-Za-z0-9_=&.%+-]+)?$")
_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
_PURE_HEX_RE = re.compile(r"^[0-9a-f]{10,}$", re.IGNORECASE)
_HASH_PREFIX_RE = re.compile(r"^(?:sha1|sha256|sha384|sha512|md5|blake2b|git)[:=]", re.IGNORECASE)
_HOST_LIKE_RE = re.compile(r"^[a-z0-9.-]+\.[a-z]{2,10}(?:/[^\s]*)?$", re.IGNORECASE)

_REDACTION_TAGS = {
    "EMAIL_ADDRESS": "[REDACTED_EMAIL]",
    "PHONE_NUMBER": "[REDACTED_PHONE]",
    "CREDIT_CARD": "[REDACTED_CARD]",
    "CUSTOM_SECRET": "[REDACTED_SECRET]",
    "GOV_ID": "[REDACTED_GOV_ID]",
    "DATE_OF_BIRTH": "[REDACTED_DOB]",
    "LOCATION": "[REDACTED_LOCATION]",
    "PERSON": "[REDACTED_PERSON]",
}

_PRESIDIO_ENTITY_MAP = {
    "PERSON": "PERSON",
    "US_SSN": "GOV_ID",
    "US_PASSPORT": "GOV_ID",
    "US_ITIN": "GOV_ID",
}

_PRESIDIO_ENTITIES = tuple(_PRESIDIO_ENTITY_MAP.keys())
_PRESIDIO_ALLOW_LIST = [
    "Oriel",
    "Acme",
    "Acme SaaS",
    "Pro",
    "Team",
    "Starter",
    "Enterprise",
    "FastAPI",
    "Uvicorn",
    "Redis",
    "Postgres",
    "PostgreSQL",
    "SQLite",
    "React",
    "TypeScript",
    "JavaScript",
    "Vite",
    "Vitest",
    "Playwright",
    "Gunicorn",
    "PyTorch",
    "HuggingFace",
    "OpenAI",
    "Anthropic",
    "Ollama",
    "Kubernetes",
    "Docker",
    "SLA",
    "HIPAA",
    "GDPR",
    "SOC",
    "MMLU",
    "GSM8K",
    "EU",
    "US",
    "HTTP",
    "HTTPS",
    "JSON",
    "CSV",
    "NDJSON",
    "SSE",
    "SPA",
    "API",
    "CLI",
    "SDK",
]

_BUILTIN_UNITS: frozenset[str] = frozenset(
    "b kb mb gb tb ms msec s sec secs min mins hr hrs h d wk req rps rpm "
    "call calls seat seats user users usd eur gbp kelvin celsius fahrenheit "
    "hz khz mhz ghz kbps mbps gbps mg mcg ug kg ml l iu meq".split()
)


def _load_domain_allowlist() -> tuple[frozenset[str], frozenset[str], list[str]]:
    """Load product terms, fillers, intents, and units from domains/*/slots.yaml."""
    units = set(_BUILTIN_UNITS)
    terms: set[str] = {
        "daily",
        "monthly",
        "yearly",
        "annual",
        "cap",
        "limit",
        "quota",
        "tier",
        "plan",
        "api",
        "sso",
        "sla",
        "release",
        "version",
        "commit",
        "nitrogen",
        "ci",
        "yml",
    }
    phrases: list[str] = list(_PRESIDIO_ALLOW_LIST)
    dom_dir = Path(__file__).resolve().parent.parent / "domains"
    for yaml_path in sorted(dom_dir.glob("*/slots.yaml")):
        try:
            data = yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
        except Exception:
            continue
        for w in data.get("filler_words", []):
            terms.update(re.findall(r"[a-z]+", str(w).lower()))
        for grp in (data.get("entities") or {}).values():
            for cname, spec in (grp.get("values") or {}).items():
                terms.update(re.findall(r"[a-z]+", str(cname).lower()))
                aliases = spec if isinstance(spec, list) else (spec or {}).get("aliases", [])
                for al in aliases:
                    s_al = str(al).strip()
                    if s_al:
                        phrases.append(s_al)
                        terms.update(re.findall(r"[a-z]+", s_al.lower()))
        for k, vals in (data.get("intents") or {}).items():
            terms.update(re.findall(r"[a-z]+", str(k).lower()))
            for v in vals or []:
                terms.update(re.findall(r"[a-z]+", str(v).lower()))
        for k, v in (data.get("synonyms") or {}).items():
            terms.update(re.findall(r"[a-z]+", f"{k} {v}".lower()))
        for uk, uv in ((data.get("units") or {}).get("aliases") or {}).items():
            units.update(re.findall(r"[a-z]+", str(uk).lower()))
            if isinstance(uv, dict) and uv.get("unit"):
                units.update(re.findall(r"[a-z]+", str(uv["unit"]).lower()))
    terms.update(units)
    phrases.extend(sorted(units | terms))
    return frozenset(units), frozenset(t for t in terms if len(t) >= 2), list(dict.fromkeys(phrases))


_DOMAIN_UNITS, _DOMAIN_TERMS, _DYNAMIC_ALLOW_LIST = _load_domain_allowlist()
_NUM_UNIT_OVERLAP_RE = re.compile(r"\b\d[\d,.]*(?:\s*(?:[a-zA-Z/%]+(?:/[a-zA-Z]+)?))?\b")
_PERSON_CUE_BEFORE_RE = re.compile(
    r"(?i)(?:my\s+name\s+is|customer\s+name|applicant\s+name|patient\s+name|full\s+name|"
    r"contact(?:\s+person)?|signed\s+by|transfer(?:\s+ticket)?\s+ownership\s+to|assign(?:ed)?\s+to|"
    r"account\s+holder|patient|subscriber|requester|applicant|recipient|beneficiary|employee|doctor|ask|"
    r"dr\.|mr\.|ms\.|mrs\.)\s*[:=-]?\s*$"
)
_NAME_PARTICLES: frozenset[str] = frozenset({"de", "van", "von", "la", "del", "da"})

_ENTITY_PRIORITY = {
    "CUSTOM_SECRET": 100,
    "EMAIL_ADDRESS": 95,
    "GOV_ID": 90,
    "CREDIT_CARD": 85,
    "PHONE_NUMBER": 80,
    "DATE_OF_BIRTH": 75,
    "LOCATION": 70,
    "PERSON": 60,
}


@dataclass(frozen=True)
class PrivacyPolicy:
    """Runtime policy governing PII detection, redaction, and blocking."""

    detector_enabled: bool = True
    detector_backend: str = "presidio"  # "presidio" | "regex"
    detector_budget_ms: float = 20.0
    presidio_score_threshold: float = 0.45
    presidio_person_score_threshold: float = 0.70
    entropy_enabled: bool = True
    entropy_threshold: float = 3.7
    entropy_min_length: int = 20
    block_before_provider: bool = False
    mask_before_provider: bool = False
    redact_logs: bool = True

    @classmethod
    def from_dict(cls, raw: dict[str, Any] | None) -> "PrivacyPolicy":
        """Build a PrivacyPolicy from a raw config dictionary with safe defaults."""
        if not isinstance(raw, dict):
            return cls()
        return cls(
            detector_enabled=bool(raw.get("detector_enabled", True)),
            detector_backend=str(raw.get("detector_backend", "presidio")),
            detector_budget_ms=max(1.0, float(raw.get("detector_budget_ms", 20.0))),
            presidio_score_threshold=float(raw.get("presidio_score_threshold", 0.45)),
            presidio_person_score_threshold=float(raw.get("presidio_person_score_threshold", 0.70)),
            entropy_enabled=bool(raw.get("entropy_enabled", True)),
            entropy_threshold=float(raw.get("entropy_threshold", 3.7)),
            entropy_min_length=max(8, int(raw.get("entropy_min_length", 20))),
            block_before_provider=bool(raw.get("block_before_provider", False)),
            mask_before_provider=bool(raw.get("mask_before_provider", False)),
            redact_logs=bool(raw.get("redact_logs", True)),
        )


@dataclass(frozen=True)
class PiiInspection:
    """Result of scanning a text string for PII and secrets."""

    text: str
    redacted_text: str
    has_pii: bool
    entities: list[str]
    backend: str
    timed_out: bool
    latency_ms: float


class PiiBlockedError(RuntimeError):
    """Raised when PrivacyPolicy.block_before_provider rejects a request containing PII."""

    def __init__(self, entities: list[str]) -> None:
        self.entities = sorted(set(entities))
        joined = ", ".join(self.entities) if self.entities else "PII"
        super().__init__(f"Request blocked by privacy policy (detected: {joined})")


@dataclass(frozen=True)
class _Span:
    start: int
    end: int
    entity: str


_PRESIDIO_LOCK = threading.Lock()
_PRESIDIO_ANALYZER: Any = None
_PRESIDIO_LOAD_FAILED = False
_NER_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="oriel-pii")


def _get_presidio_analyzer() -> Any:
    """Lazy-load and cache Microsoft Presidio's AnalyzerEngine once per process."""
    global _PRESIDIO_ANALYZER, _PRESIDIO_LOAD_FAILED
    if _PRESIDIO_ANALYZER is not None:
        return _PRESIDIO_ANALYZER
    if _PRESIDIO_LOAD_FAILED:
        return None
    with _PRESIDIO_LOCK:
        if _PRESIDIO_ANALYZER is not None:
            return _PRESIDIO_ANALYZER
        if _PRESIDIO_LOAD_FAILED:
            return None
        try:
            import importlib.util

            if importlib.util.find_spec("en_core_web_sm") is None:
                _PRESIDIO_LOAD_FAILED = True
                return None

            from presidio_analyzer import AnalyzerEngine
            from presidio_analyzer.nlp_engine import NlpEngineProvider

            nlp_provider = NlpEngineProvider(
                nlp_configuration={
                    "nlp_engine_name": "spacy",
                    "models": [{"lang_code": "en", "model_name": "en_core_web_sm"}],
                    "ner_model_configuration": {
                        "labels_to_ignore": [
                            "CARDINAL",
                            "DATE",
                            "EVENT",
                            "FAC",
                            "GPE",
                            "LANGUAGE",
                            "LAW",
                            "LOC",
                            "MONEY",
                            "NORP",
                            "ORDINAL",
                            "ORG",
                            "PERCENT",
                            "PRODUCT",
                            "QUANTITY",
                            "TIME",
                            "WORK_OF_ART",
                        ]
                    },
                }
            )
            nlp_engine = nlp_provider.create_engine()
            _PRESIDIO_ANALYZER = AnalyzerEngine(
                nlp_engine=nlp_engine,
                supported_languages=["en"],
            )
            return _PRESIDIO_ANALYZER
        except Exception:
            _PRESIDIO_LOAD_FAILED = True
            return None


def warm_presidio() -> bool:
    """Pre-warm Presidio/spaCy in live mode so requests stay within the 20 ms budget."""
    analyzer = _get_presidio_analyzer()
    if analyzer is None:
        return False
    try:
        analyzer.analyze(text="Warmup check", language="en", entities=["PERSON"])
        return True
    except Exception:
        return False


def shannon_entropy(value: str) -> float:
    """Compute base-2 Shannon entropy per character."""
    if not value:
        return 0.0
    counts: dict[str, int] = {}
    for ch in value:
        counts[ch] = counts.get(ch, 0) + 1
    n = float(len(value))
    return -sum((c / n) * math.log2(c / n) for c in counts.values())


def _is_benign_token(token: str, prefix_context: str) -> bool:
    """Filter out common high-entropy benign constructs (URLs, git SHAs, digests, UUIDs, code symbols)."""
    if token.startswith("[REDACTED_") and token.endswith("]"):
        return True
    if _URL_SCHEME_RE.match(token) or _UUID_RE.match(token) or _HASH_PREFIX_RE.match(token):
        return True
    if _PATH_QUERY_RE.match(token) and not re.search(r"[0-9].*[A-Z]|[A-Z].*[0-9]", token):
        return True
    if _HOST_LIKE_RE.match(token) and "=" not in token:
        return True
    if "/" in token and not any(ch in token for ch in "+=$@!%*") and not re.search(r"[0-9].*[A-Z]|[A-Z].*[0-9]", token):
        return True
    if _PURE_HEX_RE.match(token):
        # Treat pure hex strings without secret context as checksums/commit SHAs.
        lowered_ctx = prefix_context.lower()
        secret_cues = ("secret", "token", "key", "password", "passwd", "credential", "bearer", "auth")
        if not any(cue in lowered_ctx for cue in secret_cues):
            return True
    has_lower = any("a" <= c <= "z" for c in token)
    has_upper = any("A" <= c <= "Z" for c in token)
    has_digit = any("0" <= c <= "9" for c in token)
    has_sym = any(not c.isalnum() for c in token)
    classes = int(has_lower) + int(has_upper) + int(has_digit) + int(has_sym)
    # Require either digits alongside letters (mixed secret shape) or >= 3 char classes
    # with at least one digit/secret punctuation so plain CamelCase/snake_case code symbols pass.
    if not has_digit and not (has_sym and has_lower and has_upper and any(c in "+=/$@!*^~" for c in token)):
        return True
    return classes < 3


def _collect_entropy_spans(text: str, policy: PrivacyPolicy) -> list[_Span]:
    """Detect unprefixed high-entropy secret tokens."""
    if not policy.entropy_enabled:
        return []
    spans: list[_Span] = []
    for match in _TOKEN_SCAN_RE.finditer(text):
        raw = match.group(0)
        start, end = match.span()
        # Trim trailing/leading wrapper punctuation while preserving internal secret symbols
        stripped_left = raw.lstrip("\"'`([<{")
        left_trim = len(raw) - len(stripped_left)
        stripped = stripped_left.rstrip("\"'`)]}>.,;:!?")
        right_trim = len(stripped_left) - len(stripped)
        tok_start = start + left_trim
        tok_end = end - right_trim
        if tok_end - tok_start < policy.entropy_min_length:
            continue
        candidate = text[tok_start:tok_end]
        if "@" in candidate and _EMAIL_RE.search(candidate):
            continue
        ctx = text[max(0, tok_start - 40) : tok_start]
        if _is_benign_token(candidate, ctx):
            continue
        if shannon_entropy(candidate) >= policy.entropy_threshold:
            spans.append(_Span(tok_start, tok_end, "CUSTOM_SECRET"))
    return spans


def is_luhn_valid(number_str: str) -> bool:
    """Return True if digits pass the Luhn checksum and contain non-uniform digits."""
    digits = [int(ch) for ch in number_str if ch.isdigit()]
    if not (13 <= len(digits) <= 19) or len(set(digits)) <= 1:
        return False
    total = 0
    for idx, d in enumerate(reversed(digits)):
        if idx % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


def _collect_structured_spans(text: str, policy: PrivacyPolicy) -> list[_Span]:
    """Collect regex, structured-validator, contextual, and entropy PII spans."""
    spans: list[_Span] = []
    for m in _BEARER_RE.finditer(text):
        spans.append(_Span(m.start(), m.end(), "CUSTOM_SECRET"))
    for m in _ASSIGN_SECRET_RE.finditer(text):
        spans.append(_Span(m.start(), m.end(), "CUSTOM_SECRET"))
    for m in _PROVIDER_TOKEN_RE.finditer(text):
        spans.append(_Span(m.start(), m.end(), "CUSTOM_SECRET"))
    for m in _EMAIL_RE.finditer(text):
        spans.append(_Span(m.start(), m.end(), "EMAIL_ADDRESS"))
    for m in _SSN_RE.finditer(text):
        spans.append(_Span(m.start(), m.end(), "GOV_ID"))
    for m in _GOV_ID_CTX_RE.finditer(text):
        s, e = m.span(1)
        spans.append(_Span(s, e, "GOV_ID"))
    for m in _AADHAAR_CTX_RE.finditer(text):
        s, e = m.span(1)
        spans.append(_Span(s, e, "GOV_ID"))
    for m in _CARD_RE.finditer(text):
        if is_luhn_valid(m.group(0)):
            spans.append(_Span(m.start(), m.end(), "CREDIT_CARD"))
    for m in _PHONE_RE.finditer(text):
        spans.append(_Span(m.start(), m.end(), "PHONE_NUMBER"))
    for m in _DOB_RE.finditer(text):
        s, e = m.span(1)
        spans.append(_Span(s, e, "DATE_OF_BIRTH"))
    for m in _ADDRESS_RE.finditer(text):
        spans.append(_Span(m.start(), m.end(), "LOCATION"))
    for m in _PERSON_CTX_RE.finditer(text):
        s, e = m.span(1)
        spans.append(_Span(s, e, "PERSON"))
    spans.extend(_collect_entropy_spans(text, policy))
    return spans


def _run_presidio_sync(analyzer: Any, text: str, threshold: float, person_threshold: float = 0.70) -> list[_Span]:
    """Invoke Presidio AnalyzerEngine on original casing and filter domain/unit false positives."""
    results = analyzer.analyze(
        text=text,
        language="en",
        entities=list(_PRESIDIO_ENTITIES),
        allow_list=_DYNAMIC_ALLOW_LIST,
        score_threshold=threshold,
    )
    num_unit_spans = [(m.start(), m.end()) for m in _NUM_UNIT_OVERLAP_RE.finditer(text)]
    out: list[_Span] = []
    for res in results:
        mapped = _PRESIDIO_ENTITY_MAP.get(res.entity_type)
        if mapped is None:
            continue
        if mapped == "PERSON" and float(res.score) < person_threshold:
            continue
        snippet = text[res.start : res.end].strip()
        if not snippet or (snippet.startswith("[REDACTED_") and snippet.endswith("]")):
            continue
        if mapped in ("PERSON", "LOCATION"):
            if _PURE_HEX_RE.match(snippet) or _UUID_RE.match(snippet):
                continue
            if snippet.isupper() and len(snippet) <= 5:
                continue
            if any(c.isdigit() for c in snippet) or any(
                not (res.end <= ns or res.start >= ne) for ns, ne in num_unit_spans
            ):
                continue
            if " " not in snippet and (
                "_" in snippet or "." in snippet or "/" in snippet or re.search(r"[a-z][A-Z]", snippet)
            ):
                continue
        if mapped == "PERSON":
            toks = re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?", snippet)
            if not toks:
                continue
            has_cue = bool(_PERSON_CUE_BEFORE_RE.search(text[: res.start]))
            toks_low = [t.lower() for t in toks]
            if not has_cue and any(t in _DOMAIN_UNITS for t in toks_low):
                continue
            if has_cue and all(t in _DOMAIN_UNITS for t in toks_low):
                continue
            if len(toks) == 1:
                if not has_cue and (not toks[0][0].isupper() or toks[0].isupper() or toks_low[0] in _DOMAIN_TERMS):
                    continue
            elif not has_cue:
                if any(t.isupper() and len(t) <= 5 for t in toks):
                    continue
                if any(not t[0].isupper() and t.lower() not in _NAME_PARTICLES for t in toks):
                    continue
                if all(t in _DOMAIN_TERMS for t in toks_low):
                    continue
        out.append(_Span(int(res.start), int(res.end), mapped))
    return out


def _resolve_spans(spans: list[_Span]) -> list[_Span]:
    """Sort and merge overlapping spans keeping the highest-priority/longest match."""
    if not spans:
        return []
    ordered = sorted(
        spans,
        key=lambda sp: (-_ENTITY_PRIORITY.get(sp.entity, 0), -(sp.end - sp.start), sp.start),
    )
    accepted: list[_Span] = []
    for cand in ordered:
        if any(not (cand.end <= ex.start or cand.start >= ex.end) for ex in accepted):
            continue
        accepted.append(cand)
    return sorted(accepted, key=lambda sp: sp.start)


def _apply_redactions(text: str, spans: list[_Span]) -> str:
    """Replace resolved non-overlapping spans with typed [REDACTED_*] markers."""
    if not spans:
        return text
    parts: list[str] = []
    cursor = 0
    for sp in spans:
        if sp.start > cursor:
            parts.append(text[cursor : sp.start])
        parts.append(_REDACTION_TAGS.get(sp.entity, "[REDACTED_PII]"))
        cursor = sp.end
    if cursor < len(text):
        parts.append(text[cursor:])
    return "".join(parts)


def inspect_pii(text: str | None, policy: PrivacyPolicy | None = None) -> PiiInspection:
    """Inspect text for PII/secrets with optional budgeted Presidio NER and return redaction details."""
    t0 = time.perf_counter()
    raw = text or ""
    if not raw:
        return PiiInspection(
            text="",
            redacted_text="",
            has_pii=False,
            entities=[],
            backend="regex",
            timed_out=False,
            latency_ms=0.0,
        )

    eff = policy or PrivacyPolicy(detector_enabled=False)
    spans = _collect_structured_spans(raw, eff)
    backend = "regex"
    timed_out = False

    if eff.detector_enabled and eff.detector_backend == "presidio":
        analyzer = _get_presidio_analyzer()
        if analyzer is None:
            backend = "regex_unavailable_fallback"
        else:
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            remaining_s = max(0.001, (eff.detector_budget_ms - elapsed_ms) / 1000.0)
            fut = _NER_EXECUTOR.submit(
                _run_presidio_sync,
                analyzer,
                raw,
                eff.presidio_score_threshold,
                eff.presidio_person_score_threshold,
            )
            try:
                ner_spans = fut.result(timeout=remaining_s)
                spans.extend(ner_spans)
                backend = "presidio"
            except FuturesTimeoutError:
                timed_out = True
                backend = "regex_timeout_fallback"

    resolved = _resolve_spans(spans)
    redacted = _apply_redactions(raw, resolved)
    entities = sorted({sp.entity for sp in resolved})
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 3)
    return PiiInspection(
        text=raw,
        redacted_text=redacted,
        has_pii=bool(resolved),
        entities=entities,
        backend=backend,
        timed_out=timed_out,
        latency_ms=latency_ms,
    )


def redact_pii(text: str, policy: PrivacyPolicy | None = None) -> tuple[str, bool]:
    """Redact detected PII and secrets using regex/structured/entropy (and optional Presidio policy)."""
    if not text:
        return text, False
    res = inspect_pii(text, policy=policy or PrivacyPolicy(detector_enabled=False))
    return res.redacted_text, res.has_pii


def redact_text(text: str, policy: PrivacyPolicy | None = None) -> str:
    """Convenience wrapper returning only the redacted string."""
    return redact_pii(text, policy=policy)[0]


def contains_pii(text: str | None, policy: PrivacyPolicy | None = None) -> bool:
    """Return True if text contains any detectable PII, government ID, address, or secret."""
    if not text:
        return False
    return inspect_pii(text, policy=policy or PrivacyPolicy(detector_enabled=False)).has_pii


def inspect_messages(
    messages: list[dict[str, Any]],
    policy: PrivacyPolicy | None = None,
) -> tuple[bool, list[str], bool]:
    """Inspect all text parts and tool payloads in a message list."""
    found_entities: set[str] = set()
    any_timeout = False
    eff = policy or PrivacyPolicy(detector_enabled=False)

    def _scan(value: str | None) -> None:
        nonlocal any_timeout
        if not value:
            return
        ins = inspect_pii(value, policy=eff)
        if ins.timed_out:
            any_timeout = True
        if ins.has_pii:
            found_entities.update(ins.entities)

    for m in messages:
        content = m.get("content")
        if isinstance(content, str):
            _scan(content)
        elif isinstance(content, list):
            for part in content:
                if isinstance(part, dict):
                    _scan(str(part.get("text") or ""))
        if m.get("tool_calls"):
            _scan(str(m["tool_calls"]))
    return bool(found_entities), sorted(found_entities), any_timeout


def redact_messages(
    messages: list[dict[str, Any]],
    policy: PrivacyPolicy | None = None,
) -> tuple[list[dict[str, Any]], bool, list[str], bool]:
    """Return deep-copied messages with detected PII/secrets replaced by placeholders."""
    eff = policy or PrivacyPolicy(detector_enabled=False)
    changed = False
    found_entities: set[str] = set()
    any_timeout = False
    out: list[dict[str, Any]] = []

    def _mask(value: str) -> str:
        nonlocal changed, any_timeout
        ins = inspect_pii(value, policy=eff)
        if ins.timed_out:
            any_timeout = True
        if ins.has_pii:
            changed = True
            found_entities.update(ins.entities)
        return ins.redacted_text

    for m in messages:
        copied = dict(m)
        content = copied.get("content")
        if isinstance(content, str):
            copied["content"] = _mask(content)
        elif isinstance(content, list):
            new_parts = []
            for part in content:
                if isinstance(part, dict):
                    p2 = dict(part)
                    if "text" in p2 and isinstance(p2["text"], str):
                        p2["text"] = _mask(p2["text"])
                    new_parts.append(p2)
                else:
                    new_parts.append(part)
            copied["content"] = new_parts
        if copied.get("tool_calls") is not None:
            masked_tools = _mask(str(copied["tool_calls"]))
            if isinstance(copied["tool_calls"], str):
                copied["tool_calls"] = masked_tools
        out.append(copied)

    return out, changed, sorted(found_entities), any_timeout


def messages_contain_pii(messages: list[dict[str, Any]], policy: PrivacyPolicy | None = None) -> bool:
    """Return True if any message content or serialized tool payload contains PII/secrets."""
    has_pii, _, _ = inspect_messages(messages, policy=policy)
    return has_pii
