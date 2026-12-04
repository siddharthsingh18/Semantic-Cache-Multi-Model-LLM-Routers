"""Low-cardinality Prometheus metrics and OpenTelemetry span tracing."""

from __future__ import annotations

import contextvars
import threading
import time
import uuid
from collections import deque
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any

from opentelemetry import trace

_LATENCY_BUCKETS_MS = (10.0, 25.0, 50.0, 100.0, 250.0, 500.0, 1000.0, 2500.0, 5000.0, 10000.0)


def _esc_label(val: str) -> str:
    return val.replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ")


class GatewayMetrics:
    """Thread-safe Prometheus metric registry using strictly low-cardinality labels."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.cache_hits_total: int = 0
        self.guard_blocks_total: int = 0
        self.router_decisions_total: dict[str, int] = {}
        self.upstream_latency_buckets: list[int] = [0] * (len(_LATENCY_BUCKETS_MS) + 1)
        self.upstream_latency_sum: float = 0.0
        self.upstream_latency_count: int = 0
        self.errors_total: dict[str, int] = {}
        self.fallbacks_total: int = 0
        self.cost_usd_total: float = 0.0
        self.estimated_cost_saved_usd_total: float = 0.0

    def inc_cache_hit(self) -> None:
        with self._lock:
            self.cache_hits_total += 1

    def inc_guard_block(self) -> None:
        with self._lock:
            self.guard_blocks_total += 1

    def inc_router_decision(self, tier: str) -> None:
        safe_tier = str(tier)[:32]
        with self._lock:
            self.router_decisions_total[safe_tier] = self.router_decisions_total.get(safe_tier, 0) + 1

    def observe_upstream_latency(self, latency_ms: float) -> None:
        val = max(0.0, float(latency_ms))
        with self._lock:
            self.upstream_latency_count += 1
            self.upstream_latency_sum += val
            for idx, bound in enumerate(_LATENCY_BUCKETS_MS):
                if val <= bound:
                    self.upstream_latency_buckets[idx] += 1
            self.upstream_latency_buckets[-1] += 1

    def inc_error(self, kind: str = "provider") -> None:
        safe_kind = str(kind)[:32]
        with self._lock:
            self.errors_total[safe_kind] = self.errors_total.get(safe_kind, 0) + 1

    def inc_fallback(self) -> None:
        with self._lock:
            self.fallbacks_total += 1

    def add_cost(self, cost_usd: float, baseline_cost_usd: float) -> None:
        c = max(0.0, float(cost_usd))
        saved = max(0.0, float(baseline_cost_usd) - c)
        with self._lock:
            self.cost_usd_total += c
            self.estimated_cost_saved_usd_total += saved

    def render_prometheus(self) -> str:
        with self._lock:
            lines = [
                "# HELP cache_hits_total Total requests served from semantic cache.",
                "# TYPE cache_hits_total counter",
                f"cache_hits_total {self.cache_hits_total}",
                "# HELP guard_blocks_total Total cache lookups blocked by the slot guard.",
                "# TYPE guard_blocks_total counter",
                f"guard_blocks_total {self.guard_blocks_total}",
                "# HELP router_decisions_total Total router tier selections.",
                "# TYPE router_decisions_total counter",
            ]
            if self.router_decisions_total:
                for tier, cnt in sorted(self.router_decisions_total.items()):
                    lines.append(f'router_decisions_total{{tier="{_esc_label(tier)}"}} {cnt}')
            else:
                lines.append('router_decisions_total{tier="none"} 0')

            lines.extend(
                [
                    "# HELP upstream_latency Upstream provider call latency in milliseconds.",
                    "# TYPE upstream_latency histogram",
                ]
            )
            for bound, cnt in zip(_LATENCY_BUCKETS_MS, self.upstream_latency_buckets[:-1]):
                lines.append(f'upstream_latency_bucket{{le="{bound:g}"}} {cnt}')
            lines.append(f'upstream_latency_bucket{{le="+Inf"}} {self.upstream_latency_buckets[-1]}')
            lines.append(f"upstream_latency_sum {self.upstream_latency_sum:.6f}")
            lines.append(f"upstream_latency_count {self.upstream_latency_count}")

            lines.extend(
                [
                    "# HELP errors_total Total gateway and provider errors.",
                    "# TYPE errors_total counter",
                ]
            )
            if self.errors_total:
                for kind, cnt in sorted(self.errors_total.items()):
                    lines.append(f'errors_total{{kind="{_esc_label(kind)}"}} {cnt}')
            else:
                lines.append('errors_total{kind="none"} 0')

            lines.extend(
                [
                    "# HELP fallbacks_total Total fallback escalations across tiers.",
                    "# TYPE fallbacks_total counter",
                    f"fallbacks_total {self.fallbacks_total}",
                    "# HELP cost_usd_total Cumulative upstream model spend in USD.",
                    "# TYPE cost_usd_total counter",
                    f"cost_usd_total {self.cost_usd_total:.8f}",
                    "# HELP estimated_cost_saved_usd_total Estimated USD saved versus always-large baseline.",
                    "# TYPE estimated_cost_saved_usd_total counter",
                    f"estimated_cost_saved_usd_total {self.estimated_cost_saved_usd_total:.8f}",
                ]
            )
            return "\n".join(lines) + "\n"


@dataclass
class RecordedSpan:
    name: str
    trace_id: str
    span_id: str
    parent_span_id: str | None
    start_ns: int
    end_ns: int = 0
    attributes: dict[str, Any] = field(default_factory=dict)

    def set_attribute(self, key: str, value: Any) -> None:
        self.attributes[key] = value


_CURRENT_SPAN: contextvars.ContextVar[tuple[str, str] | None] = contextvars.ContextVar(
    "gateway_current_span", default=None
)


class GatewayTracer:
    """Bridges opentelemetry-api spans with an in-process bounded span log for inspection."""

    def __init__(self, max_spans: int = 2000) -> None:
        self._lock = threading.Lock()
        self._spans: deque[RecordedSpan] = deque(maxlen=max_spans)
        self._otel_tracer = trace.get_tracer("llm-gateway")

    @property
    def spans(self) -> list[RecordedSpan]:
        with self._lock:
            return list(self._spans)

    def clear(self) -> None:
        with self._lock:
            self._spans.clear()

    @contextmanager
    def span(self, name: str, attributes: dict[str, Any] | None = None) -> Iterator[RecordedSpan]:
        parent = _CURRENT_SPAN.get()
        trace_id = parent[0] if parent is not None else uuid.uuid4().hex
        parent_span_id = parent[1] if parent is not None else None
        span_id = uuid.uuid4().hex[:16]
        rec = RecordedSpan(
            name=name,
            trace_id=trace_id,
            span_id=span_id,
            parent_span_id=parent_span_id,
            start_ns=time.perf_counter_ns(),
            attributes=dict(attributes or {}),
        )
        # Emit to opentelemetry-api first so any configured SDK exporter captures it too
        token = _CURRENT_SPAN.set((trace_id, span_id))
        with self._lock:
            self._spans.append(rec)
        try:
            with self._otel_tracer.start_as_current_span(name, attributes=attributes or {}) as otel_span:
                yield rec
                for k, v in rec.attributes.items():
                    if isinstance(v, (bool, int, float, str)):
                        otel_span.set_attribute(k, v)
        finally:
            rec.end_ns = time.perf_counter_ns()
            _CURRENT_SPAN.reset(token)
