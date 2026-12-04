"""Off-path request log persistence supporting SQLite (default) and PostgreSQL."""

from __future__ import annotations

import json
import os
import queue
import sqlite3
import threading
import weakref
from collections.abc import Callable
from pathlib import Path
from typing import Any

_SQLITE_DDL = """
CREATE TABLE IF NOT EXISTS request_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL,
    tenant_id TEXT,
    response_id TEXT,
    cache_entry_id TEXT,
    question TEXT,
    answer TEXT,
    model TEXT,
    provider_model TEXT,
    finish_reason TEXT,
    p_hard REAL,
    cache_hit INTEGER,
    cache_similarity REAL,
    cache_reason TEXT,
    cached_from TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_usd REAL,
    baseline_cost_usd REAL,
    latency_ms REAL,
    wrong_cache_hit INTEGER,
    correct INTEGER,
    error TEXT,
    attempts_json TEXT
)
"""

_POSTGRES_DDL = """
CREATE TABLE IF NOT EXISTS request_logs (
    id SERIAL PRIMARY KEY,
    ts DOUBLE PRECISION,
    tenant_id TEXT,
    response_id TEXT,
    cache_entry_id TEXT,
    question TEXT,
    answer TEXT,
    model TEXT,
    provider_model TEXT,
    finish_reason TEXT,
    p_hard DOUBLE PRECISION,
    cache_hit BOOLEAN,
    cache_similarity DOUBLE PRECISION,
    cache_reason TEXT,
    cached_from TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_usd DOUBLE PRECISION,
    baseline_cost_usd DOUBLE PRECISION,
    latency_ms DOUBLE PRECISION,
    wrong_cache_hit BOOLEAN,
    correct BOOLEAN,
    error TEXT,
    attempts_json TEXT
)
"""

_COLS = (
    "ts",
    "tenant_id",
    "response_id",
    "cache_entry_id",
    "question",
    "answer",
    "model",
    "provider_model",
    "finish_reason",
    "p_hard",
    "cache_hit",
    "cache_similarity",
    "cache_reason",
    "cached_from",
    "input_tokens",
    "output_tokens",
    "cost_usd",
    "baseline_cost_usd",
    "latency_ms",
    "wrong_cache_hit",
    "correct",
    "error",
    "attempts_json",
)


def _open_db(db_url: str, connect_fn: Callable[[str], Any] | None = None) -> tuple[Any, str]:
    if db_url.startswith(("postgresql://", "postgres://")):
        if connect_fn is not None:
            return connect_fn(db_url), "postgres"
        try:
            import psycopg  # type: ignore[import-not-found]

            return psycopg.connect(db_url), "postgres"
        except ImportError:
            try:
                import psycopg2  # type: ignore[import-not-found]

                return psycopg2.connect(db_url), "postgres"
            except ImportError as exc:
                raise RuntimeError("PostgreSQL URL configured but neither psycopg nor psycopg2 is installed") from exc

    raw_path = db_url[len("sqlite:///") :] if db_url.startswith("sqlite:///") else db_url
    if raw_path != ":memory:":
        Path(raw_path).expanduser().parent.mkdir(parents=True, exist_ok=True)
    if connect_fn is not None:
        return connect_fn(raw_path), "sqlite"
    conn = sqlite3.connect(raw_path, check_same_thread=False)
    if raw_path != ":memory:":
        conn.execute("PRAGMA journal_mode=WAL")
    return conn, "sqlite"


def _row_tuple(rec: dict[str, Any], dialect: str) -> tuple[Any, ...]:
    def _bool_val(v: Any) -> Any:
        if v is None:
            return None
        return bool(v) if dialect == "postgres" else int(bool(v))

    return (
        rec.get("ts"),
        rec.get("tenant_id", "default"),
        rec.get("response_id"),
        rec.get("cache_entry_id"),
        rec.get("question"),
        rec.get("answer"),
        rec.get("model"),
        rec.get("provider_model"),
        rec.get("finish_reason"),
        rec.get("p_hard"),
        _bool_val(rec.get("cache_hit")),
        rec.get("cache_similarity"),
        rec.get("cache_reason"),
        rec.get("cached_from"),
        rec.get("input_tokens"),
        rec.get("output_tokens"),
        rec.get("cost_usd"),
        rec.get("baseline_cost_usd"),
        rec.get("latency_ms"),
        _bool_val(rec.get("wrong_cache_hit")),
        _bool_val(rec.get("correct")),
        rec.get("error"),
        json.dumps(rec.get("attempts") or []),
    )


