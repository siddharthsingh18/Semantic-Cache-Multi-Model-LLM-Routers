"""Run:  python -m unittest discover tests -v"""

import asyncio
import gc
import json
import os
import sys
import tempfile
import time
import unittest
import warnings
from collections import deque
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from experimental.router import Router  # noqa: E402
from gateway import Gateway  # noqa: E402
from gateway.cache import slots  # noqa: E402
from gateway.evaluator import SimulatedEvaluator  # noqa: E402


class TestSlotGuard(unittest.TestCase):
    def test_different_plan_is_blocked(self):
        self.assertNotEqual(slots("What is the price of the Pro plan?"), slots("What is the price of the Team plan?"))

    def test_cancel_vs_pause_is_blocked(self):
        self.assertNotEqual(
            slots("How do I cancel my subscription?"), slots("How do I pause my subscription instead of cancelling?")
        )

    def test_different_numbers_blocked(self):
        self.assertNotEqual(slots("cost gap for 5 seats"), slots("cost gap for 12 seats"))

    def test_synonyms_and_noise_still_match(self):
        self.assertEqual(slots("How much does Pro cost per month?"), slots("hi, what's the price of pro? thanks"))

    def test_from_to_direction_is_preserved(self):
        self.assertNotEqual(
            slots("How do I upgrade from Pro to Team?"),
            slots("How do I upgrade from Team to Pro?"),
        )

    def test_notify_does_not_trigger_not_intent(self):
        intents = slots("notify me")[2]
        self.assertNotIn("not", intents)

    def test_comma_number_is_single_and_units_differ(self):
        nums = slots("1,000 users")[1]
        self.assertEqual(len(nums), 1)
        self.assertNotEqual(slots("1 GB"), slots("1 TB"))
        self.assertEqual(slots("1 TB"), slots("1000 GB"))
        self.assertEqual(slots("1500 MB storage"), slots("1.5 GB storage"))

    def test_target_unit_mismatch_blocked_without_number(self):
        from gateway.slots import stage1_compatible

        q1 = "What is the speed of sound in m/s?"
        q2 = "What is the speed of sound in km/h?"
        self.assertFalse(stage1_compatible(slots(q1), slots(q2), text_a=q1, text_b=q2))
        self.assertFalse(
            stage1_compatible(
                slots("Show average latency in ms"),
                slots("Show average latency in seconds"),
                text_a="Show average latency in ms",
                text_b="Show average latency in seconds",
            )
        )
        self.assertTrue(
            stage1_compatible(
                slots("What is the speed in meters per second?"),
                slots("What is the speed in m/s?"),
                text_a="What is the speed in meters per second?",
                text_b="What is the speed in m/s?",
            )
        )
        self.assertTrue(
            stage1_compatible(
                slots("How much does Pro cost per month?"),
                slots("What is the monthly price of Pro?"),
                text_a="How much does Pro cost per month?",
                text_b="What is the monthly price of Pro?",
            )
        )


