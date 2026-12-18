"""LLM provider protocol, completion result, simulated model, and live httpx providers."""

from __future__ import annotations

import hashlib
import json
import math
import os
import time
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from typing import Any, Protocol, runtime_checkable

import httpx

from .text import approx_tokens, normalise


@dataclass(frozen=True)
class Completion:
    text: str
    input_tokens: int
    output_tokens: int
    latency_ms: float
    finish_reason: str = "stop"
    model: str = ""
    tokens_estimated: bool = False
    mean_logprob: float | None = None


@dataclass(frozen=True)
class StreamEvent:
    delta: str = ""
    completion: Completion | None = None


@runtime_checkable
class Provider(Protocol):
    async def complete(
        self,
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None = None,
    ) -> Completion: ...


def token_cost(model_cfg: dict[str, Any], in_tok: int, out_tok: int) -> float:
    return in_tok / 1e6 * model_cfg["usd_per_m_input"] + out_tok / 1e6 * model_cfg["usd_per_m_output"]


def _estimate_messages_tokens(messages: list[dict[str, Any]]) -> int:
    joined = " ".join(str(m.get("content") or "") for m in messages)
    return approx_tokens(joined)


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
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None = None,
    ) -> Completion:
        text = next(
            (str(m["content"]) for m in reversed(messages) if m.get("role") == "user"),
            str(messages[-1]["content"]),
        )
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
            tokens_estimated=False,
        )

    async def stream(
        self,
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None = None,
    ) -> AsyncIterator[StreamEvent]:
        comp = await self.complete(messages, params)
        yield StreamEvent(delta=comp.text)
        yield StreamEvent(completion=comp)

    def cost(self, in_tok: int, out_tok: int) -> float:
        return token_cost(self.cfg, in_tok, out_tok)


class OllamaProvider:
    """Live local Ollama provider using POST /api/chat via httpx.AsyncClient."""

    def __init__(
        self,
        model: str,
        base_url: str = "http://localhost:11434",
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 60.0,
    ) -> None:
        self.model = model
        self.base_url = base_url.rstrip("/")
        self.transport = transport
        self.timeout = timeout

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(base_url=self.base_url, transport=self.transport, timeout=self.timeout)

    def _payload(self, messages: list[dict[str, Any]], params: dict[str, Any] | None, stream: bool) -> dict[str, Any]:
        payload: dict[str, Any] = {"model": self.model, "messages": messages, "stream": stream}
        options: dict[str, Any] = {}
        if params:
            if params.get("temperature") is not None:
                options["temperature"] = params["temperature"]
            if params.get("max_tokens") is not None:
                options["num_predict"] = params["max_tokens"]
        if options:
            payload["options"] = options
        if params and params.get("logprobs"):
            payload["logprobs"] = True
        return payload

    async def complete(
        self,
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None = None,
    ) -> Completion:
        t0 = time.perf_counter()
        async with self._client() as client:
            resp = await client.post("/api/chat", json=self._payload(messages, params, stream=False))
            resp.raise_for_status()
            data = resp.json()
        text = str((data.get("message") or {}).get("content") or "")
        in_tok = data.get("prompt_eval_count")
        out_tok = data.get("eval_count")
        estimated = in_tok is None or out_tok is None
        raw_lps = data.get("logprobs")
        mean_lp: float | None = None
        if isinstance(raw_lps, list) and raw_lps:
            vals = [float(item["logprob"]) for item in raw_lps if isinstance(item, dict) and "logprob" in item]
            if vals:
                mean_lp = float(sum(vals) / len(vals))
        return Completion(
            text=text,
            input_tokens=int(in_tok) if in_tok is not None else _estimate_messages_tokens(messages),
            output_tokens=int(out_tok) if out_tok is not None else approx_tokens(text),
            latency_ms=(time.perf_counter() - t0) * 1000,
            finish_reason=str(data.get("done_reason") or "stop"),
            model=str(data.get("model") or self.model),
            tokens_estimated=estimated,
            mean_logprob=mean_lp,
        )

    async def stream(
        self,
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None = None,
    ) -> AsyncIterator[StreamEvent]:
        t0 = time.perf_counter()
        parts: list[str] = []
        done_seen = False
        in_tok: int | None = None
        out_tok: int | None = None
        finish_reason = "stop"
        model_name = self.model

        async with self._client() as client:
            async with client.stream("POST", "/api/chat", json=self._payload(messages, params, stream=True)) as resp:
                resp.raise_for_status()
                async for line in resp.aiter_lines():
                    if not line.strip():
                        continue
                    chunk = json.loads(line)
                    delta = (chunk.get("message") or {}).get("content") or ""
                    if delta:
                        parts.append(delta)
                        yield StreamEvent(delta=delta)
                    if chunk.get("done") is True:
                        done_seen = True
                        if chunk.get("prompt_eval_count") is not None:
                            in_tok = int(chunk["prompt_eval_count"])
                        if chunk.get("eval_count") is not None:
                            out_tok = int(chunk["eval_count"])
                        finish_reason = str(chunk.get("done_reason") or "stop")
                        model_name = str(chunk.get("model") or self.model)

        if not done_seen:
            raise RuntimeError("Incomplete Ollama stream: missing final done=true chunk")
        full_text = "".join(parts)
        estimated = in_tok is None or out_tok is None
        yield StreamEvent(
            completion=Completion(
                text=full_text,
                input_tokens=in_tok if in_tok is not None else _estimate_messages_tokens(messages),
                output_tokens=out_tok if out_tok is not None else approx_tokens(full_text),
                latency_ms=(time.perf_counter() - t0) * 1000,
                finish_reason=finish_reason,
                model=model_name,
                tokens_estimated=estimated,
            )
        )


