"""Bounded SSE stream hub with Last-Event-ID replay, heartbeats, backpressure, and Redis Pub/Sub fanout."""

from __future__ import annotations

import asyncio
import json
import threading
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Any


class StreamCapacityError(RuntimeError):
    """Raised when active SSE connections exceed the configured limit."""


def format_sse(event_id: int, event_type: str, data: dict[str, Any]) -> str:
    """Format a single Server-Sent Event frame with monotonic id."""
    payload = json.dumps(data, separators=(",", ":"))
    return f"id: {event_id}\nevent: {event_type}\ndata: {payload}\n\n"


@dataclass
class StreamSubscriber:
    """Per-connection bounded queue with tenant isolation and overflow flag."""

    sub_id: str
    tenant_id: str | None
    is_admin: bool
    loop: asyncio.AbstractEventLoop
    queue: asyncio.Queue[tuple[int, str, dict[str, Any]] | None]
    overflow: bool = False
    missed_history: bool = False
    created_at: float = field(default_factory=time.time)


@dataclass(frozen=True)
class _HistoryItem:
    event_id: int
    tenant_id: str | None
    event_type: str
    payload: dict[str, Any]


class TelemetryStreamHub:
    """In-process + optional Redis Pub/Sub SSE broadcast hub for /api/stream."""

    def __init__(
        self,
        *,
        max_connections: int = 64,
        subscriber_queue_size: int = 64,
        replay_size: int = 256,
        heartbeat_s: float = 15.0,
        redis_client: Any = None,
        channel: str = "oriel:telemetry:events",
    ) -> None:
        self.max_connections = max(1, int(max_connections))
        self.subscriber_queue_size = max(4, int(subscriber_queue_size))
        self.heartbeat_s = max(0.02, float(heartbeat_s))
        self.channel = channel
        self._redis = redis_client
        self._worker_id = uuid.uuid4().hex[:12]

        self._lock = threading.Lock()
        self._seq: int = 0
        self._history: deque[_HistoryItem] = deque(maxlen=max(16, int(replay_size)))
        self._subscribers: dict[str, StreamSubscriber] = {}

        self._pubsub: Any = None
        self._listener_thread: threading.Thread | None = None
        self._stop_flag = threading.Event()

    def start_redis_listener(self) -> None:
        """Start background Redis Pub/Sub forwarder when Redis is configured."""
        if self._redis is None or self._listener_thread is not None:
            return
        self._stop_flag.clear()
        try:
            pubsub = self._redis.pubsub(ignore_subscribe_messages=True)
            pubsub.subscribe(self.channel)
            self._pubsub = pubsub
        except Exception:
            self._pubsub = None
            return

        def _worker() -> None:
            while not self._stop_flag.is_set() and self._pubsub is not None:
                try:
                    msg = self._pubsub.get_message(timeout=0.5)
                    if not msg or msg.get("type") != "message":
                        continue
                    raw = msg.get("data")
                    text = raw.decode("utf-8") if isinstance(raw, bytes) else str(raw)
                    env = json.loads(text)
                    if not isinstance(env, dict) or env.get("origin") == self._worker_id:
                        continue
                    self._dispatch_local(
                        event_type=str(env.get("event_type") or "stats"),
                        payload=dict(env.get("payload") or {}),
                        tenant_id=env.get("tenant_id"),
                    )
                except Exception:
                    if self._stop_flag.is_set():
                        break
                    time.sleep(0.1)

        t = threading.Thread(target=_worker, name="oriel-sse-redis", daemon=True)
        t.start()
        self._listener_thread = t

    def stop(self) -> None:
        """Close all subscriber streams and Redis Pub/Sub listener cleanly."""
        self._stop_flag.set()
        if self._pubsub is not None:
            try:
                self._pubsub.close()
            except Exception:
                pass
            self._pubsub = None
        if self._listener_thread is not None and self._listener_thread.is_alive():
            self._listener_thread.join(timeout=1.5)
        self._listener_thread = None

        with self._lock:
            subs = list(self._subscribers.values())
            self._subscribers.clear()
        for sub in subs:
            self._push_to_sub_threadsafe(sub, None)

    def active_connections(self) -> int:
        with self._lock:
            return len(self._subscribers)

    @staticmethod
    def _matches_tenant(sub: StreamSubscriber, event_tenant: str | None) -> bool:
        if sub.is_admin or sub.tenant_id is None or event_tenant is None:
            return True
        return sub.tenant_id == event_tenant

    @staticmethod
    def _enqueue_on_loop(sub: StreamSubscriber, item: tuple[int, str, dict[str, Any]] | None) -> None:
        if item is None:
            try:
                sub.queue.put_nowait(None)
            except asyncio.QueueFull:
                while not sub.queue.empty():
                    try:
                        sub.queue.get_nowait()
                    except asyncio.QueueEmpty:
                        break
                try:
                    sub.queue.put_nowait(None)
                except asyncio.QueueFull:
                    pass
            return

        if sub.queue.full():
            sub.overflow = True
            return
        try:
            sub.queue.put_nowait(item)
        except asyncio.QueueFull:
            sub.overflow = True

    def _push_to_sub_threadsafe(
        self,
        sub: StreamSubscriber,
        item: tuple[int, str, dict[str, Any]] | None,
    ) -> None:
        try:
            if sub.loop.is_closed():
                return
            sub.loop.call_soon_threadsafe(self._enqueue_on_loop, sub, item)
        except RuntimeError:
            pass

    def _dispatch_local(
        self,
        *,
        event_type: str,
        payload: dict[str, Any],
        tenant_id: str | None = None,
    ) -> int:
        with self._lock:
            self._seq += 1
            eid = self._seq
            self._history.append(
                _HistoryItem(event_id=eid, tenant_id=tenant_id, event_type=event_type, payload=payload)
            )
            subs = [s for s in self._subscribers.values() if self._matches_tenant(s, tenant_id)]

        item = (eid, event_type, payload)
        for sub in subs:
            self._push_to_sub_threadsafe(sub, item)
        return eid

    def publish(
        self,
        event_type: str,
        payload: dict[str, Any],
        *,
        tenant_id: str | None = None,
    ) -> int:
        """Broadcast an event to matching local subscribers and Redis Pub/Sub peers."""
        eid = self._dispatch_local(event_type=event_type, payload=payload, tenant_id=tenant_id)
        if self._redis is not None:
            try:
                msg = json.dumps(
                    {
                        "origin": self._worker_id,
                        "tenant_id": tenant_id,
                        "event_type": event_type,
                        "payload": payload,
                    },
                    separators=(",", ":"),
                )
                self._redis.publish(self.channel, msg)
            except Exception:
                pass
        return eid

    def next_event_id(self) -> int:
        with self._lock:
            self._seq += 1
            return self._seq

    def subscribe(
        self,
        *,
        last_event_id: int | None = None,
        tenant_id: str | None = None,
        is_admin: bool = False,
        loop: asyncio.AbstractEventLoop | None = None,
    ) -> tuple[StreamSubscriber, list[tuple[int, str, dict[str, Any]]]]:
        """Register a subscriber, returning missed buffered events after last_event_id."""
        eff_loop = loop or asyncio.get_running_loop()
        sub = StreamSubscriber(
            sub_id=uuid.uuid4().hex,
            tenant_id=tenant_id,
            is_admin=is_admin,
            loop=eff_loop,
            queue=asyncio.Queue(maxsize=self.subscriber_queue_size),
        )
        replay: list[tuple[int, str, dict[str, Any]]] = []
        with self._lock:
            if len(self._subscribers) >= self.max_connections:
                raise StreamCapacityError(f"SSE connection limit reached ({self.max_connections}); retry later")
            self._subscribers[sub.sub_id] = sub
            if last_event_id is not None and self._history:
                oldest_id = self._history[0].event_id
                if last_event_id < oldest_id - 1:
                    sub.missed_history = True
                else:
                    for item in self._history:
                        if item.event_id > last_event_id and self._matches_tenant(sub, item.tenant_id):
                            replay.append((item.event_id, item.event_type, item.payload))
            elif last_event_id is not None and self._seq > last_event_id:
                sub.missed_history = True
        return sub, replay

    def unsubscribe(self, sub_id: str) -> None:
        with self._lock:
            self._subscribers.pop(sub_id, None)
