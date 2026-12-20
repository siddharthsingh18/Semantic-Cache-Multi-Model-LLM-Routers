"""Off-path request log, shadow eval, feedback, and quarantine persistence (SQLite + PostgreSQL)."""

from __future__ import annotations

import json
import math
import os
import queue
import sqlite3
import threading
import time
import weakref
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_SQLITE_DDL_STATEMENTS: tuple[str, ...] = (
    """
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
    """,
    "CREATE INDEX IF NOT EXISTS idx_request_logs_ts ON request_logs(ts DESC, id DESC)",
    """
    CREATE TABLE IF NOT EXISTS shadow_outcomes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts REAL,
        day_key TEXT,
        request_id TEXT,
        tenant_id TEXT,
        served_tier TEXT,
        shadow_tier TEXT,
        judge_verdict TEXT,
        served_ok INTEGER,
        cost_usd REAL,
        question TEXT,
        served_answer TEXT,
        shadow_answer TEXT,
        p_hard REAL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_shadow_day ON shadow_outcomes(day_key)",
    """
    CREATE TABLE IF NOT EXISTS feedback_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts REAL,
        response_id TEXT,
        cache_entry_id TEXT,
        tenant_id TEXT,
        thumbs_down INTEGER,
        question TEXT,
        answer TEXT,
        model TEXT,
        cache_hit INTEGER,
        cached_from TEXT,
        p_hard REAL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS quarantined_entries (
        entry_id TEXT PRIMARY KEY,
        quarantined_at REAL,
        reason TEXT,
        tenant_id TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS review_labels (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts REAL,
        response_id TEXT,
        cache_entry_id TEXT,
        tenant_id TEXT,
        verdict TEXT,
        served_ok INTEGER,
        judge_verdict TEXT,
        shadow_served_ok INTEGER,
        reviewer TEXT,
        notes TEXT,
        question TEXT,
        cached_from TEXT
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_review_entry ON review_labels(cache_entry_id)",
)

_POSTGRES_DDL_STATEMENTS: tuple[str, ...] = (
    """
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
    """,
    "CREATE INDEX IF NOT EXISTS idx_request_logs_ts ON request_logs(ts DESC, id DESC)",
    """
    CREATE TABLE IF NOT EXISTS shadow_outcomes (
        id SERIAL PRIMARY KEY,
        ts DOUBLE PRECISION,
        day_key TEXT,
        request_id TEXT,
        tenant_id TEXT,
        served_tier TEXT,
        shadow_tier TEXT,
        judge_verdict TEXT,
        served_ok BOOLEAN,
        cost_usd DOUBLE PRECISION,
        question TEXT,
        served_answer TEXT,
        shadow_answer TEXT,
        p_hard DOUBLE PRECISION
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_shadow_day ON shadow_outcomes(day_key)",
    """
    CREATE TABLE IF NOT EXISTS feedback_events (
        id SERIAL PRIMARY KEY,
        ts DOUBLE PRECISION,
        response_id TEXT,
        cache_entry_id TEXT,
        tenant_id TEXT,
        thumbs_down BOOLEAN,
        question TEXT,
        answer TEXT,
        model TEXT,
        cache_hit BOOLEAN,
        cached_from TEXT,
        p_hard DOUBLE PRECISION
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS quarantined_entries (
        entry_id TEXT PRIMARY KEY,
        quarantined_at DOUBLE PRECISION,
        reason TEXT,
        tenant_id TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS review_labels (
        id SERIAL PRIMARY KEY,
        ts DOUBLE PRECISION,
        response_id TEXT,
        cache_entry_id TEXT,
        tenant_id TEXT,
        verdict TEXT,
        served_ok BOOLEAN,
        judge_verdict TEXT,
        shadow_served_ok BOOLEAN,
        reviewer TEXT,
        notes TEXT,
        question TEXT,
        cached_from TEXT
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_review_entry ON review_labels(cache_entry_id)",
)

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

_SHADOW_COLS = (
    "ts",
    "day_key",
    "request_id",
    "tenant_id",
    "served_tier",
    "shadow_tier",
    "judge_verdict",
    "served_ok",
    "cost_usd",
    "question",
    "served_answer",
    "shadow_answer",
    "p_hard",
)

_FEEDBACK_COLS = (
    "ts",
    "response_id",
    "cache_entry_id",
    "tenant_id",
    "thumbs_down",
    "question",
    "answer",
    "model",
    "cache_hit",
    "cached_from",
    "p_hard",
)


@dataclass
class _TypedWrite:
    kind: str  # "shadow" | "feedback"
    payload: dict[str, Any]


@dataclass
class _SyncTask:
    fn: Callable[[Any, Any, str], Any]
    event: threading.Event
    result: Any = None
    error: BaseException | None = None


def wilson_ci(successes: int, total: int, z: float = 1.959964) -> tuple[float, float]:
    """95% Wilson score interval for a binomial proportion."""
    if total <= 0:
        return 0.0, 0.0
    p = successes / total
    denom = 1.0 + (z * z) / total
    center = (p + (z * z) / (2.0 * total)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + (z * z) / (4.0 * total)) / total)) / denom
    return max(0.0, center - half), min(1.0, center + half)


def _insert_sql(table: str, cols: tuple[str, ...], ph: str) -> str:
    return f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join([ph] * len(cols))})"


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


def _bool_val(v: Any, dialect: str) -> Any:
    if v is None:
        return None
    return bool(v) if dialect == "postgres" else int(bool(v))


def _row_tuple(rec: dict[str, Any], dialect: str) -> tuple[Any, ...]:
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
        _bool_val(rec.get("cache_hit"), dialect),
        rec.get("cache_similarity"),
        rec.get("cache_reason"),
        rec.get("cached_from"),
        rec.get("input_tokens"),
        rec.get("output_tokens"),
        rec.get("cost_usd"),
        rec.get("baseline_cost_usd"),
        rec.get("latency_ms"),
        _bool_val(rec.get("wrong_cache_hit"), dialect),
        _bool_val(rec.get("correct"), dialect),
        rec.get("error"),
        json.dumps(rec.get("attempts") or []),
    )