class TestGateway(unittest.IsolatedAsyncioTestCase):
    async def test_paraphrase_with_noise_hits_cache(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway()
        await ev.ask(g, "How much does Pro cost per month?")
        r = await ev.ask(g, "Hello! how much does pro cost per month thx")
        self.assertTrue(r["cache_hit"])
        self.assertFalse(r["wrong_cache_hit"])
        self.assertEqual(r["cost_usd"], 0.0)

    async def test_greeting_hey_team_does_not_false_block_pro_cache_hit(self):
        """Context exclusion rule prevents 'hey team' greeting from matching the Team plan."""
        ev = SimulatedEvaluator()
        g = ev.build_gateway()
        await ev.ask(g, "How much does Pro cost per month?")
        r = await ev.ask(g, "hey team, how much does pro cost per month thx")
        self.assertTrue(r["cache_hit"])
        self.assertFalse(r["wrong_cache_hit"])
        self.assertEqual(r["cost_usd"], 0.0)

    async def test_guard_prevents_wrong_plan_answer(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway()
        await ev.ask(g, "How much does Pro cost per month?")
        r = await ev.ask(g, "How much does Team cost per month?")
        self.assertFalse(r["cache_hit"])
        self.assertEqual(r["cache_reason"], "blocked by slot guard")

    async def test_without_guard_the_same_case_is_a_wrong_hit(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway(guard=False)
        await ev.ask(g, "How much does Pro cost per month?")
        self.assertTrue((await ev.ask(g, "How much does Team cost per month?"))["wrong_cache_hit"])

    async def test_guard_blocks_reversed_from_to_upgrade(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway()
        await ev.ask(g, "How do I upgrade from Pro to Team?")
        r = await ev.ask(g, "How do I upgrade from Team to Pro?")
        self.assertFalse(r["cache_hit"])
        self.assertEqual(r["cache_reason"], "blocked by slot guard")

    async def test_guard_blocks_meaningful_oov_words(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway()
        await ev.ask(g, "How much does Pro cost per month?")
        r = await ev.ask(g, "How much does Pro cost per month for nonprofits in Germany?")
        self.assertFalse(r["cache_hit"])
        self.assertEqual(r["cache_reason"], "blocked by slot guard")

        g2 = ev.build_gateway()
        await ev.ask(g2, "How much does Pro cost per month for nonprofits in Germany?")
        r2 = await ev.ask(g2, "How much does Pro cost per month?")
        self.assertFalse(r2["cache_hit"])
        self.assertEqual(r2["cache_reason"], "blocked by slot guard")

    async def test_router_sends_comparison_to_large_and_lookup_to_small(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway(use_cache=False)
        r = await ev.ask(
            g,
            "Recommend the most affordable plan for 15 users who need 150 GB and SSO, and explain the choice.",
        )
        self.assertEqual(r["model"], "large")
        self.assertEqual((await ev.ask(g, "What is the API limit for Pro?"))["model"], "small")

    async def test_cost_accounting(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway(use_cache=False, policy="large")
        r = await ev.ask(g, "What is the API limit for Pro?")
        m = g.cfg["models"]["large"]
        expect = r["input_tokens"] / 1e6 * m["usd_per_m_input"] + r["output_tokens"] / 1e6 * m["usd_per_m_output"]
        self.assertAlmostEqual(r["cost_usd"], expect)

    async def test_simulation_is_deterministic(self):
        ev = SimulatedEvaluator()
        a = await ev.ask(ev.build_gateway(use_cache=False), "Pro vs Team storage?")
        b = await ev.ask(ev.build_gateway(use_cache=False), "Pro vs Team storage?")
        self.assertEqual(
            (a["model"], a["correct"], round(a["latency_ms"], 6)), (b["model"], b["correct"], round(b["latency_ms"], 6))
        )


class TestAsyncConcurrency(unittest.IsolatedAsyncioTestCase):
    async def test_concurrent_requests_overlap_with_sleeping_provider(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway(use_cache=True)
        active = 0
        max_active = 0
        calls = 0

        class SleepingProvider:
            def __init__(self, inner):
                self.inner = inner

            async def complete(self, messages, params=None):
                nonlocal active, max_active, calls
                assert not g._cache_lock.locked()
                assert not g._log_lock.locked()
                assert not g._inflight_lock.locked()
                active += 1
                max_active = max(max_active, active)
                calls += 1
                await asyncio.sleep(0.08)
                active -= 1
                return await self.inner.complete(messages, params)

        g.models = {k: SleepingProvider(v) for k, v in g.models.items()}
        questions = [
            "What is the price of the Free plan?",
            "What is the price of the Starter plan?",
            "What is the price of the Pro plan?",
            "What is the price of the Team plan?",
            "What is the price of the Enterprise plan?",
            "How do I cancel my subscription?",
        ]
        t0 = time.perf_counter()
        results = await asyncio.gather(*(g.ask(q) for q in questions))
        elapsed = time.perf_counter() - t0
        self.assertEqual(len(results), 6)
        self.assertEqual(calls, 6)
        self.assertGreater(max_active, 1)
        self.assertLess(elapsed, 0.35)

    async def test_singleflight_coalesces_50_identical_cache_misses(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway(use_cache=True)
        calls = 0

        class SleepingProvider:
            def __init__(self, inner):
                self.inner = inner

            async def complete(self, messages, params=None):
                nonlocal calls
                calls += 1
                await asyncio.sleep(0.06)
                return await self.inner.complete(messages, params)

        g.models = {k: SleepingProvider(v) for k, v in g.models.items()}
        q = "How much does Pro cost per month?"
        results = await asyncio.gather(*(g.ask(q) for _ in range(50)))
        self.assertEqual(calls, 1)
        self.assertEqual(len(results), 50)
        self.assertEqual(len({r["answer"] for r in results}), 1)
        self.assertEqual(sum(1 for r in results if not r["cache_hit"]), 1)
        self.assertEqual(sum(1 for r in results if r["cache_hit"]), 49)

    async def test_coalescing_key_distinguishes_answer_affecting_params(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway(use_cache=True)
        calls = 0

        class SleepingProvider:
            def __init__(self, inner):
                self.inner = inner

            async def complete(self, messages, params=None):
                nonlocal calls
                calls += 1
                await asyncio.sleep(0.05)
                return await self.inner.complete(messages, params)

        g.models = {k: SleepingProvider(v) for k, v in g.models.items()}

        async def ask_with_policy(policy: str, q: str):
            g.policy = policy
            return await g.ask(q)

        # First call uses small, second (while first is in-flight) switches to large: key must differ
        t1 = asyncio.create_task(ask_with_policy("small", "How much does Pro cost per month?"))
        await asyncio.sleep(0.01)
        t2 = asyncio.create_task(ask_with_policy("large", "How much does Pro cost per month?"))
        r1, r2 = await asyncio.gather(t1, t2)
        self.assertEqual(calls, 2)
        self.assertNotEqual(r1["model"], r2["model"])

    async def test_bounded_log_deque(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway(use_cache=False, max_log=4)
        for p in ["Free", "Starter", "Pro", "Team", "Enterprise", "Pro"]:
            await g.ask(f"What is the price of the {p} plan?")
        self.assertIsInstance(g.log, deque)
        self.assertEqual(len(g.log), 4)


class TestServerAPI(unittest.TestCase):
    def test_all_routes_and_shapes(self):
        from fastapi.testclient import TestClient

        import server

        with TestClient(server.app) as client:
            r_health = client.get("/healthz")
            self.assertEqual(r_health.status_code, 200)
            self.assertEqual(r_health.json(), {"status": "ok"})

            r_root = client.get("/")
            self.assertEqual(r_root.status_code, 200)
            self.assertIn("LLM Gateway", r_root.text)

            r_js = client.get("/app.js")
            self.assertEqual(r_js.status_code, 200)

            r_ex = client.get("/api/examples")
            self.assertEqual(r_ex.status_code, 200)
            self.assertIsInstance(r_ex.json(), list)
            self.assertGreater(len(r_ex.json()), 0)

            old_admin = os.environ.get("GATEWAY_ADMIN_TOKEN")
            os.environ["GATEWAY_ADMIN_TOKEN"] = "test-admin-secret"
            try:
                self.assertEqual(client.post("/api/reset", json={"guard": True}).status_code, 401)
                self.assertEqual(client.post("/api/replay", json={"n": 10}).status_code, 401)
                admin_hdrs = {"X-Admin-Token": "test-admin-secret"}

                r_reset = client.post("/api/reset", headers=admin_hdrs, json={"guard": True})
                self.assertEqual(r_reset.status_code, 200)
                self.assertEqual(r_reset.json(), {"ok": True})

                r_stats_empty = client.get("/api/stats")
                self.assertEqual(r_stats_empty.status_code, 200)
                self.assertEqual(r_stats_empty.json(), {"n": 0})

                r_bad = client.post("/api/ask", json={"question": "   "})
                self.assertEqual(r_bad.status_code, 400)
                self.assertEqual(r_bad.json(), {"error": "empty question"})

                r_ask = client.post("/api/ask", json={"question": "How much does Pro cost per month?"})
                self.assertEqual(r_ask.status_code, 200)
                ask_body = r_ask.json()
                for key in ("question", "model", "answer", "cost_usd", "baseline_cost_usd", "latency_ms", "cache_hit"):
                    self.assertIn(key, ask_body)

                r_replay = client.post("/api/replay", headers=admin_hdrs, json={"n": 10})
                self.assertEqual(r_replay.status_code, 200)
                self.assertEqual(r_replay.json(), {"ok": True, "n": 10})
            finally:
                if old_admin is None:
                    os.environ.pop("GATEWAY_ADMIN_TOKEN", None)
                else:
                    os.environ["GATEWAY_ADMIN_TOKEN"] = old_admin

            r_stats = client.get("/api/stats")
            self.assertEqual(r_stats.status_code, 200)
            s = r_stats.json()
            self.assertEqual(s["n"], 11)
            for key in (
                "cost",
                "baseline",
                "savings",
                "hit_rate",
                "p50",
                "p95",
                "accuracy",
                "split",
                "cum_cost",
                "cum_base",
                "latencies",
                "guard",
            ):
                self.assertIn(key, s)

            r_log = client.get("/api/log")
            self.assertEqual(r_log.status_code, 200)
            self.assertEqual(len(r_log.json()), 11)

    def test_dashboard_live_mode_reports_not_measured(self):
        from fastapi.testclient import TestClient

        import server
        from gateway.providers import Completion

        class LiveFakeProvider:
            def __init__(self, name: str) -> None:
                self.name = name

            async def complete(self, messages, params=None) -> Completion:
                return Completion(
                    text=f"live reply to {messages[-1]['content']}",
                    input_tokens=100,
                    output_tokens=20,
                    latency_ms=12.0,
                    finish_reason="stop",
                    model=f"live-{self.name}",
                )

        with server.STATE_LOCK:
            old_ev, old_gw = server.STATE.get("ev"), server.STATE["gw"]
            server.STATE["ev"] = None
            server.STATE["gw"] = Gateway(
                providers={"small": LiveFakeProvider("small"), "large": LiveFakeProvider("large")}
            )
        try:
            with TestClient(server.app) as client:
                r_ask = client.post("/api/ask", json={"question": "Any arbitrary live question?"})
                self.assertEqual(r_ask.status_code, 200)
                body = r_ask.json()
                self.assertIsNone(body["correct"])
                self.assertTrue(body["baseline_cost_estimated"])

                r_stats = client.get("/api/stats")
                self.assertEqual(r_stats.status_code, 200)
                s = r_stats.json()
                self.assertIsNone(s["accuracy"])
                self.assertTrue(s["baseline_cost_estimated"])

                src_files = [
                    p
                    for p in (ROOT / "frontend" / "src").rglob("*.ts*")
                    if p.suffix in (".ts", ".tsx")
                    and not p.name.endswith((".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx"))
                    and not any(part in ("__tests__", "tests", "test") for part in p.parts[:-1])
                ]
                self.assertTrue(src_files, "Expected TypeScript/TSX source files under frontend/src")
                file_texts = {p: p.read_text(encoding="utf-8") for p in src_files}
                matching_not_measured = [p for p, txt in file_texts.items() if "not measured" in txt]
                self.assertTrue(
                    matching_not_measured,
                    "Expected live-mode 'not measured' accuracy label in non-test frontend/src source",
                )
                matching_est = [p for p, txt in file_texts.items() if "baseline_cost_estimated" in txt]
                self.assertTrue(
                    any("overview" in p.parts for p in matching_est),
                    "Expected Overview frontend source to handle baseline_cost_estimated",
                )
        finally:
            with server.STATE_LOCK:
                server.STATE["ev"] = old_ev
                server.STATE["gw"] = old_gw


class TestLiveModeAndProvider(unittest.IsolatedAsyncioTestCase):
    def test_gateway_module_has_no_dataset_dependencies(self):
        import gateway.gateway as gw_mod

        src = Path(gw_mod.__file__).read_text()
        self.assertNotIn("questions.json", src)
        self.assertNotIn("load_questions", src)
        self.assertNotIn("normalise", src)
        self.assertNotIn("SimulatedModel", src)

    async def test_live_mode_completion_and_estimated_baseline_cost(self):
        from gateway.providers import Completion, Provider
        from gateway.text import TFIDFEmbedder

        seen_messages = []

        class MockProvider:
            async def complete(self, messages, params=None) -> Completion:
                seen_messages.append((messages, params))
                return Completion(
                    text="Live response",
                    input_tokens=200,
                    output_tokens=50,
                    latency_ms=42.0,
                    finish_reason="stop",
                    model="gpt-4o-mini",
                )

        p = MockProvider()
        self.assertIsInstance(p, Provider)
        emb = TFIDFEmbedder().fit(["What is the API limit for Pro?"])
        g = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small")
        r = await g.ask("What is the API limit for Pro?", params={"temperature": 0})
        self.assertEqual(seen_messages[0][0], [{"role": "user", "content": "What is the API limit for Pro?"}])
        self.assertEqual(seen_messages[0][1], {"temperature": 0})
        self.assertIsNone(r["correct"])
        self.assertIsNone(r["qid"])
        self.assertIsNone(r["difficulty"])
        self.assertIsNone(r["wrong_cache_hit"])
        self.assertTrue(r["baseline_cost_estimated"])
        self.assertEqual(r["finish_reason"], "stop")
        self.assertEqual(r["provider_model"], "gpt-4o-mini")
        large_cfg = g.cfg["models"]["large"]
        expected_base = 200 / 1e6 * large_cfg["usd_per_m_input"] + 50 / 1e6 * large_cfg["usd_per_m_output"]
        self.assertAlmostEqual(r["baseline_cost_usd"], expected_base)

        # Cache hit in live mode preserves null correctness and estimated baseline cost from cached tokens
        r_hit = await g.ask("What is the API limit for Pro?", params={"temperature": 0})
        self.assertTrue(r_hit["cache_hit"])
        self.assertIsNone(r_hit["correct"])
        self.assertTrue(r_hit["baseline_cost_estimated"])
        self.assertAlmostEqual(r_hit["baseline_cost_usd"], expected_base)

    async def test_live_mode_paraphrase_cache_hit_and_per_embedder_thresholds(self):
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder, build_embedder_from_config

        class MockProvider:
            def __init__(self) -> None:
                self.calls = 0

            async def complete(self, messages, params=None) -> Completion:
                self.calls += 1
                return Completion(
                    text="Pro costs $15 per user per month.",
                    input_tokens=40,
                    output_tokens=12,
                    latency_ms=5.0,
                    finish_reason="stop",
                    model="mock-live",
                )

        base_cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
        # 1. Live mode using config-driven hashing embedder (stateless, threshold 0.45)
        cfg_hash = json.loads(json.dumps(base_cfg))
        cfg_hash["mode"] = "live"
        cfg_hash["embedder"]["kind"] = "hashing"
        p_hash = MockProvider()
        g_hash = Gateway(providers={"small": p_hash, "large": p_hash}, config=cfg_hash, policy="small")
        self.assertAlmostEqual(g_hash.cache.threshold, float(base_cfg["embedder"]["thresholds"]["hashing"]))
        r1 = await g_hash.ask("How much does Pro cost per month?")
        self.assertFalse(r1["cache_hit"])
        r2 = await g_hash.ask("How much does Pro cost monthly?")
        self.assertTrue(r2["cache_hit"])
        self.assertEqual(p_hash.calls, 1)

        # 2. Live mode with persisted fitted TF-IDF vocabulary (threshold 0.80)
        with tempfile.TemporaryDirectory() as tmpdir:
            vocab_file = Path(tmpdir) / "tfidf_vocab.json"
            TFIDFEmbedder().fit(
                [
                    "How much does Pro cost per month?",
                    "What is the price of the Pro plan?",
                ]
            ).save(vocab_file)
            cfg_tfidf = json.loads(json.dumps(base_cfg))
            cfg_tfidf["mode"] = "live"
            cfg_tfidf["embedder"]["kind"] = "tfidf"
            cfg_tfidf["embedder"]["vocab_path"] = str(vocab_file)
            emb_tfidf = build_embedder_from_config(cfg_tfidf, mode="live")
            p_tfidf = MockProvider()
            g_tfidf = Gateway(
                providers={"small": p_tfidf, "large": p_tfidf},
                embedder=emb_tfidf,
                config=cfg_tfidf,
                policy="small",
            )
            self.assertAlmostEqual(g_tfidf.cache.threshold, float(base_cfg["embedder"]["thresholds"]["tfidf"]))
            await g_tfidf.ask("How much does Pro cost per month?")
            r_tfidf_hit = await g_tfidf.ask("How much does Pro cost per month thx")
            self.assertTrue(r_tfidf_hit["cache_hit"])
            self.assertEqual(p_tfidf.calls, 1)

        # 3. Default live config resolves distinct threshold per active embedder kind
        p_def = MockProvider()
        cfg_live = json.loads(json.dumps(base_cfg))
        cfg_live["mode"] = "live"
        g_live = Gateway(providers={"small": p_def, "large": p_def}, config=cfg_live, policy="small")
        expected_th = float(base_cfg["embedder"]["thresholds"][g_live.embedder_name.split(":")[0]])
        self.assertAlmostEqual(g_live.cache.threshold, expected_th)
        await g_live.ask("How much does Pro cost per month?")
        paraphrase = (
            "What is the price of the Pro plan?"
            if g_live.embedder_name.startswith("sentence-transformer")
            else "How much does Pro cost monthly?"
        )
        r_live_para = await g_live.ask(paraphrase)
        self.assertTrue(r_live_para["cache_hit"])
        self.assertEqual(p_def.calls, 1)

    async def test_unfitted_tfidf_and_broken_embedder_fail_fast(self):
        import numpy as np

        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder, build_embedder_from_config, verify_embedder_startup

        class DummyProvider:
            async def complete(self, messages, params=None) -> Completion:
                return Completion(text="ok", input_tokens=1, output_tokens=1, latency_ms=1.0)

        live_cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
        live_cfg["mode"] = "live"
        with self.assertRaises(RuntimeError):
            Gateway(
                providers={"small": DummyProvider(), "large": DummyProvider()},
                embedder=TFIDFEmbedder(),
                config=live_cfg,
            )

        with self.assertRaises(RuntimeError):
            build_embedder_from_config({"mode": "live", "embedder": {"kind": "tfidf"}})

        with self.assertRaises(RuntimeError):
            verify_embedder_startup(TFIDFEmbedder())

        class EmptyVecEmbedder:
            def embed(self, text: str) -> np.ndarray:
                return np.zeros(0, dtype=float)

        with self.assertRaises(RuntimeError):
            verify_embedder_startup(EmptyVecEmbedder())

        class UnnormEmbedder:
            def embed(self, text: str) -> np.ndarray:
                return np.array([2.0, 0.0], dtype=float)

        with self.assertRaises(RuntimeError):
            verify_embedder_startup(UnnormEmbedder())

        # Verify server._build_initial_state() refuses unfitted tfidf in live mode and succeeds for hashing/ST
        from unittest.mock import patch

        import server

        bad_live_cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
        bad_live_cfg["mode"] = "live"
        bad_live_cfg["embedder"]["kind"] = "tfidf"
        bad_live_cfg["embedder"]["vocab_path"] = None
        bad_live_cfg["embedder"]["fallback_kind"] = None
        with tempfile.TemporaryDirectory() as tmpdir:
            bad_cfg_path = Path(tmpdir) / "config.json"
            bad_cfg_path.write_text(json.dumps(bad_live_cfg), encoding="utf-8")
            with patch.object(server, "ROOT", Path(tmpdir)):
                with self.assertRaises(RuntimeError):
                    server._build_initial_state()

        good_live_cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
        good_live_cfg["mode"] = "live"
        good_live_cfg["embedder"]["kind"] = "hashing"
        good_live_cfg["logging"] = {"db_url": "sqlite:///:memory:"}
        with tempfile.TemporaryDirectory() as tmpdir:
            good_cfg_path = Path(tmpdir) / "config.json"
            good_cfg_path.write_text(json.dumps(good_live_cfg), encoding="utf-8")
            with patch.object(server, "ROOT", Path(tmpdir)):
                st = server._build_initial_state()
                try:
                    self.assertEqual(st["mode"], "live")
                    self.assertEqual(st["gw"].embedder_name, "hashing")
                    self.assertEqual(st["gw"].policy, "large")
                finally:
                    st["gw"].close()

    def test_embedder_name_and_version_isolated_across_namespace_and_entries(self):
        import numpy as np

        from gateway.cache import InMemoryCacheStore, RedisCacheStore, SemanticCache, build_namespace

        ns_a = build_namespace(embedder_name="hashing", embedder_version="v1")
        ns_b = build_namespace(embedder_name="tfidf", embedder_version="v1")
        ns_v2 = build_namespace(embedder_name="hashing", embedder_version="v2")
        self.assertNotEqual(ns_a, ns_b)
        self.assertNotEqual(ns_a, ns_v2)

        mem_store = InMemoryCacheStore()
        redis_client = FakeRedisClient()
        redis_store = RedisCacheStore(client=redis_client)

        for store in (mem_store, redis_store):
            c_v1 = SemanticCache(
                threshold=0.5,
                guard=False,
                store=store,
                embedder_name="hashing",
                embedder_version="hashing:v1",
            )
            c_v2 = SemanticCache(
                threshold=0.5,
                guard=False,
                store=store,
                embedder_name="hashing",
                embedder_version="hashing:v2",
            )
            c_other = SemanticCache(
                threshold=0.5,
                guard=False,
                store=store,
                embedder_name="sentence-transformer:all-MiniLM-L6-v2",
                embedder_version="st:v1",
            )
            v2 = np.array([1.0, 0.0], dtype=float)
            v3 = np.array([1.0, 0.0, 0.0], dtype=float)

            c_v1.store("Pro price?", v2, {"answer": "$15"}, namespace="same-ns")
            raw_cands = store.search(
                "Pro price?", v2, "same-ns", 5, embedder_name="hashing", embedder_version="hashing:v1"
            )
            self.assertEqual(len(raw_cands), 1)
            self.assertEqual(raw_cands[0].embedder_name, "hashing")
            self.assertEqual(raw_cands[0].embedder_version, "hashing:v1")

            # Same version & name hits
            val_ok, _, reason_ok = c_v1.lookup("Pro price?", v2, namespace="same-ns")
            self.assertEqual(val_ok, {"answer": "$15"})
            self.assertEqual(reason_ok, "hit")

            # Upgraded version on the exact same manual namespace must never match or compare
            val_v2, _, _ = c_v2.lookup("Pro price?", v2, namespace="same-ns")
            self.assertIsNone(val_v2)

            # Different embedder name & vector dimension on same manual namespace must never match or error
            val_other, _, _ = c_other.lookup("Pro price?", v3, namespace="same-ns")
            self.assertIsNone(val_other)


class TestLiveProviders(unittest.IsolatedAsyncioTestCase):
    async def test_ollama_provider_complete_and_token_fallback(self):
        import json as _json

        import httpx

        from gateway.providers import OllamaProvider

        def handler_with_counts(request: httpx.Request) -> httpx.Response:
            body = _json.loads(request.content)
            self.assertEqual(request.url.path, "/api/chat")
            self.assertEqual(body["model"], "llama3.2:3b")
            self.assertFalse(body["stream"])
            return httpx.Response(
                200,
                json={
                    "model": "llama3.2:3b",
                    "message": {"role": "assistant", "content": "Pro costs $15/mo."},
                    "done": True,
                    "done_reason": "stop",
                    "prompt_eval_count": 14,
                    "eval_count": 6,
                },
            )

        p = OllamaProvider(model="llama3.2:3b", transport=httpx.MockTransport(handler_with_counts))
        c = await p.complete([{"role": "user", "content": "Pro price?"}], params={"temperature": 0, "max_tokens": 50})
        self.assertEqual(c.text, "Pro costs $15/mo.")
        self.assertEqual(c.input_tokens, 14)
        self.assertEqual(c.output_tokens, 6)
        self.assertFalse(c.tokens_estimated)

        def handler_missing_counts(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={"model": "llama3.2:3b", "message": {"role": "assistant", "content": "Hello world"}, "done": True},
            )

        p2 = OllamaProvider(model="llama3.2:3b", transport=httpx.MockTransport(handler_missing_counts))
        c2 = await p2.complete([{"role": "user", "content": "Say hello world"}])
        self.assertTrue(c2.tokens_estimated)
        self.assertGreater(c2.input_tokens, 0)
        self.assertGreater(c2.output_tokens, 0)

    async def test_ollama_provider_streaming_ndjson_and_incomplete_stream(self):
        import json as _json

        import httpx

        from gateway.providers import OllamaProvider

        ndjson = (
            _json.dumps({"model": "llama3.2:3b", "message": {"role": "assistant", "content": "Hel"}, "done": False})
            + "\n"
            + _json.dumps({"model": "llama3.2:3b", "message": {"role": "assistant", "content": "lo"}, "done": False})
            + "\n"
            + _json.dumps(
                {
                    "model": "llama3.2:3b",
                    "message": {"role": "assistant", "content": ""},
                    "done": True,
                    "done_reason": "stop",
                    "prompt_eval_count": 10,
                    "eval_count": 2,
                }
            )
            + "\n"
        )
        p = OllamaProvider(
            model="llama3.2:3b",
            transport=httpx.MockTransport(lambda req: httpx.Response(200, content=ndjson.encode())),
        )
        events = [ev async for ev in p.stream([{"role": "user", "content": "Hi"}])]
        self.assertEqual("".join(ev.delta for ev in events if ev.delta), "Hello")
        comp = events[-1].completion
        self.assertIsNotNone(comp)
        self.assertEqual(comp.text, "Hello")
        self.assertEqual(comp.input_tokens, 10)
        self.assertEqual(comp.output_tokens, 2)
        self.assertFalse(comp.tokens_estimated)

        partial_ndjson = (
            _json.dumps({"model": "llama3.2:3b", "message": {"role": "assistant", "content": "Part"}, "done": False})
            + "\n"
        )
        p_bad = OllamaProvider(
            model="llama3.2:3b",
            transport=httpx.MockTransport(lambda req: httpx.Response(200, content=partial_ndjson.encode())),
        )
        with self.assertRaises(RuntimeError):
            async for _ in p_bad.stream([{"role": "user", "content": "Hi"}]):
                pass

    async def test_openai_compatible_provider_complete_and_streaming(self):
        import json as _json
        import os

        import httpx

        from gateway.providers import OpenAICompatibleProvider

        def handler_sync(request: httpx.Request) -> httpx.Response:
            self.assertEqual(request.url.path, "/v1/chat/completions")
            self.assertEqual(request.headers["authorization"], "Bearer test-secret-key")
            return httpx.Response(
                200,
                json={
                    "id": "chatcmpl-1",
                    "model": "gpt-4o-mini",
                    "choices": [
                        {"index": 0, "message": {"role": "assistant", "content": "Hi!"}, "finish_reason": "stop"}
                    ],
                    "usage": {"prompt_tokens": 9, "completion_tokens": 2, "total_tokens": 11},
                },
            )

        old_key = os.environ.get("OPENAI_API_KEY")
        os.environ["OPENAI_API_KEY"] = "test-secret-key"
        try:
            p = OpenAICompatibleProvider(
                model="gpt-4o-mini",
                base_url="https://api.openai.com/v1",
                transport=httpx.MockTransport(handler_sync),
            )
            c = await p.complete([{"role": "user", "content": "Hi"}])
            self.assertEqual(c.text, "Hi!")
            self.assertEqual(c.input_tokens, 9)
            self.assertEqual(c.output_tokens, 2)
            self.assertFalse(c.tokens_estimated)

            sse = (
                "data: "
                + _json.dumps({"choices": [{"delta": {"content": "Stream"}, "finish_reason": None}], "usage": None})
                + "\n\n"
                + "data: "
                + _json.dumps({"choices": [{"delta": {}, "finish_reason": "stop"}], "usage": None})
                + "\n\n"
                + "data: "
                + _json.dumps({"choices": [], "usage": {"prompt_tokens": 8, "completion_tokens": 1}})
                + "\n\n"
                + "data: [DONE]\n\n"
            )
            p_sse = OpenAICompatibleProvider(
                model="gpt-4o-mini",
                base_url="https://api.openai.com/v1",
                transport=httpx.MockTransport(lambda req: httpx.Response(200, content=sse.encode())),
            )
            events = [ev async for ev in p_sse.stream([{"role": "user", "content": "Hi"}])]
            self.assertEqual("".join(ev.delta for ev in events if ev.delta), "Stream")
            self.assertEqual(events[-1].completion.input_tokens, 8)
            self.assertEqual(events[-1].completion.output_tokens, 1)
        finally:
            if old_key is None:
                os.environ.pop("OPENAI_API_KEY", None)
            else:
                os.environ["OPENAI_API_KEY"] = old_key

    def test_config_builds_live_providers(self):
        import json as _json

        from gateway.providers import OllamaProvider, OpenAICompatibleProvider, build_providers_from_config

        cfg = _json.loads((ROOT / "config.json").read_text())
        self.assertIn(cfg["mode"], ("simulated", "live"))
        providers = build_providers_from_config(cfg)
        self.assertIsInstance(providers["small"], OllamaProvider)
        self.assertIsInstance(providers["large"], OpenAICompatibleProvider)


class TestChatCompletionsAPI(unittest.IsolatedAsyncioTestCase):
    def _setup_live_server(self):
        import server
        from gateway.providers import Completion, StreamEvent
        from gateway.text import TFIDFEmbedder

        calls = []

        class MockStreamingProvider:
            def __init__(self, name: str, fail_mid_stream: bool = False) -> None:
                self.name = name
                self.fail_mid_stream = fail_mid_stream

            async def complete(self, messages, params=None) -> Completion:
                calls.append((self.name, messages, params))
                return Completion(
                    text=f"[{self.name}] {messages[-1]['content']}",
                    input_tokens=15,
                    output_tokens=5,
                    latency_ms=10.0,
                    finish_reason="stop",
                    model=f"mock-{self.name}",
                )

            async def stream(self, messages, params=None):
                calls.append((f"{self.name}-stream", messages, params))
                yield StreamEvent(delta=f"[{self.name}] ")
                if self.fail_mid_stream:
                    raise RuntimeError("upstream stream interrupted")
                text = f"[{self.name}] {messages[-1]['content']}"
                yield StreamEvent(delta=messages[-1]["content"])
                yield StreamEvent(
                    completion=Completion(
                        text=text,
                        input_tokens=15,
                        output_tokens=5,
                        latency_ms=10.0,
                        finish_reason="stop",
                        model=f"mock-{self.name}",
                    )
                )

        emb = TFIDFEmbedder().fit(["How much does Pro cost per month?", "What is the API limit for Pro?"])
        providers = {"small": MockStreamingProvider("small"), "large": MockStreamingProvider("large")}
        gw = Gateway(providers=providers, embedder=emb)
        with server.STATE_LOCK:
            old_ev, old_gw = server.STATE.get("ev"), server.STATE["gw"]
            server.STATE["ev"] = None
            server.STATE["gw"] = gw
        return server, gw, calls, MockStreamingProvider, (old_ev, old_gw)

    def _restore_server(self, server, old):
        with server.STATE_LOCK:
            server.STATE["ev"], server.STATE["gw"] = old

    async def test_unsupported_fields_and_invalid_model_return_400(self):
        from fastapi.testclient import TestClient

        server, _, _, _, old = self._setup_live_server()
        try:
            with TestClient(server.app) as client:
                r1 = client.post(
                    "/v1/chat/completions",
                    json={"model": "auto", "messages": [{"role": "user", "content": "Hi"}], "tools": []},
                )
                self.assertEqual(r1.status_code, 400)
                self.assertIn("tools", r1.text)

                r2 = client.post(
                    "/v1/chat/completions",
                    json={"model": "nonexistent-model", "messages": [{"role": "user", "content": "Hi"}]},
                )
                self.assertEqual(r2.status_code, 400)
        finally:
            self._restore_server(server, old)

    async def test_cache_eligibility_and_context_key_rules(self):
        from fastapi.testclient import TestClient

        server, _, calls, _, old = self._setup_live_server()
        try:
            with TestClient(server.app) as client:
                # 1. Single-turn + temperature=0 caches
                r1 = client.post(
                    "/v1/chat/completions",
                    json={
                        "model": "small",
                        "temperature": 0,
                        "messages": [
                            {"role": "system", "content": "Be terse."},
                            {"role": "user", "content": "How much does Pro cost per month?"},
                        ],
                    },
                )
                self.assertEqual(r1.status_code, 200)
                self.assertEqual(len(calls), 1)

                # Same system + temperature=0 -> hits cache
                r2 = client.post(
                    "/v1/chat/completions",
                    json={
                        "model": "small",
                        "temperature": 0,
                        "messages": [
                            {"role": "system", "content": "Be terse."},
                            {"role": "user", "content": "How much does Pro cost per month?"},
                        ],
                    },
                )
                self.assertEqual(r2.status_code, 200)
                self.assertEqual(len(calls), 1)
                self.assertEqual(r2.headers.get("x-gateway-cache"), "hit")

                # Different system prompt -> must NOT hit cache
                r3 = client.post(
                    "/v1/chat/completions",
                    json={
                        "model": "small",
                        "temperature": 0,
                        "messages": [
                            {"role": "system", "content": "Be detailed."},
                            {"role": "user", "content": "How much does Pro cost per month?"},
                        ],
                    },
                )
                self.assertEqual(r3.status_code, 200)
                self.assertEqual(len(calls), 2)

                # Different max_tokens -> must NOT hit cache
                r4 = client.post(
                    "/v1/chat/completions",
                    json={
                        "model": "small",
                        "temperature": 0,
                        "max_tokens": 25,
                        "messages": [
                            {"role": "system", "content": "Be terse."},
                            {"role": "user", "content": "How much does Pro cost per month?"},
                        ],
                    },
                )
                self.assertEqual(r4.status_code, 200)
                self.assertEqual(len(calls), 3)

                # temperature != 0 -> skipped (does not hit or store)
                r5 = client.post(
                    "/v1/chat/completions",
                    json={
                        "model": "small",
                        "temperature": 0.7,
                        "messages": [
                            {"role": "system", "content": "Be terse."},
                            {"role": "user", "content": "How much does Pro cost per month?"},
                        ],
                    },
                )
                self.assertEqual(r5.status_code, 200)
                self.assertEqual(len(calls), 4)

                # Multi-turn -> skipped even at temperature=0
                r6 = client.post(
                    "/v1/chat/completions",
                    json={
                        "model": "small",
                        "temperature": 0,
                        "messages": [
                            {"role": "user", "content": "Hi"},
                            {"role": "assistant", "content": "Hello"},
                            {"role": "user", "content": "How much does Pro cost per month?"},
                        ],
                    },
                )
                self.assertEqual(r6.status_code, 200)
                self.assertEqual(len(calls), 5)

                # Tool role -> skipped
                r7 = client.post(
                    "/v1/chat/completions",
                    json={
                        "model": "small",
                        "temperature": 0,
                        "messages": [
                            {"role": "tool", "content": "42"},
                            {"role": "user", "content": "How much does Pro cost per month?"},
                        ],
                    },
                )
                self.assertEqual(r7.status_code, 200)
                self.assertEqual(len(calls), 6)
        finally:
            self._restore_server(server, old)

    async def test_official_openai_client_non_streaming_and_streaming(self):
        import httpx2
        import openai

        server, gw, calls, MockStreamingProvider, old = self._setup_live_server()
        try:
            async with httpx2.AsyncClient(
                transport=httpx2.ASGITransport(app=server.app),
                base_url="http://localhost:8000/v1",
            ) as http_client:
                client = openai.AsyncOpenAI(
                    api_key="dummy-key",
                    base_url="http://localhost:8000/v1",
                    http_client=http_client,
                )

                # Non-streaming via official openai client (model="auto" safely routes to default live 'large' policy)
                resp = await client.chat.completions.create(
                    model="auto",
                    temperature=0,
                    messages=[{"role": "user", "content": "What is the API limit for Pro?"}],
                )
                self.assertEqual(resp.choices[0].message.content, "[large] What is the API limit for Pro?")
                self.assertEqual(resp.usage.prompt_tokens, 15)
                self.assertEqual(resp.usage.completion_tokens, 5)
                self.assertEqual(len(calls), 1)

                # Streaming via official openai client (new question -> miss -> caches on completion)
                stream = await client.chat.completions.create(
                    model="small",
                    temperature=0,
                    stream=True,
                    messages=[{"role": "user", "content": "How much does Pro cost per month?"}],
                )
                chunks = []
                usage = None
                async for chunk in stream:
                    if chunk.choices and chunk.choices[0].delta.content:
                        chunks.append(chunk.choices[0].delta.content)
                    if chunk.usage:
                        usage = chunk.usage
                self.assertEqual("".join(chunks), "[small] How much does Pro cost per month?")
                self.assertIsNotNone(usage)
                self.assertEqual(usage.prompt_tokens, 15)
                self.assertEqual(len(calls), 2)

                # Repeat streamed request -> served from cache without calling provider again!
                stream_hit = await client.chat.completions.create(
                    model="small",
                    temperature=0,
                    stream=True,
                    messages=[{"role": "user", "content": "How much does Pro cost per month?"}],
                )
                hit_chunks = [
                    c.choices[0].delta.content async for c in stream_hit if c.choices and c.choices[0].delta.content
                ]
                self.assertEqual("".join(hit_chunks), "[small] How much does Pro cost per month?")
                self.assertEqual(len(calls), 2)

                # Interrupted stream must NOT cache partial output
                gw.models["large"] = MockStreamingProvider("large", fail_mid_stream=True)
                with self.assertRaises(Exception):
                    bad_stream = await client.chat.completions.create(
                        model="large",
                        temperature=0,
                        stream=True,
                        messages=[{"role": "user", "content": "How much does Pro cost per month?"}],
                    )
                    async for _ in bad_stream:
                        pass
                self.assertEqual(len(gw.cache.keys), 2)
        finally:
            self._restore_server(server, old)


class ScriptedProvider:
    """Fake provider executing a scripted sequence of outcomes (Completion, sleep/timeout, HTTP error, stream)."""

    def __init__(self, script: list[object]) -> None:
        self.script = list(script)
        self.calls = 0

    def _next(self):
        self.calls += 1
        if not self.script:
            raise RuntimeError("Script exhausted")
        return self.script.pop(0)

    async def complete(self, messages, params=None):
        action = self._next()
        if callable(action):
            action = action()
        if isinstance(action, BaseException):
            raise action
        if isinstance(action, tuple) and action[0] == "sleep":
            await asyncio.sleep(action[1])
            return action[2]
        return action

    async def stream(self, messages, params=None):
        from gateway.providers import StreamEvent

        action = self._next()
        if isinstance(action, BaseException):
            raise action
        for item in action:
            if isinstance(item, BaseException):
                raise item
            if isinstance(item, tuple) and item[0] == "sleep":
                await asyncio.sleep(item[1])
            elif isinstance(item, StreamEvent):
                yield item


class TestFaultTolerance(unittest.IsolatedAsyncioTestCase):
    def _cfg(self, **ft_overrides):
        import json as _json

        cfg = _json.loads((ROOT / "config.json").read_text())
        ft = {
            "call_timeout_s": 0.1,
            "request_deadline_s": 0.5,
            "max_retries": 2,
            "backoff_base_s": 0.01,
            "backoff_max_s": 0.05,
            "cb_failure_threshold": 2,
            "cb_recovery_timeout_s": 0.1,
        }
        ft.update(ft_overrides)
        cfg["fault_tolerance"] = ft
        return cfg

    def _http_err(self, status: int, retry_after: str | None = None):
        import httpx

        headers = {"Retry-After": retry_after} if retry_after is not None else {}
        req = httpx.Request("POST", "https://example.test/v1/chat/completions")
        resp = httpx.Response(status, headers=headers, request=req)
        return httpx.HTTPStatusError(f"HTTP {status}", request=req, response=resp)

    async def test_per_call_timeout_and_overall_request_deadline(self):
        from gateway.providers import Completion
        from gateway.resilience import DeadlineExceededError

        # Slow first call hits call_timeout_s=0.05 -> retries and succeeds on second fast call
        slow_then_ok = ScriptedProvider(
            [
                ("sleep", 0.2, Completion(text="too late", input_tokens=10, output_tokens=5, latency_ms=200.0)),
                Completion(text="fast ok", input_tokens=10, output_tokens=5, latency_ms=5.0, model="small"),
            ]
        )
        cfg = self._cfg(call_timeout_s=0.05, request_deadline_s=0.4, max_retries=1, backoff_base_s=0.005)
        g = Gateway(
            providers={"small": slow_then_ok, "large": slow_then_ok},
            config=cfg,
            use_cache=False,
            policy="small",
        )
        r = await g.ask("test timeout")
        self.assertEqual(r["answer"], "fast ok")
        self.assertEqual(slow_then_ok.calls, 2)
        self.assertEqual(r["attempts"][0]["status"], "timeout")
        self.assertEqual(r["attempts"][1]["status"], "ok")

        # Overall request_deadline_s=0.06 aborts even if call_timeout_s=0.5 and retries remain
        always_slow = ScriptedProvider(
            [
                ("sleep", 0.2, Completion(text="late", input_tokens=10, output_tokens=5, latency_ms=200.0)),
            ]
        )
        cfg_dl = self._cfg(call_timeout_s=0.5, request_deadline_s=0.06, max_retries=3, backoff_base_s=0.01)
        g2 = Gateway(
            providers={"small": always_slow, "large": always_slow},
            config=cfg_dl,
            use_cache=False,
            policy="large",
        )
        with self.assertRaises((TimeoutError, DeadlineExceededError)):
            await g2.ask("deadline test")
        self.assertEqual(always_slow.calls, 1)

    async def test_retry_backoff_jitter_and_retry_after_and_non_retryable_400(self):
        from unittest.mock import patch

        from gateway.providers import Completion

        sleeps: list[float] = []

        async def fake_sleep(d: float) -> None:
            sleeps.append(d)

        # 429 with Retry-After=0.07, then 503 with exponential backoff, then 200 OK
        small_p = ScriptedProvider(
            [
                self._http_err(429, retry_after="0.07"),
                self._http_err(503),
                Completion(text="recovered", input_tokens=10, output_tokens=4, latency_ms=5.0, model="small"),
            ]
        )
        cfg = self._cfg(
            max_retries=2, backoff_base_s=0.02, backoff_max_s=0.2, request_deadline_s=5.0, cb_failure_threshold=10
        )
        g = Gateway(providers={"small": small_p, "large": small_p}, config=cfg, use_cache=False, policy="small")
        with patch("gateway.gateway.asyncio.sleep", side_effect=fake_sleep):
            r = await g.ask("retry test")
        self.assertEqual(r["answer"], "recovered")
        self.assertEqual(small_p.calls, 3)
        self.assertEqual(len(sleeps), 2)
        self.assertAlmostEqual(sleeps[0], 0.07)
        self.assertGreater(sleeps[1], 0.0)

        # 400 is NOT retried on small (immediately escalates to large once)
        sleeps.clear()
        bad_small = ScriptedProvider([self._http_err(400)])
        ok_large = ScriptedProvider(
            [Completion(text="from large", input_tokens=10, output_tokens=4, latency_ms=5.0, model="large")]
        )
        g2 = Gateway(providers={"small": bad_small, "large": ok_large}, config=cfg, use_cache=False, policy="small")
        with patch("gateway.gateway.asyncio.sleep", side_effect=fake_sleep):
            r2 = await g2.ask("bad 400")
        self.assertEqual(bad_small.calls, 1)
        self.assertEqual(ok_large.calls, 1)
        self.assertEqual(sleeps, [])
        self.assertEqual(r2["model"], "large")

    async def test_circuit_breaker_closed_open_half_open_transitions(self):
        from gateway.providers import Completion
        from gateway.resilience import CircuitState

        now = 100.0
        small_p = ScriptedProvider(
            [
                self._http_err(500),
                self._http_err(500),
                Completion(text="small recovered", input_tokens=10, output_tokens=4, latency_ms=5.0, model="small"),
            ]
        )
        large_p = ScriptedProvider(
            [
                Completion(text="large fallback 1", input_tokens=10, output_tokens=4, latency_ms=5.0, model="large"),
                Completion(text="large fallback 2", input_tokens=10, output_tokens=4, latency_ms=5.0, model="large"),
                Completion(text="large fallback 3", input_tokens=10, output_tokens=4, latency_ms=5.0, model="large"),
            ]
        )
        cfg = self._cfg(max_retries=0, cb_failure_threshold=2, cb_recovery_timeout_s=5.0)
        g = Gateway(
            providers={"small": small_p, "large": large_p},
            config=cfg,
            use_cache=False,
            policy="small",
            clock=lambda: now,
        )
        # 2 failures trip small's circuit breaker (each escalates to large)
        self.assertEqual(g.circuit_state("small"), CircuitState.CLOSED)
        await g.ask("q1")
        self.assertEqual(g.circuit_state("small"), CircuitState.CLOSED)
        await g.ask("q2")
        self.assertEqual(g.circuit_state("small"), CircuitState.OPEN)
        self.assertEqual(small_p.calls, 2)

        # While open, small is NOT called; immediately escalates to large
        r3 = await g.ask("q3")
        self.assertEqual(small_p.calls, 2)
        self.assertEqual(r3["attempts"][0]["status"], "circuit_open")
        self.assertEqual(r3["model"], "large")

        # Advance past recovery timeout -> half-open -> probe succeeds -> closed
        now += 6.0
        self.assertEqual(g.circuit_state("small"), CircuitState.HALF_OPEN)
        r4 = await g.ask("q4")
        self.assertEqual(small_p.calls, 3)
        self.assertEqual(r4["model"], "small")
        self.assertEqual(g.circuit_state("small"), CircuitState.CLOSED)

    async def test_escalates_small_to_large_on_all_triggers_at_most_once(self):
        from gateway.providers import Completion

        cases = [
            ("error", self._http_err(500)),
            ("timeout", TimeoutError("timed out")),
            ("empty", Completion(text="   ", input_tokens=10, output_tokens=0, latency_ms=5.0, model="small")),
            (
                "refusal",
                Completion(
                    text="I'm sorry, I cannot assist with that request.",
                    input_tokens=10,
                    output_tokens=9,
                    latency_ms=5.0,
                    model="small",
                ),
            ),
            (
                "truncated",
                Completion(
                    text="Partial...",
                    input_tokens=10,
                    output_tokens=50,
                    latency_ms=5.0,
                    finish_reason="length",
                    model="small",
                ),
            ),
        ]
        cfg = self._cfg(max_retries=0, cb_failure_threshold=10)
        for label, outcome in cases:
            small_p = ScriptedProvider([outcome])
            large_p = ScriptedProvider(
                [
                    Completion(
                        text=f"large ok ({label})", input_tokens=12, output_tokens=6, latency_ms=8.0, model="large"
                    )
                ]
            )
            g = Gateway(providers={"small": small_p, "large": large_p}, config=cfg, use_cache=False, policy="small")
            r = await g.ask(f"trigger {label}")
            self.assertEqual(r["model"], "large", msg=label)
            self.assertEqual(r["answer"], f"large ok ({label})", msg=label)
            self.assertEqual(len(r["attempts"]), 2, msg=label)
            self.assertEqual(r["attempts"][0]["tier"], "small", msg=label)
            self.assertEqual(r["attempts"][1]["tier"], "large", msg=label)

        # Escalate at most once: if large ALSO fails, it does not escalate again
        small_fail = ScriptedProvider([self._http_err(502)])
        large_fail = ScriptedProvider([self._http_err(502)])
        g2 = Gateway(providers={"small": small_fail, "large": large_fail}, config=cfg, use_cache=False, policy="small")
        with self.assertRaises(Exception):
            await g2.ask("both fail")
        self.assertEqual(small_fail.calls, 1)
        self.assertEqual(large_fail.calls, 1)
        self.assertEqual(len(g2.log), 1)
        self.assertEqual(len(g2.log[0]["attempts"]), 2)

    async def test_streaming_never_switches_provider_after_sending_tokens(self):
        from gateway.providers import Completion, StreamEvent

        # Case 1: small fails BEFORE sending any tokens -> escalates to large cleanly
        small_early_fail = ScriptedProvider([self._http_err(503)])
        large_ok = ScriptedProvider(
            [
                [
                    StreamEvent(delta="Hello "),
                    StreamEvent(delta="world"),
                    StreamEvent(
                        completion=Completion(
                            text="Hello world", input_tokens=10, output_tokens=2, latency_ms=5.0, model="large"
                        )
                    ),
                ]
            ]
        )
        cfg = self._cfg(max_retries=0, cb_failure_threshold=10)
        g1 = Gateway(
            providers={"small": small_early_fail, "large": large_ok}, config=cfg, use_cache=False, policy="small"
        )
        events1 = [ev async for ev in g1.stream_chat_completions([{"role": "user", "content": "hi"}])]
        self.assertEqual("".join(e["delta"] for e in events1 if e["type"] == "delta"), "Hello world")
        self.assertEqual(large_ok.calls, 1)

        # Case 2: small sends a token delta, then fails mid-stream -> MUST NOT switch to large
        small_mid_fail = ScriptedProvider([[StreamEvent(delta="partial "), RuntimeError("mid-stream break")]])
        large_unused = ScriptedProvider([])
        g2 = Gateway(
            providers={"small": small_mid_fail, "large": large_unused}, config=cfg, use_cache=False, policy="small"
        )
        sent = []
        with self.assertRaises(RuntimeError):
            async for ev in g2.stream_chat_completions([{"role": "user", "content": "hi"}]):
                if ev["type"] == "delta":
                    sent.append(ev["delta"])
        self.assertEqual(sent, ["partial "])
        self.assertEqual(large_unused.calls, 0)
        self.assertEqual(len(g2.log), 1)

    async def test_attempt_costs_logged_and_failed_or_truncated_never_cached(self):
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        # small produces truncated 100-token response (costs money!), escalates to large -> total cost sums both
        small_trunc = ScriptedProvider(
            [
                Completion(
                    text="Half answer...",
                    input_tokens=50,
                    output_tokens=100,
                    latency_ms=10.0,
                    finish_reason="length",
                    model="small",
                )
            ]
        )
        large_ok = ScriptedProvider(
            [Completion(text="Full answer", input_tokens=50, output_tokens=20, latency_ms=20.0, model="large")]
        )
        cfg = self._cfg(max_retries=0, cb_failure_threshold=10)
        emb = TFIDFEmbedder().fit(["Explain billing"])
        g = Gateway(providers={"small": small_trunc, "large": large_ok}, embedder=emb, config=cfg, policy="small")
        r = await g.chat_completions(
            [{"role": "user", "content": "Explain billing"}], model="auto", params={"temperature": 0}
        )
        expected_cost = (
            50 / 1e6 * cfg["models"]["small"]["usd_per_m_input"]
            + 100 / 1e6 * cfg["models"]["small"]["usd_per_m_output"]
            + 50 / 1e6 * cfg["models"]["large"]["usd_per_m_input"]
            + 20 / 1e6 * cfg["models"]["large"]["usd_per_m_output"]
        )
        self.assertAlmostEqual(r["cost_usd"], expected_cost)
        self.assertEqual(len(r["attempts"]), 2)
        self.assertEqual(len(g.cache.keys), 1)

        # If large itself returns a truncated answer, it must NOT be cached
        large_trunc = ScriptedProvider(
            [
                Completion(
                    text="Still cut off",
                    input_tokens=50,
                    output_tokens=200,
                    latency_ms=20.0,
                    finish_reason="length",
                    model="large",
                )
            ]
        )
        g2 = Gateway(providers={"small": small_trunc, "large": large_trunc}, embedder=emb, config=cfg, policy="large")
        r2 = await g2.chat_completions(
            [{"role": "user", "content": "Explain billing"}], model="auto", params={"temperature": 0}
        )
        self.assertEqual(r2["finish_reason"], "length")
        self.assertEqual(len(g2.cache.keys), 0)


class TestEmbedderProtocolAndPairsEval(unittest.IsolatedAsyncioTestCase):
    async def test_embedder_protocol_and_gateway_custom_embedder(self):
        import numpy as np

        from gateway.providers import Completion
        from gateway.text import Embedder, SentenceTransformerEmbedder, TFIDFEmbedder

        tfidf = TFIDFEmbedder().fit(["How much does Pro cost?"])
        self.assertIsInstance(tfidf, Embedder)

        class CustomDenseEmbedder:
            def embed(self, text: str) -> np.ndarray:
                v = np.array([1.0, 0.0]) if "pro" in text.lower() else np.array([0.0, 1.0])
                return v

        custom = CustomDenseEmbedder()
        self.assertIsInstance(custom, Embedder)

        class EchoProvider:
            def __init__(self) -> None:
                self.calls = 0

            async def complete(self, messages, params=None) -> Completion:
                self.calls += 1
                return Completion(text="Pro is $15/mo", input_tokens=10, output_tokens=5, latency_ms=5.0, model="small")

        p = EchoProvider()
        g = Gateway(providers={"small": p, "large": p}, embedder=custom, policy="small")
        await g.ask("How much does Pro cost?")
        r = await g.ask("What is the price of Pro?")
        self.assertTrue(r["cache_hit"])
        self.assertEqual(p.calls, 1)

        # SentenceTransformerEmbedder class exists and uses lazy import
        self.assertTrue(callable(SentenceTransformerEmbedder))

    def test_sentence_transformer_embedder_with_mocked_backend(self):
        import types
        from unittest.mock import patch

        import numpy as np

        from gateway.text import Embedder, SentenceTransformerEmbedder

        class FakeST:
            def __init__(self, model_name: str) -> None:
                self.model_name = model_name

            def encode(self, text: str, normalize_embeddings: bool = True) -> np.ndarray:
                return np.array([0.6, 0.8], dtype=np.float32)

        fake_mod = types.SimpleNamespace(SentenceTransformer=FakeST)
        with patch.dict(sys.modules, {"sentence_transformers": fake_mod}):
            emb = SentenceTransformerEmbedder("all-MiniLM-L6-v2")
            self.assertIsInstance(emb, Embedder)
            vec = emb.embed("hello")
            self.assertAlmostEqual(float(np.linalg.norm(vec)), 1.0, places=5)

    def test_pairs_dataset_counts_categories_and_splits(self):
        import json as _json
        from collections import Counter

        pairs_path = ROOT / "eval" / "pairs.jsonl"
        self.assertTrue(pairs_path.exists())
        rows = [_json.loads(line) for line in pairs_path.read_text().splitlines() if line.strip()]
        pos = [r for r in rows if r["should_hit"] is True]
        neg = [r for r in rows if r["should_hit"] is False]
        self.assertGreaterEqual(len(pos), 150)
        self.assertGreaterEqual(len(neg), 150)

        for r in rows:
            for key in ("id", "a", "b", "should_hit", "category", "split", "generated"):
                self.assertIn(key, r)
            self.assertIn(r["split"], ("tune", "held_out"))
            self.assertIsInstance(r["generated"], bool)

        neg_cats = Counter(r["category"] for r in neg)
        for required_cat in ("plan_swap", "direction_swap", "negation", "unit_mismatch", "extra_condition"):
            self.assertGreater(neg_cats[required_cat], 0, msg=f"Missing category {required_cat}")

        split_counts = Counter((r["split"], r["should_hit"]) for r in rows)
        self.assertGreater(split_counts[("tune", True)], 0)
        self.assertGreater(split_counts[("tune", False)], 0)
        self.assertGreater(split_counts[("held_out", True)], 0)
        self.assertGreater(split_counts[("held_out", False)], 0)

    def test_threshold_tuning_uses_tune_split_only_and_computes_metrics(self):
        import numpy as np

        from eval.eval_embedders import evaluate_pairs, pick_threshold

        class ToyEmbedder:
            def embed(self, text: str) -> np.ndarray:
                if "same" in text:
                    return np.array([1.0, 0.0])
                if "close" in text:
                    return np.array([0.85, 0.5267826876])
                return np.array([0.0, 1.0])

        tune_rows = [
            {"a": "same pro", "b": "same pro", "should_hit": True},
            {"a": "same pro", "b": "close team", "should_hit": False},
        ]
        th = pick_threshold(ToyEmbedder(), tune_rows, use_guard=False)
        self.assertGreater(th, 0.85)
        self.assertLessEqual(th, 1.0)
        metrics = evaluate_pairs(ToyEmbedder(), tune_rows, threshold=th, use_guard=False)
        self.assertAlmostEqual(metrics["precision"], 1.0)
        self.assertAlmostEqual(metrics["recall"], 1.0)
        self.assertEqual(metrics["wrong_hits"], 0)

    def test_multidomain_pairs_dataset_and_disjoint_splits(self):
        import json as _json
        from collections import Counter

        pairs_path = ROOT / "eval" / "pairs" / "pairs.jsonl"
        self.assertTrue(pairs_path.exists())
        rows = [_json.loads(line) for line in pairs_path.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.assertGreaterEqual(len(rows), 600)

        domains = Counter(r["domain"] for r in rows)
        for req_dom in ("saas", "ecommerce", "general_knowledge", "math"):
            self.assertGreater(domains[req_dom], 0, msg=f"Missing domain {req_dom}")

        gen_counts = Counter(bool(r["generated"]) for r in rows)
        self.assertGreater(gen_counts[True], 0)
        self.assertGreater(gen_counts[False], 0)

        splits = Counter(r["split"] for r in rows)
        for sp in ("tune", "validation", "test"):
            self.assertGreater(splits[sp], 0)
            self.assertGreater(sum(1 for r in rows if r["split"] == sp and r["should_hit"]), 0)
            self.assertGreater(sum(1 for r in rows if r["split"] == sp and not r["should_hit"]), 0)

        seen_texts: dict[str, set[str]] = {}
        seen_groups: dict[str, set[str]] = {}
        for r in rows:
            sp = r["split"]
            seen_texts.setdefault(sp, set()).update((r["a"].strip().lower(), r["b"].strip().lower()))
            seen_groups.setdefault(sp, set()).add(str(r.get("group_id", r["id"])))
        for s1, s2 in (("tune", "validation"), ("tune", "test"), ("validation", "test")):
            self.assertFalse(seen_groups[s1] & seen_groups[s2], msg=f"Group overlap between {s1} and {s2}")
            self.assertFalse(seen_texts[s1] & seen_texts[s2], msg=f"Prompt overlap between {s1} and {s2}")

    def test_stage1_hard_checks_and_recall_normalization(self):
        from gateway.slots import SlotExtractor, load_slot_config, stage1_compatible

        saas_ext = SlotExtractor(load_slot_config(ROOT / "domains" / "saas" / "slots.yaml"))
        ecom_ext = SlotExtractor(load_slot_config(ROOT / "domains" / "ecommerce" / "slots.yaml"))

        # Greetings, sign-offs, domain synonyms, and compound unit equivalences pass Stage 1
        q1 = "What is the price of the Pro plan?"
        q2 = "Hi! Quick question: how much does the Pro subscription cost? thx"
        self.assertTrue(
            stage1_compatible(saas_ext.extract(q1), saas_ext.extract(q2), text_a=q1, text_b=q2, extractor=saas_ext)
        )
        self.assertEqual(saas_ext.extract("180 seconds timeout"), saas_ext.extract("3 minutes timeout"))
        self.assertEqual(saas_ext.extract("1 TB storage"), saas_ext.extract("1000 GB storage"))

        # Rate mismatches, comparatives, and multi-word ordered swaps are blocked
        bad_pairs = [
            (saas_ext, "Limit is 500 req/sec?", "Limit is 500 req/min?"),
            (saas_ext, "Did it happen before 2020?", "Did it happen after 2020?"),
            (ecom_ext, "What is the cheapest laptop?", "What is the most expensive laptop?"),
            (ecom_ext, "How do I exchange size M for XL?", "How do I exchange size XL for M?"),
            (saas_ext, "Train from Mexico City to Buenos Aires?", "Train from Buenos Aires to Mexico City?"),
            (saas_ext, "Divide 100 by 4.", "Divide 4 by 100."),
            (saas_ext, "Subtract 18 from 50.", "Subtract 50 from 18."),
            (saas_ext, "Which is the closest star?", "Which is the farthest star?"),
        ]
        for ext, a, b in bad_pairs:
            self.assertFalse(
                stage1_compatible(ext.extract(a), ext.extract(b), text_a=a, text_b=b, extractor=ext),
                msg=f"Stage 1 failed to block: {a!r} vs {b!r}",
            )

    def test_stage2_grey_zone_verifier_and_timeout_treated_as_miss(self):
        import time as _time

        import numpy as np

        from gateway.cache import SemanticCache

        v_base = np.array([1.0, 0.0], dtype=float)
        # sim = 0.65 falls inside [0.5, 0.75) grey zone; sim = 0.85 bypasses grey zone
        v_grey = np.array([0.65, float(np.sqrt(1.0 - 0.65**2))], dtype=float)
        v_high = np.array([0.85, float(np.sqrt(1.0 - 0.85**2))], dtype=float)

        calls = 0

        def accept_fn(a: str, b: str) -> bool:
            nonlocal calls
            calls += 1
            return "allowed" in a.lower()

        cache = SemanticCache(
            threshold=0.50,
            guard=True,
            grey_zone_delta=0.25,
            verifier_enabled=True,
            verifier_budget_ms=50.0,
            verifier_fn=accept_fn,
        )
        cache.store("How does Pro storage work?", v_base, {"answer": "100GB"})

        # High similarity >= 0.75 skips Stage 2 verifier
        val_hi, _, reason_hi, _ = cache.lookup_entry("How does Pro storage allowed high?", v_high)
        self.assertIsNotNone(val_hi)
        self.assertEqual(reason_hi, "hit")
        self.assertEqual(calls, 0)

        # Grey zone accepted
        val_ok, _, reason_ok, _ = cache.lookup_entry("How does Pro storage allowed?", v_grey)
        self.assertIsNotNone(val_ok)
        self.assertEqual(reason_ok, "hit")
        self.assertEqual(calls, 1)

        # Grey zone rejected
        val_rej, _, reason_rej, _ = cache.lookup_entry("How does Pro storage denied?", v_grey)
        self.assertIsNone(val_rej)
        self.assertEqual(reason_rej, "blocked by slot guard")
        self.assertTrue(cache.last_guard_detail.startswith("stage2:"))

        # Grey zone timeout treated as miss (never a false hit)
        def slow_fn(a: str, b: str) -> bool:
            _time.sleep(0.05)
            return True

        slow_cache = SemanticCache(
            threshold=0.50,
            guard=True,
            grey_zone_delta=0.25,
            verifier_enabled=True,
            verifier_budget_ms=5.0,
            verifier_fn=slow_fn,
        )
        slow_cache.store("How does Pro storage work?", v_base, {"answer": "100GB"})
        val_to, _, reason_to, _ = slow_cache.lookup_entry("How does Pro storage work?", v_grey)
        self.assertIsNone(val_to)
        self.assertEqual(reason_to, "blocked by slot guard")
        self.assertEqual(slow_cache.verifier_timeouts, 1)
        self.assertEqual(slow_cache.last_guard_detail, "stage2:verifier_timeout")

    def test_validated_threshold_selection_respects_precision_target_and_safe_fallback(self):
        import numpy as np

        from eval.eval_embedders import pick_threshold_validated

        class SplitEmbedder:
            def embed(self, text: str) -> np.ndarray:
                if "pos" in text:
                    return np.array([0.8, 0.6], dtype=float)
                if "bad_hi" in text:
                    return np.array([0.7, 0.71414284], dtype=float)
                return np.array([0.0, 1.0], dtype=float)

        base = np.array([1.0, 0.0], dtype=float)

        class PairedEmb(SplitEmbedder):
            def embed(self, text: str) -> np.ndarray:
                return base if text == "anchor" else super().embed(text)

        tune = [
            {"a": "anchor", "b": "pos one", "should_hit": True, "domain": "saas"},
            {"a": "anchor", "b": "bad_hi one", "should_hit": False, "domain": "saas"},
        ]
        val_good = [
            {"a": "anchor", "b": "pos two", "should_hit": True, "domain": "saas"},
            {"a": "anchor", "b": "bad_hi two", "should_hit": False, "domain": "saas"},
        ]
        sel_good = pick_threshold_validated(PairedEmb(), tune, val_good, use_stage1=False, use_stage2=False)
        self.assertTrue(sel_good["target_met"])
        self.assertGreater(sel_good["threshold"], 0.70)
        self.assertLessEqual(sel_good["threshold"], 0.80)

        # Unattainable precision -> safe fallback >= high-precision threshold
        tune_impossible = [
            {"a": "anchor", "b": "pos one", "should_hit": True, "domain": "saas"},
            {"a": "anchor", "b": "pos neg", "should_hit": False, "domain": "saas"},
        ]
        val_impossible = [
            {"a": "anchor", "b": "pos two", "should_hit": True, "domain": "saas"},
            {"a": "anchor", "b": "pos neg2", "should_hit": False, "domain": "saas"},
        ]
        sel_safe = pick_threshold_validated(
            PairedEmb(), tune_impossible, val_impossible, use_stage1=False, use_stage2=False
        )
        self.assertFalse(sel_safe["target_met"])
        self.assertEqual(sel_safe["validation_metrics"]["wrong_hits"], 0)


class FakeRedisClient:
    """In-process fake Redis + RediSearch client supporting HSET, PEXPIRE, ZSET LRU, DEL, and FT.SEARCH KNN."""

    def __init__(self, clock=time.monotonic) -> None:
        self._clock = clock
        self.hashes: dict[str, dict[bytes | str, bytes | str]] = {}
        self.expiry: dict[str, float] = {}
        self.zsets: dict[str, dict[str, float]] = {}
        self.sets: dict[str, set[str]] = {}
        self.indexes: dict[str, dict[str, object]] = {}

    def _purge_if_expired(self, key: str) -> bool:
        exp = self.expiry.get(key)
        if exp is not None and self._clock() >= exp:
            self.hashes.pop(key, None)
            self.expiry.pop(key, None)
            for zs in self.zsets.values():
                zs.pop(key, None)
            for s in self.sets.values():
                s.discard(key)
            return True
        return False

    def hset(self, name: str, mapping: dict[str, bytes | str]) -> int:
        self.hashes[name] = dict(mapping)
        return len(mapping)

    def pexpire(self, name: str, ms: int) -> bool:
        self.expiry[name] = self._clock() + ms / 1000.0
        return True

    def zadd(self, name: str, mapping: dict[str, float]) -> int:
        zs = self.zsets.setdefault(name, {})
        zs.update(mapping)
        return len(mapping)

    def zcard(self, name: str) -> int:
        for k in list(self.zsets.get(name, {})):
            self._purge_if_expired(k)
        return len(self.zsets.get(name, {}))

    def zpopmin(self, name: str, count: int = 1) -> list[tuple[bytes, float]]:
        zs = self.zsets.get(name, {})
        items = sorted(zs.items(), key=lambda kv: kv[1])[:count]
        out = []
        for k, score in items:
            zs.pop(k, None)
            out.append((k.encode(), score))
        return out

    def zrem(self, name: str, *members: str) -> int:
        zs = self.zsets.get(name, {})
        removed = 0
        for m in members:
            if zs.pop(m, None) is not None:
                removed += 1
        return removed

    def sadd(self, name: str, *members: str) -> int:
        s = self.sets.setdefault(name, set())
        before = len(s)
        s.update(members)
        return len(s) - before

    def smembers(self, name: str) -> set[bytes]:
        s = self.sets.get(name, set())
        return {m.encode() for m in list(s) if not self._purge_if_expired(m)}

    def srem(self, name: str, *members: str) -> int:
        s = self.sets.get(name, set())
        removed = 0
        for m in members:
            if m in s:
                s.remove(m)
                removed += 1
        return removed

    def delete(self, *names: str) -> int:
        removed = 0
        for name in names:
            if name in self.hashes:
                removed += 1
            self.hashes.pop(name, None)
            self.expiry.pop(name, None)
            for zs in self.zsets.values():
                zs.pop(name, None)
            for s in self.sets.values():
                s.discard(name)
        return removed

    def execute_command(self, *args):
        import numpy as np

        cmd = str(args[0]).upper()
        if cmd == "FT.CREATE":
            idx = str(args[1])
            self.indexes[idx] = {"created": True}
            return b"OK"
        if cmd == "FT.SEARCH":
            query = str(args[2])
            # Extract @namespace:{<ns>} and KNN <k>
            import re

            ns_m = re.search(r"@namespace:\{([^}]+)\}", query)
            k_m = re.search(r"KNN\s+(\d+)", query)
            ns_filter = ns_m.group(1) if ns_m else None
            top_k = int(k_m.group(1)) if k_m else 5
            blob_idx = list(args).index("BLOB") + 1
            q_vec = np.frombuffer(args[blob_idx], dtype=np.float32).astype(float)

            scored = []
            for key in list(self.hashes):
                if self._purge_if_expired(key):
                    continue
                row = self.hashes[key]
                row_ns = row.get("namespace")
                if isinstance(row_ns, bytes):
                    row_ns = row_ns.decode()
                if ns_filter is not None and row_ns != ns_filter:
                    continue
                raw_vec = row.get("vec")
                if raw_vec and q_vec.size > 0:
                    r_vec = np.frombuffer(raw_vec, dtype=np.float32).astype(float)
                    sim = float(r_vec @ q_vec)
                else:
                    sim = 1.0 if row.get("text") == q_vec else 0.0
                dist = max(0.0, 1.0 - sim)
                scored.append((dist, key, row))
            scored.sort(key=lambda x: x[0])
            hits = scored[:top_k]
            res: list[object] = [len(scored)]
            for dist, key, row in hits:
                fields = [
                    b"text",
                    row["text"].encode() if isinstance(row["text"], str) else row["text"],
                    b"value",
                    row["value"].encode() if isinstance(row["value"], str) else row["value"],
                    b"slots",
                    row["slots"].encode() if isinstance(row["slots"], str) else row["slots"],
                    b"embedder_name",
                    (
                        row.get("embedder_name", "").encode()
                        if isinstance(row.get("embedder_name", ""), str)
                        else row["embedder_name"]
                    ),
                    b"embedder_version",
                    (
                        row.get("embedder_version", "").encode()
                        if isinstance(row.get("embedder_version", ""), str)
                        else row["embedder_version"]
                    ),
                    b"score",
                    str(dist).encode(),
                ]
                res.extend([key.encode(), fields])
            return res
        raise ValueError(f"Unsupported command: {cmd}")


class TestCacheStoreAndRedis(unittest.IsolatedAsyncioTestCase):
    def test_ttl_expiry_with_fake_clock(self):
        import numpy as np

        from gateway.cache import CacheStore, InMemoryCacheStore, SemanticCache

        now = 1000.0
        store = InMemoryCacheStore(ttl_s=10.0, clock=lambda: now)
        self.assertIsInstance(store, CacheStore)
        cache = SemanticCache(threshold=0.8, guard=False, store=store)
        v = np.array([1.0, 0.0])
        cache.store("How much is Pro?", v, {"answer": "$15"})

        hit1, _, _ = cache.lookup("How much is Pro?", v)
        self.assertIsNotNone(hit1)

        now += 9.5
        hit2, _, _ = cache.lookup("How much is Pro?", v)
        self.assertIsNotNone(hit2)

        now += 1.0  # total 10.5s > ttl 10.0s
        hit3, _, reason = cache.lookup("How much is Pro?", v)
        self.assertIsNone(hit3)
        self.assertEqual(reason, "empty")

    def test_lru_eviction_order(self):
        import numpy as np

        from gateway.cache import InMemoryCacheStore, SemanticCache

        now = 100.0
        store = InMemoryCacheStore(max_entries=2, clock=lambda: now)
        cache = SemanticCache(threshold=0.8, guard=False, store=store)

        v1 = np.array([1.0, 0.0, 0.0])
        v2 = np.array([0.0, 1.0, 0.0])
        v3 = np.array([0.0, 0.0, 1.0])

        cache.store("q1", v1, {"answer": "a1"})
        now += 1.0
        cache.store("q2", v2, {"answer": "a2"})
        now += 1.0
        # Access q1 so q2 becomes least recently used
        hit1, _, _ = cache.lookup("q1", v1)
        self.assertEqual(hit1["answer"], "a1")
        now += 1.0
        # Adding q3 must evict q2, keeping q1 and q3
        cache.store("q3", v3, {"answer": "a3"})
        self.assertEqual(store.size(), 2)
        self.assertIsNotNone(cache.lookup("q1", v1)[0])
        self.assertIsNone(cache.lookup("q2", v2)[0])
        self.assertIsNotNone(cache.lookup("q3", v3)[0])

    def test_top_k_limits_slot_guard_evaluation(self):
        import numpy as np

        from gateway.cache import InMemoryCacheStore, SemanticCache

        # 5 near-miss Team entries with high similarity (0.98) + 1 matching Pro entry with lower similarity (0.85)
        # With top_k=3, only the top 3 Team entries are passed to the slot guard -> blocked!
        store = InMemoryCacheStore()
        cache = SemanticCache(threshold=0.80, guard=True, store=store, top_k=3)
        q_vec = np.array([1.0, 0.0])
        high_vec = np.array([0.98, 0.1989974874])
        lower_vec = np.array([0.85, 0.5267826876])

        for i in range(5):
            cache.store(f"What is the price of Team variant {i}?", high_vec, {"answer": f"team-{i}"})
        cache.store("What is the price of Pro?", lower_vec, {"answer": "pro-ok"})

        hit, _, reason = cache.lookup("What is the price of Pro?", q_vec)
        self.assertIsNone(hit)
        self.assertEqual(reason, "blocked by slot guard")

        # With top_k=6, the 6th candidate (Pro) IS reached and hits!
        cache_k6 = SemanticCache(threshold=0.80, guard=True, store=store, top_k=6)
        hit6, _, reason6 = cache_k6.lookup("What is the price of Pro?", q_vec)
        self.assertIsNotNone(hit6)
        self.assertEqual(hit6["answer"], "pro-ok")
        self.assertEqual(reason6, "hit")

    async def test_cross_tenant_and_namespace_isolation(self):
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        calls = 0

        class CountingProvider:
            async def complete(self, messages, params=None) -> Completion:
                nonlocal calls
                calls += 1
                return Completion(text=f"ans-{calls}", input_tokens=10, output_tokens=5, latency_ms=5.0, model="small")

        p = CountingProvider()
        emb = TFIDFEmbedder().fit(["How much does Pro cost per month?"])
        g = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small")

        # Tenant A populates cache
        r_a1 = await g.ask("How much does Pro cost per month?", tenant_id="tenant-a")
        self.assertFalse(r_a1["cache_hit"])
        # Tenant B asks the exact same question -> MUST NOT hit Tenant A's entry!
        r_b = await g.ask("How much does Pro cost per month?", tenant_id="tenant-b")
        self.assertFalse(r_b["cache_hit"])
        self.assertEqual(calls, 2)
        # Tenant A repeats -> hits Tenant A's entry
        r_a2 = await g.ask("How much does Pro cost per month?", tenant_id="tenant-a")
        self.assertTrue(r_a2["cache_hit"])
        self.assertEqual(r_a2["answer"], r_a1["answer"])
        self.assertEqual(calls, 2)

        # Different embedder version -> different namespace -> misses!
        g2 = Gateway(
            providers={"small": p, "large": p}, embedder=emb, policy="small", cache_store=g.cache.store_backend
        )
        emb.version_tag = "v2"
        r_v2 = await g2.ask("How much does Pro cost per month?", tenant_id="tenant-a")
        self.assertFalse(r_v2["cache_hit"])
        self.assertEqual(calls, 3)

    async def test_redis_restart_persistence_and_ttl_and_lru(self):
        from gateway.cache import RedisCacheStore, SemanticCache
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        now = 500.0
        redis_client = FakeRedisClient(clock=lambda: now)
        emb = TFIDFEmbedder().fit(["How much does Pro cost per month?", "What is the API limit for Pro?"])

        calls = 0

        class MockP:
            async def complete(self, messages, params=None) -> Completion:
                nonlocal calls
                calls += 1
                return Completion(
                    text=f"live-{messages[-1]['content']}",
                    input_tokens=12,
                    output_tokens=4,
                    latency_ms=5.0,
                    model="small",
                )

        p = MockP()
        store1 = RedisCacheStore(client=redis_client, ttl_s=60.0, max_entries=2, clock=lambda: now)
        gw1 = Gateway(
            providers={"small": p, "large": p},
            embedder=emb,
            policy="small",
            cache_store=store1,
        )
        r1 = await gw1.ask("How much does Pro cost per month?")
        self.assertFalse(r1["cache_hit"])
        self.assertEqual(calls, 1)

        # Simulate process restart: brand new RedisCacheStore + Gateway pointing at same Redis backend
        store2 = RedisCacheStore(client=redis_client, ttl_s=60.0, max_entries=2, clock=lambda: now)
        gw2 = Gateway(
            providers={"small": p, "large": p},
            embedder=emb,
            policy="small",
            cache_store=store2,
        )
        r2 = await gw2.ask("How much does Pro cost per month?")
        self.assertTrue(r2["cache_hit"])
        self.assertEqual(r2["answer"], r1["answer"])
        self.assertEqual(calls, 1)

        # Verify TTL expiry across restart using fake clock
        now += 61.0
        r3 = await gw2.ask("How much does Pro cost per month?")
        self.assertFalse(r3["cache_hit"])
        self.assertEqual(calls, 2)

        # Verify SemanticCache wrapping RedisCacheStore satisfies CacheStore protocol
        self.assertIsInstance(store2, type(gw2.cache.store_backend))
        self.assertIsInstance(gw2.cache, SemanticCache)

    def test_redis_search_parses_resp3_dict_reply_format(self):
        from gateway.cache import RedisCacheStore
        from gateway.slots import SlotExtractor, slots_to_json
        from gateway.text import TFIDFEmbedder

        emb = TFIDFEmbedder().fit(["How much does Pro cost per month?"])
        vec = emb.embed("How much does Pro cost per month?")
        slots_json = slots_to_json(SlotExtractor.from_yaml().extract("How much does Pro cost per month?"))

        class DictReplyRedis:
            def execute_command(self, *args):
                cmd = args[0]
                if cmd == "FT.SEARCH":
                    return {
                        b"attributes": [],
                        b"format": b"STRING",
                        b"results": [
                            {
                                b"id": b"llm_gw:cache:abc123",
                                b"extra_attributes": {
                                    b"score": b"0.05",
                                    b"text": b"How much does Pro cost per month?",
                                    b"value": b'{"answer": "$20/mo"}',
                                    b"slots": slots_json.encode("utf-8"),
                                },
                                b"values": [],
                            }
                        ],
                        b"total_results": 1,
                        b"warning": [],
                    }
                return b"OK"

        store = RedisCacheStore(client=DictReplyRedis())
        hits = store.search("How much does Pro cost per month?", vec, namespace="default", top_k=5)
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0].key_id, "llm_gw:cache:abc123")
        self.assertEqual(hits[0].value, {"answer": "$20/mo"})
        self.assertAlmostEqual(hits[0].similarity, 0.95)

    async def test_redis_outage_serves_without_cache_and_counts_error(self):
        from fastapi.testclient import TestClient

        import server
        from gateway.cache import RedisCacheStore
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        class BrokenRedisClient:
            def execute_command(self, *args):
                raise ConnectionError("Redis connection refused")

            def hset(self, *args, **kwargs):
                raise ConnectionError("Redis connection refused")

            def pexpire(self, *args, **kwargs):
                raise ConnectionError("Redis connection refused")

            def zadd(self, *args, **kwargs):
                raise ConnectionError("Redis connection refused")

            def zcard(self, *args, **kwargs):
                raise ConnectionError("Redis connection refused")

            def zpopmin(self, *args, **kwargs):
                raise ConnectionError("Redis connection refused")

            def delete(self, *args, **kwargs):
                raise ConnectionError("Redis connection refused")

        calls = 0

        class OkProvider:
            async def complete(self, messages, params=None) -> Completion:
                nonlocal calls
                calls += 1
                return Completion(
                    text="served during redis outage",
                    input_tokens=10,
                    output_tokens=5,
                    latency_ms=5.0,
                    model="small",
                )

        p = OkProvider()
        emb = TFIDFEmbedder().fit(["How much does Pro cost per month?"])
        broken_store = RedisCacheStore(client=BrokenRedisClient())
        gw = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small", cache_store=broken_store)

        with server.STATE_LOCK:
            old_ev, old_gw = server.STATE.get("ev"), server.STATE["gw"]
            server.STATE["ev"] = None
            server.STATE["gw"] = gw
        try:
            with TestClient(server.app) as client:
                resp = client.post("/api/ask", json={"question": "How much does Pro cost per month?"})
                self.assertEqual(resp.status_code, 200)
                body = resp.json()
                self.assertEqual(body["answer"], "served during redis outage")
                self.assertFalse(body["cache_hit"])
                self.assertEqual(body["cache_reason"], "cache error")
                self.assertGreaterEqual(gw.cache.errors, 1)

                st = client.get("/api/stats").json()
                self.assertGreaterEqual(st["cache_errors"], 1)
        finally:
            with server.STATE_LOCK:
                server.STATE["ev"] = old_ev
                server.STATE["gw"] = old_gw


class TestRouterGeneralises(unittest.TestCase):
    def test_unseen_phrasings_accuracy(self):
        """The saved router must stay above 80% on the held-out tricky phrasings (it scores 87%)."""
        ev = SimulatedEvaluator()
        g = ev.build_gateway(use_cache=False)
        te = [(t, q["difficulty"] == "hard") for q in ev.questions for t in q["test_variants"]]
        acc = sum((g.router.p_hard(t) >= 0.5) == y for t, y in te) / len(te)
        self.assertGreater(acc, 0.80)

    def test_router_save_and_load_close_files(self):
        """Router.save and Router.load must not leak open file handles (ResourceWarning)."""
        r = Router(threshold=0.6, use_length=True)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "router.json"
            with warnings.catch_warnings(record=True) as caught:
                warnings.simplefilter("always", ResourceWarning)
                r.save(path)
                loaded = Router.load(path)
                gc.collect()
        resource_warnings = [w for w in caught if issubclass(w.category, ResourceWarning)]
        self.assertEqual(resource_warnings, [])
        self.assertEqual(loaded.threshold, 0.6)
        self.assertTrue(loaded.use_length)

    def test_server_does_not_import_matplotlib(self):
        """server.py should import traffic helpers from gateway.traffic without pulling in matplotlib."""
        import importlib

        saved_mpl = sys.modules.pop("matplotlib", None)
        try:
            sys.modules.pop("server", None)
            importlib.import_module("server")
            self.assertNotIn("matplotlib", sys.modules)
        finally:
            if saved_mpl is not None:
                sys.modules["matplotlib"] = saved_mpl


class TestPrivacyAndSafety(unittest.IsolatedAsyncioTestCase):
    def test_pii_detector_matches_and_redacts_without_eval_false_positives(self):
        from gateway.evaluator import load_questions
        from gateway.privacy import contains_pii, redact_pii

        # Simulated dataset questions/gold answers must have zero false positives
        for q in load_questions():
            for text in q["train_variants"] + q["test_variants"] + [q["gold"]]:
                self.assertFalse(contains_pii(text), msg=f"Unexpected PII match in dataset: {text!r}")

        # Must match email, phone, API key/token/JWT, and Luhn-valid card number
        samples = [
            ("Contact alice.smith@example.com for access", "[REDACTED_EMAIL]"),
            ("Call +1 (415) 555-0199 right now", "[REDACTED_PHONE]"),
            ("Phone 415-555-0199 is on file", "[REDACTED_PHONE]"),
            ("Use sk-proj-abcdefghijklmnopqrstuvwxyz123456 please", "[REDACTED_SECRET]"),
            ("ghp_1234567890abcdef1234567890abcdef1234", "[REDACTED_SECRET]"),
            (
                "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"
                ".eyJzdWIiOiIxMjM0NTY3ODkwIn0"
                ".SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
                "[REDACTED_SECRET]",
            ),
            ("Card 4111-1111-1111-1111 expires soon", "[REDACTED_CARD]"),
        ]
        for raw, tag in samples:
            self.assertTrue(contains_pii(raw), msg=f"Expected PII match for: {raw!r}")
            redacted, changed = redact_pii(raw)
            self.assertTrue(changed)
            self.assertIn(tag, redacted)
            self.assertFalse(contains_pii(redacted), msg=f"PII still present after redaction: {redacted!r}")

        # Non-Luhn 16-digit ID should not trigger card match
        non_luhn = "Order ID 4111-1111-1111-1112 confirmed"
        self.assertFalse(contains_pii(non_luhn))

    async def test_prompt_and_response_pii_bypass_cache_and_redact_logs(self):
        from fastapi.testclient import TestClient

        import server
        from gateway.privacy import contains_pii
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        class ScriptedProvider:
            def __init__(self) -> None:
                self.calls = 0

            async def complete(self, messages, params=None) -> Completion:
                self.calls += 1
                user_text = messages[-1]["content"]
                if "lookup support" in user_text.lower():
                    return Completion(
                        text=f"Reach jane.doe@corp.io or card 4242 4242 4242 4242 (call {self.calls})",
                        input_tokens=10,
                        output_tokens=10,
                        latency_ms=5.0,
                        model="small",
                    )
                return Completion(
                    text=f"Processed safely (call {self.calls})",
                    input_tokens=10,
                    output_tokens=6,
                    latency_ms=5.0,
                    model="small",
                )

        p = ScriptedProvider()
        emb = TFIDFEmbedder().fit(
            [
                "Reset password for bob@example.com with sk-proj-secretkey1234567890abcdef",
                "Lookup support contact",
                "How much does Pro cost per month?",
            ]
        )
        with tempfile.TemporaryDirectory() as tmp:
            from gateway.log_store import AsyncLogStore

            ls = AsyncLogStore(db_url=f"sqlite:///{Path(tmp) / 'pii_logs.db'}")
            gw = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small", log_store=ls)

            with server.STATE_LOCK:
                old_ev, old_gw = server.STATE.get("ev"), server.STATE["gw"]
                server.STATE["ev"] = None
                server.STATE["gw"] = gw
            try:
                with TestClient(server.app) as client:
                    # 1. PII in prompt -> never cached, next identical prompt misses, logs redacted
                    prompt_with_pii = "Reset password for bob@example.com with sk-proj-secretkey1234567890abcdef"
                    r1 = client.post("/api/ask", json={"question": prompt_with_pii}).json()
                    r2 = client.post("/api/ask", json={"question": prompt_with_pii}).json()
                    self.assertFalse(r1["cache_hit"])
                    self.assertFalse(r2["cache_hit"])
                    self.assertIsNone(r1["cache_entry_id"])
                    self.assertIsNone(r2["cache_entry_id"])
                    self.assertEqual(p.calls, 2)
                    self.assertEqual(gw.cache.store_backend.size(), 0)

                    # 2. PII in response only -> clean prompt still cannot store response, logs redact answer
                    r3 = client.post("/api/ask", json={"question": "Lookup support contact"}).json()
                    r4 = client.post("/api/ask", json={"question": "Lookup support contact"}).json()
                    self.assertFalse(r3["cache_hit"])
                    self.assertFalse(r4["cache_hit"])
                    self.assertIsNone(r3["cache_entry_id"])
                    self.assertIn("jane.doe@corp.io", r3["answer"])  # caller receives unredacted response
                    self.assertEqual(p.calls, 4)
                    self.assertEqual(gw.cache.store_backend.size(), 0)

                    # Check gateway log and /api/log have all PII/secrets redacted
                    logs = client.get("/api/log").json()
                    self.assertEqual(len(logs), 4)
                    for entry in logs:
                        self.assertFalse(contains_pii(entry.get("question") or ""), msg=f"Unredacted question: {entry}")
                        self.assertFalse(contains_pii(entry.get("answer") or ""), msg=f"Unredacted answer: {entry}")
            finally:
                gw.close()
                with server.STATE_LOCK:
                    server.STATE["ev"] = old_ev
                    server.STATE["gw"] = old_gw

    async def test_streaming_pii_bypasses_cache_and_redacts_log(self):
        from gateway.privacy import contains_pii
        from gateway.providers import Completion, StreamEvent
        from gateway.text import TFIDFEmbedder

        calls = 0

        class StreamSecretProvider:
            async def complete(self, messages, params=None) -> Completion:
                return await self._gen(messages)

            async def _gen(self, messages) -> Completion:
                nonlocal calls
                calls += 1
                return Completion(
                    text="Token ghp_secretToken1234567890abcdefghij issued",
                    input_tokens=8,
                    output_tokens=6,
                    latency_ms=5.0,
                    model="small",
                )

            async def stream(self, messages, params=None):
                comp = await self._gen(messages)
                yield StreamEvent(delta=comp.text)
                yield StreamEvent(completion=comp)

        p = StreamSecretProvider()
        emb = TFIDFEmbedder().fit(["Generate deploy token"])
        gw = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small")

        msgs = [{"role": "user", "content": "Generate deploy token"}]
        for _ in range(2):
            events = [ev async for ev in gw.stream_chat_completions(msgs, model="auto", params={"temperature": 0})]
            done = events[-1]["record"]
            self.assertFalse(done["cache_hit"])
            self.assertIsNone(done["cache_entry_id"])
            self.assertTrue(done["response_id"])
        self.assertEqual(calls, 2)
        self.assertEqual(gw.cache.store_backend.size(), 0)
        self.assertFalse(contains_pii(gw.log[-1]["answer"]))

    async def test_non_deterministic_refusal_truncated_and_error_never_cached(self):
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        class VarietyProvider:
            def __init__(self) -> None:
                self.mode = "ok"
                self.calls = 0

            async def complete(self, messages, params=None) -> Completion:
                self.calls += 1
                if self.mode == "error":
                    raise RuntimeError("boom")
                if self.mode == "refusal":
                    return Completion(
                        text="I'm sorry, I cannot help with that request.",
                        input_tokens=10,
                        output_tokens=10,
                        latency_ms=4.0,
                        model="small",
                    )
                if self.mode == "truncated":
                    return Completion(
                        text="Partial output",
                        input_tokens=10,
                        output_tokens=10,
                        latency_ms=4.0,
                        finish_reason="length",
                        model="small",
                    )
                return Completion(
                    text=f"Fresh answer #{self.calls}",
                    input_tokens=10,
                    output_tokens=5,
                    latency_ms=4.0,
                    model="small",
                )

        p = VarietyProvider()
        emb = TFIDFEmbedder().fit(["How much is Pro?"])
        gw = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small")
        gw.max_retries = 0

        # Non-deterministic temperature != 0 in ask() -> never cached
        r1 = await gw.ask("How much is Pro?", params={"temperature": 0.7})
        r2 = await gw.ask("How much is Pro?", params={"temperature": 0.7})
        self.assertFalse(r1["cache_hit"])
        self.assertFalse(r2["cache_hit"])
        self.assertIsNone(r1["cache_entry_id"])
        self.assertEqual(gw.cache.store_backend.size(), 0)

        # Non-deterministic n > 1 even at temperature=0 -> never cached
        r_n = await gw.ask("How much is Pro?", params={"temperature": 0, "n": 2})
        self.assertFalse(r_n["cache_hit"])
        self.assertIsNone(r_n["cache_entry_id"])
        self.assertEqual(gw.cache.store_backend.size(), 0)

        # Refusal -> never cached
        p.mode = "refusal"
        r_ref = await gw.ask("How much is Pro?")
        self.assertIsNone(r_ref["cache_entry_id"])
        self.assertEqual(gw.cache.store_backend.size(), 0)

        # Truncated -> never cached
        p.mode = "truncated"
        r_tr = await gw.ask("How much is Pro?")
        self.assertIsNone(r_tr["cache_entry_id"])
        self.assertEqual(gw.cache.store_backend.size(), 0)

        # Error -> never cached
        p.mode = "error"
        with self.assertRaises(RuntimeError):
            await gw.ask("How much is Pro?")
        self.assertEqual(gw.cache.store_backend.size(), 0)

    async def test_feedback_thumbs_down_quarantines_and_requires_tenant_or_admin_auth(self):
        from fastapi.testclient import TestClient

        import server
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        class ChangingProvider:
            def __init__(self) -> None:
                self.calls = 0

            async def complete(self, messages, params=None) -> Completion:
                self.calls += 1
                if self.calls == 1:
                    return Completion(
                        text="Wrong hallucinated price $999",
                        input_tokens=10,
                        output_tokens=6,
                        latency_ms=4.0,
                        model="small",
                    )
                return Completion(
                    text="Correct price $15/month",
                    input_tokens=10,
                    output_tokens=6,
                    latency_ms=4.0,
                    model="small",
                )

        p = ChangingProvider()
        emb = TFIDFEmbedder().fit(["What does Pro cost?"])
        gw = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small")

        with server.STATE_LOCK:
            old_ev, old_gw = server.STATE.get("ev"), server.STATE["gw"]
            server.STATE["ev"] = None
            server.STATE["gw"] = gw
        old_admin = os.environ.get("GATEWAY_ADMIN_TOKEN")
        os.environ["GATEWAY_ADMIN_TOKEN"] = "super-secret-admin-token"
        try:
            with TestClient(server.app) as client:
                # Tenant A populates cache
                r1 = client.post(
                    "/v1/chat/completions",
                    headers={"X-Tenant-ID": "tenant-a"},
                    json={
                        "model": "auto",
                        "temperature": 0,
                        "messages": [{"role": "user", "content": "What does Pro cost?"}],
                    },
                )
                self.assertEqual(r1.status_code, 200)
                body1 = r1.json()
                resp_id = body1["response_id"]
                entry_id = body1["cache_entry_id"]
                self.assertTrue(resp_id)
                self.assertTrue(entry_id)
                self.assertEqual(r1.headers.get("X-Gateway-Response-ID"), resp_id)
                self.assertEqual(r1.headers.get("X-Gateway-Cache-Entry-ID"), entry_id)

                # Tenant A gets cache hit before quarantine
                r_hit = client.post(
                    "/v1/chat/completions",
                    headers={"X-Tenant-ID": "tenant-a"},
                    json={
                        "model": "auto",
                        "temperature": 0,
                        "messages": [{"role": "user", "content": "What does Pro cost?"}],
                    },
                )
                self.assertEqual(r_hit.headers.get("X-Gateway-Cache"), "hit")
                self.assertEqual(r_hit.json()["choices"][0]["message"]["content"], "Wrong hallucinated price $999")
                self.assertEqual(p.calls, 1)

                # Stranger (missing auth & tenant) cannot purge
                fb_noauth = client.post("/api/feedback", json={"response_id": resp_id, "thumbs_down": True})
                self.assertIn(fb_noauth.status_code, (401, 403))

                # Wrong tenant cannot purge Tenant A's cache entry
                fb_other = client.post(
                    "/api/feedback",
                    headers={"X-Tenant-ID": "tenant-b"},
                    json={"response_id": resp_id, "thumbs_down": True},
                )
                self.assertEqual(fb_other.status_code, 403)

                # Bad entry still served while unauthorized feedback rejected
                r_still = client.post(
                    "/v1/chat/completions",
                    headers={"X-Tenant-ID": "tenant-a"},
                    json={
                        "model": "auto",
                        "temperature": 0,
                        "messages": [{"role": "user", "content": "What does Pro cost?"}],
                    },
                )
                self.assertEqual(r_still.headers.get("X-Gateway-Cache"), "hit")

                # Thumbs-up does not quarantine
                fb_up = client.post(
                    "/api/feedback",
                    headers={"X-Tenant-ID": "tenant-a"},
                    json={"response_id": resp_id, "thumbs_down": False},
                )
                self.assertEqual(fb_up.status_code, 200)
                self.assertFalse(fb_up.json()["quarantined"])

                # Matching tenant sends thumbs-down -> entry quarantined & never served again
                fb_down = client.post(
                    "/api/feedback",
                    headers={"X-Tenant-ID": "tenant-a"},
                    json={"response_id": resp_id, "thumbs_down": True},
                )
                self.assertEqual(fb_down.status_code, 200)
                self.assertTrue(fb_down.json()["quarantined"])

                # Even if an entry somehow reappeared with the quarantined ID, it must never be served
                r_after = client.post(
                    "/v1/chat/completions",
                    headers={"X-Tenant-ID": "tenant-a"},
                    json={
                        "model": "auto",
                        "temperature": 0,
                        "messages": [{"role": "user", "content": "What does Pro cost?"}],
                    },
                )
                self.assertEqual(r_after.headers.get("X-Gateway-Cache"), "miss")
                self.assertEqual(r_after.json()["choices"][0]["message"]["content"], "Correct price $15/month")
                self.assertNotEqual(r_after.json()["cache_entry_id"], entry_id)
                self.assertEqual(p.calls, 2)
        finally:
            if old_admin is None:
                os.environ.pop("GATEWAY_ADMIN_TOKEN", None)
            else:
                os.environ["GATEWAY_ADMIN_TOKEN"] = old_admin
            with server.STATE_LOCK:
                server.STATE["ev"] = old_ev
                server.STATE["gw"] = old_gw

    async def test_admin_purge_by_entry_and_namespace_memory_and_redis(self):
        from fastapi.testclient import TestClient

        import server
        from gateway.cache import InMemoryCacheStore, RedisCacheStore
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        class EchoProvider:
            def __init__(self) -> None:
                self.calls = 0

            async def complete(self, messages, params=None) -> Completion:
                self.calls += 1
                return Completion(
                    text=f"ans-{self.calls}",
                    input_tokens=5,
                    output_tokens=3,
                    latency_ms=2.0,
                    model="small",
                )

        emb = TFIDFEmbedder().fit(["Question one", "Question two"])
        fake_redis = FakeRedisClient()
        for store in (InMemoryCacheStore(), RedisCacheStore(client=fake_redis)):
            p = EchoProvider()
            gw = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small", cache_store=store)
            with server.STATE_LOCK:
                old_ev, old_gw = server.STATE.get("ev"), server.STATE["gw"]
                server.STATE["ev"] = None
                server.STATE["gw"] = gw
            old_admin = os.environ.get("GATEWAY_ADMIN_TOKEN")
            os.environ["GATEWAY_ADMIN_TOKEN"] = "admin-token-xyz"
            try:
                with TestClient(server.app) as client:
                    # Tenant A stores two entries, Tenant B stores one entry
                    a1 = client.post(
                        "/api/ask",
                        headers={"X-Tenant-ID": "alpha"},
                        json={"question": "Question one"},
                    ).json()
                    a2 = client.post(
                        "/api/ask",
                        headers={"X-Tenant-ID": "alpha"},
                        json={"question": "Question two"},
                    ).json()
                    b1 = client.post(
                        "/api/ask",
                        headers={"X-Tenant-ID": "beta"},
                        json={"question": "Question one"},
                    ).json()
                    self.assertTrue(a1["cache_entry_id"])
                    self.assertTrue(a2["cache_entry_id"])
                    self.assertTrue(b1["cache_entry_id"])

                    # Missing/wrong admin token rejected
                    self.assertEqual(
                        client.post("/api/admin/purge", json={"entry_id": a1["cache_entry_id"]}).status_code,
                        401,
                    )
                    self.assertEqual(
                        client.post(
                            "/api/admin/purge",
                            headers={"Authorization": "Bearer wrong-token"},
                            json={"entry_id": a1["cache_entry_id"]},
                        ).status_code,
                        403,
                    )

                    # Admin purge by single entry removes only a1
                    purge_one = client.post(
                        "/api/admin/purge",
                        headers={"Authorization": "Bearer admin-token-xyz"},
                        json={"entry_id": a1["cache_entry_id"]},
                    )
                    self.assertEqual(purge_one.status_code, 200)
                    self.assertGreaterEqual(purge_one.json()["deleted_entries"], 1)

                    a1_again = client.post(
                        "/api/ask",
                        headers={"X-Tenant-ID": "alpha"},
                        json={"question": "Question one"},
                    ).json()
                    a2_hit = client.post(
                        "/api/ask",
                        headers={"X-Tenant-ID": "alpha"},
                        json={"question": "Question two"},
                    ).json()
                    self.assertFalse(a1_again["cache_hit"])
                    self.assertTrue(a2_hit["cache_hit"])

                    # Admin purge by namespace clears alpha without affecting beta
                    alpha_ns = gw.get_response_meta(a2["response_id"])["namespace"]
                    purge_ns = client.post(
                        "/api/admin/purge",
                        headers={"X-Admin-Token": "admin-token-xyz"},
                        json={"namespace": alpha_ns},
                    )
                    self.assertEqual(purge_ns.status_code, 200)
                    self.assertGreaterEqual(purge_ns.json()["deleted_entries"], 2)

                    a2_after = client.post(
                        "/api/ask",
                        headers={"X-Tenant-ID": "alpha"},
                        json={"question": "Question two"},
                    ).json()
                    b1_still_hit = client.post(
                        "/api/ask",
                        headers={"X-Tenant-ID": "beta"},
                        json={"question": "Question one"},
                    ).json()
                    self.assertFalse(a2_after["cache_hit"])
                    self.assertTrue(b1_still_hit["cache_hit"])
            finally:
                if old_admin is None:
                    os.environ.pop("GATEWAY_ADMIN_TOKEN", None)
                else:
                    os.environ["GATEWAY_ADMIN_TOKEN"] = old_admin
                with server.STATE_LOCK:
                    server.STATE["ev"] = old_ev
                    server.STATE["gw"] = old_gw


class TestSlotConfigAndDomains(unittest.IsolatedAsyncioTestCase):
    def test_cache_module_has_no_hardcoded_domain_tables(self):
        import gateway.cache as cache_mod

        for legacy_sym in ("PLANS", "INTENTS", "UNIT_ALIASES", "FILLER_WORDS"):
            self.assertFalse(hasattr(cache_mod, legacy_sym), msg=f"Legacy symbol {legacy_sym} still in gateway.cache")

    def test_slots_yaml_validation_rejects_invalid_configs(self):
        from gateway.slots import load_slot_config

        with tempfile.TemporaryDirectory() as tmp:
            bad_missing = Path(tmp) / "missing.yaml"
            bad_missing.write_text("domain: broken\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                load_slot_config(bad_missing)

            bad_factor = Path(tmp) / "factor.yaml"
            bad_factor.write_text(
                "\n".join(
                    [
                        "domain: broken",
                        "entities: {}",
                        "intents: {}",
                        "negations: {words: [not]}",
                        "units:",
                        "  convention: decimal_si",
                        "  aliases:",
                        "    tb: {unit: gb, factor: 0}",
                    ]
                ),
                encoding="utf-8",
            )
            with self.assertRaises(ValueError):
                load_slot_config(bad_factor)

            bad_regex = Path(tmp) / "regex.yaml"
            bad_regex.write_text(
                "\n".join(
                    [
                        "domain: broken",
                        "entities:",
                        "  tier:",
                        "    values:",
                        "      team:",
                        "        aliases: [team]",
                        "        exclude_patterns: ['[unclosed']",
                        "intents: {}",
                        "negations: {words: [not]}",
                        "units: {convention: decimal_si, aliases: {}}",
                    ]
                ),
                encoding="utf-8",
            )
            with self.assertRaises(ValueError):
                load_slot_config(bad_regex)

    def test_saas_slots_context_aliases_units_and_negation(self):
        from gateway.slots import SlotExtractor, load_slot_config

        cfg = load_slot_config(ROOT / "domains" / "saas" / "slots.yaml")
        self.assertEqual(cfg.domain, "saas")
        self.assertIn("1000 GB", cfg.units.convention)
        ext = SlotExtractor(cfg)

        # Context rule: greeting & group phrases do not trigger plan:team, whereas Team plan does
        self.assertEqual(
            ext.extract("How much does Pro cost per month?"),
            ext.extract("hey team, how much does pro cost per month thx"),
        )
        self.assertEqual(
            ext.extract("We are a team of 15, need at least 40 GB storage and SSO."),
            ext.extract("Recommend cheapest for 15 users, 40 GB minimum and single sign-on"),
        )
        self.assertNotEqual(
            ext.extract("Hi! Our marketing team uses Free plan"),
            ext.extract("Hi! Our marketing team uses Team plan"),
        )

        # Aliases & unit normalization
        self.assertEqual(ext.extract("free tier"), ext.extract("free"))
        self.assertEqual(ext.extract("1 TB storage"), ext.extract("1000 GB storage"))
        self.assertNotEqual(ext.extract("1 GB storage"), ext.extract("1 TB storage"))

        # Ordered pairs & negation
        self.assertNotEqual(ext.extract("upgrade from Pro to Team"), ext.extract("upgrade from Team to Pro"))
        self.assertNotEqual(ext.extract("Does Pro include SSO?"), ext.extract("Does Pro not include SSO?"))
        self.assertNotEqual(ext.extract("Use Team with SSO"), ext.extract("Use Team without SSO"))

    async def test_ecommerce_second_domain_with_gateway_and_cache(self):
        from gateway.cache import SemanticCache
        from gateway.providers import Completion
        from gateway.slots import SlotExtractor, load_slot_config
        from gateway.text import TFIDFEmbedder

        cfg = load_slot_config(ROOT / "domains" / "ecommerce" / "slots.yaml")
        self.assertEqual(cfg.domain, "ecommerce")
        ext = SlotExtractor(cfg)

        # Verify unit normalization, aliases, ordered pairs, and negation on e-commerce domain
        self.assertEqual(ext.extract("Weight 1 kg sneakers"), ext.extract("Weight 1000 g running shoes"))
        self.assertEqual(ext.extract("Length 1.5 m"), ext.extract("Length 150 cm"))
        self.assertEqual(ext.extract("Size XL coat"), ext.extract("Size extra large jacket"))
        self.assertNotEqual(ext.extract("exchange from M to XL"), ext.extract("exchange from XL to M"))
        self.assertNotEqual(ext.extract("ship from US to UK"), ext.extract("ship from UK to US"))
        self.assertNotEqual(ext.extract("Return with original box"), ext.extract("Return without original box"))

        calls = 0

        class EcomProvider:
            async def complete(self, messages, params=None) -> Completion:
                nonlocal calls
                calls += 1
                return Completion(
                    text=f"E-commerce answer #{calls}: {messages[-1]['content']}",
                    input_tokens=10,
                    output_tokens=8,
                    latency_ms=3.0,
                    model="small",
                )

        corpus = [
            "What is the return policy for XL running shoes shipped from US to UK?",
            "What is the return policy for extra large sneakers shipped from US to UK?",
            "What is the return policy for M running shoes shipped from US to UK?",
            "What is the return policy for XL running shoes shipped from UK to US?",
        ]
        emb = TFIDFEmbedder().fit(corpus)
        cache = SemanticCache(threshold=0.35, guard=True, vocab=emb.index, slot_extractor=ext)
        p = EcomProvider()
        gw = Gateway(
            providers={"small": p, "large": p},
            embedder=emb,
            policy="small",
            slots_path=ROOT / "domains" / "ecommerce" / "slots.yaml",
        )
        # Swap cache to use vocab/threshold cleanly and verify alias hit + swap blocks
        gw.cache = cache

        r1 = await gw.ask("What is the return policy for XL running shoes shipped from US to UK?")
        self.assertFalse(r1["cache_hit"])

        # Same size (extra large == XL), category (sneakers == running shoes), and direction (US -> UK) hits cache
        r_hit = await gw.ask("What is the return policy for extra large sneakers shipped from US to UK?")
        self.assertTrue(r_hit["cache_hit"])

        # Size swap (M != XL) blocked even when similarity is high
        r_size_swap = await gw.ask("What is the return policy for M running shoes shipped from US to UK?")
        self.assertFalse(r_size_swap["cache_hit"])
        self.assertEqual(r_size_swap["cache_reason"], "blocked by slot guard")

        # Direction swap (UK -> US vs US -> UK) blocked
        r_dir_swap = await gw.ask("What is the return policy for XL running shoes shipped from UK to US?")
        self.assertFalse(r_dir_swap["cache_hit"])
        self.assertEqual(r_dir_swap["cache_reason"], "blocked by slot guard")

        # Bad slots_path passed to Gateway fails fast at startup
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "bad.yaml"
            bad.write_text("domain: broken\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small", slots_path=bad)


class TestPublicRouterAndCalibration(unittest.IsolatedAsyncioTestCase):
    def test_platt_and_isotonic_calibration_and_brier_score(self):
        import numpy as np

        from experimental.router import IsotonicCalibrator, PlattCalibrator, brier_score, reliability_bins

        # Overconfident uncalibrated probabilities (pushed toward 0.05/0.95)
        raw_probs = np.array([0.05, 0.1, 0.2, 0.4, 0.55, 0.7, 0.85, 0.95, 0.08, 0.92])
        labels = np.array([0, 0, 1, 0, 1, 1, 0, 1, 0, 1], dtype=float)
        raw_brier = brier_score(raw_probs, labels)

        platt = PlattCalibrator.fit(raw_probs, labels)
        cal_platt = platt.predict(raw_probs)
        self.assertTrue(np.all((cal_platt > 0.0) & (cal_platt < 1.0)))
        self.assertLessEqual(brier_score(cal_platt, labels), raw_brier + 0.05)

        iso = IsotonicCalibrator.fit(raw_probs, labels)
        cal_iso = iso.predict(raw_probs)
        # Isotonic is monotonically non-decreasing with raw_probs and minimizes Brier in-sample
        order = np.argsort(raw_probs)
        diffs = np.diff(cal_iso[order])
        self.assertTrue(np.all(diffs >= -1e-12))
        self.assertLessEqual(brier_score(cal_iso, labels), raw_brier)

        bins = reliability_bins(cal_iso, labels, n_bins=5)
        self.assertTrue(len(bins) > 0)
        for b in bins:
            self.assertIn("mean_pred", b)
            self.assertIn("frac_pos", b)
            self.assertIn("count", b)

    def test_embedding_router_fit_and_calibrate(self):
        import numpy as np

        from experimental.router import EmbeddingRouter, PlattCalibrator

        class ToyEmb:
            def embed(self, text: str) -> np.ndarray:
                if "math" in text.lower() or "step" in text.lower():
                    return np.array([1.0, 0.0], dtype=np.float32)
                return np.array([0.0, 1.0], dtype=np.float32)

        tr_texts = ["easy lookup", "simple fact", "multi step math", "math calculation"] * 5
        tr_labels = [0, 0, 1, 1] * 5
        er = EmbeddingRouter(ToyEmb())
        er.fit(tr_texts, tr_labels, epochs=100, lr=0.5)
        self.assertLess(er.p_hard("simple fact"), 0.5)
        self.assertGreater(er.p_hard("multi step math"), 0.5)

        val_probs = np.array([er.p_hard(t) for t in tr_texts])
        er.calibrator = PlattCalibrator.fit(val_probs, np.array(tr_labels, dtype=float))
        self.assertLess(er.p_hard("simple fact"), er.p_hard("multi step math"))

    def test_train_router_selects_on_validation_split_not_test(self):
        import train_router
        from gateway.evaluator import load_questions

        train_rows, val_rows, test_rows = train_router.build_splits(load_questions())
        self.assertGreater(len(train_rows), 0)
        self.assertGreater(len(val_rows), 0)
        self.assertGreater(len(test_rows), 0)
        train_texts = {t for t, _ in train_rows}
        val_texts = {t for t, _ in val_rows}
        test_texts = {t for t, _ in test_rows}
        self.assertEqual(train_texts & val_texts, set())
        self.assertEqual(val_texts & test_texts, set())
        self.assertEqual(train_texts & test_texts, set())

        versions, best = train_router.evaluate_versions(train_rows, val_rows, test_rows)
        self.assertIn("val_accuracy", versions[best])
        self.assertIn("test_accuracy", versions[best])
        self.assertIn("val_brier_cal", versions[best])
        expected_best = max(versions, key=lambda k: (versions[k]["val_accuracy"], -versions[k]["val_brier_raw"]))
        self.assertEqual(best, expected_best)

    async def test_public_scorers_and_cached_labeler_repeatability(self):
        from eval.public_router_eval import CachedLabeler, compare_models_on_records, score_gsm8k, score_mmlu
        from gateway.providers import Completion

        self.assertTrue(score_gsm8k("Let's compute: 12 + 30 = 42.\n#### 42", "42")[0])
        self.assertTrue(score_gsm8k("Total is $\\boxed{1,250.00}$.", "1250")[0])
        self.assertFalse(score_gsm8k("#### 99", "42")[0])

        self.assertTrue(score_mmlu("Thinking...\nAnswer: C", "C")[0])
        self.assertTrue(score_mmlu("The best choice is (B).", "B")[0])
        self.assertFalse(score_mmlu("Answer: A", "D")[0])

        calls = 0

        class FakeTierProvider:
            def __init__(self, tag: str) -> None:
                self.tag = tag

            async def complete(self, messages, params=None) -> Completion:
                nonlocal calls
                calls += 1
                return Completion(
                    text="#### 42" if self.tag == "large" else "#### 0",
                    input_tokens=20,
                    output_tokens=10,
                    latency_ms=5.0,
                    model=self.tag,
                )

        items = [
            {
                "id": "gsm8k:0",
                "source": "gsm8k",
                "split": "test",
                "prompt": "What is 6 * 7?",
                "gold": "42",
            }
        ]
        with tempfile.TemporaryDirectory() as tmp:
            cache_file = Path(tmp) / "raw_cache.jsonl"
            labeler = CachedLabeler(
                providers={"small": FakeTierProvider("small"), "large": FakeTierProvider("large")},
                cache_path=cache_file,
                model_names={"small": "fake-small", "large": "fake-large"},
            )
            rows1 = await labeler.label_all(items)
            self.assertEqual(calls, 2)
            self.assertFalse(rows1[0]["small"]["correct"])
            self.assertTrue(rows1[0]["large"]["correct"])
            self.assertEqual(rows1[0]["y_hard"], 1)

            # Second run must load from disk cache with zero new provider calls
            rows2 = await labeler.label_all(items)
            self.assertEqual(calls, 2)
            self.assertEqual(rows1[0]["y_hard"], rows2[0]["y_hard"])

        # Compare summary calculation on synthetic records
        syn_rows = []
        for idx in range(10):
            sm_ok = idx < 4
            lg_ok = idx < 8
            syn_rows.append(
                {
                    "id": f"q{idx}",
                    "source": "gsm8k",
                    "split": "test",
                    "prompt": f"question {idx}",
                    "y_hard": int((not sm_ok) and lg_ok),
                    "small": {"correct": sm_ok, "input_tokens": 100, "output_tokens": 50},
                    "large": {"correct": lg_ok, "input_tokens": 100, "output_tokens": 50},
                }
            )
        p_probs = {f"q{i}": 0.9 if (4 <= i < 8) else 0.1 for i in range(10)}
        res = compare_models_on_records(
            syn_rows,
            small_cfg={"usd_per_m_input": 0.5, "usd_per_m_output": 1.5},
            large_cfg={"usd_per_m_input": 5.0, "usd_per_m_output": 15.0},
            probs_by_id={"router": p_probs},
            thresholds={"router": 0.5},
        )
        self.assertAlmostEqual(res["always_small"]["accuracy"], 0.4)
        self.assertAlmostEqual(res["always_large"]["accuracy"], 0.8)
        self.assertAlmostEqual(res["oracle"]["accuracy"], 0.8)
        self.assertLess(res["oracle"]["cost_per_1k"], res["always_large"]["cost_per_1k"])
        self.assertAlmostEqual(res["router"]["accuracy"], 0.8)

    def test_router_general_features_have_no_saas_keywords_and_plugin_loads(self):
        from experimental.router import DIM, features, load_domain_router_plugin

        f_plain = features("What is the storage limit on foo?")
        f_saas = features("What is the storage limit on pro?")
        # Without a loaded domain plugin, index DIM + 2 must be identical (0.0)
        self.assertEqual(float(f_plain[DIM + 2]), 0.0)
        self.assertEqual(float(f_saas[DIM + 2]), 0.0)

        p_name, p_kws = load_domain_router_plugin("domains/saas/router_plugin.json")
        self.assertEqual(p_name, "saas")
        self.assertIn("pro", p_kws)
        f_plugin = features("What is the storage limit on pro enterprise?", domain_keywords=p_kws)
        self.assertGreater(float(f_plugin[DIM + 2]), 0.0)

    def test_router_load_requires_threshold_and_warns_on_config_mismatch(self):
        import json as _json
        import warnings as _warnings

        from experimental.router import Router
        from gateway.providers import Completion
        from gateway.text import HashingEmbedder

        with tempfile.TemporaryDirectory() as tmp:
            bad_path = Path(tmp) / "bad_router.json"
            bad_path.write_text(_json.dumps({"w": [0.0] * 2054, "use_length": False}), encoding="utf-8")
            with self.assertRaises(ValueError):
                Router.load(bad_path)

            good_path = Path(tmp) / "good_router.json"
            r = Router(threshold=0.68, lambda_cost=45.0, domain_keywords=("pro",), domain_plugin="domains/saas")
            r.save(good_path)
            loaded = Router.load(good_path)
            self.assertAlmostEqual(loaded.threshold, 0.68)
            self.assertAlmostEqual(loaded.lambda_cost, 45.0)

        class StubProv:
            async def complete(self, messages, params=None) -> Completion:
                return Completion(text="ok", input_tokens=5, output_tokens=2, latency_ms=1.0, model="small")

        cfg = _json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
        cfg["router"]["threshold"] = 0.25  # Differs from Router(threshold=0.68)
        with _warnings.catch_warnings(record=True) as caught:
            _warnings.simplefilter("always", UserWarning)
            gw = Gateway(
                providers={"small": StubProv(), "large": StubProv()},
                embedder=HashingEmbedder(),
                router=Router(threshold=0.68),
                config=cfg,
                use_cache=False,
                persist_logs=False,
            )
        self.assertIsNotNone(gw.router_threshold_warning)
        self.assertTrue(any("differs from saved router threshold" in str(w.message) for w in caught))

    def test_cross_val_calibrator_and_mlp_pairwise_routers_and_ci(self):
        import numpy as np

        from eval.public_router_eval import score_response
        from experimental.router import (
            EmbeddingMLPRouter,
            PairwisePreferenceRouter,
            bootstrap_diff_ci,
            cross_val_select_calibrator,
        )

        # Noisy probabilities where isotonic can overfit while Platt/none stays well-behaved
        rng = np.random.default_rng(7)
        probs = np.linspace(0.05, 0.95, 120)
        labels = (rng.random(120) < probs).astype(float)
        chosen, _cal, rep = cross_val_select_calibrator(probs, labels, n_splits=5, seed=7)
        self.assertIn(chosen, ("none", "platt", "isotonic"))
        self.assertIn("cv_logloss", rep)
        self.assertIn("rejected_isotonic_overfit", rep)

        class ToyEmb2:
            def embed(self, text: str) -> np.ndarray:
                if "hard" in text:
                    return np.array([1.0, 0.0], dtype=float)
                return np.array([0.0, 1.0], dtype=float)

        texts = ["easy item" if i < 20 else "hard problem" for i in range(40)]
        y_sm = [1 if i < 20 else 0 for i in range(40)]
        y_lg = [1 for _ in range(40)]
        y_hard = [int((not s) and lg) for s, lg in zip(y_sm, y_lg)]

        mlp = EmbeddingMLPRouter(ToyEmb2(), hidden_dim=8)
        mlp.fit(texts, y_hard, epochs=120)
        self.assertLess(mlp.p_hard("easy item"), mlp.p_hard("hard problem"))

        pw = PairwisePreferenceRouter(ToyEmb2())
        pw.fit(texts, y_sm, y_lg, epochs=150)
        self.assertLess(pw.p_hard("easy item"), pw.p_hard("hard problem"))

        # Support A-E choices (CommonsenseQA / ARC)
        self.assertTrue(score_response("commonsense_qa", "Reasoning...\nAnswer: E", "E")[0])
        self.assertTrue(score_response("ai2_arc", "Answer: C", "C")[0])

        diff = bootstrap_diff_ci([1.0] * 30, [0.5] * 30, n_boot=500)
        self.assertTrue(diff["beats_baseline_ci"])


class TestNTierAndCascade(unittest.IsolatedAsyncioTestCase):
    async def test_n_tier_utility_routing_and_latency_budget_limits(self):
        from gateway.providers import Completion

        seen_tiers: list[str] = []

        class TieredProvider:
            def __init__(self, name: str) -> None:
                self.name = name

            async def complete(self, messages, params=None) -> Completion:
                seen_tiers.append(self.name)
                return Completion(
                    text=f"from {self.name}",
                    input_tokens=100,
                    output_tokens=50,
                    latency_ms=10.0,
                    model=self.name,
                )

        class ConstantRouter:
            def __init__(self) -> None:
                self.value = 0.0

            def p_hard(self, text: str) -> float:
                return self.value

            def route(self, text: str) -> tuple[str, float]:
                return ("large" if self.value >= 0.5 else "tiny"), self.value

        cfg = {
            "mode": "simulated",
            "models": {
                "tiny": {
                    "usd_per_m_input": 0.10,
                    "usd_per_m_output": 0.30,
                    "base_latency_ms": 80,
                    "ms_per_output_token": 2,
                    "p_correct": {"easy": 0.95, "hard": 0.20},
                },
                "medium": {
                    "usd_per_m_input": 4.00,
                    "usd_per_m_output": 12.00,
                    "base_latency_ms": 250,
                    "ms_per_output_token": 6,
                    "p_correct": {"easy": 0.95, "hard": 0.78},
                },
                "large": {
                    "usd_per_m_input": 12.00,
                    "usd_per_m_output": 36.00,
                    "base_latency_ms": 700,
                    "ms_per_output_token": 20,
                    "p_correct": {"easy": 0.96, "hard": 0.96},
                },
            },
            "prompt_overhead_tokens": 100,
            "output_tokens": {"easy": 50, "hard": 200},
            "cache": {"threshold": 0.80, "lookup_ms": 4, "top_k": 5},
            "router": {"threshold": 0.5, "lambda_cost": 30.0},
        }
        providers = {t: TieredProvider(t) for t in ("tiny", "medium", "large")}
        r_stub = ConstantRouter()
        gw = Gateway(
            providers=providers,
            config=cfg,
            router=r_stub,
            use_cache=False,
            policy="router",
        )

        # Easy -> tiny, medium difficulty -> medium, hard -> large
        r_stub.value = 0.05
        res_easy = await gw.ask("easy query")
        self.assertEqual(res_easy["model"], "tiny")

        r_stub.value = 0.55
        res_mid = await gw.ask("moderate reasoning query")
        self.assertEqual(res_mid["model"], "medium")

        r_stub.value = 0.98
        res_hard = await gw.ask("very hard query")
        self.assertEqual(res_hard["model"], "large")

        # Latency limit blocks slow 'large' tier (700 + 20*200 = 4700 ms > 1500 ms)
        cfg_lat = json.loads(json.dumps(cfg))
        cfg_lat["router"]["max_latency_ms"] = 1500.0
        gw_lat = Gateway(providers=providers, config=cfg_lat, router=r_stub, use_cache=False, policy="router")
        r_stub.value = 0.98
        res_lat = await gw_lat.ask("hard under latency cap")
        self.assertEqual(res_lat["model"], "medium")

        # Cumulative budget_usd forces cheapest tier once budget is exhausted
        cfg_bud = json.loads(json.dumps(cfg))
        cfg_bud["router"]["budget_usd"] = 0.0001
        gw_bud = Gateway(providers=providers, config=cfg_bud, router=r_stub, use_cache=False, policy="router")
        r_stub.value = 0.98
        res_bud = await gw_bud.ask("hard with tiny budget")
        self.assertEqual(res_bud["model"], "tiny")

    async def test_n_tier_escalation_and_server_stats_support_arbitrary_tiers(self):
        import server
        from gateway.providers import Completion

        calls: list[str] = []

        class FailingTinyProvider:
            async def complete(self, messages, params=None) -> Completion:
                calls.append("tiny")
                raise RuntimeError("tiny failed")

        class OkMediumProvider:
            async def complete(self, messages, params=None) -> Completion:
                calls.append("medium")
                return Completion(
                    text="recovered by medium", input_tokens=20, output_tokens=10, latency_ms=12.0, model="m"
                )

        cfg = {
            "mode": "simulated",
            "models": {
                "tiny": {
                    "usd_per_m_input": 0.1,
                    "usd_per_m_output": 0.2,
                    "base_latency_ms": 50,
                    "ms_per_output_token": 1,
                    "p_correct": {"easy": 0.9, "hard": 0.3},
                },
                "medium": {
                    "usd_per_m_input": 1.0,
                    "usd_per_m_output": 2.0,
                    "base_latency_ms": 150,
                    "ms_per_output_token": 3,
                    "p_correct": {"easy": 0.95, "hard": 0.8},
                },
                "large": {
                    "usd_per_m_input": 5.0,
                    "usd_per_m_output": 10.0,
                    "base_latency_ms": 400,
                    "ms_per_output_token": 8,
                    "p_correct": {"easy": 0.98, "hard": 0.95},
                },
            },
            "prompt_overhead_tokens": 100,
            "output_tokens": {"easy": 50, "hard": 100},
            "cache": {"threshold": 0.80, "lookup_ms": 4, "top_k": 5},
            "router": {"threshold": 0.5, "lambda_cost": 500.0},
            "fault_tolerance": {"max_retries": 0},
        }
        gw = Gateway(
            providers={"tiny": FailingTinyProvider(), "medium": OkMediumProvider(), "large": OkMediumProvider()},
            config=cfg,
            use_cache=False,
            policy="tiny",
        )
        # Note: policy="tiny" is explicit, whereas policy="router" escalates tiny -> next tier ("medium")
        gw.policy = "router"

        class TinyFirstRouter:
            def p_hard(self, text: str) -> float:
                return 0.05

            def route(self, text: str) -> tuple[str, float]:
                return "tiny", 0.05

        gw.router = TinyFirstRouter()
        rec = await gw.ask("test escalation")
        self.assertEqual(calls, ["tiny", "medium"])
        self.assertEqual(rec["model"], "medium")
        st = server.stats(gw)
        self.assertEqual(st["split"]["tiny"], 0)
        self.assertEqual(st["split"]["medium"], 1)
        self.assertEqual(st["split"]["large"], 0)

    async def test_cascade_off_by_default_and_borderline_verifier_counts_cost_and_latency(self):
        from experimental.verifier import ProviderVerifier
        from gateway.providers import Completion

        calls: list[str] = []

        class MockCascadeProvider:
            def __init__(self, tier: str) -> None:
                self.tier = tier
                self.uncertain = True

            async def complete(self, messages, params=None) -> Completion:
                prompt = str(messages[-1]["content"])
                if prompt.startswith("Verify whether"):
                    calls.append("verifier")
                    verdict = "UNCERTAIN" if self.uncertain else "PASS"
                    return Completion(text=verdict, input_tokens=40, output_tokens=2, latency_ms=25.0, model="v")
                calls.append(self.tier)
                return Completion(
                    text=f"answer from {self.tier}",
                    input_tokens=60,
                    output_tokens=20,
                    latency_ms=15.0 if self.tier == "small" else 80.0,
                    model=self.tier,
                )

        class StubRouter:
            def __init__(self, val: float) -> None:
                self.val = val

            def p_hard(self, text: str) -> float:
                return self.val

            def route(self, text: str) -> tuple[str, float]:
                return ("large" if self.val >= 0.5 else "small"), self.val

        # Default config.json keeps cascade off by default
        default_cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
        self.assertFalse(default_cfg["router"]["cascade"]["enabled"])

        sm = MockCascadeProvider("small")
        lg = MockCascadeProvider("large")
        cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
        cfg["router"]["cascade"] = {"enabled": True, "band_low": 0.3, "band_high": 0.7, "verifier": "provider"}

        stub = StubRouter(0.45)  # borderline, cheaper tier initial -> verify -> uncertain -> escalate
        verifier = ProviderVerifier(sm, model_cfg=cfg["models"]["small"])
        gw = Gateway(
            providers={"small": sm, "large": lg},
            config=cfg,
            router=stub,
            use_cache=False,
            verifier=verifier,
        )

        # 1. Borderline + verifier UNCERTAIN -> calls small, verifier, then escalates to large
        rec1 = await gw.ask("borderline uncertain")
        self.assertEqual(calls, ["small", "verifier", "large"])
        self.assertEqual(rec1["model"], "large")
        self.assertEqual(len(rec1["attempts"]), 3)
        self.assertEqual(rec1["attempts"][1]["tier"], "verifier")
        self.assertGreater(rec1["cost_usd"], 0.0)
        self.assertGreaterEqual(rec1["latency_ms"], 15.0 + 25.0 + 80.0)

        # 2. Borderline + verifier PASS -> calls small, verifier, does NOT escalate
        calls.clear()
        sm.uncertain = False
        rec2 = await gw.ask("borderline confident")
        self.assertEqual(calls, ["small", "verifier"])
        self.assertEqual(rec2["model"], "small")
        self.assertEqual(len(rec2["attempts"]), 2)
        self.assertGreaterEqual(rec2["latency_ms"], 15.0 + 25.0)

        # 3. Outside borderline band -> single-shot without verifier
        calls.clear()
        stub.val = 0.1
        rec3 = await gw.ask("clearly easy")
        self.assertEqual(calls, ["small"])
        self.assertEqual(len(rec3["attempts"]), 1)

    def test_cascade_band_tuning_on_validation_without_gold_access(self):
        from eval.public_router_eval import tune_and_compare_cascade

        # Construct synthetic val & test records where heuristic verifier flags empty/truncated answers only
        val_rows = []
        test_rows = []
        for idx in range(20):
            sm_ok = idx < 10
            lg_ok = True
            row = {
                "id": f"q{idx}",
                "source": "gsm8k",
                "prompt": "math?",
                "gold": "42",
                "y_hard": int(not sm_ok and lg_ok),
                "small": {
                    "raw_text": "#### 42" if sm_ok else "I'm not sure",
                    "parsed_pred": "42" if sm_ok else None,
                    "correct": sm_ok,
                    "input_tokens": 50,
                    "output_tokens": 10 if sm_ok else 256,
                    "latency_ms": 20.0,
                },
                "large": {
                    "raw_text": "#### 42",
                    "parsed_pred": "42",
                    "correct": True,
                    "input_tokens": 50,
                    "output_tokens": 20,
                    "latency_ms": 80.0,
                },
            }
            (val_rows if idx % 2 == 0 else test_rows).append(row)

        val_probs = {r["id"]: 0.15 if r["small"]["correct"] else 0.55 for r in val_rows}
        test_probs = {r["id"]: 0.15 if r["small"]["correct"] else 0.55 for r in test_rows}
        res = tune_and_compare_cascade(
            val_rows,
            test_rows,
            val_probs,
            test_probs,
            small_cfg={"usd_per_m_input": 0.5, "usd_per_m_output": 1.5},
            large_cfg={"usd_per_m_input": 5.0, "usd_per_m_output": 15.0},
        )
        self.assertIn("single_shot", res)
        self.assertIn("cascade", res)
        self.assertIn("p50_ms", res["cascade"])
        self.assertIn("p95_ms", res["cascade"])
        self.assertIn("tuned_band", res)


class TestObservabilityAndSecurity(unittest.IsolatedAsyncioTestCase):
    async def test_off_path_sqlite_and_postgres_request_log_store(self):
        import sqlite3
        import threading

        from gateway.log_store import AsyncLogStore
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        class OkProvider:
            async def complete(self, messages, params=None) -> Completion:
                return Completion(
                    text="logged answer", input_tokens=20, output_tokens=10, latency_ms=5.0, model="small"
                )

        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "logs.db"
            store = AsyncLogStore(db_url=f"sqlite:///{db_path}")
            emb = TFIDFEmbedder().fit(["What is Pro?"])
            gw = Gateway(
                providers={"small": OkProvider(), "large": OkProvider()},
                embedder=emb,
                policy="small",
                log_store=store,
            )
            try:
                rec = await gw.ask("Email test.user@example.com about Pro?", tenant_id="acme")
                self.assertEqual(rec["answer"], "logged answer")
                store.flush(timeout=2.0)

                conn = sqlite3.connect(db_path)
                try:
                    rows = conn.execute(
                        "SELECT tenant_id, response_id, question, answer, model, cost_usd FROM request_logs"
                    ).fetchall()
                finally:
                    conn.close()
                self.assertEqual(len(rows), 1)
                self.assertEqual(rows[0][0], "acme")
                self.assertEqual(rows[0][1], rec["response_id"])
                self.assertIn("[REDACTED_EMAIL]", rows[0][2])
                self.assertNotIn("test.user@example.com", rows[0][2])
            finally:
                gw.close()

        # Verify Postgres SQL dialect & non-blocking request path with fake driver connection
        executed: list[tuple[str, Any]] = []
        gate = threading.Event()

        class FakeCursor:
            def execute(self, sql: str, params: Any = None) -> None:
                if sql.strip().upper().startswith("INSERT"):
                    gate.wait(timeout=1.0)
                executed.append((sql, params))

            def fetchall(self):
                return []

            def close(self) -> None:
                pass

        class FakePgConn:
            def cursor(self):
                return FakeCursor()

            def commit(self) -> None:
                pass

            def close(self) -> None:
                pass

        pg_store = AsyncLogStore(db_url="postgresql://user:pass@localhost:5432/gw", connect_fn=lambda _: FakePgConn())
        try:
            t0 = time.perf_counter()
            pg_store.enqueue({"ts": time.time(), "tenant_id": "t1", "question": "q", "answer": "a", "model": "small"})
            enqueue_ms = (time.perf_counter() - t0) * 1000.0
            # Request-path enqueue returns immediately even while DB writer is blocked on `gate`
            self.assertLess(enqueue_ms, 50.0)
            gate.set()
            pg_store.flush(timeout=2.0)
            insert_sqls = [sql for sql, _ in executed if "INSERT INTO request_logs" in sql]
            self.assertEqual(len(insert_sqls), 1)
            self.assertIn("%s", insert_sqls[0])
        finally:
            pg_store.close()

    async def test_metrics_endpoint_and_otel_spans_cache_guard_router_provider(self):
        from fastapi.testclient import TestClient

        import server
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        calls = 0

        class TierProvider:
            def __init__(self, fail_once: bool = False) -> None:
                self.fail_once = fail_once

            async def complete(self, messages, params=None) -> Completion:
                nonlocal calls
                calls += 1
                if self.fail_once:
                    self.fail_once = False
                    raise RuntimeError("small provider transient boom")
                return Completion(text="reply", input_tokens=100, output_tokens=50, latency_ms=22.0, model="m")

        class StubRouter:
            def p_hard(self, text: str) -> float:
                return 0.1

            def route(self, text: str) -> tuple[str, float]:
                return "small", 0.1

        emb = TFIDFEmbedder().fit(["How much does Pro cost?", "How much does Team cost?"])
        cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
        cfg["fault_tolerance"]["max_retries"] = 0
        cfg["cache"]["threshold"] = 0.5
        gw = Gateway(
            providers={"small": TierProvider(fail_once=True), "large": TierProvider()},
            embedder=emb,
            config=cfg,
            router=StubRouter(),
            policy="router",
        )

        with server.STATE_LOCK:
            old_ev, old_gw, old_ks = server.STATE.get("ev"), server.STATE["gw"], server.STATE.get("key_store")
            server.STATE["ev"] = None
            server.STATE["gw"] = gw
            server.STATE["key_store"] = None
        try:
            with TestClient(server.app) as client:
                # 1. Miss with small error -> fallback/escalation to large
                r1 = client.post("/api/ask", json={"question": "How much does Pro cost?"})
                self.assertEqual(r1.status_code, 200)
                # 2. Exact repeat -> cache hit (cache -> guard)
                r2 = client.post("/api/ask", json={"question": "How much does Pro cost?"})
                self.assertEqual(r2.status_code, 200)
                self.assertTrue(r2.json()["cache_hit"])
                # 3. Near-miss Team -> guard block -> router -> provider
                r3 = client.post("/api/ask", json={"question": "How much does Team cost?"})
                self.assertEqual(r3.status_code, 200)
                self.assertEqual(r3.json()["cache_reason"], "blocked by slot guard")

                metrics_resp = client.get("/metrics")
                self.assertEqual(metrics_resp.status_code, 200)
                body = metrics_resp.text
                for metric in (
                    "cache_hits_total",
                    "guard_blocks_total",
                    "router_decisions_total",
                    "upstream_latency_bucket",
                    "upstream_latency_count",
                    "errors_total",
                    "fallbacks_total",
                    "cost_usd_total",
                    "estimated_cost_saved_usd_total",
                ):
                    self.assertIn(metric, body)
                # No prompts or sensitive IDs in /metrics labels
                self.assertNotIn("How much does Pro cost", body)
                self.assertNotIn("How much does Team cost", body)

                # Verify OTel spans preserve parent-child ordering: cache -> guard -> router -> provider
                spans = gw.tracer.spans
                names = [sp.name for sp in spans]
                self.assertIn("gateway.request", names)
                self.assertIn("cache", names)
                self.assertIn("guard", names)
                self.assertIn("router", names)
                self.assertIn("provider", names)
                # On request 3 (guard block -> miss), check parent trace links cache, guard, router, provider
                req_traces = [sp.trace_id for sp in spans if sp.name == "gateway.request"]
                last_trace = req_traces[-1]
                trace_spans = [sp for sp in spans if sp.trace_id == last_trace]
                trace_names = [sp.name for sp in trace_spans]
                for needed in ("gateway.request", "cache", "guard", "router", "provider"):
                    self.assertIn(needed, trace_names)
                self.assertLess(trace_names.index("cache"), trace_names.index("guard"))
                self.assertLess(trace_names.index("guard"), trace_names.index("router"))
                self.assertLess(trace_names.index("router"), trace_names.index("provider"))
        finally:
            gw.close()
            with server.STATE_LOCK:
                server.STATE["ev"] = old_ev
                server.STATE["gw"] = old_gw
                server.STATE["key_store"] = old_ks

    async def test_api_key_hashing_auth_failures_tenant_spoofing_and_request_limits(self):
        from fastapi.testclient import TestClient

        import server
        from gateway.auth import ApiKeyStore
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        class EchoProvider:
            def __init__(self) -> None:
                self.calls = 0

            async def complete(self, messages, params=None) -> Completion:
                self.calls += 1
                return Completion(
                    text=f"secret-for-caller-{self.calls}",
                    input_tokens=100,
                    output_tokens=50,
                    latency_ms=5.0,
                    model="small",
                )

        p = EchoProvider()
        emb = TFIDFEmbedder().fit(["What is our secret billing tier?"])
        gw = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small")

        with tempfile.TemporaryDirectory() as tmp:
            ks = ApiKeyStore(db_url=f"sqlite:///{Path(tmp) / 'auth.db'}")
            raw_alice = "gw-live-alice-secret-key-001"
            raw_bob = "gw-live-bob-secret-key-002"
            ks.create_key(raw_alice, tenant_id="alice", rate_limit_rpm=60, monthly_spend_cap_usd=1.0)
            ks.create_key(raw_bob, tenant_id="bob", rate_limit_rpm=60, monthly_spend_cap_usd=1.0)

            # Raw API key must NEVER be persisted in plaintext
            stored = ks.dump_raw_records()
            for row in stored:
                self.assertNotIn(raw_alice, str(row))
                self.assertNotIn(raw_bob, str(row))

            with server.STATE_LOCK:
                old_ev, old_gw, old_ks = server.STATE.get("ev"), server.STATE["gw"], server.STATE.get("key_store")
                server.STATE["ev"] = None
                server.STATE["gw"] = gw
                server.STATE["key_store"] = ks
            old_admin = os.environ.get("GATEWAY_ADMIN_TOKEN")
            os.environ["GATEWAY_ADMIN_TOKEN"] = "adm-secret-token"
            old_max_bytes = os.environ.get("GATEWAY_MAX_REQUEST_BYTES")
            os.environ["GATEWAY_MAX_REQUEST_BYTES"] = "512"
            try:
                with TestClient(server.app) as client:
                    # Auth failures: missing key -> 401, bogus key -> 403
                    self.assertEqual(
                        client.post("/api/ask", json={"question": "What is our secret billing tier?"}).status_code, 401
                    )
                    self.assertEqual(
                        client.post(
                            "/v1/chat/completions",
                            json={"model": "small", "messages": [{"role": "user", "content": "Hi"}]},
                        ).status_code,
                        401,
                    )
                    self.assertEqual(
                        client.post(
                            "/api/ask",
                            headers={"Authorization": "Bearer wrong-key-999"},
                            json={"question": "What is our secret billing tier?"},
                        ).status_code,
                        403,
                    )

                    # Admin routes (reset, replay, purge) require GATEWAY_ADMIN_TOKEN, not user API key
                    self.assertEqual(client.post("/api/reset", json={"guard": True}).status_code, 401)
                    self.assertEqual(client.post("/api/replay", json={"n": 1}).status_code, 401)
                    self.assertEqual(
                        client.post(
                            "/api/reset",
                            headers={"Authorization": f"Bearer {raw_alice}"},
                            json={"guard": True},
                        ).status_code,
                        403,
                    )
                    self.assertEqual(
                        client.post(
                            "/api/replay",
                            headers={"X-Admin-Token": "adm-secret-token"},
                            json={"n": 1},
                        ).status_code,
                        200,
                    )

                    # Request size limit -> 413 Payload Too Large
                    huge = "x" * 1024
                    r_big = client.post(
                        "/api/ask",
                        headers={"Authorization": f"Bearer {raw_alice}"},
                        json={"question": huge},
                    )
                    self.assertEqual(r_big.status_code, 413)

                    # Tenant spoofing test: Alice populates cache
                    r_alice = client.post(
                        "/api/ask",
                        headers={"Authorization": f"Bearer {raw_alice}"},
                        json={"question": "What is our secret billing tier?"},
                    )
                    self.assertEqual(r_alice.status_code, 200)
                    alice_resp_id = r_alice.json()["response_id"]
                    self.assertEqual(gw.get_response_meta(alice_resp_id)["tenant_id"], "alice")

                    # Bob attempts to spoof Alice via BOTH JSON body tenant_id AND X-Tenant-ID header
                    r_bob_spoof = client.post(
                        "/api/ask",
                        headers={"Authorization": f"Bearer {raw_bob}", "X-Tenant-ID": "alice"},
                        json={"question": "What is our secret billing tier?", "tenant_id": "alice"},
                    )
                    self.assertEqual(r_bob_spoof.status_code, 200)
                    bob_body = r_bob_spoof.json()
                    self.assertFalse(bob_body["cache_hit"])
                    self.assertNotEqual(bob_body["answer"], r_alice.json()["answer"])
                    self.assertEqual(gw.get_response_meta(bob_body["response_id"])["tenant_id"], "bob")

                    # Bob tries to quarantine Alice's response using X-Tenant-ID: alice + Bob's API key -> 403
                    r_fb_spoof = client.post(
                        "/api/feedback",
                        headers={"Authorization": f"Bearer {raw_bob}", "X-Tenant-ID": "alice"},
                        json={"response_id": alice_resp_id, "thumbs_down": True},
                    )
                    self.assertEqual(r_fb_spoof.status_code, 403)
            finally:
                ks.close()
                gw.close()
                if old_admin is None:
                    os.environ.pop("GATEWAY_ADMIN_TOKEN", None)
                else:
                    os.environ["GATEWAY_ADMIN_TOKEN"] = old_admin
                if old_max_bytes is None:
                    os.environ.pop("GATEWAY_MAX_REQUEST_BYTES", None)
                else:
                    os.environ["GATEWAY_MAX_REQUEST_BYTES"] = old_max_bytes
                with server.STATE_LOCK:
                    server.STATE["ev"] = old_ev
                    server.STATE["gw"] = old_gw
                    server.STATE["key_store"] = old_ks

    async def test_per_key_rate_limit_and_concurrent_spend_cap_race(self):
        import httpx2

        import server
        from gateway.auth import ApiKeyStore
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        now = [100.0]

        class SlowCostProvider:
            def __init__(self) -> None:
                self.calls = 0

            async def complete(self, messages, params=None) -> Completion:
                self.calls += 1
                await asyncio.sleep(0.03)
                # Large tier cost: 1000 in ($0.005) + 200 out ($0.003) = $0.008 per call
                return Completion(
                    text=f"paid answer {self.calls}",
                    input_tokens=1000,
                    output_tokens=200,
                    latency_ms=30.0,
                    model="large",
                )

        p = SlowCostProvider()
        emb = TFIDFEmbedder().fit(["Question A", "Question B", "Question C"])
        gw = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="large", use_cache=False)

        with tempfile.TemporaryDirectory() as tmp:
            # 1. Per-key rate limit check (limit = 2 req/min)
            ks = ApiKeyStore(db_url=f"sqlite:///{Path(tmp) / 'limits.db'}", clock=lambda: now[0])
            raw_rl = "gw-rate-limited-key"
            ks.create_key(raw_rl, tenant_id="rl-tenant", rate_limit_rpm=2, monthly_spend_cap_usd=10.0)

            # 2. Spend cap race key: cap = $0.020 -> enough for at most 2 calls @ $0.008 (reserve ~$0.008 each)
            raw_cap = "gw-spend-capped-key"
            ks.create_key(raw_cap, tenant_id="cap-tenant", rate_limit_rpm=100, monthly_spend_cap_usd=0.020)

            with server.STATE_LOCK:
                old_ev, old_gw, old_ks = server.STATE.get("ev"), server.STATE["gw"], server.STATE.get("key_store")
                server.STATE["ev"] = None
                server.STATE["gw"] = gw
                server.STATE["key_store"] = ks
            try:
                async with httpx2.AsyncClient(
                    transport=httpx2.ASGITransport(app=server.app),
                    base_url="http://localhost:8000",
                ) as aclient:
                    # Rate limit: 2 succeed, 3rd returns 429 with Retry-After, then advancing 61s resets window
                    r1 = await aclient.post(
                        "/api/ask", headers={"Authorization": f"Bearer {raw_rl}"}, json={"question": "Q1"}
                    )
                    r2 = await aclient.post(
                        "/api/ask", headers={"Authorization": f"Bearer {raw_rl}"}, json={"question": "Q2"}
                    )
                    r3 = await aclient.post(
                        "/api/ask", headers={"Authorization": f"Bearer {raw_rl}"}, json={"question": "Q3"}
                    )
                    self.assertEqual((r1.status_code, r2.status_code, r3.status_code), (200, 200, 429))
                    self.assertIn("retry-after", {k.lower() for k in r3.headers})

                    now[0] += 61.0
                    r4 = await aclient.post(
                        "/api/ask", headers={"Authorization": f"Bearer {raw_rl}"}, json={"question": "Q4"}
                    )
                    self.assertEqual(r4.status_code, 200)

                    # Concurrent spend cap race: 12 parallel requests against $0.020 cap
                    resps = await asyncio.gather(
                        *[
                            aclient.post(
                                "/api/ask",
                                headers={"Authorization": f"Bearer {raw_cap}"},
                                json={"question": f"Unique race query {i}"},
                            )
                            for i in range(12)
                        ]
                    )
                    ok_count = sum(1 for r in resps if r.status_code == 200)
                    cap_rejected = sum(1 for r in resps if r.status_code == 402)
                    spent = ks.get_monthly_spend(raw_cap)
                    self.assertGreaterEqual(ok_count, 1)
                    self.assertLessEqual(spent, 0.020 + 1e-9)
                    self.assertEqual(ok_count + cap_rejected, 12)
                    self.assertGreater(cap_rejected, 0)
            finally:
                ks.close()
                gw.close()
                with server.STATE_LOCK:
                    server.STATE["ev"] = old_ev
                    server.STATE["gw"] = old_gw
                    server.STATE["key_store"] = old_ks


class TestFrontendStaticServing(unittest.TestCase):
    def test_spa_fallback_and_cache_headers(self):
        import tempfile

        from fastapi.testclient import TestClient

        import server

        with tempfile.TemporaryDirectory() as tmpdir:
            dist = Path(tmpdir)
            (dist / "assets").mkdir()
            (dist / "index.html").write_text("<!doctype html><html><body>SPA Root</body></html>")
            (dist / "welcome.html").write_text("<!doctype html><html><body>Welcome Landing</body></html>")
            (dist / "assets" / "index-ABC12345.js").write_text("console.log('ok');\n" * 60)

            old_dist = server.FRONTEND_DIST
            server.FRONTEND_DIST = dist
            try:
                with TestClient(server.app) as client:
                    welcome_resp = client.get("/welcome")
                    self.assertEqual(welcome_resp.status_code, 200)
                    self.assertIn("Welcome Landing", welcome_resp.text)
                    self.assertIn("no-cache", welcome_resp.headers.get("cache-control", "").lower())

                    for route in ("/", "/index.html", "/ask", "/log", "/settings", "/design"):
                        resp = client.get(route)
                        self.assertEqual(resp.status_code, 200, route)
                        self.assertIn("SPA Root", resp.text)
                        self.assertIn("no-cache", resp.headers.get("cache-control", "").lower())

                    asset = client.get(
                        "/assets/index-ABC12345.js",
                        headers={"Accept-Encoding": "gzip"},
                    )
                    self.assertEqual(asset.status_code, 200)
                    self.assertEqual(asset.headers.get("content-encoding"), "gzip")
                    self.assertEqual(
                        asset.headers.get("cache-control"),
                        "public, max-age=31536000, immutable",
                    )

                    missing_asset = client.get("/assets/does-not-exist.js")
                    self.assertEqual(missing_asset.status_code, 404)

                    missing_api = client.get("/api/nonexistent")
                    self.assertEqual(missing_api.status_code, 404)

                    health = client.get("/healthz")
                    self.assertEqual(health.status_code, 200)
                    self.assertEqual(health.json(), {"status": "ok"})

                    cfg = client.get("/api/config")
                    self.assertEqual(cfg.status_code, 200)
                    cfg_json = cfg.json()
                    self.assertIn("tiers", cfg_json)
                    self.assertGreaterEqual(len(cfg_json["tiers"]), 2)
                    self.assertEqual([t["key"] for t in cfg_json["tiers"]], ["small", "large"])
                    self.assertNotIn("api_key_env", str(cfg_json))
            finally:
                server.FRONTEND_DIST = old_dist


class TestLiveQualityAndFeedbackPersistence(unittest.IsolatedAsyncioTestCase):
    async def test_shadow_eval_nonblocking_pii_skip_and_spend_cap(self):
        import server
        from gateway.log_store import AsyncLogStore
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        class ShadowProv:
            def __init__(self, tier: str) -> None:
                self.tier = tier
                self.calls = 0

            async def complete(self, messages, params=None) -> Completion:
                self.calls += 1
                if self.tier == "large":
                    await asyncio.sleep(0.08)
                return Completion(
                    text=f"reply from {self.tier}: Pro is $15/mo",
                    input_tokens=100,
                    output_tokens=20,
                    latency_ms=80.0 if self.tier == "large" else 4.0,
                    model=self.tier,
                )

        with tempfile.TemporaryDirectory() as tmp:
            db_url = f"sqlite:///{Path(tmp) / 'shadow.db'}"
            ls = AsyncLogStore(db_url=db_url)
            cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
            cfg["mode"] = "live"
            # Cap ($0.010) allows 1 large shadow call (~$0.0067 est) and blocks a 2nd
            cfg["shadow_eval"] = {
                "enabled": True,
                "sample_rate": 1.0,
                "daily_spend_cap_usd": 0.010,
                "judge_tier": None,
            }
            sm = ShadowProv("small")
            lg = ShadowProv("large")
            emb = TFIDFEmbedder().fit(["What is the price of Pro?", "Other query", "Third query"])
            gw = Gateway(
                providers={"small": sm, "large": lg},
                embedder=emb,
                config=cfg,
                policy="small",
                log_store=ls,
            )
            try:
                t0 = time.perf_counter()
                r1 = await gw.ask("What is the price of Pro?")
                dt_ms = (time.perf_counter() - t0) * 1000.0
                # User response must NOT wait for 80 ms background shadow evaluation
                self.assertLess(dt_ms, 55.0)
                self.assertIsNone(r1["correct"])

                # PII request must NEVER trigger shadow eval
                await gw.ask("Email alice@example.com for Pro?")
                # Second clean request exceeds $0.0012 daily spend cap
                await gw.ask("Third query")
                await gw.drain_shadow_tasks(timeout=2.0)
                gw.flush_logs(timeout=2.0)

                self.assertEqual(lg.calls, 1)
                summary = gw.get_shadow_summary()
                self.assertEqual(summary["sample_size"], 1)
                self.assertTrue(summary["estimated"])
                self.assertEqual(len(summary["ci95"]), 2)
                st = server.stats(gw)
                self.assertIsNone(st["accuracy"])
                self.assertEqual(st["accuracy_estimate"]["sample_size"], 1)
            finally:
                gw.close()

    async def test_durable_feedback_quarantine_across_restart_and_export_script(self):
        from fastapi.testclient import TestClient

        import server
        from eval.export_live_labels import export_live_labels
        from gateway.log_store import AsyncLogStore
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        class LiveMock:
            def __init__(self, tier: str) -> None:
                self.tier = tier
                self.calls = 0

            async def complete(self, messages, params=None) -> Completion:
                self.calls += 1
                return Completion(
                    text=f"Pro answer #{self.calls}",
                    input_tokens=40,
                    output_tokens=15,
                    latency_ms=4.0,
                    model=self.tier,
                )

        with tempfile.TemporaryDirectory() as tmp:
            db_url = f"sqlite:///{Path(tmp) / 'fb.db'}"
            ls1 = AsyncLogStore(db_url=db_url)
            cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
            cfg["mode"] = "live"
            cfg["shadow_eval"] = {"enabled": True, "sample_rate": 1.0, "daily_spend_cap_usd": 1.0}
            cfg["cache"]["threshold"] = 0.5
            emb = TFIDFEmbedder().fit(["How much does Pro cost per month?"])
            p = LiveMock("small")
            lg = LiveMock("large")
            gw1 = Gateway(providers={"small": p, "large": lg}, embedder=emb, config=cfg, policy="small", log_store=ls1)
            with server.STATE_LOCK:
                old_ev, old_gw, old_ks = server.STATE.get("ev"), server.STATE["gw"], server.STATE.get("key_store")
                server.STATE["ev"] = None
                server.STATE["gw"] = gw1
                server.STATE["key_store"] = None
            try:
                with TestClient(server.app) as client:
                    miss = client.post("/api/ask", json={"question": "How much does Pro cost per month?"}).json()
                    hit = client.post("/api/ask", json={"question": "How much does Pro cost per month?"}).json()
                    self.assertTrue(hit["cache_hit"])
                    entry_id = hit["cache_entry_id"]
                    resp_id = hit["response_id"]
                    self.assertIsNotNone(entry_id)

                    fb = client.post(
                        "/api/feedback",
                        headers={"X-Tenant-ID": "default"},
                        json={"response_id": resp_id, "thumbs_down": True},
                    )
                    self.assertEqual(fb.status_code, 200)
                    self.assertTrue(fb.json()["quarantined"])
                    self.assertIsNotNone(miss)
            finally:
                gw1.close()
                with server.STATE_LOCK:
                    server.STATE["ev"] = old_ev
                    server.STATE["gw"] = old_gw
                    server.STATE["key_store"] = old_ks

            # Fresh Gateway after restart must load persisted quarantine from durable DB
            ls2 = AsyncLogStore(db_url=db_url)
            gw2 = Gateway(providers={"small": p, "large": lg}, embedder=emb, config=cfg, policy="small", log_store=ls2)
            try:
                self.assertTrue(gw2.quarantine_store.is_quarantined(str(entry_id)))
                self.assertTrue(gw2.cache.quarantine_store.is_quarantined(str(entry_id)))
            finally:
                gw2.close()

            out_dir = Path(tmp) / "live_export"
            manifest = export_live_labels(db_url=db_url, out_dir=out_dir)
            self.assertFalse(manifest["auto_retrained"])
            self.assertGreaterEqual(manifest["feedback_rows"], 1)
            self.assertGreaterEqual(manifest["cache_feedback_examples"], 1)
            self.assertTrue((out_dir / "cache_feedback.jsonl").exists())
            self.assertTrue((out_dir / "router_labels.jsonl").exists())


class TestScaleCpuPoolStoresAndLogPagination(unittest.IsolatedAsyncioTestCase):
    async def test_bounded_cpu_pool_overload_returns_503_and_batches_embeddings(self):
        import numpy as np
        from fastapi.testclient import TestClient

        import server
        from gateway.providers import Completion

        class BatchCountingEmbedder:
            def __init__(self, delay_s: float = 0.0) -> None:
                self.delay_s = delay_s
                self.single_calls = 0
                self.batch_sizes: list[int] = []

            def embed(self, text: str) -> np.ndarray:
                self.single_calls += 1
                if self.delay_s:
                    time.sleep(self.delay_s)
                return np.array([1.0, 0.0], dtype=float)

            def embed_batch(self, texts):
                lst = list(texts)
                self.batch_sizes.append(len(lst))
                if self.delay_s:
                    time.sleep(self.delay_s)
                return [np.array([1.0, 0.0], dtype=float) for _ in lst]

        class FastProv:
            async def complete(self, messages, params=None) -> Completion:
                return Completion(text="ok", input_tokens=5, output_tokens=2, latency_ms=1.0, model="small")

        # 1. Batching across 8 concurrent requests
        b_emb = BatchCountingEmbedder(delay_s=0.01)
        gw_batch = Gateway(
            providers={"small": FastProv(), "large": FastProv()},
            embedder=b_emb,
            policy="small",
            use_cache=False,
            persist_logs=False,
            cpu_workers=2,
            cpu_queue_limit=64,
            embed_batch_max=32,
        )
        try:
            await asyncio.gather(*(gw_batch.ask(f"Concurrent query {i}") for i in range(8)))
            self.assertTrue(b_emb.batch_sizes, "Expected concurrent requests to invoke embed_batch")
            self.assertGreater(max(b_emb.batch_sizes), 1)
        finally:
            gw_batch.close()

        # 2. Saturated CPU queue returns HTTP 503 cleanly
        slow_emb = BatchCountingEmbedder(delay_s=0.08)
        gw_over = Gateway(
            providers={"small": FastProv(), "large": FastProv()},
            embedder=slow_emb,
            policy="small",
            use_cache=False,
            persist_logs=False,
            cpu_workers=1,
            cpu_queue_limit=2,
        )
        import httpx as httpx2

        with server.STATE_LOCK:
            old_ev, old_gw, old_ks = server.STATE.get("ev"), server.STATE["gw"], server.STATE.get("key_store")
            server.STATE["ev"] = None
            server.STATE["gw"] = gw_over
            server.STATE["key_store"] = None
        try:
            async with httpx2.AsyncClient(
                transport=httpx2.ASGITransport(app=server.app),
                base_url="http://localhost:8000",
            ) as aclient:
                resps = await asyncio.gather(
                    *(aclient.post("/api/ask", json={"question": f"Overload {i}"}) for i in range(8))
                )
            codes = [r.status_code for r in resps]
            self.assertIn(503, codes)
            self.assertTrue(TestClient(server.app).get("/healthz").status_code == 200)
        finally:
            gw_over.close()
            with server.STATE_LOCK:
                server.STATE["ev"] = old_ev
                server.STATE["gw"] = old_gw
                server.STATE["key_store"] = old_ks

    async def test_atomic_redis_budget_rate_limit_and_quarantine_stores(self):
        import threading as _threading

        from gateway.state_store import RedisBudgetStore, RedisQuarantineStore, RedisRateLimitStore

        class FakeAtomicRedis:
            def __init__(self) -> None:
                self._lock = _threading.Lock()
                self._kv: dict[str, str] = {}
                self._sets: dict[str, set[str]] = {}

            def get(self, key: str):
                with self._lock:
                    return self._kv.get(key)

            def incr(self, key: str):
                with self._lock:
                    v = int(self._kv.get(key, "0")) + 1
                    self._kv[key] = str(v)
                    return v

            def expire(self, key: str, ttl: int) -> None:
                return None

            def sadd(self, key: str, *members: str) -> int:
                with self._lock:
                    s = self._sets.setdefault(key, set())
                    before = len(s)
                    s.update(members)
                    return len(s) - before

            def srem(self, key: str, *members: str) -> int:
                with self._lock:
                    s = self._sets.setdefault(key, set())
                    removed = sum(1 for m in members if m in s)
                    for m in members:
                        s.discard(m)
                    return removed

            def sismember(self, key: str, member: str) -> bool:
                with self._lock:
                    return member in self._sets.get(key, set())

            def smembers(self, key: str):
                with self._lock:
                    return set(self._sets.get(key, set()))

            def eval(self, script: str, numkeys: int, *args):
                with self._lock:
                    if "INCRBY" in script and "SETEX" in script:
                        spent_k, resv_k, res_k = str(args[0]), str(args[1]), str(args[2])
                        est_m, cap_m, payload = int(args[3]), int(args[4]), str(args[5])
                        spent = int(self._kv.get(spent_k, "0"))
                        resv = int(self._kv.get(resv_k, "0"))
                        if cap_m >= 0 and (spent + resv + est_m) > cap_m:
                            return 0
                        self._kv[resv_k] = str(resv + est_m)
                        self._kv[res_k] = payload
                        return 1
                    if "DEL" in script:
                        res_k = str(args[0])
                        actual_m = int(args[1])
                        payload = self._kv.pop(res_k, None)
                        if not payload:
                            return 0
                        resv_k, spent_k, est_s = payload.split("|")
                        new_res = max(0, int(self._kv.get(resv_k, "0")) - int(est_s))
                        self._kv[resv_k] = str(new_res)
                        if actual_m > 0:
                            self._kv[spent_k] = str(int(self._kv.get(spent_k, "0")) + actual_m)
                        return 1
                    raise AttributeError("no eval")

        rcli = FakeAtomicRedis()
        rl = RedisRateLimitStore(rcli)
        self.assertEqual(rl.check_rate_limit("k1", 2)[0], True)
        self.assertEqual(rl.check_rate_limit("k1", 2)[0], True)
        self.assertEqual(rl.check_rate_limit("k1", 2)[0], False)

        # Parallel race on $0.025 cap with $0.010 requests allows at most 2
        bstore = RedisBudgetStore(rcli)

        async def _try_one():
            rid, ok = bstore.reserve_spend("k_cap", "2026-12", 0.010, 0.025)
            if ok:
                await asyncio.sleep(0.005)
                bstore.settle_spend(rid, 0.010)
            return ok

        results = await asyncio.gather(*(_try_one() for _ in range(16)))
        self.assertEqual(sum(1 for ok in results if ok), 2)
        self.assertLessEqual(bstore.get_monthly_spend("k_cap", "2026-12"), 0.025 + 1e-9)

        # Quarantine across two workers sharing FakeAtomicRedis
        q_w1 = RedisQuarantineStore(rcli)
        q_w2 = RedisQuarantineStore(rcli)
        self.assertTrue(q_w1.quarantine("entry-999", reason="thumbs_down"))
        self.assertTrue(q_w2.is_quarantined("entry-999"))

    def test_api_log_cursor_pagination_filters_limit_and_export(self):
        from fastapi.testclient import TestClient

        import server
        from gateway.log_store import AsyncLogStore
        from gateway.providers import Completion
        from gateway.text import HashingEmbedder

        class DummyProv:
            async def complete(self, messages, params=None) -> Completion:
                return Completion(text="ok", input_tokens=5, output_tokens=2, latency_ms=1.0, model="small")

        with tempfile.TemporaryDirectory() as tmp:
            ls = AsyncLogStore(db_url=f"sqlite:///{Path(tmp) / 'query_logs.db'}")
            gw = Gateway(
                providers={"small": DummyProv(), "large": DummyProv()},
                embedder=HashingEmbedder(),
                policy="small",
                log_store=ls,
                use_cache=False,
            )
            base_ts = 1_700_000_000.0
            for idx in range(35):
                rec = {
                    "ts": base_ts + idx * 10.0,
                    "tenant_id": "acme" if idx % 2 == 0 else "beta",
                    "response_id": f"resp-{idx}",
                    "cache_entry_id": f"ent-{idx}" if idx % 5 == 0 else None,
                    "question": f"How does billing work step {idx}?",
                    "answer": f"Answer #{idx}",
                    "model": "cache" if idx % 5 == 0 else ("large" if idx % 3 == 0 else "small"),
                    "provider_model": "small",
                    "finish_reason": "stop",
                    "p_hard": 0.4,
                    "cache_hit": idx % 5 == 0,
                    "cache_similarity": 0.9 if idx % 5 == 0 else 0.2,
                    "cache_reason": "hit" if idx % 5 == 0 else ("blocked by slot guard" if idx % 7 == 0 else "miss"),
                    "cached_from": None,
                    "input_tokens": 10,
                    "output_tokens": 5,
                    "cost_usd": 0.0 if idx % 5 == 0 else 0.001,
                    "baseline_cost_usd": 0.005,
                    "latency_ms": 5.0 + idx,
                    "wrong_cache_hit": False,
                    "correct": None,
                    "error": "timeout" if idx == 30 else None,
                    "attempts": [],
                }
                gw.log_store.enqueue(rec)
            gw.flush_logs(timeout=2.0)

            with server.STATE_LOCK:
                old_ev, old_gw, old_ks = server.STATE.get("ev"), server.STATE["gw"], server.STATE.get("key_store")
                server.STATE["ev"] = None
                server.STATE["gw"] = gw
                server.STATE["key_store"] = None
            try:
                with TestClient(server.app) as client:
                    # Default unpaginated shape returns list of last 25 rows
                    r_def = client.get("/api/log")
                    self.assertEqual(r_def.status_code, 200)
                    self.assertIsInstance(r_def.json(), list)
                    self.assertEqual(len(r_def.json()), 25)

                    # Cursor pagination traverses all 35 unique response_ids cleanly
                    seen_ids: list[str] = []
                    cur = None
                    while True:
                        params = {"paginated": "true", "limit": 12}
                        if cur is not None:
                            params["cursor"] = cur
                        pg = client.get("/api/log", params=params).json()
                        seen_ids.extend(item["response_id"] for item in pg["items"])
                        if not pg["has_more"]:
                            break
                        cur = pg["next_cursor"]
                    self.assertEqual(len(seen_ids), 35)
                    self.assertEqual(len(set(seen_ids)), 35)

                    # Server-side filters: blocked, error, tenant, time range, search
                    blocked = client.get("/api/log", params={"cache_status": "blocked", "paginated": "true"}).json()
                    self.assertGreater(blocked["total_matched"], 0)
                    self.assertTrue(all(x["cache_reason"] == "blocked by slot guard" for x in blocked["items"]))

                    errs = client.get("/api/log", params={"error": "true"}).json()
                    self.assertEqual(len(errs), 1)
                    self.assertEqual(errs[0]["response_id"], "resp-30")

                    tenant_srch = client.get(
                        "/api/log",
                        params={"tenant": "acme", "q": "step 34", "since": base_ts + 330.0},
                    ).json()
                    self.assertEqual(len(tenant_srch), 1)
                    self.assertEqual(tenant_srch[0]["response_id"], "resp-34")

                    # CSV & NDJSON export
                    r_csv = client.get("/api/log", params={"format": "csv", "limit": 10})
                    self.assertEqual(r_csv.status_code, 200)
                    self.assertIn("text/csv", r_csv.headers["content-type"])
                    self.assertIn("response_id", r_csv.text.splitlines()[0])

                    r_ndj = client.get("/api/log", params={"format": "ndjson", "limit": 10})
                    self.assertEqual(r_ndj.status_code, 200)
                    self.assertEqual(len(r_ndj.text.strip().splitlines()), 10)
            finally:
                gw.close()
                with server.STATE_LOCK:
                    server.STATE["ev"] = old_ev
                    server.STATE["gw"] = old_gw
                    server.STATE["key_store"] = old_ks


class TestBenchmarksEndpoint(unittest.TestCase):
    def test_benchmarks_endpoint_payload_size_gzip_and_stripping(self):
        from fastapi.testclient import TestClient

        import server
        from gateway.benchmarks import clear_benchmark_cache

        clear_benchmark_cache()
        with TestClient(server.app) as client:
            resp = client.get("/api/benchmarks", headers={"Accept-Encoding": "gzip"})
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.headers.get("content-encoding"), "gzip")
            self.assertLess(len(resp.content), 300_000)

            body = resp.json()
            self.assertIn("generated_at", body)
            self.assertIsInstance(body.get("machine_specs"), dict)
            sources = body.get("sources", {})
            for key in (
                "simulated_eval",
                "embedder_pairs",
                "public_router",
                "http_batching",
                "load_c1",
                "load_c8",
                "load_c64",
                "router_training",
                "scale_benchmarks",
                "cache_ann",
                "onnx_quant",
            ):
                self.assertIn(key, sources)
                self.assertIsNone(sources[key]["error"], f"Unexpected error on {key}: {sources[key]['error']}")
                self.assertIsNotNone(sources[key]["data"])

            self.assertNotIn("wrong_hit_examples", sources["simulated_eval"]["data"])
            versions = sources["router_training"]["data"]["versions"]
            for ver in versions.values():
                self.assertNotIn("misrouted", ver)
                self.assertLessEqual(len(ver.get("history", [])), 25)

    def test_benchmarks_missing_corrupt_and_mtime_invalidation(self):
        from unittest.mock import patch

        from fastapi.testclient import TestClient

        import server
        from gateway.benchmarks import clear_benchmark_cache

        clear_benchmark_cache()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "eval").mkdir()
            (root / "models").mkdir()
            (root / "eval" / "load_c1.json").write_text(
                json.dumps({"machine_specs": {"cpu": "M5"}, "results": {"requests": 100, "throughput_rps": 500.0}}),
                encoding="utf-8",
            )
            (root / "eval" / "results.json").write_text("{broken json", encoding="utf-8")

            with patch.object(server, "ROOT", root):
                with TestClient(server.app) as client:
                    r1 = client.get("/api/benchmarks")
                    self.assertEqual(r1.status_code, 200)
                    d1 = r1.json()
                    self.assertEqual(d1["sources"]["load_c1"]["data"]["results"]["throughput_rps"], 500.0)
                    self.assertIsNone(d1["sources"]["load_c1"]["error"])
                    self.assertIsNone(d1["sources"]["simulated_eval"]["data"])
                    self.assertIn("Invalid JSON", d1["sources"]["simulated_eval"]["error"])
                    self.assertIsNone(d1["sources"]["embedder_pairs"]["data"])
                    self.assertIn("File not found", d1["sources"]["embedder_pairs"]["error"])

                    # Update file + bump mtime to verify invalidation reloads immediately
                    c1_path = root / "eval" / "load_c1.json"
                    st_before = c1_path.stat()
                    c1_path.write_text(
                        json.dumps(
                            {"machine_specs": {"cpu": "M5"}, "results": {"requests": 200, "throughput_rps": 999.0}}
                        ),
                        encoding="utf-8",
                    )
                    os.utime(c1_path, ns=(st_before.st_atime_ns, st_before.st_mtime_ns + 2_000_000))
                    r2 = client.get("/api/benchmarks")
                    self.assertEqual(r2.status_code, 200)
                    self.assertEqual(
                        r2.json()["sources"]["load_c1"]["data"]["results"]["throughput_rps"],
                        999.0,
                    )
        clear_benchmark_cache()


class TestExperimentalRouterIsolation(unittest.IsolatedAsyncioTestCase):
    async def test_default_gateway_runs_without_experimental_package_and_uses_large(self):
        import builtins

        from gateway import Gateway, HashingEmbedder
        from gateway.providers import Completion

        class StubProv:
            def __init__(self, tag: str) -> None:
                self.tag = tag

            async def complete(self, messages, params=None) -> Completion:
                return Completion(text=f"reply:{self.tag}", input_tokens=10, output_tokens=5, latency_ms=2.0)

        real_import = builtins.__import__

        def _block_experimental(name, globals=None, locals=None, fromlist=(), level=0):
            if name == "experimental" or name.startswith("experimental."):
                raise ImportError("experimental blocked in minimal gateway install test")
            return real_import(name, globals, locals, fromlist, level)

        providers = {"small": StubProv("small"), "large": StubProv("large")}
        original_import = builtins.__import__
        builtins.__import__ = _block_experimental
        try:
            gw = Gateway(providers=providers, embedder=HashingEmbedder(), use_cache=False, persist_logs=False)
            self.assertEqual(gw.policy, "large")
            rec = await gw.ask("Explain why two-stage caching prevents near-miss corruption.")
            self.assertEqual(rec["model"], "large")
            self.assertEqual(rec["answer"], "reply:large")
            with self.assertRaises(RuntimeError) as ctx:
                Gateway(
                    providers=providers,
                    embedder=HashingEmbedder(),
                    policy="router",
                    use_cache=False,
                    persist_logs=False,
                )
            self.assertIn("experimental/README.md", str(ctx.exception))
        finally:
            builtins.__import__ = original_import


class TestPrivacyPolicyAndSpies(unittest.IsolatedAsyncioTestCase):
    async def test_extended_pii_categories_bypass_cache_store_and_redact_sqlite_logs(self):
        import sqlite3

        from gateway import HashingEmbedder
        from gateway.cache import InMemoryCacheStore
        from gateway.log_store import AsyncLogStore
        from gateway.privacy import PrivacyPolicy, warm_presidio
        from gateway.providers import Completion

        warm_presidio()

        class SpyCacheStore(InMemoryCacheStore):
            def __init__(self) -> None:
                super().__init__()
                self.searches = 0
                self.puts = 0

            def search(self, *args, **kwargs):
                self.searches += 1
                return super().search(*args, **kwargs)

            def put(self, *args, **kwargs):
                self.puts += 1
                return super().put(*args, **kwargs)

        class EchoProvider:
            def __init__(self) -> None:
                self.seen_messages: list[str] = []

            async def complete(self, messages, params=None) -> Completion:
                self.seen_messages.append(str(messages[-1]["content"]))
                return Completion(
                    text="Acknowledged cleanly.",
                    input_tokens=8,
                    output_tokens=4,
                    latency_ms=2.0,
                    model="small",
                )

        spy_cache = SpyCacheStore()
        prov = EchoProvider()
        policy = PrivacyPolicy(detector_enabled=True, detector_backend="presidio", detector_budget_ms=20.0)

        pii_samples = [
            ("SSN 136-24-1262 needs payout verification", "136-24-1262", "GOV_ID"),
            ("Passport number P70008142 must be checked", "P70008142", "GOV_ID"),
            ("Subscriber born on March 14, 1986 in Toronto", "March 14, 1986", "DATE_OF_BIRTH"),
            ("Deliver to 518 Pinehurst Blvd, Denver, CO 80202", "518 Pinehurst Blvd", "LOCATION"),
            (
                "Rotate unprefixed token qK9$mP7zX4!vN2@rL8#bW6yH3 immediately",
                "qK9$mP7zX4!vN2@rL8#bW6yH3",
                "CUSTOM_SECRET",
            ),
            ("Please ask Elena Rostova for approval today", "Elena Rostova", "PERSON"),
        ]
        clean_samples = [
            "Verify commit 34955a7b92868492545a102186d0f99f7c9e215e passed QA",
            "Release v2.18.0 scheduled on 2026-12-19 passed checks",
        ]

        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "pii_spy.db"
            ls = AsyncLogStore(db_url=f"sqlite:///{db_path}")
            gw = Gateway(
                providers={"small": prov, "large": prov},
                embedder=HashingEmbedder(),
                policy="small",
                cache_store=spy_cache,
                log_store=ls,
                privacy_policy=policy,
            )
            try:
                for prompt, raw_secret, expected_entity in pii_samples:
                    rec = await gw.ask(prompt)
                    self.assertFalse(rec["cache_hit"])
                    self.assertEqual(rec["cache_reason"], "pii detected")
                    self.assertIn(expected_entity, rec["pii_entities"])
                    self.assertNotIn(raw_secret, gw.log[-1]["question"])

                self.assertEqual(spy_cache.searches, 0)
                self.assertEqual(spy_cache.puts, 0)

                # Clean negatives must still use cache normally without false blocks
                for clean_prompt in clean_samples:
                    r1 = await gw.ask(clean_prompt)
                    r2 = await gw.ask(clean_prompt)
                    self.assertFalse(r1["cache_hit"])
                    self.assertTrue(r2["cache_hit"], msg=f"Clean prompt failed to hit cache: {clean_prompt!r}")
                self.assertGreaterEqual(spy_cache.puts, 2)

                gw.flush_logs()
            finally:
                gw.close()

            con = sqlite3.connect(str(db_path))
            try:
                questions = [row[0] for row in con.execute("SELECT question FROM request_logs").fetchall()]
            finally:
                con.close()
            for _, raw_secret, _ in pii_samples:
                for q in questions:
                    self.assertNotIn(raw_secret, q, msg=f"Unredacted PII leaked to SQLite log: {q!r}")

    async def test_mask_and_block_before_provider_and_streaming_422(self):
        from fastapi.testclient import TestClient

        import server
        from gateway import HashingEmbedder
        from gateway.cache import InMemoryCacheStore
        from gateway.privacy import PrivacyPolicy
        from gateway.providers import Completion, StreamEvent

        class SpyProvider:
            def __init__(self) -> None:
                self.calls: list[str] = []

            async def complete(self, messages, params=None) -> Completion:
                self.calls.append(str(messages[-1]["content"]))
                return Completion(text="Masked ack", input_tokens=5, output_tokens=3, latency_ms=2.0, model="small")

            async def stream(self, messages, params=None):
                comp = await self.complete(messages, params=params)
                yield StreamEvent(delta=comp.text)
                yield StreamEvent(completion=comp)

        # 1. mask_before_provider replaces PII before provider receives prompt
        mask_prov = SpyProvider()
        mask_store = InMemoryCacheStore()
        mask_policy = PrivacyPolicy(detector_enabled=False, mask_before_provider=True, block_before_provider=False)
        gw_mask = Gateway(
            providers={"small": mask_prov, "large": mask_prov},
            embedder=HashingEmbedder(),
            policy="small",
            cache_store=mask_store,
            persist_logs=False,
            privacy_policy=mask_policy,
        )
        try:
            rec = await gw_mask.ask("Verify SSN 136-24-1262 and email alice@corp.io")
            self.assertTrue(rec.get("pii_masked"))
            self.assertFalse(rec["cache_hit"])
            self.assertEqual(mask_store.size(), 0)
            self.assertEqual(len(mask_prov.calls), 1)
            self.assertNotIn("136-24-1262", mask_prov.calls[0])
            self.assertNotIn("alice@corp.io", mask_prov.calls[0])
            self.assertIn("[REDACTED_GOV_ID]", mask_prov.calls[0])
            self.assertIn("[REDACTED_EMAIL]", mask_prov.calls[0])
        finally:
            gw_mask.close()

        # 2. block_before_provider returns HTTP 422 on /api/ask and /v1/chat/completions (sync & stream)
        blk_prov = SpyProvider()
        blk_store = InMemoryCacheStore()
        blk_policy = PrivacyPolicy(detector_enabled=False, block_before_provider=True)
        gw_blk = Gateway(
            providers={"small": blk_prov, "large": blk_prov},
            embedder=HashingEmbedder(),
            policy="small",
            cache_store=blk_store,
            persist_logs=False,
            privacy_policy=blk_policy,
        )
        with server.STATE_LOCK:
            old_ev, old_gw = server.STATE.get("ev"), server.STATE["gw"]
            server.STATE["ev"] = None
            server.STATE["gw"] = gw_blk
        try:
            with TestClient(server.app) as client:
                r1 = client.post("/api/ask", json={"question": "Verify SSN 136-24-1262"})
                self.assertEqual(r1.status_code, 422)
                self.assertIn("GOV_ID", r1.json()["entities"])

                r2 = client.post(
                    "/v1/chat/completions",
                    json={"model": "auto", "messages": [{"role": "user", "content": "Email bob@example.com"}]},
                )
                self.assertEqual(r2.status_code, 422)

                r3 = client.post(
                    "/v1/chat/completions",
                    json={
                        "model": "auto",
                        "stream": True,
                        "messages": [{"role": "user", "content": "Card 4111-1111-1111-1111"}],
                    },
                )
                self.assertEqual(r3.status_code, 422)
                self.assertIn("CREDIT_CARD", r3.json()["entities"])

                self.assertEqual(len(blk_prov.calls), 0)
                self.assertEqual(blk_store.size(), 0)
                self.assertEqual(len(gw_blk.log), 3)
                for row in gw_blk.log:
                    self.assertEqual(row["cache_reason"], "pii blocked")
                    self.assertNotIn("136-24-1262", row["question"])
        finally:
            gw_blk.close()
            with server.STATE_LOCK:
                server.STATE["ev"] = old_ev
                server.STATE["gw"] = old_gw

    def test_presidio_unavailable_and_timeout_fallback(self):
        from unittest.mock import patch

        from gateway.privacy import PrivacyPolicy, inspect_pii

        pol = PrivacyPolicy(detector_enabled=True, detector_backend="presidio", detector_budget_ms=5.0)
        with patch("gateway.privacy._get_presidio_analyzer", return_value=None):
            res_unavail = inspect_pii("Contact alice@example.com or SSN 136-24-1262", policy=pol)
            self.assertEqual(res_unavail.backend, "regex_unavailable_fallback")
            self.assertFalse(res_unavail.timed_out)
            self.assertTrue(res_unavail.has_pii)
            self.assertIn("GOV_ID", res_unavail.entities)
            self.assertIn("EMAIL_ADDRESS", res_unavail.entities)

        class SlowAnalyzer:
            def analyze(self, **kwargs):
                time.sleep(0.06)
                return []

        with patch("gateway.privacy._get_presidio_analyzer", return_value=SlowAnalyzer()):
            res_to = inspect_pii("Customer name: Alice Smith email alice@example.com", policy=pol)
            self.assertEqual(res_to.backend, "regex_timeout_fallback")
            self.assertTrue(res_to.timed_out)
            self.assertTrue(res_to.has_pii)
            self.assertIn("EMAIL_ADDRESS", res_to.entities)
            self.assertIn("PERSON", res_to.entities)


class TestNewDomainGuardsAndActiveLearning(unittest.TestCase):
    def test_code_clinical_legal_domain_guards_and_safety_defaults(self):
        from gateway import HashingEmbedder
        from gateway.providers import Completion
        from gateway.slots import SlotExtractor, resolve_slots_path, stage1_compatible

        class NoopProv:
            async def complete(self, messages, params=None) -> Completion:
                return Completion(text="ok", input_tokens=5, output_tokens=2, latency_ms=1.0, model="small")

        code_ex = SlotExtractor.from_yaml(resolve_slots_path("code"))
        clin_ex = SlotExtractor.from_yaml(resolve_slots_path("clinical"))
        leg_ex = SlotExtractor.from_yaml(resolve_slots_path("legal"))

        # Adversarial negatives must be blocked
        neg_checks = [
            (code_ex, "When should API return HTTP 401 unauthorized?", "When should API return HTTP 403 forbidden?"),
            (code_ex, "Explain Postgres INNER JOIN behavior", "Explain Postgres LEFT JOIN behavior"),
            (code_ex, "Changes in Python 3.11", "Changes in Python 3.12"),
            (clin_ex, "Standard dose 50 mg daily", "Standard dose 50 mcg daily"),
            # Exact unit equality in clinical blocks 5 mg vs 5000 mcg scale rewrite
            (clin_ex, "Administer 5 mg morphine IV", "Administer 5000 mcg morphine IV"),
            (clin_ex, "Switch from warfarin to apixaban", "Switch from apixaban to warfarin"),
            (
                leg_ex,
                "Grant exclusive IP license under Delaware law",
                "Grant non-exclusive IP license under Delaware law",
            ),
            (leg_ex, "Remedies under Section 12.1", "Remedies under Section 12.10"),
        ]
        for ex, a, b in neg_checks:
            self.assertFalse(
                stage1_compatible(ex.extract(a), ex.extract(b), text_a=a, text_b=b, extractor=ex),
                msg=f"Expected block for ({ex.domain}): {a!r} vs {b!r}",
            )

        # Valid paraphrases must pass
        pos_checks = [
            (code_ex, "Limit memory to 500 ms in FastAPI", "Configure 500 milliseconds limit in FastAPI"),
            (clin_ex, "Pediatric paracetamol dose 15 mg per kg", "Child acetaminophen dosage 15 milligrams/kg"),
            (
                leg_ex,
                "Landlord termination for cause obligations in Delaware under Section 2.2",
                "Lessor termination for cause duties in Delaware per Section 2.2",
            ),
        ]
        for ex, a, b in pos_checks:
            self.assertTrue(
                stage1_compatible(ex.extract(a), ex.extract(b), text_a=a, text_b=b, extractor=ex),
                msg=f"Expected hit for ({ex.domain}): {a!r} vs {b!r}",
            )

        # High-stakes clinical and legal default semantic caching to disabled with warning unless explicitly enabled
        cfg_clinical_default = {
            "mode": "simulated",
            "models": {
                "small": {"usd_per_m_input": 0.1, "usd_per_m_output": 0.1},
                "large": {"usd_per_m_input": 1.0, "usd_per_m_output": 1.0},
            },
            "cache": {"domain": "clinical", "backend": "memory"},
        }
        gw_off = Gateway(
            providers={"small": NoopProv(), "large": NoopProv()},
            embedder=HashingEmbedder(),
            config=cfg_clinical_default,
            persist_logs=False,
        )
        try:
            self.assertIsNone(gw_off.cache)
            self.assertIsNotNone(gw_off.domain_cache_warning)
            self.assertIn("not been validated", gw_off.domain_cache_warning.lower())
        finally:
            gw_off.close()

        cfg_clinical_optin = {
            "mode": "simulated",
            "models": {
                "small": {"usd_per_m_input": 0.1, "usd_per_m_output": 0.1},
                "large": {"usd_per_m_input": 1.0, "usd_per_m_output": 1.0},
            },
            "cache": {"domain": "clinical", "backend": "memory", "enabled": True, "threshold": 0.55},
        }
        gw_on = Gateway(
            providers={"small": NoopProv(), "large": NoopProv()},
            embedder=HashingEmbedder(),
            config=cfg_clinical_optin,
            persist_logs=False,
        )
        try:
            self.assertIsNotNone(gw_on.cache)
            self.assertGreaterEqual(gw_on.cache.threshold, 0.92)
            self.assertIsNotNone(gw_on.cache.domain_warning)
        finally:
            gw_on.close()

    def test_export_live_labels_quarantine_pairs_and_proposals(self):
        from eval.export_live_labels import export_live_labels
        from gateway.log_store import AsyncLogStore

        with tempfile.TemporaryDirectory() as tmp:
            db_url = f"sqlite:///{Path(tmp) / 'active.db'}"
            ls = AsyncLogStore(db_url=db_url)
            try:
                ls.record_quarantine("entry-99", reason="thumbs_down", tenant_id="default")
                ls.record_feedback(
                    {
                        "ts": time.time(),
                        "response_id": "resp-99",
                        "cache_entry_id": "entry-99",
                        "tenant_id": "default",
                        "thumbs_down": True,
                        "question": "How much is Team for students?",
                        "answer": "$15/user",
                        "model": "cache",
                        "cache_hit": True,
                        "cached_from": "How much is Team?",
                        "p_hard": None,
                    }
                )
                ls.flush()
            finally:
                ls.close()

            out_dir = Path(tmp) / "live_out"
            manifest = export_live_labels(db_url=db_url, out_dir=out_dir, domain="saas")
            self.assertEqual(manifest["quarantined_pair_examples"], 1)
            self.assertTrue(manifest["never_targets_test"])
            q_rows = [
                json.loads(ln)
                for ln in (out_dir / "quarantined_pairs.jsonl").read_text(encoding="utf-8").splitlines()
                if ln.strip()
            ]
            self.assertEqual(len(q_rows), 1)
            self.assertEqual(q_rows[0]["query"], "How much is Team for students?")
            self.assertEqual(q_rows[0]["cached_query"], "How much is Team?")
            self.assertIn(q_rows[0]["guard_verdict"], ("pass", "blocked"))
            self.assertIn(q_rows[0]["target_split"], ("train", "val"))

            prop = json.loads((out_dir / "guard_rule_proposals.json").read_text(encoding="utf-8"))
            self.assertFalse(prop["auto_applied"])
            self.assertEqual(prop["target_splits"], ["train", "val"])
            self.assertTrue(prop["never_targets_test"])


class TestStep4ScaleAndEmbeddings(unittest.TestCase):
    def test_onnx_and_http_embedders_and_config_factory(self):
        import httpx
        import numpy as np

        from gateway.text import (
            HTTPEmbedder,
            ONNXEmbedder,
            SentenceTransformerEmbedder,
            build_embedder_from_config,
            verify_embedder_startup,
        )

        st = SentenceTransformerEmbedder("all-MiniLM-L6-v2", device="cpu", max_length=256)
        onx = build_embedder_from_config(
            {"mode": "live", "embedder": {"kind": "onnx", "model_name": "all-MiniLM-L6-v2", "max_length": 256}}
        )
        self.assertIsInstance(onx, ONNXEmbedder)
        verify_embedder_startup(onx)
        q = "How much does the Pro plan cost?"
        cos = float(np.dot(st.embed(q), onx.embed(q)))
        self.assertGreater(cos, 0.999)
        batch_vecs = onx.embed_batch([q, "How do I cancel my subscription?"])
        self.assertEqual(len(batch_vecs), 2)
        self.assertEqual(batch_vecs[0].shape, (384,))

        onx_int8 = build_embedder_from_config(
            {"mode": "live", "embedder": {"kind": "onnx-int8", "model_name": "all-MiniLM-L6-v2", "max_length": 256}}
        )
        self.assertIsInstance(onx_int8, ONNXEmbedder)
        verify_embedder_startup(onx_int8)
        self.assertNotEqual(onx.name, onx_int8.name)
        cos_q = float(np.dot(st.embed(q), onx_int8.embed(q)))
        self.assertGreater(cos_q, 0.96)

        # HTTPEmbedder with mocked OpenAI/TEI /v1/embeddings transport
        seen_inputs: list[list[str]] = []

        def _handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content.decode("utf-8"))
            seen_inputs.append(body["input"])
            data = []
            for idx, txt in enumerate(body["input"]):
                vec = [float(len(txt)), 1.0, 0.5, 0.0]
                data.append({"index": idx, "embedding": vec})
            return httpx.Response(200, json={"data": data})

        http_emb = HTTPEmbedder(endpoint_url="http://embed.local/v1/embeddings", model_name="mini")
        http_emb._client.close()
        http_emb._client = httpx.Client(transport=httpx.MockTransport(_handler))
        try:
            v = http_emb.embed("hello world")
            self.assertAlmostEqual(float(np.linalg.norm(v)), 1.0, places=5)
            vb = http_emb.embed_batch(["one", "two"])
            self.assertEqual(len(vb), 2)
            self.assertEqual(seen_inputs[-1], ["one", "two"])
        finally:
            http_emb.close()

    def test_hnsw_cache_store_ttl_lru_isolation_and_factory(self):
        import numpy as np

        from gateway.cache import HNSWCacheStore, SemanticCache, build_cache_store_from_config

        now = [100.0]

        def fake_clock() -> float:
            return now[0]

        store = build_cache_store_from_config(
            {"cache": {"backend": "hnsw", "ttl_s": 10.0, "max_entries": 2}},
            clock=fake_clock,
        )
        self.assertIsInstance(store, HNSWCacheStore)
        self.assertEqual(store.ef_search, 256)
        cache = SemanticCache(
            threshold=0.55,
            guard=True,
            store=store,
            embedder_name="onnx:mini",
            embedder_version="v1",
        )
        v1 = np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float32)
        v2 = np.array([0.0, 1.0, 0.0, 0.0], dtype=np.float32)
        v3 = np.array([0.0, 0.0, 1.0, 0.0], dtype=np.float32)

        id1 = cache.store("What is Pro pricing?", v1, {"answer": "pro"}, namespace="tenant-a")
        self.assertIsNotNone(id1)
        # Same namespace hits, different namespace misses
        hit, sim, reason, _ = cache.lookup_entry("What is Pro price?", v1, namespace="tenant-a")
        self.assertIsNotNone(hit)
        self.assertGreater(sim, 0.99)
        self.assertEqual(reason, "hit")

        miss_ns, _, _, _ = cache.lookup_entry("What is Pro price?", v1, namespace="tenant-b")
        self.assertIsNone(miss_ns)

        # LRU eviction when max_entries=2 exceeded
        cache.store("What is Team pricing?", v2, {"answer": "team"}, namespace="tenant-a")
        cache.store("How do I export CSV?", v3, {"answer": "csv"}, namespace="tenant-a")
        self.assertEqual(store.size(), 2)
        evicted_hit, _, _, _ = cache.lookup_entry("What is Pro pricing?", v1, namespace="tenant-a")
        self.assertIsNone(evicted_hit)

        # TTL expiration purges remaining entries
        now[0] += 15.0
        self.assertEqual(store.size(), 0)
        ttl_hit, _, _, _ = cache.lookup_entry("How do I export CSV?", v3, namespace="tenant-a")
        self.assertIsNone(ttl_hit)

    def test_multiworker_validation_worker_class_and_compose_scale_profile(self):
        import yaml

        import server
        from gateway.uvicorn_worker import GatewayUvicornWorker

        self.assertEqual(GatewayUvicornWorker.CONFIG_KWARGS, {"loop": "uvloop", "http": "httptools"})

        # Must refuse process-local cache or sqlite stores when workers > 1
        bad_mem = {"cache": {"enabled": True, "backend": "memory"}, "logging": {"enabled": False}}
        with self.assertRaises(RuntimeError) as ctx_mem:
            server.validate_multiworker_config(bad_mem, workers=4, auth_db_url="")
        self.assertIn("memory", str(ctx_mem.exception).lower())

        bad_sqlite_logs = {
            "cache": {"enabled": True, "backend": "redis", "redis_url": "redis://localhost:6379/0"},
            "logging": {"enabled": True, "db_url": "sqlite:///data/gateway_logs.db"},
        }
        with self.assertRaises(RuntimeError) as ctx_sql:
            server.validate_multiworker_config(bad_sqlite_logs, workers=4, auth_db_url="")
        self.assertIn("sqlite", str(ctx_sql.exception).lower())

        bad_auth = {
            "cache": {"enabled": False},
            "logging": {"enabled": False},
        }
        with self.assertRaises(RuntimeError):
            server.validate_multiworker_config(bad_auth, workers=4, auth_db_url="sqlite:///auth.db")

        # Valid shared Redis + Postgres configuration passes cleanly
        good_shared = {
            "cache": {"enabled": True, "backend": "redis", "redis_url": "redis://redis:6379/0"},
            "logging": {"enabled": True, "db_url": "postgresql://gateway:gateway@postgres:5432/gateway"},
        }
        self.assertEqual(server.validate_multiworker_config(good_shared, workers=4, auth_db_url="postgresql://x"), 4)
        # Valid stateless configuration passes cleanly
        self.assertEqual(
            server.validate_multiworker_config(
                {"cache": {"enabled": False}, "logging": {"enabled": False}}, workers=4, auth_db_url=""
            ),
            4,
        )

        compose = yaml.safe_load((ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
        self.assertIn("gateway-scale", compose["services"])
        self.assertIn("gateway-proxy", compose["services"])
        self.assertIn("postgres", compose["services"])
        self.assertIn("scale", compose["services"]["gateway-scale"]["profiles"])
        self.assertIn("scale", compose["services"]["gateway-proxy"]["profiles"])
        self.assertGreaterEqual(compose["services"]["gateway-scale"]["deploy"]["replicas"], 2)


class TestStep5LiveStreamAndReview(unittest.IsolatedAsyncioTestCase):
    def _build_gateway(self, log_store=None):
        from gateway.providers import Completion
        from gateway.text import TFIDFEmbedder

        class MockProv:
            def __init__(self, tier: str) -> None:
                self.tier = tier

            async def complete(self, messages, params=None) -> Completion:
                return Completion(
                    text=f"[{self.tier}] {messages[-1]['content']}",
                    input_tokens=16,
                    output_tokens=8,
                    latency_ms=8.0,
                    finish_reason="stop",
                    model=f"mock-{self.tier}",
                )

        base_cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
        base_cfg["cache"] = {**base_cfg.get("cache", {}), "enabled": True, "threshold": 0.3}
        base_cfg["privacy"] = {**base_cfg.get("privacy", {}), "detector_enabled": False}
        emb = TFIDFEmbedder().fit(
            [
                "What does Pro cost?",
                "How much is Pro pricing?",
                "What is Team pricing?",
                "How much does Team cost?",
            ]
        )
        return Gateway(
            providers={"small": MockProv("small"), "large": MockProv("large")},
            embedder=emb,
            config=base_cfg,
            log_store=log_store,
        )

    @staticmethod
    def _start_uvicorn(app):
        import contextlib
        import socket
        import threading
        import time

        import uvicorn

        @contextlib.contextmanager
        def _ctx():
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
            sock.close()
            cfg = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error")
            srv = uvicorn.Server(cfg)
            t = threading.Thread(target=srv.run, daemon=True)
            t.start()
            deadline = time.monotonic() + 5.0
            while not srv.started and time.monotonic() < deadline:
                time.sleep(0.02)
            try:
                yield f"http://127.0.0.1:{port}"
            finally:
                srv.should_exit = True
                t.join(timeout=3.0)

        return _ctx()

    def _swap_state(self, server, *, gw, hub=None, key_store=None):
        with server.STATE_LOCK:
            old = (
                server.STATE.get("ev"),
                server.STATE["gw"],
                server.STATE.get("stream_hub"),
                server.STATE.get("key_store"),
            )
            server.STATE["ev"] = None
            server.STATE["gw"] = gw
            server.STATE["stream_hub"] = hub
            server.STATE["key_store"] = key_store
        return old

    def _restore_state(self, server, old):
        with server.STATE_LOCK:
            server.STATE["ev"], server.STATE["gw"], server.STATE["stream_hub"], server.STATE["key_store"] = old

    @staticmethod
    def _parse_sse_block(lines: list[str]) -> dict[str, Any]:
        ev_id: int | None = None
        ev_type = "message"
        data_lines: list[str] = []
        for raw in lines:
            if raw.startswith("id:"):
                ev_id = int(raw[3:].strip())
            elif raw.startswith("event:"):
                ev_type = raw[6:].strip()
            elif raw.startswith("data:"):
                data_lines.append(raw[5:].strip())
        payload = json.loads("\n".join(data_lines)) if data_lines else {}
        return {"id": ev_id, "event": ev_type, "data": payload}

    async def test_sse_stream_snapshot_live_events_and_heartbeat(self):
        import httpx

        import server
        from gateway.stream_hub import TelemetryStreamHub

        gw = self._build_gateway()
        hub = TelemetryStreamHub(heartbeat_s=0.05)

        def _sink(ev_type: str, payload: dict[str, Any], tenant_id: str | None) -> None:
            if ev_type == "log":
                hub.publish("log", payload, tenant_id=tenant_id)
                hub.publish("stats", {"stats": server.stats(gw)}, tenant_id=tenant_id)
            else:
                hub.publish(ev_type, payload, tenant_id=tenant_id)

        gw.set_event_sink(_sink)
        old = self._swap_state(server, gw=gw, hub=hub)
        try:
            with self._start_uvicorn(server.app) as base_url:
                async with httpx.AsyncClient(base_url=base_url) as client:
                    async with client.stream("GET", "/api/stream") as resp:
                        self.assertEqual(resp.status_code, 200)
                        self.assertIn("text/event-stream", resp.headers["content-type"])
                        line_iter = resp.aiter_lines()

                        async def next_frame():
                            buf: list[str] = []
                            while True:
                                line = await asyncio.wait_for(anext(line_iter), timeout=2.0)
                                if line == ": heartbeat":
                                    return {"comment": "heartbeat"}
                                if line == "":
                                    if buf:
                                        return self._parse_sse_block(buf)
                                    continue
                                if line.startswith(":"):
                                    continue
                                buf.append(line)

                        first = await next_frame()
                        self.assertEqual(first["event"], "snapshot")
                        self.assertIn("stats", first["data"])
                        self.assertIn("ts", first["data"])

                        # Wait briefly with no traffic -> heartbeat frame emitted
                        hb = await next_frame()
                        self.assertEqual(hb, {"comment": "heartbeat"})

                        # Trigger a live request -> stream delivers log + stats events
                        await gw.ask("What does Pro cost?")
                        seen_events = []
                        for _ in range(4):
                            frm = await next_frame()
                            if "event" in frm:
                                seen_events.append(frm["event"])
                            if "log" in seen_events and "stats" in seen_events:
                                break
                        self.assertIn("log", seen_events)
                        self.assertIn("stats", seen_events)
        finally:
            hub.stop()
            self._restore_state(server, old)

    async def test_sse_reconnect_last_event_id_replay_and_stale_snapshot(self):
        import httpx

        import server
        from gateway.stream_hub import TelemetryStreamHub

        gw = self._build_gateway()
        hub = TelemetryStreamHub(replay_size=3, heartbeat_s=0.05)
        old = self._swap_state(server, gw=gw, hub=hub)
        try:
            eids = [hub.publish("log", {"entry": {"question": f"q{i}"}}) for i in range(1, 6)]
            self.assertEqual(eids, [1, 2, 3, 4, 5])

            with self._start_uvicorn(server.app) as base_url:
                async with httpx.AsyncClient(base_url=base_url) as client:
                    # Last-Event-ID=3 is still inside the 3-item replay window [3, 4, 5] -> replays 4, 5
                    async with client.stream("GET", "/api/stream", headers={"Last-Event-ID": "3"}) as resp:
                        self.assertEqual(resp.status_code, 200)
                        line_iter = resp.aiter_lines()
                        replayed = []
                        while len(replayed) < 2:
                            buf: list[str] = []
                            while True:
                                line = await asyncio.wait_for(anext(line_iter), timeout=1.5)
                                if line == "":
                                    if buf:
                                        replayed.append(self._parse_sse_block(buf))
                                    break
                                if not line.startswith(":"):
                                    buf.append(line)
                        self.assertEqual([r["id"] for r in replayed], [4, 5])
                        self.assertEqual([r["data"]["entry"]["question"] for r in replayed], ["q4", "q5"])

                    # Last-Event-ID=1 was evicted from replay_size=3 -> falls back to snapshot
                    async with client.stream("GET", "/api/stream", headers={"Last-Event-ID": "1"}) as resp2:
                        line_iter2 = resp2.aiter_lines()
                        buf = []
                        while True:
                            line = await asyncio.wait_for(anext(line_iter2), timeout=1.5)
                            if line == "" and buf:
                                frame = self._parse_sse_block(buf)
                                break
                            if line and not line.startswith(":"):
                                buf.append(line)
                        self.assertEqual(frame["event"], "snapshot")
        finally:
            hub.stop()
            self._restore_state(server, old)

    async def test_sse_backpressure_capacity_tenant_isolation_and_redis_fanout(self):
        import httpx

        import server
        from gateway.stream_hub import StreamCapacityError, TelemetryStreamHub

        # 1. Slow subscriber queue overflow + tenant isolation + capacity limit
        hub = TelemetryStreamHub(max_connections=2, subscriber_queue_size=4, heartbeat_s=0.05)
        try:
            sub_a, _ = hub.subscribe(tenant_id="tenant-a", is_admin=False)
            sub_b, _ = hub.subscribe(tenant_id="tenant-b", is_admin=False)

            # 3rd subscription breaches max_connections=2
            with self.assertRaises(StreamCapacityError):
                hub.subscribe(tenant_id="tenant-c", is_admin=False)

            # Tenant isolation: publish to tenant-a reaches only sub_a, not sub_b
            hub.publish("log", {"entry": {"question": "tenant-a secret"}}, tenant_id="tenant-a")
            await asyncio.sleep(0)
            self.assertEqual(sub_a.queue.qsize(), 1)
            self.assertEqual(sub_b.queue.qsize(), 0)

            # Overflow sub_a (queue maxsize=4) without draining -> overflow flag set
            for i in range(6):
                hub.publish("log", {"entry": {"idx": i}}, tenant_id="tenant-a")
            await asyncio.sleep(0)
            self.assertTrue(sub_a.overflow)
            hub.unsubscribe(sub_a.sub_id)
            hub.unsubscribe(sub_b.sub_id)
        finally:
            hub.stop()

        # 2. HTTP /api/stream 503 Retry-After on capacity + backpressure_snapshot over HTTP
        gw = self._build_gateway()
        hub_http = TelemetryStreamHub(max_connections=1, subscriber_queue_size=4, heartbeat_s=0.05)
        old = self._swap_state(server, gw=gw, hub=hub_http)
        try:
            with self._start_uvicorn(server.app) as base_url:
                # Fill the single connection slot directly on hub_http
                blocker, _ = hub_http.subscribe(is_admin=True)
                async with httpx.AsyncClient(base_url=base_url) as client:
                    r503 = await client.get("/api/stream")
                    self.assertEqual(r503.status_code, 503)
                    self.assertEqual(r503.headers.get("retry-after"), "5")
                hub_http.unsubscribe(blocker.sub_id)

                # Test backpressure_snapshot delivery when queue overflows while connected
                async with httpx.AsyncClient(base_url=base_url) as client:
                    async with client.stream("GET", "/api/stream") as resp:
                        self.assertEqual(resp.status_code, 200)
                        line_iter = resp.aiter_lines()

                        # Consume initial snapshot
                        buf: list[str] = []
                        while True:
                            line = await asyncio.wait_for(anext(line_iter), timeout=1.5)
                            if line == "" and buf:
                                break
                            if line and not line.startswith(":"):
                                buf.append(line)

                        # Flood >4 events before reading next frame -> triggers backpressure_snapshot
                        for i in range(7):
                            hub_http.publish("log", {"entry": {"burst": i}})

                        bp_frame = None
                        for _ in range(12):
                            buf = []
                            while True:
                                line = await asyncio.wait_for(anext(line_iter), timeout=1.5)
                                if line == "" and buf:
                                    parsed = self._parse_sse_block(buf)
                                    if parsed["event"] == "snapshot":
                                        bp_frame = parsed
                                    break
                                if line and not line.startswith(":"):
                                    buf.append(line)
                            if bp_frame is not None:
                                break
                        self.assertIsNotNone(bp_frame)
                        assert bp_frame is not None
                        self.assertTrue(bp_frame["data"].get("backpressure_snapshot"))
        finally:
            hub_http.stop()
            self._restore_state(server, old)

        # 3. Mocked Redis Pub/Sub cross-worker fanout with self-worker deduplication
        published_msgs: list[tuple[str, str]] = []
        done_event = __import__("threading").Event()

        class FakePubSub:
            def __init__(self) -> None:
                self.subscribed: list[str] = []
                self._items = [
                    {
                        "type": "message",
                        "data": json.dumps(
                            {
                                "origin": remote_hub._worker_id,
                                "event_type": "log",
                                "payload": {"entry": {"from": "self"}},
                                "tenant_id": None,
                            }
                        ),
                    },
                    {
                        "type": "message",
                        "data": json.dumps(
                            {
                                "origin": "remote-worker-xyz",
                                "event_type": "stats",
                                "payload": {"stats": {"total_requests": 42}},
                                "tenant_id": "tenant-x",
                            }
                        ),
                    },
                ]

            def subscribe(self, channel: str) -> None:
                self.subscribed.append(channel)

            def get_message(self, timeout: float = 0.5):
                if self._items:
                    item = self._items.pop(0)
                    if not self._items:
                        done_event.set()
                    return item
                return None

            def close(self) -> None:
                return None

        class FakeRedis:
            def pubsub(self, ignore_subscribe_messages: bool = True):
                return FakePubSub()

            def publish(self, channel: str, msg: str) -> int:
                published_msgs.append((channel, msg))
                return 1

        remote_hub = TelemetryStreamHub(redis_client=FakeRedis(), heartbeat_s=0.05)
        try:
            sub_admin, _ = remote_hub.subscribe(is_admin=True)
            remote_hub.start_redis_listener()
            self.assertTrue(done_event.wait(timeout=2.0))
            await asyncio.sleep(0.05)
            remote_hub.publish("log", {"entry": {"from": "local"}})
            await asyncio.sleep(0.05)
            self.assertEqual(len(published_msgs), 1)

            delivered = []
            while not sub_admin.queue.empty():
                delivered.append(sub_admin.queue.get_nowait())
            # Must NOT include "self" message, MUST include remote-worker-xyz stats + local publish
            sources = [item[1] for item in delivered]
            self.assertIn("stats", sources)
            self.assertNotIn({"entry": {"from": "self"}}, [item[2] for item in delivered])
            remote_hub.unsubscribe(sub_admin.sub_id)
        finally:
            remote_hub.stop()

    def test_review_queue_unquarantine_purge_and_agreement_stats(self):
        import tempfile

        from fastapi.testclient import TestClient

        import server
        from gateway.log_store import AsyncLogStore
        from gateway.stream_hub import TelemetryStreamHub

        with tempfile.TemporaryDirectory() as tmpdir:
            db_url = f"sqlite:///{tmpdir}/review_test.db"
            store = AsyncLogStore(db_url=db_url)
            gw = self._build_gateway(log_store=store)
            hub = TelemetryStreamHub(heartbeat_s=0.05)
            old = self._swap_state(server, gw=gw, hub=hub)
            try:
                with TestClient(server.app) as client:
                    # Config endpoint includes shadow_eval metadata
                    cfg = client.get("/api/config").json()
                    self.assertIn("shadow_eval", cfg)
                    self.assertIn("sample_rate", cfg["shadow_eval"])

                    # Validation error when neither response_id nor cache_entry_id supplied
                    bad = client.post("/api/review", json={"verdict": "valid_hit"})
                    self.assertEqual(bad.status_code, 400)

                    # Ask -> repeat (cache hit) -> feedback down (quarantined)
                    client.post("/api/ask", json={"question": "What does Pro cost?"})
                    r_hit = client.post("/api/ask", json={"question": "How much is Pro pricing?"})
                    self.assertEqual(r_hit.status_code, 200)
                    hit_data = r_hit.json()
                    self.assertTrue(hit_data["cache_hit"])
                    entry1 = hit_data["cache_entry_id"]
                    resp1 = hit_data["response_id"]

                    # Enqueue matching shadow outcome (pass) so agreement calculation pairs on resp1
                    store.enqueue_shadow_outcome(
                        {
                            "request_id": resp1,
                            "tenant_id": "default",
                            "served_tier": "cache",
                            "shadow_tier": "large",
                            "judge_verdict": "pass",
                            "served_ok": True,
                            "cost_usd": 0.002,
                            "question": "How much is Pro pricing?",
                        }
                    )
                    store.flush(timeout=2.0)

                    fb1 = client.post(
                        "/api/feedback",
                        headers={"X-Tenant-ID": "default"},
                        json={"response_id": resp1, "cache_entry_id": entry1, "rating": "down"},
                    )
                    self.assertEqual(fb1.status_code, 200)
                    self.assertTrue(fb1.json()["quarantined"])

                    # Quarantined entry appears in pending queue and blocks subsequent hit
                    q1 = client.get("/api/review").json()
                    self.assertEqual(q1["pending_count"], 1)
                    self.assertEqual(q1["queue"][0]["cache_entry_id"], entry1)

                    # Operator marks valid_hit + unquarantine=True -> removes from queue, re-enables cache hit
                    rev1 = client.post(
                        "/api/review",
                        json={
                            "cache_entry_id": entry1,
                            "response_id": resp1,
                            "verdict": "valid_hit",
                            "unquarantine": True,
                            "notes": "Confirmed accurate paraphrase",
                        },
                    )
                    self.assertEqual(rev1.status_code, 200)
                    rev1_json = rev1.json()
                    self.assertTrue(rev1_json["ok"])
                    acc1 = rev1_json["accuracy_estimate"]
                    self.assertEqual(acc1["judge_label"], "Judge estimate")
                    self.assertEqual(acc1["human_labelled"]["sample_size"], 1)
                    self.assertEqual(acc1["human_labelled"]["accuracy"], 1.0)
                    self.assertEqual(acc1["agreement"]["matched_samples"], 1)
                    self.assertEqual(acc1["agreement"]["agreement_rate"], 1.0)

                    q_after_unq = client.get("/api/review").json()
                    self.assertEqual(q_after_unq["pending_count"], 0)
                    self.assertEqual(len(q_after_unq["history"]), 1)

                    # Unquarantine removes entry_id from quarantine so subsequent queries repopulate and hit cleanly
                    r_reseed = client.post("/api/ask", json={"question": "How much is Pro pricing?"})
                    self.assertFalse(r_reseed.json()["cache_hit"])
                    r_rehit = client.post("/api/ask", json={"question": "What does Pro cost?"})
                    self.assertTrue(r_rehit.json()["cache_hit"])

                    # Second entry: quarantine then confirm wrong_hit + purge=True
                    client.post("/api/ask", json={"question": "What is Team pricing?"})
                    r_hit2 = client.post("/api/ask", json={"question": "How much does Team cost?"})
                    entry2 = r_hit2.json()["cache_entry_id"]
                    resp2 = r_hit2.json()["response_id"]
                    self.assertTrue(r_hit2.json()["cache_hit"])

                    client.post(
                        "/api/feedback",
                        headers={"X-Tenant-ID": "default"},
                        json={"response_id": resp2, "cache_entry_id": entry2, "rating": "down"},
                    )
                    rev2 = client.post(
                        "/api/review",
                        json={
                            "cache_entry_id": entry2,
                            "response_id": resp2,
                            "verdict": "wrong_hit",
                            "purge": True,
                            "notes": "Wrong semantic match",
                        },
                    )
                    self.assertEqual(rev2.status_code, 200)

                    # Purged entry must no longer be in cache or pending queue; stats reflect 1/2 human accuracy
                    q_final = client.get("/api/review").json()
                    self.assertEqual(q_final["pending_count"], 0)
                    self.assertEqual(len(q_final["history"]), 2)

                    r_after_purge = client.post("/api/ask", json={"question": "How much does Team cost?"})
                    self.assertFalse(r_after_purge.json()["cache_hit"])

                    st_final = client.get("/api/stats").json()["accuracy_estimate"]
                    self.assertEqual(st_final["human_labelled"]["sample_size"], 2)
                    self.assertEqual(st_final["human_labelled"]["accuracy"], 0.5)
            finally:
                store.flush(timeout=2.0)
                store.close()
                hub.stop()
                self._restore_state(server, old)


class TestStep1SimulatedLogScoringAndRunEval(unittest.IsolatedAsyncioTestCase):
    async def test_simulated_replay_scored_when_pii_redacted_and_run_eval_robustness(self):
        import sqlite3

        from eval import run_eval
        from gateway.evaluator import SimulatedEvaluator, load_questions
        from gateway.log_store import AsyncLogStore
        from gateway.privacy import PrivacyPolicy

        class SpyAsyncLogStore(AsyncLogStore):
            def __init__(self, db_url: str) -> None:
                super().__init__(db_url=db_url)
                self.enqueued: list[dict[str, Any]] = []

            def enqueue(self, record: dict[str, Any]) -> None:
                self.enqueued.append(dict(record))
                super().enqueue(record)

        ev = SimulatedEvaluator(questions=load_questions())
        prompts = [
            "good morning. cheapest plan for 15 users, 800 gb and sso thanks",
            "Hello! Daily API cap on Pro",
            "What is the price of the Pro plan? Contact alice.secret@example.com",
        ]
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "spy_step1.db"
            spy = SpyAsyncLogStore(db_url=f"sqlite:///{db_path}")
            gw = ev.build_gateway(policy="router", use_cache=True, guard=True)
            gw.privacy_policy = PrivacyPolicy(detector_enabled=True, detector_backend="presidio", redact_logs=True)
            gw.log_store = spy
            try:
                for q in prompts:
                    self.assertIsNotNone((await ev.ask(gw, q))["correct"])
                gw.flush_logs(timeout=2.0)
                for idx, entry in enumerate(gw.log):
                    self.assertIsNotNone(entry["correct"], msg=f"gw.log[{idx}] had correct=None")
                    self.assertGreater(entry["baseline_cost_usd"], 0.0)
                    self.assertFalse(entry["baseline_cost_estimated"])
                for item in spy.enqueued:
                    self.assertNotIn("alice.secret@example.com", str(item.get("question", "")))
            finally:
                gw.close()
            con = sqlite3.connect(str(db_path))
            try:
                rows = con.execute("SELECT question, correct FROM request_logs").fetchall()
                self.assertEqual(len(rows), len(prompts))
                self.assertTrue(all("alice.secret@example.com" not in q and c is not None for q, c in rows))
            finally:
                con.close()

        res = await run_eval._run_async(prompts[:2], policy="router", use_cache=True, guard=True)
        self.assertIsInstance(res["accuracy"], float)
        self.assertEqual(res.get("unscored_excluded", 0), 0)
        with self.assertRaises(RuntimeError):
            run_eval._compute_accuracy([{"correct": True}, {"correct": None}], fail_on_unscored=True)
        acc, exc = run_eval._compute_accuracy(
            [{"correct": True}, {"correct": False}, {"correct": None}], fail_on_unscored=False
        )
        self.assertEqual((exc, acc), (1, 0.5))


class TestStep2PresidioFalsePositives(unittest.TestCase):
    def test_clean_saas_units_and_api_prompts_not_flagged_and_real_person_detected(self):
        from gateway.privacy import PrivacyPolicy, inspect_pii

        pol = PrivacyPolicy(detector_enabled=True, detector_backend="presidio", detector_budget_ms=50.0)
        for q in (
            "good morning. cheapest plan for 15 users, 800 gb and sso thanks",
            "Hello! Daily API cap on Pro",
            "Hello! Daily API cap on Free? Thank you!",
            "Pause subscription for 3 months without losing 200 gb data.",
            "Does Team allow 50,000 calls per day or 500 req/min?",
            "What is the boiling point of nitrogen in Kelvin vs Celsius?",
        ):
            ins = inspect_pii(q, policy=pol)
            self.assertFalse(ins.has_pii, msg=f"FP on clean {q!r}: {ins.entities} -> {ins.redacted_text!r}")

        for q, expected in (
            ("Please ask Elena Rostova for approval today.", "Elena Rostova"),
            ("Dr. Aris Thorne signed off on the dosage protocol.", "Aris Thorne"),
            ("My name is alice johnson and I need billing help.", "alice johnson"),
        ):
            ins = inspect_pii(q, policy=pol)
            self.assertTrue(ins.has_pii and "PERSON" in ins.entities, msg=f"Missed PERSON in {q!r}: {ins.entities}")
            self.assertNotIn(expected, ins.redacted_text)


class TestStep3OrderedRelationsInGuard(unittest.TestCase):
    def test_ordered_and_symmetric_relations_and_operator_equivalences(self):
        from gateway.slots import SlotExtractor, canonicalize_tokens, resolve_slots_path, stage1_compatible

        code_ex = SlotExtractor.from_yaml(resolve_slots_path("code"))
        legal_ex = SlotExtractor.from_yaml(resolve_slots_path("legal"))
        saas_ex = SlotExtractor.from_yaml(resolve_slots_path("saas"))

        # Ordered relations must block reversals
        blocked_cases = [
            (code_ex, "Why use == instead of != in SQL filter?", "Why use != instead of == in SQL filter?"),
            (
                legal_ex,
                "Indemnification obligations of vendor toward customer",
                "Indemnification obligations of customer toward vendor",
            ),
            (saas_ex, "Run A before B", "Run B before A"),
            (code_ex, "A is greater than B", "B is greater than A"),
            (saas_ex, "Migrate from X to Y", "Migrate from Y to X"),
            (legal_ex, "Notice of X toward Y", "Notice of Y toward X"),
            (legal_ex, "Claims of X against Y", "Claims of Y against X"),
            (code_ex, "Prefer A rather than B", "Prefer B rather than A"),
            (code_ex, "Choose A over B", "Choose B over A"),
        ]
        for ext, qa, qb in blocked_cases:
            ok = stage1_compatible(ext.extract(qa), ext.extract(qb), text_a=qa, text_b=qb, extractor=ext)
            self.assertFalse(ok, msg=f"Reversed ordered relation unexpectedly matched: {qa!r} vs {qb!r}")

        # Symmetric relations ("versus" / "vs"), synonym normalization ("vendor"=="supplier"), and symbol equivalence
        allowed_cases = [
            (code_ex, "Compare X versus Y", "Compare Y versus X"),
            (
                legal_ex,
                "Indemnification obligations of vendor toward customer",
                "Indemnification obligations of supplier toward client",
            ),
            (code_ex, "Check x <= limit", "Check x less than or equal to limit"),
        ]
        for ext, qa, qb in allowed_cases:
            ok = stage1_compatible(ext.extract(qa), ext.extract(qb), text_a=qa, text_b=qb, extractor=ext)
            self.assertTrue(ok, msg=f"Valid equivalent pair blocked: {qa!r} vs {qb!r}")

        self.assertIn("==", canonicalize_tokens("Use == instead of !=", synonyms=code_ex.synonyms))
        self.assertIn("!=", canonicalize_tokens("Use == instead of !=", synonyms=code_ex.synonyms))


class TestStep5CandidateMustNotHitExport(unittest.TestCase):
    def test_quarantined_entries_propose_candidate_must_not_hit_never_test(self):
        from eval.export_live_labels import export_live_labels
        from gateway.log_store import AsyncLogStore

        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "fb.db"
            out_dir = Path(tmp) / "live_out"
            store = AsyncLogStore(db_url=f"sqlite:///{db_path}")
            store.record_feedback(
                {
                    "response_id": "resp-q-1",
                    "cache_entry_id": "entry-q-1",
                    "tenant_id": "default",
                    "thumbs_down": True,
                    "cache_hit": True,
                    "cached_from": "Compare Pro vs Team",
                    "question": "Compare Team vs Pro",
                    "model": "cache",
                }
            )
            store.record_quarantine("entry-q-1", reason="feedback", tenant_id="default")
            store.close()
            summary = export_live_labels(db_url=f"sqlite:///{db_path}", out_dir=out_dir, domain="saas")
            self.assertEqual(summary["candidate_must_not_hit_examples"], 1)
            self.assertTrue(summary["never_targets_test"])
            rows = [json.loads(ln) for ln in (out_dir / "candidate_must_not_hit.jsonl").read_text().splitlines() if ln]
            self.assertEqual(len(rows), 1)
            self.assertFalse(rows[0]["should_hit"])
            self.assertIn(rows[0]["split"], ("train", "val"))
            self.assertNotEqual(rows[0]["split"], "test")
            self.assertTrue(rows[0]["never_targets_test"])


if __name__ == "__main__":
    unittest.main()
