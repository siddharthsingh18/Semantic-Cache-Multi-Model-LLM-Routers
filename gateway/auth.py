"""Hashed API key registry, tenant resolution, per-key rate limits, and race-safe spend caps."""

from __future__ import annotations

import hashlib
import hmac
import threading
import time
import uuid
import weakref
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from .log_store import _open_db

_AUTH_SQLITE_DDL = (
    """
    CREATE TABLE IF NOT EXISTS api_keys (
        key_hash TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        rate_limit_rpm INTEGER,
        monthly_spend_cap_usd REAL,
        active INTEGER NOT NULL,
        created_at REAL NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS monthly_spend (
        key_hash TEXT NOT NULL,
        month_key TEXT NOT NULL,
        spent_usd REAL NOT NULL,
        PRIMARY KEY (key_hash, month_key)
    )
    """,
)

_AUTH_PG_DDL = (
    """
    CREATE TABLE IF NOT EXISTS api_keys (
        key_hash TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        rate_limit_rpm INTEGER,
        monthly_spend_cap_usd DOUBLE PRECISION,
        active BOOLEAN NOT NULL,
        created_at DOUBLE PRECISION NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS monthly_spend (
        key_hash TEXT NOT NULL,
        month_key TEXT NOT NULL,
        spent_usd DOUBLE PRECISION NOT NULL,
        PRIMARY KEY (key_hash, month_key)
    )
    """,
)


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class KeyRecord:
    key_hash: str
    tenant_id: str
    rate_limit_rpm: int | None
    monthly_spend_cap_usd: float | None
    active: bool = True


def _close_auth_db(conn_box: list[Any]) -> None:
    conn = conn_box[0]
    if conn is not None:
        conn_box[0] = None
        try:
            conn.close()
        except Exception:
            pass


