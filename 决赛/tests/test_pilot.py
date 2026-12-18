"""Regression checks for the pilot calculator. No network or writable data needed."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from core.pilot import calculate

HEADER = "门店编号,会员编号,订单时间,实付金额"
CUSTOM = HEADER + """
001,01,2026-11-01,10.20
001,01,2026-11-02,11.10
001,02,2026-11-04,12.00
002,01,2026-11-08,9.90
002,02,2026-12-01,9.90
001,,2026-11-01,18.00
"""


class PilotTest(unittest.TestCase):
    def test_sample_separates_pos_before_mapping(self):
        result = calculate({"pilot_count": 3})
        self.assertEqual(result["selected"], ["M01", "M02", "M03"])
        self.assertEqual(result["mode"], "pos")
        self.assertEqual(result["excluded"], {"范围外": 3, "退单或取消": 2})
        self.assertEqual([(g["repeat"], g["members"]) for g in result["groups"]], [(1, 3), (1, 3)])
        result = calculate({"pilot_count": 3, "mapped": True})
        self.assertEqual(result["groups"], [{"label": "映射后合计", "repeat": 3, "members": 5, "rate": 60.0}])
        self.assertEqual(result["daily"][0]["amount"], "40.00")

    def test_refund_and_day_policy(self):
        day = calculate({"pilot_count": 3, "mapped": True, "dedup": "days"})
        self.assertEqual(day["groups"][0]["repeat"], 2)
        store = calculate({"stores": ["M01"], "refund": "net"})
        self.assertEqual(store["groups"][0]["repeat"], 1)
        self.assertEqual(calculate({"stores": ["M01"]})["groups"][0]["repeat"], 0)
        self.assertEqual(calculate({"stores": ["M01"], "min_amount": "20"})["groups"][0]["members"], 1)

    def test_four_columns_isolate_stores_and_filter_nonmembers(self):
        result = calculate({"csv": "\ufeff" + CUSTOM, "stores": ["001", "002"]})
        self.assertEqual(result["mode"], "store")
        self.assertEqual(result["excluded"], {"非会员": 1, "范围外": 1})
        self.assertEqual([g["members"] for g in result["groups"]], [2, 1])
        self.assertFalse(result["has_status"])
        self.assertEqual(calculate({"csv": CUSTOM, "unified": True, "pilot_count": 2})["groups"][0]["members"], 2)

    def test_empty_month_empty_set_and_missing_count(self):
        for kwargs in ({"month": "2026-10", "pilot_count": 2}, {"stores": []}, {}):
            result = calculate(kwargs)
            self.assertFalse(result["groups"])
            self.assertIn("notice", result)
        self.assertEqual(len(calculate({"pilot_count": 5})["selected"]), 5)

    def test_single_pos_requires_store_identity_check(self):
        result = calculate({"single_pos": True, "pilot_count": 3})
        self.assertEqual(result["mode"], "store")
        self.assertEqual(len(result["groups"]), 3)
        orders = HEADER + ",POS\n01,A,2026-11-01,20,X\n02,A,2026-11-08,16,Y"
        with self.assertRaisesRegex(ValueError, "多套"):
            calculate({"csv": orders, "single_pos": True, "pilot_count": 2})

    def test_store_and_month_scope_validation(self):
        for config in ({"stores": ["M01", "M01"]}, {"month": "2026-13"}, {"stores": ["M09"]}):
            with self.assertRaises(ValueError):
                calculate(config)
        result = calculate({"month": "2026-12", "pilot_count": 3})
        self.assertEqual(result["daily"], [
            {"date": "2026-12-01", "store": "M01", "orders": 1, "amount": "26.00"}
        ])

    def test_reject_invalid_records(self):
        for bad in ("", "门店编号,会员编号", HEADER, HEADER + "\n01,A,2026-11-33,12",
                    HEADER + "\n01,A,2026-11-30,-10", HEADER + "\n01,A,2026-11-30,NaN",
                    HEADER + "\n01,A,2026-11-30,13.204", HEADER + "\n01,A,2026-11-30,11,22"):
            with self.subTest(text=bad), self.assertRaises(ValueError):
                calculate({"csv": bad, "pilot_count": 2})

    def test_verified_mapping_requires_coverage_and_one_to_one_keys(self):
        base = {"csv": HEADER + ",POS\n01,A,2026-11-01,20,X\n02,B,2026-11-08,16,Y",
                "mapped": True, "pilot_count": 2}
        mapping = "POS,会员编号,统一会员编号\nX,A,U\nY,B,U"
        with self.assertRaisesRegex(ValueError, "IT"):
            calculate(dict(base, mapping=mapping))
        for text in (mapping + "\nX,A,U2", mapping + "\nY,B2,U", mapping.replace("Y,B", "Y,C")):
            with self.assertRaises(ValueError):
                calculate(dict(base, mapping=text, verified=True))
        result = calculate(dict(base, mapping=mapping, verified=True))
        self.assertEqual(result["groups"][0]["rate"], 100.0)

    def test_duplicate_order_id_not_counted_twice(self):
        line = "\n01,A,2026-11-01,20,123"
        csv = HEADER + ",订单编号" + line
        result = calculate({"csv": csv + line, "pilot_count": 1})
        self.assertEqual(result["duplicates"], 1)
        self.assertEqual(result["groups"][0]["repeat"], 0)
        with self.assertRaisesRegex(ValueError, "冲突"):
            calculate({"csv": csv + line.replace(",20,", ",21,"), "pilot_count": 1})


if __name__ == "__main__":
    unittest.main()