class OpenAICompatibleProvider:
    """Hosted OpenAI-compatible provider using POST /chat/completions via httpx.AsyncClient."""

    def __init__(
        self,
        model: str,
        base_url: str = "https://api.openai.com/v1",
        api_key: str | None = None,
        api_key_env: str = "OPENAI_API_KEY",
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 60.0,
    ) -> None:
        self.model = model
        self.base_url = base_url.rstrip("/")
        self._api_key = api_key
        self.api_key_env = api_key_env
        self.transport = transport
        self.timeout = timeout

    def _headers(self) -> dict[str, str]:
        key = self._api_key if self._api_key is not None else os.environ.get(self.api_key_env, "")
        if not key:
            raise RuntimeError(f"Missing API key in environment variable {self.api_key_env}")
        return {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(base_url=self.base_url, transport=self.transport, timeout=self.timeout)

    def _payload(self, messages: list[dict[str, Any]], params: dict[str, Any] | None, stream: bool) -> dict[str, Any]:
        payload: dict[str, Any] = {"model": self.model, "messages": messages, "stream": stream}
        if stream:
            payload["stream_options"] = {"include_usage": True}
        if params:
            if params.get("temperature") is not None:
                payload["temperature"] = params["temperature"]
            if params.get("max_tokens") is not None:
                payload["max_tokens"] = params["max_tokens"]
        return payload

    async def complete(
        self,
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None = None,
    ) -> Completion:
        t0 = time.perf_counter()
        headers = self._headers()
        async with self._client() as client:
            resp = await client.post(
                "/chat/completions",
                json=self._payload(messages, params, stream=False),
                headers=headers,
            )
            resp.raise_for_status()
            data = resp.json()
        choice = (data.get("choices") or [{}])[0]
        text = str((choice.get("message") or {}).get("content") or "")
        finish_reason = str(choice.get("finish_reason") or "stop")
        usage = data.get("usage") or {}
        in_tok = usage.get("prompt_tokens")
        out_tok = usage.get("completion_tokens")
        estimated = in_tok is None or out_tok is None
        return Completion(
            text=text,
            input_tokens=int(in_tok) if in_tok is not None else _estimate_messages_tokens(messages),
            output_tokens=int(out_tok) if out_tok is not None else approx_tokens(text),
            latency_ms=(time.perf_counter() - t0) * 1000,
            finish_reason=finish_reason,
            model=str(data.get("model") or self.model),
            tokens_estimated=estimated,
        )

    async def stream(
        self,
        messages: list[dict[str, Any]],
        params: dict[str, Any] | None = None,
    ) -> AsyncIterator[StreamEvent]:
        t0 = time.perf_counter()
        headers = self._headers()
        parts: list[str] = []
        done_seen = False
        in_tok: int | None = None
        out_tok: int | None = None
        finish_reason = "stop"
        model_name = self.model

        async with self._client() as client:
            async with client.stream(
                "POST",
                "/chat/completions",
                json=self._payload(messages, params, stream=True),
                headers=headers,
            ) as resp:
                resp.raise_for_status()
                async for line in resp.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if raw == "[DONE]":
                        done_seen = True
                        break
                    chunk = json.loads(raw)
                    if chunk.get("model"):
                        model_name = str(chunk["model"])
                    usage = chunk.get("usage")
                    if usage:
                        if usage.get("prompt_tokens") is not None:
                            in_tok = int(usage["prompt_tokens"])
                        if usage.get("completion_tokens") is not None:
                            out_tok = int(usage["completion_tokens"])
                    choices = chunk.get("choices") or []
                    if choices:
                        c0 = choices[0]
                        delta = (c0.get("delta") or {}).get("content") or ""
                        if delta:
                            parts.append(delta)
                            yield StreamEvent(delta=delta)
                        if c0.get("finish_reason"):
                            finish_reason = str(c0["finish_reason"])

        if not done_seen:
            raise RuntimeError("Incomplete OpenAI-compatible SSE stream: missing [DONE]")
        full_text = "".join(parts)
        estimated = in_tok is None or out_tok is None
        yield StreamEvent(
            completion=Completion(
                text=full_text,
                input_tokens=in_tok if in_tok is not None else _estimate_messages_tokens(messages),
                output_tokens=out_tok if out_tok is not None else approx_tokens(full_text),
                latency_ms=(time.perf_counter() - t0) * 1000,
                finish_reason=finish_reason,
                model=model_name,
                tokens_estimated=estimated,
            )
        )


def build_providers_from_config(cfg: dict[str, Any]) -> dict[str, Provider]:
    """Instantiate live Provider objects for every configured tier in config.json."""
    provider_defs = cfg.get("providers", {})
    out: dict[str, Provider] = {}
    for tier, m_cfg in cfg.get("models", {}).items():
        p_name = m_cfg["provider"]
        p_cfg = provider_defs[p_name]
        p_type = p_cfg["type"]
        if p_type == "ollama":
            base_url = os.environ.get("OLLAMA_BASE_URL", p_cfg.get("base_url", "http://localhost:11434"))
            out[tier] = OllamaProvider(model=m_cfg["model"], base_url=base_url)
        elif p_type in ("openai", "openai_compatible"):
            base_url = os.environ.get("OPENAI_BASE_URL", p_cfg.get("base_url", "https://api.openai.com/v1"))
            out[tier] = OpenAICompatibleProvider(
                model=m_cfg["model"],
                base_url=base_url,
                api_key_env=p_cfg.get("api_key_env", "OPENAI_API_KEY"),
            )
        else:
            raise ValueError(f"Unsupported provider type: {p_type}")
    return out
