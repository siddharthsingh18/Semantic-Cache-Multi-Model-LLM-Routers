"""Lightweight PII and secret detection and log redaction utilities.

Detects emails, formatted/international phone numbers, common API keys and tokens
(including Bearer tokens and JWTs), and Luhn-validated payment card numbers.
Uses compiled regexes and pure stdlib so offline/simulated mode stays fast with
zero external dependencies.
"""

from __future__ import annotations

import re
from typing import Any

# Order matters when redacting: check structured secrets/tokens and emails first,
# then Luhn-validated cards (13-19 digits), then phone numbers.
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
_BEARER_RE = re.compile(r"\b(Bearer)\s+[A-Za-z0-9._~+/-]{16,}=*", re.IGNORECASE)
_ASSIGN_SECRET_RE = re.compile(
    r"(?i)\b(api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token)\s*([:=])\s*['\"]?[A-Za-z0-9_./-]{16,}['\"]?"
)
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_CARD_RE = re.compile(r"(?<![\w.])\d(?:[ -]?\d){12,18}(?!\d)")
_PHONE_RE = re.compile(
    r"(?:"
    r"(?<!\w)(?:\+\d{1,3}[-.\s]?)?(?:\(\d{3}\)[-.\s]?|\d{3}[-.\s])\d{3}[-.\s]\d{4}(?!\d)"
    r"|(?<!\w)\+[1-9](?:[\s.-]*\(?\d\)?){6,14}(?!\d)"
    r")"
)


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


def redact_pii(text: str) -> tuple[str, bool]:
    """Redact detected emails, phones, secrets/tokens, and Luhn-valid card numbers."""
    if not text:
        return text, False

    changed = False
    out = text

    def _sub(pattern: re.Pattern[str], repl: Any, s: str) -> str:
        nonlocal changed
        res, n = pattern.subn(repl, s)
        if n > 0:
            changed = True
        return res

    out = _sub(_BEARER_RE, lambda m: f"{m.group(1)} [REDACTED_SECRET]", out)
    out = _sub(_ASSIGN_SECRET_RE, lambda m: f"{m.group(1)}{m.group(2)}[REDACTED_SECRET]", out)
    out = _sub(_PROVIDER_TOKEN_RE, "[REDACTED_SECRET]", out)
    out = _sub(_EMAIL_RE, "[REDACTED_EMAIL]", out)

    def _card_repl(m: re.Match[str]) -> str:
        nonlocal changed
        if is_luhn_valid(m.group(0)):
            changed = True
            return "[REDACTED_CARD]"
        return m.group(0)

    out = _CARD_RE.sub(_card_repl, out)
    out = _sub(_PHONE_RE, "[REDACTED_PHONE]", out)
    return out, changed


def redact_text(text: str) -> str:
    """Convenience wrapper returning only the redacted string."""
    return redact_pii(text)[0]


def contains_pii(text: str | None) -> bool:
    """Return True if text contains any detectable PII, card number, or secret/token."""
    if not text:
        return False
    if (
        _PROVIDER_TOKEN_RE.search(text)
        or _BEARER_RE.search(text)
        or _ASSIGN_SECRET_RE.search(text)
        or _EMAIL_RE.search(text)
        or _PHONE_RE.search(text)
    ):
        return True
    return any(is_luhn_valid(m.group(0)) for m in _CARD_RE.finditer(text))


def messages_contain_pii(messages: list[dict[str, Any]]) -> bool:
    """Return True if any message content or serialized tool payload contains PII/secrets."""
    for m in messages:
        content = m.get("content")
        if isinstance(content, str) and contains_pii(content):
            return True
        if isinstance(content, list):
            for part in content:
                if isinstance(part, dict) and contains_pii(str(part.get("text") or "")):
                    return True
        if m.get("tool_calls") and contains_pii(str(m["tool_calls"])):
            return True
    return False
