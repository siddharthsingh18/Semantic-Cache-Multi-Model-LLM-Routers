"""Simulated LLM providers.

This environment has no LLM API access, so each model is SIMULATED with an explicit,
editable profile in config.json: price per million tokens, latency, and how often it
answers easy vs hard questions correctly. Outcomes are deterministic per (model, phrasing),
so every run is reproducible. Swap `SimulatedModel` for a real API client to go live:
the gateway only needs .complete(question) -> dict(answer, input_tokens, output_tokens, latency_ms).
"""

from __future__ import annotations

import hashlib
import math
from collections.abc import Callable
from typing import Any

from .text import approx_tokens, normalise


def _u(*parts: object) -> float:
    """Deterministic uniform(0,1) from a string key."""
    h = hashlib.sha256("|".join(map(str, parts)).encode()).hexdigest()
    return int(h[:12], 16) / 16**12


class SimulatedModel:
    def __init__(
        self,
        name: str,
        cfg: dict[str, Any],
        global_cfg: dict[str, Any],
        kb_lookup: Callable[[str], dict[str, Any] | None],
    ) -> None:
        self.name, self.cfg, self.g, self.kb = name, cfg, global_cfg, kb_lookup

    def complete(self, text: str) -> dict[str, Any]:
        item = self.kb(text)  # the ground truth for this question (for simulation only)
        diff = item["difficulty"] if item else "hard"
        # outcome fixed per (model, phrasing): LLMs are sensitive to wording,
        # but greetings/case/punctuation are normalised away
        correct = item is not None and _u(self.name, item["id"], normalise(text)) < self.cfg["p_correct"][diff]
        answer = item["gold"] if correct else (item["wrong"] if item else "I'm not sure.")
        out_tok = self.g["output_tokens"][diff]
        in_tok = self.g["prompt_overhead_tokens"] + approx_tokens(text)
        jitter = math.exp(0.25 * (_u("lat", self.name, text) - 0.5) * 2)  # +-25% log-uniform jitter
        latency = (self.cfg["base_latency_ms"] + self.cfg["ms_per_output_token"] * out_tok) * jitter
        return dict(answer=answer, correct=correct, input_tokens=in_tok, output_tokens=out_tok, latency_ms=latency)

    def cost(self, in_tok: int, out_tok: int) -> float:
        return in_tok / 1e6 * self.cfg["usd_per_m_input"] + out_tok / 1e6 * self.cfg["usd_per_m_output"]
