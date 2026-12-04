"""Run:  python -m unittest discover tests -v"""

import asyncio
import gc
import sys
import tempfile
import time
import unittest
import warnings
from collections import deque
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from gateway import Gateway  # noqa: E402
from gateway.cache import slots  # noqa: E402
from gateway.evaluator import SimulatedEvaluator  # noqa: E402
from gateway.router import Router  # noqa: E402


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


class TestGateway(unittest.IsolatedAsyncioTestCase):
    async def test_paraphrase_with_noise_hits_cache(self):
        ev = SimulatedEvaluator()
        g = ev.build_gateway()
        await ev.ask(g, "How much does Pro cost per month?")
        r = await ev.ask(g, "Hello! how much does pro cost per month thx")
        self.assertTrue(r["cache_hit"])
        self.assertFalse(r["wrong_cache_hit"])
        self.assertEqual(r["cost_usd"], 0.0)

    async def test_known_limitation_plan_name_in_greeting(self):
        """'hey TEAM' looks like the Team plan to the slot guard, so the hit is refused.
        Safe direction (costs a model call, never a wrong answer), documented in the README."""
        ev = SimulatedEvaluator()
        g = ev.build_gateway()
        await ev.ask(g, "How much does Pro cost per month?")
        r = await ev.ask(g, "hey team, how much does pro cost per month thx")
        self.assertFalse(r["cache_hit"])
        self.assertEqual(r["cache_reason"], "blocked by slot guard")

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

            r_reset = client.post("/api/reset", json={"guard": True})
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

            r_replay = client.post("/api/replay", json={"n": 10})
            self.assertEqual(r_replay.status_code, 200)
            self.assertEqual(r_replay.json(), {"ok": True, "n": 10})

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

                app_js = (ROOT / "web" / "app.js").read_text()
                self.assertIn("not measured", app_js)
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
        from gateway.text import Embedder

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
        emb = Embedder().fit(["What is the API limit for Pro?"])
        g = Gateway(providers={"small": p, "large": p}, embedder=emb, policy="small")
        r = await g.ask("What is the API limit for Pro?", params={"temperature": 0.2})
        self.assertEqual(seen_messages[0][0], [{"role": "user", "content": "What is the API limit for Pro?"}])
        self.assertEqual(seen_messages[0][1], {"temperature": 0.2})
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
        r_hit = await g.ask("What is the API limit for Pro?", params={"temperature": 0.2})
        self.assertTrue(r_hit["cache_hit"])
        self.assertIsNone(r_hit["correct"])
        self.assertTrue(r_hit["baseline_cost_estimated"])
        self.assertAlmostEqual(r_hit["baseline_cost_usd"], expected_base)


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


if __name__ == "__main__":
    unittest.main()
