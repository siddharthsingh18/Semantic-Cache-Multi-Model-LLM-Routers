"""LLM provider protocol, completion result, and simulated offline provider."""

from __future__ import annotations

import hashlib
import math
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol, runtime_checkable

from .text import approx_tokens, normalise


@dataclass(frozen=True)
class Completion:
    text: str
    input_tokens: int
    output_tokens: int
    latency_ms: float
    finish_reason: str = "stop"
    model: str = ""


@runtime_checkable
class Provider(Protocol):
    async def complete(
        self,
        messages: list[dict[str, str]],
        params: dict[str, Any] | None = None,
    ) -> Completion: ...


def token_cost(model_cfg: dict[str, Any], in_tok: int, out_tok: int) -> float:
    return in_tok / 1e6 * model_cfg["usd_per_m_input"] + out_tok / 1e6 * model_cfg["usd_per_m_output"]


def _u(*parts: object) -> float:
    """Deterministic uniform(0,1) from a string key."""
    h = hashlib.sha256("|".join(map(str, parts)).encode()).hexdigest()
    return int(h[:12], 16) / 16**12


class SimulatedModel:
    """Offline deterministic provider backed by config.json profiles and KB ground truth."""

    def __init__(
        self,
        name: str,
        cfg: dict[str, Any],
        global_cfg: dict[str, Any],
        kb_lookup: Callable[[str], dict[str, Any] | None],
    ) -> None:
        self.name, self.cfg, self.g, self.kb = name, cfg, global_cfg, kb_lookup

    async def complete(
        self,
        messages: list[dict[str, str]],
        params: dict[str, Any] | None = None,
    ) -> Completion:
        text = next((m["content"] for m in reversed(messages) if m.get("role") == "user"), messages[-1]["content"])
        item = self.kb(text)  # ground truth for simulation output selection
        diff = item["difficulty"] if item else "hard"
        # outcome fixed per (model, phrasing): LLMs are sensitive to wording,
        # but greetings/case/punctuation are normalised away
        correct = item is not None and _u(self.name, item["id"], normalise(text)) < self.cfg["p_correct"][diff]
        answer = item["gold"] if correct else (item["wrong"] if item else "I'm not sure.")
        out_tok = self.g["output_tokens"][diff]
        in_tok = self.g["prompt_overhead_tokens"] + approx_tokens(text)
        jitter = math.exp(0.25 * (_u("lat", self.name, text) - 0.5) * 2)  # +-25% log-uniform jitter
        latency = (self.cfg["base_latency_ms"] + self.cfg["ms_per_output_token"] * out_tok) * jitter
        return Completion(
            text=answer,
            input_tokens=in_tok,
            output_tokens=out_tok,
            latency_ms=latency,
            finish_reason="stop",
            model=self.name,
        )

    def cost(self, in_tok: int, out_tok: int) -> float:
        return token_cost(self.cfg, in_tok, out_tok)
