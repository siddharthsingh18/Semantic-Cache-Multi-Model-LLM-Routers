"""Non-gold answer verifiers for optional borderline cascade escalation.

Verifiers inspect only the user prompt and the candidate model completion (never
ground-truth/gold answers) and report both confidence and their own cost/latency.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from typing import Any, Protocol, runtime_checkable

from gateway.providers import Completion, Provider, token_cost
from gateway.resilience import classify_completion

_UNCERTAINTY_PHRASES = (
    "i'm not sure",
    "i am not sure",
    "not sure",
    "i don't know",
    "i do not know",
    "cannot verify",
    "uncertain",
    "might be wrong",
    "unable to determine",
)


@dataclass(frozen=True)
class VerificationResult:
    confident: bool
    reason: str
    cost_usd: float = 0.0
    latency_ms: float = 0.0
    input_tokens: int = 0
    output_tokens: int = 0
    verifier_model: str | None = None


@runtime_checkable
class AnswerVerifier(Protocol):
    async def verify(
        self,
        messages: list[dict[str, Any]],
        completion: Completion,
        tier: str,
    ) -> VerificationResult: ...


class HeuristicVerifier:
    """Zero-token structural & uncertainty verifier (no access to gold answers)."""

    def __init__(self, fixed_latency_ms: float = 0.0, cost_per_check_usd: float = 0.0) -> None:
        self.fixed_latency_ms = float(fixed_latency_ms)
        self.cost_per_check_usd = float(cost_per_check_usd)

    @staticmethod
    def _prompt_text(messages: list[dict[str, Any]]) -> str:
        for m in reversed(messages):
            if m.get("role") == "user" and m.get("content") is not None:
                return str(m["content"])
        return str(messages[-1].get("content") or "") if messages else ""

    def verify_sync(
        self,
        messages: list[dict[str, Any]],
        completion: Completion,
        tier: str,
    ) -> VerificationResult:
        t0 = time.perf_counter()
        issue = classify_completion(completion)
        if issue is not None:
            lat = self.fixed_latency_ms or (time.perf_counter() - t0) * 1000
            return VerificationResult(
                confident=False, reason=f"issue:{issue}", cost_usd=self.cost_per_check_usd, latency_ms=lat
            )

        low = completion.text.lower()
        for phrase in _UNCERTAINTY_PHRASES:
            if phrase in low:
                lat = self.fixed_latency_ms or (time.perf_counter() - t0) * 1000
                return VerificationResult(
                    confident=False, reason="uncertainty_phrase", cost_usd=self.cost_per_check_usd, latency_ms=lat
                )

        prompt = self._prompt_text(messages).lower()
        if "####" in prompt and not re.search(r"(?:####|\\boxed\{|\d+)", completion.text):
            lat = self.fixed_latency_ms or (time.perf_counter() - t0) * 1000
            return VerificationResult(
                confident=False, reason="missing_numeric_answer", cost_usd=self.cost_per_check_usd, latency_ms=lat
            )
        if "answer: x" in prompt and not re.search(r"(?i)(?:answer\s*(?:is|:)\s*[A-D]|\b[A-D]\b)", completion.text):
            lat = self.fixed_latency_ms or (time.perf_counter() - t0) * 1000
            return VerificationResult(
                confident=False, reason="missing_choice_letter", cost_usd=self.cost_per_check_usd, latency_ms=lat
            )

        lat = self.fixed_latency_ms or (time.perf_counter() - t0) * 1000
        return VerificationResult(confident=True, reason="pass", cost_usd=self.cost_per_check_usd, latency_ms=lat)

    async def verify(
        self,
        messages: list[dict[str, Any]],
        completion: Completion,
        tier: str,
    ) -> VerificationResult:
        return self.verify_sync(messages, completion, tier)


class ProviderVerifier:
    """LLM-backed verifier judging completion quality without gold answers, billing tokens & latency."""

    def __init__(
        self,
        provider: Provider,
        model_cfg: dict[str, Any] | None = None,
        max_tokens: int = 16,
    ) -> None:
        self.provider = provider
        self.model_cfg = model_cfg or {"usd_per_m_input": 0.5, "usd_per_m_output": 1.5}
        self.max_tokens = max_tokens
        self._heuristic = HeuristicVerifier()

    async def verify(
        self,
        messages: list[dict[str, Any]],
        completion: Completion,
        tier: str,
    ) -> VerificationResult:
        # Fast heuristic pre-check catches structural failures immediately
        pre = await self._heuristic.verify(messages, completion, tier)
        if not pre.confident:
            return pre

        question = self._heuristic._prompt_text(messages)
        judge_messages = [
            {
                "role": "user",
                "content": (
                    "Verify whether the following answer directly, completely, and confidently answers the question "
                    "without guessing or truncating. Reply ONLY 'PASS' or 'UNCERTAIN'.\n\n"
                    f"Question: {question}\n\n"
                    f"Candidate answer: {completion.text}"
                ),
            }
        ]
        comp = await self.provider.complete(judge_messages, params={"temperature": 0, "max_tokens": self.max_tokens})
        cost = token_cost(self.model_cfg, comp.input_tokens, comp.output_tokens)
        up = comp.text.strip().upper()
        confident = ("PASS" in up) and ("UNCERTAIN" not in up) and ("FAIL" not in up)
        return VerificationResult(
            confident=confident,
            reason="pass" if confident else "verifier_uncertain",
            cost_usd=cost,
            latency_ms=comp.latency_ms,
            input_tokens=comp.input_tokens,
            output_tokens=comp.output_tokens,
            verifier_model=comp.model or "verifier",
        )
