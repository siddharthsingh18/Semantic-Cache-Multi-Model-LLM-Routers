"""Live Redis Stack integration tests (run when REDIS_URL is set, e.g. in CI)."""

from __future__ import annotations

import os
import sys
import unittest
import uuid
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from gateway import Gateway  # noqa: E402
from gateway.cache import RedisCacheStore, SemanticCache, build_cache_store_from_config  # noqa: E402
from gateway.providers import Completion  # noqa: E402
from gateway.text import TFIDFEmbedder  # noqa: E402

_REDIS_URL = os.environ.get("REDIS_URL", "").strip()


@unittest.skipUnless(_REDIS_URL, "Set REDIS_URL to run live Redis Stack integration tests")
class TestRedisStackIntegration(unittest.IsolatedAsyncioTestCase):
    def _new_store(
        self,
        *,
        ttl_s: float | None = 60.0,
        max_entries: int | None = 100,
        tag: str | None = None,
    ) -> RedisCacheStore:
        uid = tag or uuid.uuid4().hex[:10]
        return RedisCacheStore(
            redis_url=_REDIS_URL,
            index_name=f"test_idx_{uid}",
            prefix=f"test_gw:{uid}:",
            lru_key=f"test_gw:{uid}:lru",
            ttl_s=ttl_s,
            max_entries=max_entries,
        )

    @staticmethod
    def _cleanup(store: RedisCacheStore) -> None:
        try:
            store.clear()
            store._client.execute_command("FT.DROPINDEX", store.index_name)
        except Exception:
            pass
        store.close()

    async def test_live_redis_hnsw_hit_slot_guard_and_restart_persistence(self) -> None:
        tag = uuid.uuid4().hex[:10]
        store1 = self._new_store(tag=tag)
        store2 = None
        emb = TFIDFEmbedder().fit(
            [
                "What is the monthly price of the Pro plan?",
                "What is the monthly price of the Team plan?",
            ]
        )
        calls = 0

        class MockProvider:
            async def complete(self, messages, params=None) -> Completion:
                nonlocal calls
                calls += 1
                return Completion(
                    text=f"answer-{calls}:{messages[-1]['content']}",
                    input_tokens=20,
                    output_tokens=10,
                    latency_ms=4.0,
                    model="small",
                )

        try:
            cfg = {
                "cache": {"threshold": 0.5, "ttl_s": 60, "max_entries": 100, "top_k": 5},
                "models": {
                    "small": {"usd_per_m_input": 0.5, "usd_per_m_output": 1.5, "base_latency_ms": 10},
                    "large": {"usd_per_m_input": 5.0, "usd_per_m_output": 15.0, "base_latency_ms": 20},
                },
            }
            p = MockProvider()
            gw1 = Gateway(
                providers={"small": p, "large": p},
                embedder=emb,
                config=cfg,
                policy="small",
                cache_store=store1,
                persist_logs=False,
            )
            r1 = await gw1.ask("What is the monthly price of the Pro plan?", tenant_id="acme")
            self.assertFalse(r1["cache_hit"])
            self.assertEqual(calls, 1)

            # Near-miss Team plan must hit vector KNN index cleanly and be blocked by slot guard
            r_miss = await gw1.ask("What is the monthly price of the Team plan?", tenant_id="acme")
            self.assertFalse(r_miss["cache_hit"])
            self.assertEqual(r_miss["cache_reason"], "blocked by slot guard")
            self.assertEqual(calls, 2)

            # Cross-tenant isolation inside RediSearch @namespace pre-filter
            r_other = await gw1.ask("What is the monthly price of the Pro plan?", tenant_id="globex")
            self.assertFalse(r_other["cache_hit"])
            self.assertEqual(calls, 3)

            # Simulate fresh gateway process pointing at same Redis Stack index & prefix
            store2 = self._new_store(tag=tag)
            gw2 = Gateway(
                providers={"small": p, "large": p},
                embedder=emb,
                config=cfg,
                policy="small",
                cache_store=store2,
                persist_logs=False,
            )
            r2 = await gw2.ask("What is the monthly price of the Pro plan?", tenant_id="acme")
            self.assertTrue(r2["cache_hit"])
            self.assertEqual(r2["answer"], r1["answer"])
            self.assertEqual(calls, 3)

            # Quarantine / purge removes entry from live Redis
            entry_id = r1["cache_entry_id"]
            self.assertIsNotNone(entry_id)
            self.assertTrue(gw2.purge_entry(str(entry_id)))
            r3 = await gw2.ask("What is the monthly price of the Pro plan?", tenant_id="acme")
            self.assertFalse(r3["cache_hit"])
            self.assertEqual(calls, 4)
        finally:
            if store2 is not None:
                store2.close()
            self._cleanup(store1)

    def test_build_cache_store_from_env_override_and_zero_vector_guard(self) -> None:
        old_backend = os.environ.get("GATEWAY_CACHE_BACKEND")
        os.environ["GATEWAY_CACHE_BACKEND"] = "redis"
        store = build_cache_store_from_config({"cache": {"backend": "memory", "ttl_s": 30, "max_entries": 50}})
        try:
            self.assertIsInstance(store, RedisCacheStore)
            assert isinstance(store, RedisCacheStore)
            # Zero-norm vector should safely return [] without RediSearch NaN issues
            sc = SemanticCache(store=store)
            val, sim, reason = sc.lookup("unknown tokens", np.zeros(8, dtype=np.float32), namespace="ns0")
            self.assertIsNone(val)
            self.assertEqual(sim, 0.0)
            self.assertEqual(reason, "empty")
        finally:
            if isinstance(store, RedisCacheStore):
                store.close()
            if old_backend is None:
                os.environ.pop("GATEWAY_CACHE_BACKEND", None)
            else:
                os.environ["GATEWAY_CACHE_BACKEND"] = old_backend

    async def test_redis_rate_limit_budget_and_quarantine_across_workers(self) -> None:
        import asyncio

        import redis  # type: ignore[import-not-found]

        from gateway.state_store import RedisBudgetStore, RedisQuarantineStore, RedisRateLimitStore

        uid = uuid.uuid4().hex[:10]
        client = redis.Redis.from_url(_REDIS_URL, decode_responses=False)
        try:
            rl = RedisRateLimitStore(client, prefix=f"test_rl:{uid}:")
            self.assertTrue(rl.check_rate_limit("key1", 2)[0])
            self.assertTrue(rl.check_rate_limit("key1", 2)[0])
            self.assertFalse(rl.check_rate_limit("key1", 2)[0])

            bstore = RedisBudgetStore(client, prefix=f"test_bud:{uid}:")

            async def _reserve():
                rid, ok = bstore.reserve_spend("k_cap", "2026-12", 0.010, 0.025)
                if ok:
                    await asyncio.sleep(0.01)
                    bstore.settle_spend(rid, 0.010)
                return ok

            outcomes = await asyncio.gather(*(_reserve() for _ in range(12)))
            self.assertEqual(sum(1 for ok in outcomes if ok), 2)
            self.assertLessEqual(bstore.get_monthly_spend("k_cap", "2026-12"), 0.025 + 1e-9)

            q1 = RedisQuarantineStore(client, set_key=f"test_q:{uid}")
            q2 = RedisQuarantineStore(client, set_key=f"test_q:{uid}")
            self.assertTrue(q1.quarantine("entry-alpha"))
            self.assertTrue(q2.is_quarantined("entry-alpha"))
            self.assertTrue(q2.unquarantine("entry-alpha"))
            self.assertFalse(q1.is_quarantined("entry-alpha"))
        finally:
            for pattern in (f"test_rl:{uid}:*", f"test_bud:{uid}:*", f"test_q:{uid}*"):
                keys = client.keys(pattern)
                if keys:
                    client.delete(*keys)
            client.close()
