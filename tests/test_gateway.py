"""Run:  python -m unittest discover tests -v"""

import gc
import sys
import tempfile
import unittest
import warnings
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from gateway import Gateway  # noqa: E402
from gateway.cache import slots  # noqa: E402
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


class TestGateway(unittest.TestCase):
    def test_paraphrase_with_noise_hits_cache(self):
        g = Gateway()
        g.ask("How much does Pro cost per month?")
        r = g.ask("Hello! how much does pro cost per month thx")
        self.assertTrue(r["cache_hit"])
        self.assertFalse(r["wrong_cache_hit"])
        self.assertEqual(r["cost_usd"], 0.0)

    def test_known_limitation_plan_name_in_greeting(self):
        """'hey TEAM' looks like the Team plan to the slot guard, so the hit is refused.
        Safe direction (costs a model call, never a wrong answer), documented in the README."""
        g = Gateway()
        g.ask("How much does Pro cost per month?")
        r = g.ask("hey team, how much does pro cost per month thx")
        self.assertFalse(r["cache_hit"])
        self.assertEqual(r["cache_reason"], "blocked by slot guard")

    def test_guard_prevents_wrong_plan_answer(self):
        g = Gateway()
        g.ask("How much does Pro cost per month?")
        r = g.ask("How much does Team cost per month?")
        self.assertFalse(r["cache_hit"])
        self.assertEqual(r["cache_reason"], "blocked by slot guard")

    def test_without_guard_the_same_case_is_a_wrong_hit(self):
        g = Gateway(guard=False)
        g.ask("How much does Pro cost per month?")
        self.assertTrue(g.ask("How much does Team cost per month?")["wrong_cache_hit"])

    def test_guard_blocks_reversed_from_to_upgrade(self):
        g = Gateway()
        g.ask("How do I upgrade from Pro to Team?")
        r = g.ask("How do I upgrade from Team to Pro?")
        self.assertFalse(r["cache_hit"])
        self.assertEqual(r["cache_reason"], "blocked by slot guard")

    def test_guard_blocks_meaningful_oov_words(self):
        g = Gateway()
        g.ask("How much does Pro cost per month?")
        r = g.ask("How much does Pro cost per month for nonprofits in Germany?")
        self.assertFalse(r["cache_hit"])
        self.assertEqual(r["cache_reason"], "blocked by slot guard")

        g2 = Gateway()
        g2.ask("How much does Pro cost per month for nonprofits in Germany?")
        r2 = g2.ask("How much does Pro cost per month?")
        self.assertFalse(r2["cache_hit"])
        self.assertEqual(r2["cache_reason"], "blocked by slot guard")

    def test_router_sends_comparison_to_large_and_lookup_to_small(self):
        g = Gateway(use_cache=False)
        self.assertEqual(
            g.ask("Recommend the most affordable plan for 15 users who need 150 GB and SSO, and explain the choice.")[
                "model"
            ],
            "large",
        )
        self.assertEqual(g.ask("What is the API limit for Pro?")["model"], "small")

    def test_cost_accounting(self):
        g = Gateway(use_cache=False, policy="large")
        r = g.ask("What is the API limit for Pro?")
        m = g.cfg["models"]["large"]
        expect = r["input_tokens"] / 1e6 * m["usd_per_m_input"] + r["output_tokens"] / 1e6 * m["usd_per_m_output"]
        self.assertAlmostEqual(r["cost_usd"], expect)

    def test_simulation_is_deterministic(self):
        a = Gateway(use_cache=False).ask("Pro vs Team storage?")
        b = Gateway(use_cache=False).ask("Pro vs Team storage?")
        self.assertEqual(
            (a["model"], a["correct"], round(a["latency_ms"], 6)), (b["model"], b["correct"], round(b["latency_ms"], 6))
        )


class TestRouterGeneralises(unittest.TestCase):
    def test_unseen_phrasings_accuracy(self):
        """The saved router must stay above 80% on the held-out tricky phrasings (it scores 87%)."""
        g = Gateway(use_cache=False)
        te = [(t, q["difficulty"] == "hard") for q in g.questions for t in q["test_variants"]]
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
