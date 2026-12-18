"""Question routing and claim boundaries for live visits."""
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from core.fde_engine import apply_standard_s01_mutation
from core.llm_task_loop import TaskLoopRunner
from core.visit_questions import respond


class OwnerQuestionsTest(unittest.TestCase):
    def setUp(self):
        self.data = json.loads((Path(__file__).resolve().parents[1] / "data/public.json").read_text(encoding="utf-8"))

    def ask(self, question):
        result = respond(self.data, question, {})
        self.assertEqual(set(result), {"response", "next_action", "source", "refs"})
        self.assertEqual(result["source"], "LOCAL_FALLBACK")
        self.assertGreater(len(result["next_action"]), 3)
        self.assertIn("S01", result["refs"])
        return result

    def test_official_question(self):
        result = self.ask(self.data["training_prompt"]["text"])
        for term in ["不用更换收银机", "网页", "手动核销", "自动抵扣", "没有验证结果", "品牌", "版本", "接口权限"]:
            self.assertIn(term, result["response"])
        self.assertEqual(result["refs"], ["S01", "P01", "P02"])

    def test_combined_high_risk_is_local(self):
        with patch("core.visit_questions.TaskLoopRunner") as runner:
            result = respond(self.data, "给个报价，888 元行吗？三天能上线？支持某某POS自动减钱？",
                             {"api_key": "test"})
            runner.assert_not_called()
        for term in ["报价", "上线", "打通", "接口权限", "自动抵扣"]:
            self.assertIn(term, result["response"])
        self.assertNotIn("888", result["response"])
        self.assertNotIn("三天", result["response"])
        self.assertIn("P04", result["refs"])

    def test_steps_and_changed_peak(self):
        result = self.ask("店员到底要做几步？")
        for term in ["扫码", "建券", "有效期", "选会员", "手动核销"]:
            self.assertIn(term, result["response"])
        self.assertIn("错峰", self.ask("忙不过来，没空切网页怎么办？")["response"])
        self.data = apply_standard_s01_mutation(self.data)
        result = self.ask("怎么用券？")
        self.assertIn("高峰先不安排手动核销", result["response"])
        self.assertIn("错峰", result["next_action"])

    def test_missing_and_negative_evidence(self):
        self.data["product_cards"] = [{"id": "P03", "text": "CSV"}]
        result = self.ask("能发券核销吗，要换机吗？你给我个报价？")
        self.assertEqual(result["refs"], ["S01"])
        for phrase in ["不用更换", "店员在网页", "少量熟客"]:
            self.assertNotIn(phrase, result["response"])
        self.data["product_cards"] = [
            {"id": "P01", "text": "不支持扫码登记会员和独立网页建券、设有效期、向选定会员发放。"},
            {"id": "P02", "text": "网页手动核销已停用。"}
        ]
        result = self.ask("怎么发券？怎么核销？")
        self.assertIn("先不安排", result["response"])
        self.assertNotIn("店员在网页", result["response"])

    def test_unknown_and_partial_unsupported(self):
        for question in ["能对宠物过敏吗？", "能在微信小程序发券吗？"]:
            result = self.ask(question)
            self.assertIn("产品负责人", result["next_action"])
            self.assertIn("核实", result["response"])

    def test_model_only_classifies_and_cannot_author_terms(self):
        runner = TaskLoopRunner(lambda *_: '{"choice":"price","quote":"开销"}')
        with patch("core.visit_questions.TaskLoopRunner", return_value=runner):
            result = respond(self.data, "开销如何？", {"api_key": "test"})
        self.assertEqual(result["source"], "MOCK_LLM_WITH_QUALITY_GATE")
        self.assertIn("商务", result["response"])
        runner = TaskLoopRunner(lambda *_: '{"choice":"price","quote":"乱写","answer":"只要十元"}')
        with patch("core.visit_questions.TaskLoopRunner", return_value=runner):
            result = respond(self.data, "开销如何？", {"api_key": "test"})
        self.assertEqual(result["source"], "LOCAL_FALLBACK")
        self.assertNotIn("十元", result["response"])

    def test_replay_signals_and_unsupported_context(self):
        signals = {"S01": {"intent": "busy", "quote": "午间高峰"}}
        result = respond(self.data, "我们怎么试用？", {}, signals)
        self.assertIn("错峰", result["response"])
        with self.assertRaises(ValueError):
            respond(self.data, "", {})
        self.data["visit_records"] = self.data["visit_records"][1:]
        with self.assertRaises(ValueError):
            self.ask("怎么用？")


if __name__ == "__main__":
    unittest.main()
