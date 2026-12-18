"""Store interfaces for rate limits, spend budget reservations, and cache quarantine state.

Supports thread-safe in-memory / DB-backed implementations as well as atomic Redis Lua
implementations so multiple worker processes share rate limits, spend caps, and quarantine state.
"""

from __future__ import annotations

import os
import threading
import time
import uuid
from collections import deque
from collections.abc import Callable
from typing import TYPE_CHECKING, Any, Protocol, runtime_checkable

if TYPE_CHECKING:
    from .log_store import AsyncLogStore


_RL_LUA = """
local key = KEYS[1]
local now_ms = tonumber(ARGV[1])
local cutoff_ms = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local window_ms = tonumber(ARGV[4])
local member = ARGV[5]
redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff_ms)
local count = redis.call('ZCARD', key)
if count >= limit then
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local retry = math.ceil(window_ms / 1000)
    if oldest and oldest[2] then
        retry = math.max(1, math.ceil((tonumber(oldest[2]) + window_ms - now_ms) / 1000))
    end
    return {0, retry}
end
redis.call('ZADD', key, now_ms, member)
redis.call('PEXPIRE', key, window_ms + 1000)
return {1, 0}
"""

_BUDGET_RESERVE_LUA = """
local spent_key = KEYS[1]
local reserved_key = KEYS[2]
local res_key = KEYS[3]
local est_micros = tonumber(ARGV[1])
local cap_micros = tonumber(ARGV[2])
local res_payload = ARGV[3]
local ttl_s = tonumber(ARGV[4])
local spent = tonumber(redis.call('GET', spent_key) or '0')
local reserved = tonumber(redis.call('GET', reserved_key) or '0')
if cap_micros >= 0 and (spent + reserved + est_micros) > cap_micros then
    return 0
end
redis.call('INCRBY', reserved_key, est_micros)
redis.call('EXPIRE', reserved_key, ttl_s)
redis.call('SETEX', res_key, ttl_s, res_payload)
return 1
"""

_BUDGET_SETTLE_LUA = """
local res_key = KEYS[1]
local payload = redis.call('GET', res_key)
if not payload then
    return 0
end
redis.call('DEL', res_key)
local sep = string.find(payload, '|', 1, true)
local reserved_key = string.sub(payload, 1, sep - 1)
local rest = string.sub(payload, sep + 1)
local sep2 = string.find(rest, '|', 1, true)
local spent_key = string.sub(rest, 1, sep2 - 1)
local est_micros = tonumber(string.sub(rest, sep2 + 1))
local actual_micros = tonumber(ARGV[1])
local spent_ttl = tonumber(ARGV[2])
local cur_res = tonumber(redis.call('GET', reserved_key) or '0')
local new_res = math.max(0, cur_res - est_micros)
redis.call('SET', reserved_key, tostring(new_res))
if actual_micros > 0 then
    redis.call('INCRBY', spent_key, actual_micros)
    redis.call('EXPIRE', spent_key, spent_ttl)
end
return 1
"""


@runtime_checkable
class RateLimitStore(Protocol):
    def check_rate_limit(self, key_hash: str, rate_limit_rpm: int | None) -> tuple[bool, int]: ...


@runtime_checkable
class BudgetStore(Protocol):
    def reserve_spend(
        self,
        key_hash: str,
        month_key: str,
        est_cost_usd: float,
        cap_usd: float | None,
    ) -> tuple[str | None, bool]: ...

    def settle_spend(self, res_id: str | None, actual_cost_usd: float) -> None: ...

    def get_monthly_spend(self, key_hash: str, month_key: str) -> float: ...


@runtime_checkable
class QuarantineStore(Protocol):
    def quarantine(self, entry_id: str, reason: str = "feedback", tenant_id: str = "default") -> bool: ...

    def unquarantine(self, entry_id: str) -> bool: ...

    def is_quarantined(self, entry_id: str) -> bool: ...

    def list_quarantined(self) -> set[str]: ...


class InMemoryRateLimitStore:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._windows: dict[str, deque[float]] = {}

    def check_rate_limit(self, key_hash: str, rate_limit_rpm: int | None) -> tuple[bool, int]:
        if rate_limit_rpm is None:
            return True, 0
        now = self._clock()
        cutoff = now - 60.0
        with self._lock:
            win = self._windows.setdefault(key_hash, deque())
            while win and win[0] <= cutoff:
                win.popleft()
            if len(win) >= rate_limit_rpm:
                retry_after = max(1, int(round(60.0 - (now - win[0]) + 0.5)))
                return False, retry_after
            win.append(now)
            return True, 0