def _shadow_tuple(rec: dict[str, Any], dialect: str) -> tuple[Any, ...]:
    ts = float(rec.get("ts") or time.time())
    day_key = str(rec.get("day_key") or time.strftime("%Y-%m-%d", time.gmtime(ts)))
    return (
        ts,
        day_key,
        rec.get("request_id"),
        rec.get("tenant_id", "default"),
        rec.get("served_tier"),
        rec.get("shadow_tier"),
        rec.get("judge_verdict"),
        _bool_val(rec.get("served_ok"), dialect),
        float(rec.get("cost_usd") or 0.0),
        rec.get("question"),
        rec.get("served_answer"),
        rec.get("shadow_answer"),
        rec.get("p_hard"),
    )


def _feedback_tuple(rec: dict[str, Any], dialect: str) -> tuple[Any, ...]:
    return (
        float(rec.get("ts") or time.time()),
        rec.get("response_id"),
        rec.get("cache_entry_id"),
        rec.get("tenant_id", "default"),
        _bool_val(rec.get("thumbs_down"), dialect),
        rec.get("question"),
        rec.get("answer"),
        rec.get("model"),
        _bool_val(rec.get("cache_hit"), dialect),
        rec.get("cached_from"),
        rec.get("p_hard"),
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
    """Non-blocking sink for request logs & shadow eval, plus durable feedback/quarantine/log queries."""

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
        ph = "%s" if self.dialect == "postgres" else "?"
        insert_log = _insert_sql("request_logs", _COLS, ph)
        insert_shadow = _insert_sql("shadow_outcomes", _SHADOW_COLS, ph)
        insert_fb = _insert_sql("feedback_events", _FEEDBACK_COLS, ph)
        try:
            conn, self.dialect = _open_db(self.db_url, self._connect_fn)
            cur = conn.cursor()
            ddl_list = _POSTGRES_DDL_STATEMENTS if self.dialect == "postgres" else _SQLITE_DDL_STATEMENTS
            for stmt in ddl_list:
                cur.execute(stmt)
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
                if isinstance(item, _SyncTask):
                    try:
                        item.result = item.fn(conn, cur, self.dialect)
                    except BaseException as exc:
                        item.error = exc
                    finally:
                        item.event.set()
                    continue

                batch: list[Any] = [item]
                sync_or_flush: list[Any] = []
                stop_after = False
                while len(batch) < 64:
                    try:
                        nxt = self._queue.get_nowait()
                    except queue.Empty:
                        break
                    if nxt is None:
                        stop_after = True
                        break
                    if isinstance(nxt, (threading.Event, _SyncTask)):
                        sync_or_flush.append(nxt)
                        if isinstance(nxt, _SyncTask):
                            break
                    else:
                        batch.append(nxt)

                try:
                    for rec in batch:
                        if isinstance(rec, _TypedWrite):
                            if rec.kind == "shadow":
                                cur.execute(insert_shadow, _shadow_tuple(rec.payload, self.dialect))
                            elif rec.kind == "feedback":
                                cur.execute(insert_fb, _feedback_tuple(rec.payload, self.dialect))
                        else:
                            cur.execute(insert_log, _row_tuple(rec, self.dialect))
                    conn.commit()
                except Exception:
                    self.write_errors += 1
                finally:
                    for obj in sync_or_flush:
                        if isinstance(obj, threading.Event):
                            obj.set()
                        elif isinstance(obj, _SyncTask):
                            try:
                                obj.result = obj.fn(conn, cur, self.dialect)
                            except BaseException as exc:
                                obj.error = exc
                            finally:
                                obj.event.set()

                if stop_after:
                    break
        finally:
            if cur is not None:
                cur.close()
            if conn is not None:
                conn.close()

    def _run_sync(self, fn: Callable[[Any, Any, str], Any], timeout: float = 5.0) -> Any:
        if self._closed[0]:
            raise RuntimeError("AsyncLogStore is closed")
        task = _SyncTask(fn=fn, event=threading.Event())
        self._queue.put(task, timeout=timeout)
        if not task.event.wait(timeout=timeout):
            raise TimeoutError("Timed out waiting for log store operation")
        if task.error is not None:
            raise task.error
        return task.result

    def enqueue(self, record: dict[str, Any]) -> bool:
        if self._closed[0]:
            return False
        try:
            self._queue.put_nowait(dict(record))
            return True
        except queue.Full:
            self.dropped += 1
            return False

    def enqueue_shadow_outcome(self, outcome: dict[str, Any]) -> bool:
        if self._closed[0]:
            return False
        try:
            self._queue.put_nowait(_TypedWrite(kind="shadow", payload=dict(outcome)))
            return True
        except queue.Full:
            self.dropped += 1
            return False

    def record_feedback(self, event: dict[str, Any]) -> bool:
        """Persist a feedback event durably and synchronously."""
        payload = dict(event)

        def _do(conn: Any, cur: Any, dialect: str) -> bool:
            ph = "%s" if dialect == "postgres" else "?"
            cur.execute(_insert_sql("feedback_events", _FEEDBACK_COLS, ph), _feedback_tuple(payload, dialect))
            conn.commit()
            return True

        return bool(self._run_sync(_do))

    def record_quarantine(self, entry_id: str, reason: str = "feedback", tenant_id: str = "default") -> bool:
        ts = time.time()

        def _do(conn: Any, cur: Any, dialect: str) -> bool:
            ph = "%s" if dialect == "postgres" else "?"
            if dialect == "postgres":
                cur.execute(
                    f"INSERT INTO quarantined_entries (entry_id, quarantined_at, reason, tenant_id) "
                    f"VALUES ({ph}, {ph}, {ph}, {ph}) "
                    f"ON CONFLICT (entry_id) DO UPDATE SET quarantined_at = {ph}, reason = {ph}",
                    (entry_id, ts, reason, tenant_id, ts, reason),
                )
            else:
                cur.execute(
                    f"INSERT OR REPLACE INTO quarantined_entries (entry_id, quarantined_at, reason, tenant_id) "
                    f"VALUES ({ph}, {ph}, {ph}, {ph})",
                    (entry_id, ts, reason, tenant_id),
                )
            conn.commit()
            return True

        return bool(self._run_sync(_do))

    def remove_quarantine(self, entry_id: str) -> bool:
        def _do(conn: Any, cur: Any, dialect: str) -> bool:
            ph = "%s" if dialect == "postgres" else "?"
            cur.execute(f"DELETE FROM quarantined_entries WHERE entry_id = {ph}", (entry_id,))
            conn.commit()
            return True

        return bool(self._run_sync(_do))

    def load_quarantined_entries(self) -> set[str]:
        def _do(_conn: Any, cur: Any, _dialect: str) -> set[str]:
            cur.execute("SELECT entry_id FROM quarantined_entries")
            return {str(r[0]) for r in cur.fetchall() if r and r[0]}

        return set(self._run_sync(_do))

    def get_shadow_summary(self, day_key: str | None = None) -> dict[str, Any]:
        today = day_key or time.strftime("%Y-%m-%d", time.gmtime())

        def _do(_conn: Any, cur: Any, dialect: str) -> dict[str, Any]:
            ph = "%s" if dialect == "postgres" else "?"
            cur.execute("SELECT COUNT(*), SUM(CASE WHEN served_ok THEN 1 ELSE 0 END) FROM shadow_outcomes")
            row = cur.fetchone() or (0, 0)
            total = int(row[0] or 0)
            n_ok = int(row[1] or 0)
            cur.execute(
                f"SELECT COALESCE(SUM(cost_usd), 0.0) FROM shadow_outcomes WHERE day_key = {ph}",
                (today,),
            )
            spend_row = cur.fetchone()
            daily_spend = float(spend_row[0] or 0.0) if spend_row else 0.0

            cur.execute(
                "SELECT COUNT(*), SUM(CASE WHEN served_ok THEN 1 ELSE 0 END) "
                "FROM review_labels WHERE served_ok IS NOT NULL"
            )
            hrow = cur.fetchone() or (0, 0)
            h_total = int(hrow[0] or 0)
            h_ok = int(hrow[1] or 0)
            if h_total > 0:
                h_lo, h_hi = wilson_ci(h_ok, h_total)
                human_labelled: dict[str, Any] = {
                    "accuracy": round(h_ok / h_total, 4),
                    "sample_size": h_total,
                    "ci95": [round(h_lo, 4), round(h_hi, 4)],
                    "label": "Human-labelled",
                }
            else:
                human_labelled = {
                    "accuracy": None,
                    "sample_size": 0,
                    "ci95": None,
                    "label": "Human-labelled",
                }

            cur.execute(
                "SELECT COUNT(*), SUM(CASE WHEN (served_ok AND shadow_served_ok) OR "
                "(NOT served_ok AND NOT shadow_served_ok) THEN 1 ELSE 0 END) "
                "FROM review_labels WHERE served_ok IS NOT NULL AND shadow_served_ok IS NOT NULL"
            )
            arow = cur.fetchone() or (0, 0)
            a_total = int(arow[0] or 0)
            a_match = int(arow[1] or 0)
            if a_total > 0:
                a_lo, a_hi = wilson_ci(a_match, a_total)
                agreement: dict[str, Any] = {
                    "matched_samples": a_total,
                    "agreement_rate": round(a_match / a_total, 4),
                    "ci95": [round(a_lo, 4), round(a_hi, 4)],
                    "label": "Judge vs human agreement",
                }
            else:
                agreement = {
                    "matched_samples": 0,
                    "agreement_rate": None,
                    "ci95": None,
                    "label": "Judge vs human agreement",
                }

            if total == 0:
                return {
                    "estimate": None,
                    "sample_size": 0,
                    "ci95": None,
                    "estimated": True,
                    "daily_spend_usd": round(daily_spend, 6),
                    "label": "Judge estimate from sampled shadow evaluation (no samples yet)",
                    "judge_label": "Judge estimate",
                    "human_labelled": human_labelled,
                    "agreement": agreement,
                }
            lo, hi = wilson_ci(n_ok, total)
            return {
                "estimate": round(n_ok / total, 4),
                "sample_size": total,
                "ci95": [round(lo, 4), round(hi, 4)],
                "estimated": True,
                "daily_spend_usd": round(daily_spend, 6),
                "label": "Judge estimate from sampled shadow evaluation",
                "judge_label": "Judge estimate",
                "human_labelled": human_labelled,
                "agreement": agreement,
            }

        return dict(self._run_sync(_do))

    def record_review(self, event: dict[str, Any]) -> dict[str, Any]:
        """Persist a human review verdict, pairing with any matching shadow judge verdict."""
        ts_val = float(event.get("ts") or time.time())
        response_id = event.get("response_id")
        cache_entry_id = event.get("cache_entry_id")
        tenant_id = str(event.get("tenant_id") or "default")
        verdict = str(event.get("verdict") or "")
        served_ok_raw = event.get("served_ok")
        reviewer = str(event.get("reviewer") or "operator")
        notes = str(event.get("notes") or "")
        question = event.get("question")
        cached_from = event.get("cached_from")

        def _do(conn: Any, cur: Any, dialect: str) -> dict[str, Any]:
            ph = "%s" if dialect == "postgres" else "?"
            eff_question = question
            judge_verdict = event.get("judge_verdict")
            shadow_ok = event.get("shadow_served_ok")
            if response_id and (judge_verdict is None or shadow_ok is None):
                cur.execute(
                    f"SELECT judge_verdict, served_ok, question FROM shadow_outcomes "
                    f"WHERE request_id = {ph} ORDER BY id DESC LIMIT 1",
                    (response_id,),
                )
                srow = cur.fetchone()
                if srow is not None:
                    judge_verdict = srow[0]
                    shadow_ok = bool(srow[1]) if srow[1] is not None else None
                    if not eff_question and srow[2]:
                        eff_question = srow[2]

            cur.execute(
                f"INSERT INTO review_labels "
                f"(ts, response_id, cache_entry_id, tenant_id, verdict, served_ok, "
                f"judge_verdict, shadow_served_ok, reviewer, notes, question, cached_from) "
                f"VALUES ({', '.join([ph] * 12)})",
                (
                    ts_val,
                    response_id,
                    cache_entry_id,
                    tenant_id,
                    verdict,
                    _bool_val(served_ok_raw, dialect),
                    judge_verdict,
                    _bool_val(shadow_ok, dialect),
                    reviewer,
                    notes,
                    eff_question,
                    cached_from,
                ),
            )
            conn.commit()
            return {
                "ts": ts_val,
                "response_id": response_id,
                "cache_entry_id": cache_entry_id,
                "tenant_id": tenant_id,
                "verdict": verdict,
                "served_ok": served_ok_raw,
                "judge_verdict": judge_verdict,
                "shadow_served_ok": shadow_ok,
                "reviewer": reviewer,
                "notes": notes,
                "question": eff_question,
                "cached_from": cached_from,
            }

        return dict(self._run_sync(_do))

    def list_review_queue(
        self,
        *,
        limit: int = 50,
        tenant_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """Return currently quarantined cache entries enriched with feedback, log, and judge context."""
        lim = max(1, min(200, int(limit)))

        def _do(_conn: Any, cur: Any, dialect: str) -> list[dict[str, Any]]:
            ph = "%s" if dialect == "postgres" else "?"
            params: list[Any] = []
            where = ""
            if tenant_id is not None:
                where = f"WHERE q.tenant_id = {ph}"
                params.append(tenant_id)
            params.append(lim)
            cur.execute(
                f"SELECT q.entry_id, q.quarantined_at, q.reason, q.tenant_id "
                f"FROM quarantined_entries q {where} ORDER BY q.quarantined_at DESC LIMIT {ph}",
                tuple(params),
            )
            items: list[dict[str, Any]] = []
            for entry_id, q_ts, reason, tid in cur.fetchall():
                cur.execute(
                    f"SELECT response_id, question, answer, model, cached_from, p_hard, ts "
                    f"FROM feedback_events WHERE cache_entry_id = {ph} ORDER BY id DESC LIMIT 1",
                    (entry_id,),
                )
                fb = cur.fetchone()
                cur.execute(
                    f"SELECT response_id, question, answer, model, cached_from, cache_similarity, cache_reason "
                    f"FROM request_logs WHERE cache_entry_id = {ph} ORDER BY id DESC LIMIT 1",
                    (entry_id,),
                )
                lg = cur.fetchone()
                cur.execute(
                    f"SELECT verdict, served_ok, ts, notes FROM review_labels "
                    f"WHERE cache_entry_id = {ph} ORDER BY id DESC LIMIT 1",
                    (entry_id,),
                )
                rv = cur.fetchone()
                if rv is not None and (q_ts or 0.0) <= (rv[2] or 0.0):
                    continue

                resp_id = (fb[0] if fb else None) or (lg[0] if lg else None)
                question = (fb[1] if fb else None) or (lg[1] if lg else None)
                answer = (fb[2] if fb else None) or (lg[2] if lg else None)
                model = (fb[3] if fb else None) or (lg[3] if lg else None)
                cached_from = (fb[4] if fb else None) or (lg[4] if lg else None)

                judge_verdict = None
                shadow_ok = None
                if resp_id:
                    cur.execute(
                        f"SELECT judge_verdict, served_ok FROM shadow_outcomes "
                        f"WHERE request_id = {ph} ORDER BY id DESC LIMIT 1",
                        (resp_id,),
                    )
                    sh = cur.fetchone()
                    if sh:
                        judge_verdict = sh[0]
                        shadow_ok = bool(sh[1]) if sh[1] is not None else None

                items.append(
                    {
                        "cache_entry_id": entry_id,
                        "response_id": resp_id,
                        "tenant_id": tid,
                        "quarantined_at": q_ts,
                        "reason": reason or "feedback",
                        "question": question,
                        "cached_from": cached_from,
                        "answer": answer,
                        "model": model,
                        "cache_similarity": float(lg[5]) if lg and lg[5] is not None else None,
                        "cache_reason": lg[6] if lg else None,
                        "judge_verdict": judge_verdict,
                        "shadow_served_ok": shadow_ok,
                        "latest_verdict": rv[0] if rv else None,
                        "reviewed_at": rv[2] if rv else None,
                        "review_notes": rv[3] if rv else None,
                    }
                )
            return items

        return list(self._run_sync(_do))

    def list_review_history(
        self,
        *,
        limit: int = 50,
        tenant_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """Return recent durable human review decisions."""
        lim = max(1, min(200, int(limit)))

        def _do(_conn: Any, cur: Any, dialect: str) -> list[dict[str, Any]]:
            ph = "%s" if dialect == "postgres" else "?"
            params: list[Any] = []
            where = ""
            if tenant_id is not None:
                where = f"WHERE tenant_id = {ph}"
                params.append(tenant_id)
            params.append(lim)
            cur.execute(
                f"SELECT id, ts, response_id, cache_entry_id, tenant_id, verdict, "
                f"served_ok, judge_verdict, shadow_served_ok, reviewer, notes, question, cached_from "
                f"FROM review_labels {where} ORDER BY id DESC LIMIT {ph}",
                tuple(params),
            )
            out: list[dict[str, Any]] = []
            for row in cur.fetchall():
                out.append(
                    {
                        "id": row[0],
                        "ts": row[1],
                        "response_id": row[2],
                        "cache_entry_id": row[3],
                        "tenant_id": row[4],
                        "verdict": row[5],
                        "served_ok": bool(row[6]) if row[6] is not None else None,
                        "judge_verdict": row[7],
                        "shadow_served_ok": bool(row[8]) if row[8] is not None else None,
                        "reviewer": row[9],
                        "notes": row[10],
                        "question": row[11],
                        "cached_from": row[12],
                    }
                )
            return out

        return list(self._run_sync(_do))

    def get_daily_shadow_spend(self, day_key: str | None = None) -> float:
        today = day_key or time.strftime("%Y-%m-%d", time.gmtime())

        def _do(_conn: Any, cur: Any, dialect: str) -> float:
            ph = "%s" if dialect == "postgres" else "?"
            cur.execute(
                f"SELECT COALESCE(SUM(cost_usd), 0.0) FROM shadow_outcomes WHERE day_key = {ph}",
                (today,),
            )
            row = cur.fetchone()
            return float(row[0] or 0.0) if row else 0.0

        return float(self._run_sync(_do))

    def query_logs(
        self,
        *,
        cursor: int | None = None,
        limit: int = 25,
        tier: str | None = None,
        cache_status: str | None = None,
        error_only: bool | None = None,
        tenant_id: str | None = None,
        since_ts: float | None = None,
        until_ts: float | None = None,
        search: str | None = None,
    ) -> dict[str, Any]:
        capped = max(1, min(int(limit), 200))

        def _do(_conn: Any, cur: Any, dialect: str) -> dict[str, Any]:
            ph = "%s" if dialect == "postgres" else "?"
            where: list[str] = []
            params: list[Any] = []
            if tier:
                where.append(f"model = {ph}")
                params.append(tier)
            if cache_status:
                cs = cache_status.strip().lower()
                if cs == "hit":
                    where.append(f"cache_hit = {ph}")
                    params.append(_bool_val(True, dialect))
                elif cs == "blocked":
                    where.append(f"cache_reason = {ph}")
                    params.append("blocked by slot guard")
                elif cs == "miss":
                    where.append(f"(cache_hit = {ph} OR cache_hit IS NULL)")
                    params.append(_bool_val(False, dialect))
            if error_only is True:
                where.append("error IS NOT NULL AND error != ''")
            elif error_only is False:
                where.append("(error IS NULL OR error = '')")
            if tenant_id:
                where.append(f"tenant_id = {ph}")
                params.append(tenant_id)
            if since_ts is not None:
                where.append(f"ts >= {ph}")
                params.append(float(since_ts))
            if until_ts is not None:
                where.append(f"ts <= {ph}")
                params.append(float(until_ts))
            if search:
                pat = f"%{search.strip().lower()}%"
                where.append(f"(LOWER(COALESCE(question, '')) LIKE {ph} OR LOWER(COALESCE(answer, '')) LIKE {ph})")
                params.extend([pat, pat])

            base_where = f" WHERE {' AND '.join(where)}" if where else ""
            cur.execute(f"SELECT COUNT(*) FROM request_logs{base_where}", tuple(params))
            total_matched = int((cur.fetchone() or (0,))[0] or 0)

            page_where = list(where)
            page_params = list(params)
            if cursor is not None:
                page_where.append(f"id < {ph}")
                page_params.append(int(cursor))
            pw_sql = f" WHERE {' AND '.join(page_where)}" if page_where else ""
            cols_sql = "id, " + ", ".join(_COLS)
            cur.execute(
                f"SELECT {cols_sql} FROM request_logs{pw_sql} ORDER BY id DESC LIMIT {ph}",
                tuple([*page_params, capped + 1]),
            )
            raw_rows = cur.fetchall()
            has_more = len(raw_rows) > capped
            trimmed = raw_rows[:capped]
            items: list[dict[str, Any]] = []
            last_id: int | None = None
            for row in trimmed:
                last_id = int(row[0])
                rec = dict(zip(("log_id", *_COLS), row))
                rec["cache_hit"] = bool(rec["cache_hit"]) if rec["cache_hit"] is not None else False
                rec["wrong_cache_hit"] = bool(rec["wrong_cache_hit"]) if rec["wrong_cache_hit"] is not None else False
                rec["correct"] = bool(rec["correct"]) if rec["correct"] is not None else None
                attempts_raw = rec.pop("attempts_json", None)
                try:
                    rec["attempts"] = json.loads(attempts_raw) if attempts_raw else []
                except Exception:
                    rec["attempts"] = []
                items.append(rec)
            next_cursor = last_id if has_more else None
            return {
                "items": items,
                "next_cursor": next_cursor,
                "has_more": has_more,
                "total_matched": total_matched,
            }

        return dict(self._run_sync(_do))

    def read_feedback_and_shadow(self, limit: int = 10_000) -> dict[str, list[dict[str, Any]]]:
        lim = max(1, int(limit))

        def _do(_conn: Any, cur: Any, dialect: str) -> dict[str, list[dict[str, Any]]]:
            ph = "%s" if dialect == "postgres" else "?"
            cur.execute(
                f"SELECT id, {', '.join(_FEEDBACK_COLS)} FROM feedback_events ORDER BY id ASC LIMIT {ph}",
                (lim,),
            )
            fb_rows = [dict(zip(("id", *_FEEDBACK_COLS), r)) for r in cur.fetchall()]
            for r in fb_rows:
                r["thumbs_down"] = bool(r["thumbs_down"]) if r["thumbs_down"] is not None else False
                r["cache_hit"] = bool(r["cache_hit"]) if r["cache_hit"] is not None else False
            cur.execute(
                f"SELECT id, {', '.join(_SHADOW_COLS)} FROM shadow_outcomes ORDER BY id ASC LIMIT {ph}",
                (lim,),
            )
            sh_rows = [dict(zip(("id", *_SHADOW_COLS), r)) for r in cur.fetchall()]
            for r in sh_rows:
                r["served_ok"] = bool(r["served_ok"]) if r["served_ok"] is not None else False
            return {"feedback": fb_rows, "shadow": sh_rows}

        return dict(self._run_sync(_do))

    def flush(self, timeout: float = 2.0) -> bool:
        if self._closed[0]:
            return True
        ev = threading.Event()
        self._queue.put(ev, timeout=timeout)
        return ev.wait(timeout=timeout)

    def clear_logs(self) -> None:
        """Delete request_logs rows on explicit dashboard reset while preserving durable feedback/quarantine."""

        def _do(conn: Any, cur: Any, _dialect: str) -> None:
            cur.execute("DELETE FROM request_logs")
            conn.commit()

        self._run_sync(_do)

    def close(self) -> None:
        _shutdown_worker(self._queue, self._thread, self._closed)
        self._finalizer.detach()


def build_log_store_from_config(cfg: dict[str, Any]) -> AsyncLogStore | None:
    db_url = os.environ.get("GATEWAY_LOG_DB_URL") or (cfg.get("logging") or {}).get("db_url")
    if not db_url:
        return None
    return AsyncLogStore(db_url=str(db_url))
