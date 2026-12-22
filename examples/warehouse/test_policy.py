"""Host checks for the synthetic warehouse policy, independent of Chartmaker."""

from datetime import datetime, timedelta, timezone
import unittest

from policy import WAIT_SECONDS, classify, decide, elapsed_seconds, has_bad_link, observe


class WarehousePolicyTests(unittest.TestCase):
    def test_bad_links(self):
        cases = (
            ([], [], False),
            (["box-a", "box-a"], [], False),
            ([None], [], True),
            (["box-away"], [], True),
            (["box-a"], ["box-b"], True),
        )
        for parcels, foreign, expected in cases:
            with self.subTest(parcels=parcels, foreign=foreign):
                batch = dict(bins=["box-a", "box-b"], parcels=parcels, foreign=foreign)
                self.assertEqual(has_bad_link(batch), expected)
        for key in (None, "", "  "):
            with self.subTest(matching_blank=key):
                self.assertTrue(has_bad_link(dict(bins=[key], parcels=[key], foreign=[])))

    # @chartmaker: warehouse.structure role=test
    def test_unknown_observation(self):
        for stage in ("queue", "detail"):
            with self.subTest(stage=stage):
                self.assertEqual(observe(None, stage), {
                    "stage": stage,
                    "observed": False,
                    "has_bins": False,
                    "has_parcels": False,
                    "bad_link": False,
                    "uncovered": False,
                })
                self.assertEqual(classify(None, stage), "unknown")

    # @chartmaker: warehouse.structure role=test
    def test_queue_and_detail_classification(self):
        cases = (
            ([], [], [], "empty", "empty"),
            (["box-a"], [], [], "partial", "partial"),
            ([], ["box-a"], [], "partial", "partial"),
            (["box-a"], [None], [], "broken", "broken"),
            (["box-a"], ["box-away"], [], "broken", "broken"),
            (["box-a"], ["box-a"], ["box-a"], "broken", "broken"),
            (["box-a"], ["box-a", "box-a"], [], "complete", "complete"),
            (["box-a", "box-b"], ["box-a", "box-a"], [], "complete", "broken"),
            (["box-a", "box-b"], ["box-a", "box-b"], [], "complete", "complete"),
        )
        for bins, parcels, foreign, queue_state, detail_state in cases:
            batch = dict(bins=bins, parcels=parcels, foreign=foreign)
            with self.subTest(batch=batch):
                self.assertEqual(classify(batch, "queue"), queue_state)
                self.assertEqual(classify(batch, "detail"), detail_state)

    # @chartmaker: warehouse.structure role=test
    def test_observation_flags(self):
        batch = dict(bins=["box-a", "box-b"], parcels=["box-a"], foreign=[])
        self.assertEqual(observe(batch, "queue"), {
            "stage": "queue",
            "observed": True,
            "has_bins": True,
            "has_parcels": True,
            "bad_link": False,
            "uncovered": False,
        })
        self.assertEqual(observe(batch, "detail"), {
            "stage": "detail",
            "observed": True,
            "has_bins": True,
            "has_parcels": True,
            "bad_link": False,
            "uncovered": True,
        })
        batch["parcels"].append(None)
        self.assertTrue(observe(batch, "queue")["bad_link"])
        self.assertTrue(observe(batch, "detail")["bad_link"])

    # @chartmaker: warehouse.structure role=test
    def test_invalid_stage(self):
        for stage in ("other", "", None):
            with self.subTest(stage=stage), self.assertRaises(ValueError):
                observe(None, stage)

    # @chartmaker: warehouse.action role=test
    def test_action_boundary(self):
        self.assertEqual(WAIT_SECONDS, 259200)
        outcomes = {
            "unknown": ("wait", "wait"),
            "empty": ("wait", "skip"),
            "partial": ("wait", "review"),
            "broken": ("wait", "review"),
            "complete": ("advance", "advance"),
        }
        for state, (before, due) in outcomes.items():
            with self.subTest(state=state):
                self.assertEqual(decide(state, 0), before)
                self.assertEqual(decide(state, WAIT_SECONDS - 1), before)
                self.assertEqual(decide(state, WAIT_SECONDS), due)
                self.assertEqual(decide(state, WAIT_SECONDS + 1), due)

    # @chartmaker: warehouse.action role=test
    def test_elapsed_uses_actual_time_and_whole_seconds(self):
        arrival = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
        cases = (
            (timedelta(), 0),
            (timedelta(seconds=WAIT_SECONDS, microseconds=-1), WAIT_SECONDS - 1),
            (timedelta(seconds=WAIT_SECONDS), WAIT_SECONDS),
            (timedelta(seconds=WAIT_SECONDS, microseconds=999999), WAIT_SECONDS),
        )
        for duration, expected in cases:
            now = (arrival + duration).astimezone(timezone(timedelta(hours=8)))
            with self.subTest(now=now):
                self.assertEqual(elapsed_seconds(arrival, now), expected)
        self.assertEqual(decide("partial", elapsed_seconds(arrival, arrival + cases[1][0])), "wait")
        self.assertEqual(decide("partial", elapsed_seconds(arrival, arrival + cases[2][0])), "review")

    # @chartmaker: warehouse.action role=test
    def test_invalid_action_inputs(self):
        for state in ("other", "", None):
            with self.subTest(state=state), self.assertRaises(ValueError):
                decide(state, 0)
        for elapsed in (-1, 0.0, None, True, "0"):
            with self.subTest(elapsed=elapsed), self.assertRaises(ValueError):
                decide("unknown", elapsed)

    # @chartmaker: warehouse.action role=test
    def test_invalid_time_inputs(self):
        aware = datetime(2026, 1, 1, tzinfo=timezone.utc)
        naive = aware.replace(tzinfo=None)
        for arrival, now in ((naive, aware), (aware, naive), (aware, aware - timedelta(microseconds=1))):
            with self.subTest(arrival=arrival, now=now), self.assertRaises(ValueError):
                elapsed_seconds(arrival, now)
        with self.assertRaises(TypeError):
            elapsed_seconds(None, aware)
