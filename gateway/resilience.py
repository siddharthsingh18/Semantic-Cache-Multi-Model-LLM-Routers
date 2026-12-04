"""Fault-tolerance primitives: circuit breaker, retry/backoff, and completion quality checks."""

from __future__ import annotations

import asyncio
import random
import re
import threading
import time
from collections.abc import Callable
from email.utils import parsedate_to_datetime
from enum import Enum
from typing import Any

import httpx

from .providers import Completion


class CircuitState(str, Enum):
    CLOSED = "closed"
    OPEN = "open"
    HALF_OPEN = "half-open"


class CircuitOpenError(RuntimeError):
    """Raised when a provider circuit breaker is open."""


class DeadlineExceededError(TimeoutError):
    """Raised when the overall request deadline expires."""


class CircuitBreaker:
    """Per-provider circuit breaker supporting closed, open, and half-open states."""

    def __init__(
        self,
        failure_threshold: int = 3,
        recovery_timeout_s: float = 30.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.failure_threshold = max(1, failure_threshold)
        self.recovery_timeout_s = max(0.0, recovery_timeout_s)
        self._clock = clock
        self._lock = threading.Lock()
        self._state = CircuitState.CLOSED
        self._failure_count = 0
        self._opened_at = 0.0
        self._half_open_in_flight = False

    @property
    def state(self) -> CircuitState:
        with self._lock:
            if self._state is CircuitState.OPEN and (self._clock() - self._opened_at) >= self.recovery_timeout_s:
                return CircuitState.HALF_OPEN
            return self._state

    def allow_request(self) -> bool:
        with self._lock:
            if self._state is CircuitState.CLOSED:
                return True
            if self._state is CircuitState.OPEN:
                if (self._clock() - self._opened_at) >= self.recovery_timeout_s:
                    self._state = CircuitState.HALF_OPEN
                    self._half_open_in_flight = True
                    return True
                return False
            # HALF_OPEN: allow only one probe at a time
            if not self._half_open_in_flight:
                self._half_open_in_flight = True
                return True
            return False

    def record_success(self) -> None:
        with self._lock:
            self._state = CircuitState.CLOSED
            self._failure_count = 0
            self._half_open_in_flight = False

    def record_failure(self) -> None:
        with self._lock:
            if self._state is CircuitState.HALF_OPEN:
                self._state = CircuitState.OPEN
                self._opened_at = self._clock()
                self._half_open_in_flight = False
                return
            self._failure_count += 1
            if self._failure_count >= self.failure_threshold:
                self._state = CircuitState.OPEN
                self._opened_at = self._clock()


def status_code_from_error(exc: BaseException) -> int | None:
    code = getattr(exc, "status_code", None)
    if isinstance(code, int):
        return code
    resp = getattr(exc, "response", None)
    if resp is not None and isinstance(getattr(resp, "status_code", None), int):
        return int(resp.status_code)
    return None


def is_timeout_error(exc: BaseException) -> bool:
    return isinstance(exc, (TimeoutError, asyncio.TimeoutError, httpx.TimeoutException))


def is_retryable_error(exc: BaseException) -> bool:
    if isinstance(exc, (CircuitOpenError, DeadlineExceededError)):
        return False
    if is_timeout_error(exc):
        return True
    code = status_code_from_error(exc)
    if code is not None:
        return code == 429 or 500 <= code < 600
    return False


def parse_retry_after(exc: BaseException) -> float | None:
    direct = getattr(exc, "retry_after", None)
    if isinstance(direct, (int, float)):
        return max(0.0, float(direct))
    headers: Any = getattr(exc, "headers", None)
    if headers is None:
        resp = getattr(exc, "response", None)
        headers = getattr(resp, "headers", None) if resp is not None else None
    if not headers:
        return None
    raw = headers.get("Retry-After") or headers.get("retry-after")
    if not raw:
        return None
    try:
        return max(0.0, float(str(raw).strip()))
    except ValueError:
        try:
            dt = parsedate_to_datetime(str(raw).strip())
            return max(0.0, dt.timestamp() - time.time())
        except Exception:
            return None


def compute_backoff(attempt: int, base_s: float, max_s: float, rng: random.Random) -> float:
    cap = min(max_s, base_s * (2**attempt))
    return cap * 0.5 + rng.uniform(0.0, cap * 0.5)


_REFUSAL_RE = re.compile(
    r"\b(?:"
    r"i(?:'m| am) sorry,?\s+i (?:can't|cannot)|"
    r"i (?:cannot|can't) (?:assist|help|answer|fulfill|provide|comply|complete)|"
    r"i(?:'m| am) (?:not able|unable) to|"
    r"i must decline|"
    r"as an ai\b"
    r")",
    re.IGNORECASE,
)


def is_refusal(text: str) -> bool:
    return bool(_REFUSAL_RE.search(text))


def classify_completion(completion: Completion) -> str | None:
    """Return None when healthy, or 'empty' / 'truncated' / 'refusal' when quality requires escalation."""
    if not completion.text or not completion.text.strip():
        return "empty"
    if completion.finish_reason in ("length", "max_tokens"):
        return "truncated"
    if is_refusal(completion.text):
        return "refusal"
    return None