def _shutdown_worker(q: queue.Queue[Any], thread: threading.Thread, closed_flag: list[bool]) -> None:
    if closed_flag[0]:
        return
    closed_flag[0] = True
    try:
        q.put_nowait(None)
    except queue.Full:
        pass
    if thread.is_alive() and threading.current_thread() is not thread:
        thread.join(timeout=2.0)


class AsyncLogStore:
    """Non-blocking request log sink writing batches off the request path on a background thread."""

    def __init__(
        self,
        db_url: str = "sqlite:///data/gateway_logs.db",
        max_queue: int = 10_000,
        connect_fn: Callable[[str], Any] | None = None,
    ) -> None:
        self.db_url = db_url
        self.dialect = "postgres" if db_url.startswith(("postgresql://", "postgres://")) else "sqlite"
        self._connect_fn = connect_fn
        self._queue: queue.Queue[Any] = queue.Queue(maxsize=max_queue)
        self.dropped: int = 0
        self.write_errors: int = 0
        self._closed = [False]
        self._ready = threading.Event()
        self._init_error: BaseException | None = None
        self._thread = threading.Thread(target=self._run, name="gateway-log-writer", daemon=True)
        self._thread.start()
        self._ready.wait(timeout=5.0)
        if self._init_error is not None:
            raise self._init_error
        self._finalizer = weakref.finalize(self, _shutdown_worker, self._queue, self._thread, self._closed)

    def _run(self) -> None:
        conn = None
        cur = None
        placeholder = "%s" if self.dialect == "postgres" else "?"
        insert_sql = f"INSERT INTO request_logs ({', '.join(_COLS)}) VALUES ({', '.join([placeholder] * len(_COLS))})"
        try:
            conn, self.dialect = _open_db(self.db_url, self._connect_fn)
            cur = conn.cursor()
            cur.execute(_POSTGRES_DDL if self.dialect == "postgres" else _SQLITE_DDL)
            conn.commit()
        except BaseException as exc:
            self._init_error = exc
            self._ready.set()
            if cur is not None:
                cur.close()
            if conn is not None:
                conn.close()
            return

        self._ready.set()
        try:
            while True:
                item = self._queue.get()
                if item is None:
                    break
                if isinstance(item, threading.Event):
                    conn.commit()
                    item.set()
                    continue

                batch = [item]
                flush_events: list[threading.Event] = []
                stop_after = False
                while len(batch) < 64:
                    try:
                        nxt = self._queue.get_nowait()
                    except queue.Empty:
                        break
                    if nxt is None:
                        stop_after = True
                        break
                    if isinstance(nxt, threading.Event):
                        flush_events.append(nxt)
                    else:
                        batch.append(nxt)

                try:
                    for rec in batch:
                        cur.execute(insert_sql, _row_tuple(rec, self.dialect))
                    conn.commit()
                except Exception:
                    self.write_errors += 1
                finally:
                    for ev in flush_events:
                        ev.set()

                if stop_after:
                    break
        finally:
            if cur is not None:
                cur.close()
            if conn is not None:
                conn.close()

    def enqueue(self, record: dict[str, Any]) -> bool:
        if self._closed[0]:
            return False
        try:
            self._queue.put_nowait(dict(record))
            return True
        except queue.Full:
            self.dropped += 1
            return False

    def flush(self, timeout: float = 2.0) -> bool:
        if self._closed[0]:
            return True
        ev = threading.Event()
        self._queue.put(ev, timeout=timeout)
        return ev.wait(timeout=timeout)

    def close(self) -> None:
        _shutdown_worker(self._queue, self._thread, self._closed)
        self._finalizer.detach()


def build_log_store_from_config(cfg: dict[str, Any]) -> AsyncLogStore | None:
    db_url = os.environ.get("GATEWAY_LOG_DB_URL") or (cfg.get("logging") or {}).get("db_url")
    if not db_url:
        return None
    return AsyncLogStore(db_url=str(db_url))
