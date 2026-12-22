"""Host-side checks use the shared vectors without importing Chartmaker."""

import json
from pathlib import Path
import unittest

from lending import desk_offer, offer


class LoanTests(unittest.TestCase):
    # @chartmaker: library.loan.duration role=test
    def test_terms(self):
        vectors = Path(__file__).with_name("expected.json")
        for case in json.loads(vectors.read_text(encoding="utf-8"))["cases"]:
            for endpoint in (offer, desk_offer):
                with self.subTest(case=case["id"], endpoint=endpoint.__name__):
                    self.assertEqual(endpoint(**case["inputs"]), case["versions"]["A"]["result"])