class ApiKeyStore:
    """Thread-safe API key store backed by SQLite or PostgreSQL."""

    def __init__(
        self,
        db_url: str = "sqlite:///:memory:",
        clock: Callable[[], float] = time.monotonic,
        wall_clock: Callable[[], float] = time.time,
        connect_fn: Callable[[str], Any] | None = None,
    ) -> None:
        self.db_url = db_url
        self._clock = clock
        self._wall_clock = wall_clock
        self._lock = threading.Lock()
        conn, self.dialect = _open_db(db_url, connect_fn)
        self._conn_box: list[Any] = [conn]
        self._ph = "%s" if self.dialect == "postgres" else "?"
        cur = conn.cursor()
        try:
            for ddl in _AUTH_PG_DDL if self.dialect == "postgres" else _AUTH_SQLITE_DDL:
                cur.execute(ddl)
            conn.commit()
        finally:
            cur.close()
        self._finalizer = weakref.finalize(self, _close_auth_db, self._conn_box)

        # In-memory sliding rate windows & inflight spend reservations guarded by self._lock
        self._rate_windows: dict[str, deque[float]] = {}
        self._reserved: dict[tuple[str, str], float] = {}
        self._reservations: dict[str, tuple[str, str, float]] = {}

    @property
    def _conn(self) -> Any:
        return self._conn_box[0]

    def _month_key(self) -> str:
        return time.strftime("%Y-%m", time.gmtime(self._wall_clock()))

    def create_key(
        self,
        raw_key: str,
        tenant_id: str,
        rate_limit_rpm: int | None = None,
        monthly_spend_cap_usd: float | None = None,
        active: bool = True,
    ) -> KeyRecord:
        khash = hash_api_key(raw_key)
        now = self._wall_clock()
        act_val: Any = bool(active) if self.dialect == "postgres" else int(bool(active))
        with self._lock:
            cur = self._conn.cursor()
            try:
                if self.dialect == "postgres":
                    cur.execute(
                        "INSERT INTO api_keys "
                        "(key_hash, tenant_id, rate_limit_rpm, monthly_spend_cap_usd, active, created_at) "
                        f"VALUES ({self._ph}, {self._ph}, {self._ph}, {self._ph}, {self._ph}, {self._ph}) "
                        "ON CONFLICT (key_hash) DO UPDATE SET tenant_id=EXCLUDED.tenant_id, "
                        "rate_limit_rpm=EXCLUDED.rate_limit_rpm, "
                        "monthly_spend_cap_usd=EXCLUDED.monthly_spend_cap_usd, "
                        "active=EXCLUDED.active",
                        (khash, tenant_id, rate_limit_rpm, monthly_spend_cap_usd, act_val, now),
                    )
                else:
                    cur.execute(
                        "INSERT OR REPLACE INTO api_keys "
                        "(key_hash, tenant_id, rate_limit_rpm, monthly_spend_cap_usd, active, created_at) "
                        f"VALUES ({self._ph}, {self._ph}, {self._ph}, {self._ph}, {self._ph}, {self._ph})",
                        (khash, tenant_id, rate_limit_rpm, monthly_spend_cap_usd, act_val, now),
                    )
                self._conn.commit()
            finally:
                cur.close()
        return KeyRecord(
            key_hash=khash,
            tenant_id=tenant_id,
            rate_limit_rpm=rate_limit_rpm,
            monthly_spend_cap_usd=monthly_spend_cap_usd,
            active=active,
        )

    def has_keys(self) -> bool:
        with self._lock:
            cur = self._conn.cursor()
            try:
                cur.execute("SELECT COUNT(*) FROM api_keys")
                row = cur.fetchone()
                return bool(row and row[0] > 0)
            finally:
                cur.close()

    def authenticate(self, raw_key: str) -> KeyRecord | None:
        if not raw_key:
            return None
        candidate_hash = hash_api_key(raw_key)
        with self._lock:
            cur = self._conn.cursor()
            try:
                cur.execute(
                    f"SELECT key_hash, tenant_id, rate_limit_rpm, monthly_spend_cap_usd, active "
                    f"FROM api_keys WHERE key_hash = {self._ph}",
                    (candidate_hash,),
                )
                row = cur.fetchone()
            finally:
                cur.close()
        if not row or not hmac.compare_digest(str(row[0]), candidate_hash):
            return None
        if not bool(row[4]):
            return None
        return KeyRecord(
            key_hash=str(row[0]),
            tenant_id=str(row[1]),
            rate_limit_rpm=int(row[2]) if row[2] is not None else None,
            monthly_spend_cap_usd=float(row[3]) if row[3] is not None else None,
            active=bool(row[4]),
        )

    def check_rate_limit(self, key: KeyRecord) -> tuple[bool, int]:
        if key.rate_limit_rpm is None:
            return True, 0
        now = self._clock()
        cutoff = now - 60.0
        with self._lock:
            win = self._rate_windows.setdefault(key.key_hash, deque())
            while win and win[0] <= cutoff:
                win.popleft()
            if len(win) >= key.rate_limit_rpm:
                retry_after = max(1, int(round(60.0 - (now - win[0]) + 0.5)))
                return False, retry_after
            win.append(now)
            return True, 0

    def _read_spent_locked(self, key_hash: str, month_key: str) -> float:
        cur = self._conn.cursor()
        try:
            cur.execute(
                f"SELECT spent_usd FROM monthly_spend WHERE key_hash = {self._ph} AND month_key = {self._ph}",
                (key_hash, month_key),
            )
            row = cur.fetchone()
            return float(row[0]) if row else 0.0
        finally:
            cur.close()

    def reserve_spend(self, key: KeyRecord, est_cost_usd: float) -> tuple[str | None, bool]:
        """Atomically reserve estimated cost against the key's monthly spend cap."""
        month_key = self._month_key()
        reserve_amt = max(0.0, float(est_cost_usd))
        with self._lock:
            spent = self._read_spent_locked(key.key_hash, month_key)
            reserved = self._reserved.get((key.key_hash, month_key), 0.0)
            cap = key.monthly_spend_cap_usd
            if cap is not None and (spent + reserved + reserve_amt) > cap + 1e-12:
                return None, False
            res_id = uuid.uuid4().hex
            self._reserved[(key.key_hash, month_key)] = reserved + reserve_amt
            self._reservations[res_id] = (key.key_hash, month_key, reserve_amt)
            return res_id, True

    def settle_spend(self, res_id: str | None, actual_cost_usd: float) -> None:
        if not res_id:
            return
        actual = max(0.0, float(actual_cost_usd))
        with self._lock:
            info = self._reservations.pop(res_id, None)
            if info is None:
                return
            key_hash, month_key, est = info
            cur_res = self._reserved.get((key_hash, month_key), 0.0)
            self._reserved[(key_hash, month_key)] = max(0.0, cur_res - est)
            if actual <= 0.0:
                return
            prev_spent = self._read_spent_locked(key_hash, month_key)
            new_spent = prev_spent + actual
            cur = self._conn.cursor()
            try:
                if self.dialect == "postgres":
                    cur.execute(
                        f"INSERT INTO monthly_spend (key_hash, month_key, spent_usd) "
                        f"VALUES ({self._ph}, {self._ph}, {self._ph}) "
                        f"ON CONFLICT (key_hash, month_key) DO UPDATE SET spent_usd = {self._ph}",
                        (key_hash, month_key, new_spent, new_spent),
                    )
                else:
                    cur.execute(
                        f"INSERT OR REPLACE INTO monthly_spend (key_hash, month_key, spent_usd) "
                        f"VALUES ({self._ph}, {self._ph}, {self._ph})",
                        (key_hash, month_key, new_spent),
                    )
                self._conn.commit()
            finally:
                cur.close()

    def get_monthly_spend(self, raw_key: str) -> float:
        khash = hash_api_key(raw_key)
        month_key = self._month_key()
        with self._lock:
            return self._read_spent_locked(khash, month_key)

    def dump_raw_records(self) -> list[dict[str, Any]]:
        with self._lock:
            cur = self._conn.cursor()
            try:
                cur.execute(
                    "SELECT key_hash, tenant_id, rate_limit_rpm, monthly_spend_cap_usd, active, created_at "
                    "FROM api_keys"
                )
                rows = cur.fetchall()
            finally:
                cur.close()
        return [
            {
                "key_hash": r[0],
                "tenant_id": r[1],
                "rate_limit_rpm": r[2],
                "monthly_spend_cap_usd": r[3],
                "active": bool(r[4]),
                "created_at": r[5],
            }
            for r in rows
        ]

    def close(self) -> None:
        _close_auth_db(self._conn_box)
        self._finalizer.detach()