class RedisRateLimitStore:
    """Atomic Redis sliding-window rate limiter using a Lua ZSET script (with INCR+EXPIRE fallback)."""

    def __init__(
        self,
        client: Any,
        prefix: str = "llm_gw:rl:",
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.client = client
        self.prefix = prefix
        self._clock = clock

    def check_rate_limit(self, key_hash: str, rate_limit_rpm: int | None) -> tuple[bool, int]:
        if rate_limit_rpm is None:
            return True, 0
        now_ms = int(self._clock() * 1000)
        cutoff_ms = now_ms - 60_000
        key = f"{self.prefix}{key_hash}"
        member = f"{now_ms}:{uuid.uuid4().hex[:10]}"
        try:
            res = self.client.eval(_RL_LUA, 1, key, now_ms, cutoff_ms, int(rate_limit_rpm), 60_000, member)
            allowed = bool(int(res[0]))
            retry = int(res[1]) if len(res) > 1 else 0
            return allowed, retry
        except AttributeError:
            # Minimal fallback client without Lua eval: atomic INCR + EXPIRE per minute bucket
            bucket = f"{key}:{now_ms // 60_000}"
            count = int(self.client.incr(bucket))
            if count == 1:
                self.client.expire(bucket, 65)
            if count > rate_limit_rpm:
                retry = max(1, 60 - int((now_ms // 1000) % 60))
                return False, retry
            return True, 0


class InMemoryBudgetStore:
    """Thread-safe in-memory reservation layer backed by SQLite/PostgreSQL spend persistence."""

    def __init__(
        self,
        read_spent_fn: Callable[[str, str], float] | None = None,
        write_spent_fn: Callable[[str, str, float], None] | None = None,
    ) -> None:
        self._lock = threading.Lock()
        self._read_spent_fn = read_spent_fn
        self._write_spent_fn = write_spent_fn
        self._spent: dict[tuple[str, str], float] = {}
        self._reserved: dict[tuple[str, str], float] = {}
        self._reservations: dict[str, tuple[str, str, float]] = {}

    def _get_spent_locked(self, key_hash: str, month_key: str) -> float:
        if self._read_spent_fn is not None:
            return float(self._read_spent_fn(key_hash, month_key))
        return self._spent.get((key_hash, month_key), 0.0)

    def reserve_spend(
        self,
        key_hash: str,
        month_key: str,
        est_cost_usd: float,
        cap_usd: float | None,
    ) -> tuple[str | None, bool]:
        reserve_amt = max(0.0, float(est_cost_usd))
        with self._lock:
            spent = self._get_spent_locked(key_hash, month_key)
            reserved = self._reserved.get((key_hash, month_key), 0.0)
            if cap_usd is not None and (spent + reserved + reserve_amt) > float(cap_usd) + 1e-12:
                return None, False
            res_id = uuid.uuid4().hex
            self._reserved[(key_hash, month_key)] = reserved + reserve_amt
            self._reservations[res_id] = (key_hash, month_key, reserve_amt)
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
            new_spent = self._get_spent_locked(key_hash, month_key) + actual
            if self._write_spent_fn is not None:
                self._write_spent_fn(key_hash, month_key, new_spent)
            else:
                self._spent[(key_hash, month_key)] = new_spent

    def get_monthly_spend(self, key_hash: str, month_key: str) -> float:
        with self._lock:
            return self._get_spent_locked(key_hash, month_key)


class RedisBudgetStore:
    """Atomic Redis spend reservation & settlement using integer micro-dollar Lua scripts."""

    def __init__(self, client: Any, prefix: str = "llm_gw:budget:") -> None:
        self.client = client
        self.prefix = prefix

    @staticmethod
    def _to_micros(usd: float) -> int:
        return max(0, int(round(float(usd) * 1_000_000)))

    def reserve_spend(
        self,
        key_hash: str,
        month_key: str,
        est_cost_usd: float,
        cap_usd: float | None,
    ) -> tuple[str | None, bool]:
        est_micros = self._to_micros(est_cost_usd)
        cap_micros = self._to_micros(cap_usd) if cap_usd is not None else -1
        spent_key = f"{self.prefix}spent:{key_hash}:{month_key}"
        reserved_key = f"{self.prefix}resv:{key_hash}:{month_key}"
        res_id = uuid.uuid4().hex
        res_key = f"{self.prefix}res:{res_id}"
        payload = f"{reserved_key}|{spent_key}|{est_micros}"
        ok = self.client.eval(
            _BUDGET_RESERVE_LUA,
            3,
            spent_key,
            reserved_key,
            res_key,
            est_micros,
            cap_micros,
            payload,
            3600,
        )
        if int(ok) != 1:
            return None, False
        return res_id, True

    def settle_spend(self, res_id: str | None, actual_cost_usd: float) -> None:
        if not res_id:
            return
        res_key = f"{self.prefix}res:{res_id}"
        actual_micros = self._to_micros(actual_cost_usd)
        self.client.eval(_BUDGET_SETTLE_LUA, 1, res_key, actual_micros, 45 * 86_400)

    def get_monthly_spend(self, key_hash: str, month_key: str) -> float:
        spent_key = f"{self.prefix}spent:{key_hash}:{month_key}"
        raw = self.client.get(spent_key)
        if raw is None:
            return 0.0
        val = int(raw.decode("utf-8") if isinstance(raw, bytes) else raw)
        return val / 1_000_000.0


class InMemoryQuarantineStore:
    """In-memory quarantine set synchronized with durable AsyncLogStore persistence."""

    def __init__(self, log_store: AsyncLogStore | None = None) -> None:
        self._lock = threading.Lock()
        self._log_store = log_store
        self._entries: set[str] = log_store.load_quarantined_entries() if log_store is not None else set()

    def attach_log_store(self, log_store: AsyncLogStore | None) -> None:
        with self._lock:
            self._log_store = log_store
            if log_store is not None:
                self._entries |= log_store.load_quarantined_entries()

    def quarantine(self, entry_id: str, reason: str = "feedback", tenant_id: str = "default") -> bool:
        if not entry_id:
            return False
        with self._lock:
            is_new = entry_id not in self._entries
            self._entries.add(entry_id)
            ls = self._log_store
        if ls is not None:
            ls.record_quarantine(entry_id, reason=reason, tenant_id=tenant_id)
        return is_new

    def unquarantine(self, entry_id: str) -> bool:
        with self._lock:
            existed = entry_id in self._entries
            self._entries.discard(entry_id)
            ls = self._log_store
        if ls is not None:
            ls.remove_quarantine(entry_id)
        return existed

    def is_quarantined(self, entry_id: str) -> bool:
        with self._lock:
            return entry_id in self._entries

    def list_quarantined(self) -> set[str]:
        with self._lock:
            return set(self._entries)


class RedisQuarantineStore:
    """Cross-worker quarantine store backed by Redis SET plus optional durable log_store sync."""

    def __init__(
        self,
        client: Any,
        log_store: AsyncLogStore | None = None,
        set_key: str = "llm_gw:quarantined_entries",
    ) -> None:
        self.client = client
        self.set_key = set_key
        self._log_store = log_store
        if log_store is not None:
            existing = log_store.load_quarantined_entries()
            if existing:
                self.client.sadd(self.set_key, *existing)

    def quarantine(self, entry_id: str, reason: str = "feedback", tenant_id: str = "default") -> bool:
        if not entry_id:
            return False
        added = int(self.client.sadd(self.set_key, entry_id))
        if self._log_store is not None:
            self._log_store.record_quarantine(entry_id, reason=reason, tenant_id=tenant_id)
        return added > 0

    def unquarantine(self, entry_id: str) -> bool:
        removed = int(self.client.srem(self.set_key, entry_id))
        if self._log_store is not None:
            self._log_store.remove_quarantine(entry_id)
        return removed > 0

    def is_quarantined(self, entry_id: str) -> bool:
        return bool(self.client.sismember(self.set_key, entry_id))

    def list_quarantined(self) -> set[str]:
        members = self.client.smembers(self.set_key) or ()
        return {m.decode("utf-8") if isinstance(m, bytes) else str(m) for m in members}


def resolve_redis_client(cfg: dict[str, Any] | None = None, redis_url: str | None = None) -> Any | None:
    """Return a connected redis-py client if REDIS_URL or config redis URL is configured."""
    url = (
        redis_url
        or os.environ.get("REDIS_URL")
        or ((cfg or {}).get("state") or {}).get("redis_url")
        or ((cfg or {}).get("cache") or {}).get("redis_url")
    )
    if not url:
        return None
    try:
        import redis  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError("Redis URL configured for state store but 'redis' package is not installed") from exc
    return redis.Redis.from_url(url, decode_responses=False)
