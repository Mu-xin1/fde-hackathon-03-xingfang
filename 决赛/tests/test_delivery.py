"""Offline tests for CLI, customer isolation and the same routes used by the UI."""
import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from generate_deliverables import generate_all_files
from server import route

DATA = Path(__file__).resolve().parents[1] / "data"


class DeliveryTest(unittest.TestCase):
    def setUp(self):
        self.payload = json.loads((DATA / "public.json").read_text(encoding="utf-8"))
        self.store = dict(self.payload, visit_records=self.payload["visit_records"][:1])

    def test_route_and_cli_consistency_without_credentials(self):
        with tempfile.TemporaryDirectory() as directory, patch("core.llm_task_loop.get_llm_config", side_effect=AssertionError):
            snapshot = generate_all_files(DATA / "public.json", directory)
            web = route("/api/generate", {"payload":self.store})
            self.assertEqual(web["materials"]["single_store_cards"], snapshot["baseline_output"]["single_store_cards"])
            revised = route("/api/mutate", {"payload":self.store})
            after = route("/api/generate", {"payload":revised, "previous":web["materials"]})
            self.assertEqual(after["diff"],snapshot["before_after_diff"]["diff_rows"])
            self.assertIn("避开高峰",after["markdown"])
            self.assertIn("需先确认分工",web["markdown"])

    def test_refuse_mixed_cli_destination(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "result"
            generate_all_files(DATA / "public.json",target)
            saved = {p.name:p.read_bytes() for p in target.iterdir()}
            path = Path(directory) / "single.json"
            path.write_text(json.dumps(self.store), encoding="utf-8")
            with self.assertRaisesRegex(ValueError,"不同批次"):
                generate_all_files(path,target)
            self.assertEqual(saved,{p.name:p.read_bytes() for p in target.iterdir()})
            generate_all_files(path,Path(directory) / "other")
            self.assertFalse(any((Path(directory) / "other").glob("04*")))

    def test_multi_customer_isolation(self):
        with tempfile.TemporaryDirectory() as directory:
            item = self.store["visit_records"][0]
            self.store["visit_records"].append(dict(item,id="C-2",text="面包店晚高峰只有一人，无法切网页。"))
            src = Path(directory) / "multi.json"
            src.write_text(json.dumps(self.store),encoding="utf-8")
            out = Path(directory) / "out"
            generate_all_files(src,out)
            for i,name,excluded in [(1,"茶饮店","面包店"),(2,"面包店","茶饮店")]:
                txt = (out / ("customer-%02d" % i) / "snapshot_before_after.json").read_text(encoding="utf-8")
                self.assertIn(name,txt)
                self.assertNotIn(excluded,txt)

    def test_no_wrong_role_at_api(self):
        chain = dict(self.payload, visit_records=self.payload["visit_records"][1:])
        self.assertNotIn("新人练习",route("/api/generate", {"payload":chain})["markdown"])
        with self.assertRaisesRegex(ValueError, "单店"):
            route("/api/score", {"payload":chain,"answer":"test"})
        with self.assertRaisesRegex(ValueError, "一位客户"):
            route("/api/generate",{"payload":self.payload})

    def test_signals_are_bound_to_this_record(self):
        other = {"S01":{"intent":"busy","quote":"未知门店无法操作"}}
        with self.assertRaises(ValueError):
            route("/api/score", {"payload":self.store,"answer":"test","signals":other})

    def test_mutation_does_not_change_source(self):
        source = copy.deepcopy(self.store)
        changed = route("/api/mutate", {"payload":self.store})
        self.assertNotEqual(changed,self.store)
        self.assertEqual(self.store, source)
        self.assertEqual(changed,route("/api/mutate",{"payload":changed}))

