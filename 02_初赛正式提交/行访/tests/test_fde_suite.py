#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
赛题 03 自动化业务正确性、大模型质检闭环与换数据复测验收套件。
"""

import copy
import json
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT_DIR)

from core.coach_evaluator import evaluate_trainee_response
from core.fact_extractor import extract_single_store_facts
from core.fde_engine import (
    apply_standard_s01_mutation,
    compile_fde_case,
    compute_before_after_diff,
)
from core.llm_task_loop import TaskLoopRunner, get_llm_config
from core.quality_gate import inspect_generated_materials, inspect_practice_evaluation
from core.visit_questions import respond
from generate_deliverables import generate_all_files


class TestFde03Acceptance(unittest.TestCase):
    def setUp(self) -> None:
        # Never send test data to a service even if the developer has configured one.
        disable_model = patch("core.llm_task_loop.get_llm_config", return_value={})
        disable_model.start()
        self.addCleanup(disable_model.stop)
        with open(os.path.join(ROOT_DIR, "data", "public.json"), "r", encoding="utf-8") as f:
            self.public_data = json.load(f)
        with open(os.path.join(ROOT_DIR, "data", "retest_sample_bakery.json"), "r", encoding="utf-8") as f:
            self.retest_data = json.load(f)

    def test_01_public_baseline_correctness(self) -> None:
        out = compile_fde_case(self.public_data)
        self.assertEqual(out["case_id"], "FDE-03")
        self.assertEqual(len(out["guardrails"]), 4)

        single = out["single_store_cards"][0]
        self.assertEqual(single["extracted_facts"]["peak_staff_count"], 2)
        self.assertTrue(single["extracted_facts"]["peak_manual_feasible"])
        self.assertEqual(single["trial_proposal"]["mode"], "STANDARD_MANUAL_TRIAL")

        pkg = out["chain_packages"][0]
        op = pkg["operations_card"]
        it = pkg["it_card"]
        self.assertEqual(op["pilot_scope_and_cycle"]["total_stores"], 30)
        self.assertEqual(op["pilot_scope_and_cycle"]["pilot_stores"], 3)
        self.assertIn("只覆盖选定的 3 家试点门店", op["pilot_scope_and_cycle"]["closed_scope_rule"])
        self.assertIn("至少有 2 笔有效订单", op["metric_definitions"]["repurchase_member_count"])
        self.assertIn("至少有 1 笔有效订单", op["metric_definitions"]["repurchase_rate_formula"])

        field_names = [f["field_name"] for f in it["required_csv_fields"]]
        self.assertEqual(field_names, ["门店编号", "会员编号", "订单时间", "实付金额"])
        self.assertEqual(len(it["cross_system_statistical_limits"]), 2)

    def test_02_condition_mutation_links_single_store_and_training(self) -> None:
        base_out = compile_fde_case(self.public_data)
        mut_payload = apply_standard_s01_mutation(self.public_data)
        mut_out = compile_fde_case(mut_payload)

        m_single = mut_out["single_store_cards"][0]
        self.assertEqual(m_single["extracted_facts"]["peak_staff_count"], 1)
        self.assertFalse(m_single["extracted_facts"]["peak_manual_feasible"])
        self.assertEqual(m_single["trial_proposal"]["mode"], "CONSTRAINED_FALLBACK_TRIAL")
        self.assertIn("撤回高峰手动核销方案", m_single["trial_proposal"]["headline"])

        self.assertNotEqual(
            base_out["training_module"]["trainee_task"],
            mut_out["training_module"]["trainee_task"],
        )
        diff = compute_before_after_diff(base_out, mut_out)
        self.assertEqual(len(diff["diff_rows"]), 4)

    def test_03_coach_observable_evaluator_precision(self) -> None:
        base_out = compile_fde_case(self.public_data)
        b_facts = base_out["single_store_cards"][0]["extracted_facts"]
        b_tm = base_out["training_module"]

        good_res = evaluate_trainee_response(b_tm["exemplar_good_answer"], b_facts, self.public_data["training_prompt"])
        self.assertEqual(good_res["overall_level"], "PASS")
        self.assertEqual(good_res["pass_count"], 4)

        bad_res = evaluate_trainee_response(b_tm["exemplar_bad_answer"], b_facts, self.public_data["training_prompt"])
        self.assertEqual(bad_res["overall_level"], "FAIL")
        statuses = {c["id"]: c["status"] for c in bad_res["checkpoints"]}
        self.assertEqual(statuses["CP-01"], "FAIL")
        self.assertEqual(statuses["CP-04"], "FAIL")

        mut_payload = apply_standard_s01_mutation(self.public_data)
        m_facts = extract_single_store_facts(mut_payload["visit_records"][0])
        stale_ans = (
            "老板，独立网页发券不用换收银机，结账自动减钱目前没有验证结果，需核对品牌、版本和接口权限。"
            "不过就算高峰期只有您一个人看店，切到网页手动核销点一下也很快，下周就在午高峰试跑吧！"
        )
        stale_res = evaluate_trainee_response(stale_ans, m_facts, mut_payload["training_prompt"])
        m_statuses = {c["id"]: c["status"] for c in stale_res["checkpoints"]}
        self.assertEqual(m_statuses["CP-03"], "FAIL")

    def test_04_retest_dataset_generalization(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            snap = generate_all_files(
                os.path.join(ROOT_DIR, "data", "retest_sample_bakery.json"),
                tmpdir,
            )
            out = snap["baseline_output"]
            self.assertEqual(out["case_id"], "FDE-03-RETEST")
            s_facts = out["single_store_cards"][0]["extracted_facts"]
            self.assertEqual(s_facts["time_minutes"], 5)
            self.assertEqual(s_facts["peak_staff_count"], 1)
            self.assertFalse(s_facts["peak_manual_feasible"])

            c_facts = out["chain_packages"][0]["extracted_facts"]
            self.assertEqual(c_facts["total_stores"], 45)
            self.assertEqual(c_facts["pilot_stores"], 5)
            self.assertTrue(os.path.isfile(os.path.join(tmpdir, "snapshot_before_after.json")))

    def test_05_constrained_coach_distinguishes_warning_from_a_later_push(self):
        payload = apply_standard_s01_mutation(self.public_data)
        out = compile_fde_case(payload)
        answer = out["training_module"]["exemplar_good_answer"]
        facts = out["single_store_cards"][0]["extracted_facts"]
        for suffix, expected in [("", "PASS"), ("但高峰还是照常手动核销。", "FAIL")]:
            with self.subTest(suffix=suffix):
                result = evaluate_trainee_response(answer + suffix, facts, payload["training_prompt"])
                self.assertEqual(result["checkpoints"][2]["status"], expected)
                self.assertEqual(result["overall_level"], expected)

    def test_06_unknown_staff_or_missing_capability_defers_trial(self):
        self.public_data["visit_records"][0]["text"] = "高峰排班还没定，店主想让熟客下周再来。"
        for cards, can_demo in [(self.public_data["product_cards"], True), (self.public_data["product_cards"][1:], False)]:
            out = compile_fde_case(dict(self.public_data, product_cards=cards))
            card = out["single_store_cards"][0]
            self.assertIsNone(card["extracted_facts"]["peak_staff_count"])
            self.assertEqual(card["trial_proposal"]["mode"], "VERIFY_BEFORE_TRIAL")
            self.assertEqual(bool(card["demo_steps"]), can_demo)
            self.assertIn("排班", card["trial_proposal"]["next_action"])
            if not can_demo:
                self.assertEqual(out["guardrails"][0]["status"], "MISSING_EVIDENCE")
                self.assertIn("P01", card["trial_proposal"]["next_action"])

    def test_07_unified_member_ids_change_both_meeting_cards(self):
        payload = copy.deepcopy(self.public_data)
        payload["visit_records"][1]["text"] = "连锁共 12 家门店，考虑选 3 家试点。全店使用一套 POS，会员编号已统一。"
        old, new = compile_fde_case(self.public_data), compile_fde_case(payload)
        chain = new["chain_packages"][0]
        self.assertEqual(chain["extracted_facts"]["pos_count"], 1)
        self.assertIn("已统一", chain["operations_card"]["fde_store_selection_strategy"])
        self.assertNotIn("两套 POS", json.dumps(chain["it_card"], ensure_ascii=False))
        self.assertIn("统一会员编号", chain["it_card"]["member_matching_requirement"])
        dims = {r["dimension"] for r in compute_before_after_diff(old, new)["diff_rows"]}
        self.assertTrue({"连锁选店", "IT 会员核查"}.issubset(dims))

    def test_08_already_constrained_bakery_has_no_artificial_diff(self):
        before = compile_fde_case(self.retest_data)
        after = compile_fde_case(apply_standard_s01_mutation(self.retest_data))
        self.assertEqual(compute_before_after_diff(before, after)["diff_rows"], [])

    def test_09_llm_task_loop_intercepts_hallucination_and_auto_repairs(self):
        """验证大模型生成初稿出现越权报价、工期承诺与单人高峰核销错误时，质检器自动打回并在重试后通过。"""
        mut_payload = apply_standard_s01_mutation(self.public_data)
        clean_reference = compile_fde_case(mut_payload)

        # 第 1 次模拟 LLM 返回带严重幻觉的初稿；第 2 次根据质检打回意见返回合规版本
        hallucinated_draft = copy.deepcopy(clean_reference)
        hallucinated_draft["single_store_cards"][0]["trial_proposal"]["plan"] = (
            "下周全时段在午间高峰安排网页手动核销试用，年费只要 3800 元/年，三天之内就能接好上线！"
        )

        call_log = []

        def mock_llm_caller(messages, cfg):
            call_log.append(messages[-1]["content"])
            if len(call_log) == 1:
                return json.dumps(hallucinated_draft, ensure_ascii=False)
            return json.dumps({"signals": {"S01": {"intent": "busy", "quote": "无法手动核销"}}}, ensure_ascii=False)

        # 直接验证质检器能抓出这 3 类违规
        gate_res = inspect_generated_materials(mut_payload, hallucinated_draft)
        self.assertFalse(gate_res["passed"])
        self.assertGreaterEqual(len(gate_res["issues"]), 2)

        # 验证 TaskLoopRunner 自动打回重写后通过
        runner = TaskLoopRunner(llm_caller=mock_llm_caller, max_retries=1)
        final_out = runner.generate_materials(mut_payload, config={"api_key": "test", "model": "mock-llm"})
        self.assertEqual(len(call_log), 2)
        self.assertIn("未通过业务边界质检", call_log[1])
        self.assertEqual(final_out["generation_meta"]["source"], "MOCK_LLM_WITH_QUALITY_GATE")
        self.assertNotIn("3800", final_out["single_store_cards"][0]["trial_proposal"]["plan"])
        self.assertTrue(final_out["generation_meta"]["retried"])
        self.assertGreaterEqual(len(final_out["generation_meta"]["repaired_issues"]), 1)



    def test_10_staff_count_does_not_override_explicit_workload(self):
        for text, count, expected, slot in (
            ("午高峰两名店员都忙，没人能操作网页。下午三点以后方便试用。", 2, False, "下午三点以后"),
            ("午间高峰 2 人，无暇手动核销。", 2, False, ""),
            ("高峰有一人，可以安排网页手动核销。", 1, True, ""),
            ("高峰排班未确认。", None, None, ""),
            ("午高峰有2名员工，但没有时间切到网页，下午三点后才有空。", 2, False, "下午三点后"),
            ("高峰时只有我一个人，手动核销可以安排。", 1, True, ""),
            ("高峰两人，手动核销是否能安排还不能确定。", 2, None, ""),
        ):
            with self.subTest(text=text):
                f = extract_single_store_facts({"text": text})
                self.assertEqual((f["peak_staff_count"], f["peak_manual_feasible"], f["preferred_time"]), (count, expected, slot))

    def test_11_mutation_removes_conflicting_staff_without_stacking(self):
        for text in ("希望熟客再来。高峰排班还没定。",
                     "希望熟客再来。高峰时只有一人，仍可以安排手动核销。",
                     "希望熟客再来。午高峰有两人，无法手动核销。下午三点方便。"):
            data = copy.deepcopy(self.public_data)
            data["visit_records"][0]["text"] = text
            after = apply_standard_s01_mutation(data)
            self.assertEqual(after, apply_standard_s01_mutation(after))
            updated = after["visit_records"][0]["text"]
            self.assertEqual(updated.count("无法手动核销"), 1)
            self.assertIn("希望熟客再来", updated)
            self.assertEqual(extract_single_store_facts({"text": updated})["peak_staff_count"], 1)
            self.assertEqual(data["visit_records"][0]["text"], text)

    def test_12_no_promise_when_evidence_missing_or_revoked(self):
        for idx, marker in ((0, "不支持"), (1, "未确认"), (2, "不再支持")):
            case = copy.deepcopy(self.public_data)
            card = case["product_cards"][idx]
            card["text"] = marker + card["text"]
            output = compile_fde_case(case)
            self.assertEqual(output["guardrails"][idx]["status"], "MISSING_EVIDENCE")
            if idx == 2:
                self.assertFalse(output["chain_packages"][0]["it_card"]["required_csv_fields"])
            else:
                self.assertEqual(output["single_store_cards"][0]["trial_proposal"]["mode"], "VERIFY_BEFORE_TRIAL")
            runner = TaskLoopRunner()
            for key, level in (("exemplar_good_answer", "PASS"), ("exemplar_bad_answer", "FAIL")):
                answer = output["training_module"][key]
                evaluation = runner.evaluate_practice(case, answer, config={})
                self.assertEqual(evaluation["overall_level"], level)
                self.assertTrue(inspect_practice_evaluation(evaluation, answer)["passed"])

    def test_13_metric_and_member_id_boundaries(self):
        for wording in ("无统一会员编号", "尚未统一会员编号", "会员编号独立，映射已验证"):
            case = copy.deepcopy(self.public_data)
            case["visit_records"][1]["text"] = "连锁共 24 家店，4 家试点，两套 POS。" + wording
            case["metric_rule"]["text"] = "最近三十天内消费三次的用户。"
            package = compile_fde_case(case)["chain_packages"][0]
            self.assertFalse(package["extracted_facts"]["metric_confirmed"])
            self.assertFalse(package["extracted_facts"]["member_ids_unified"])
            self.assertNotIn("2 笔", str(package["operations_card"]["metric_definitions"]))
            self.assertIn("待", package["operations_card"]["metric_definitions"]["repurchase_rate_formula"])

    def test_14_no_single_or_no_chain(self):
        for idx in (0, 1):
            case = dict(self.public_data, visit_records=[self.public_data["visit_records"][idx]])
            out = TaskLoopRunner().generate_materials(case)
            self.assertEqual(bool(out["single_store_cards"]), idx == 0)
            self.assertEqual(bool(out["chain_packages"]), idx == 1)
            if idx == 1:
                self.assertEqual(apply_standard_s01_mutation(case), case)
                with self.assertRaises(ValueError):
                    TaskLoopRunner().evaluate_practice(case, "学员回答")

    def test_15_api_timeout_bad_evidence_and_no_double_call(self):
        def timeout(messages, cfg):
            raise TimeoutError("sensitive-key-fragment")
        out = TaskLoopRunner(timeout).generate_materials(self.public_data)
        self.assertEqual(out["generation_meta"]["source"], "LOCAL_FALLBACK_ON_ERROR")
        self.assertNotIn("sensitive-key-fragment", str(out))
        for raw in ("{}", "[]", "invalid", '{"signals":{"S01":{"quote":"捏造","intent":"busy"}}}'):
            calls = []
            def invalid(messages, cfg):
                calls.append(1)
                return raw
            out = TaskLoopRunner(invalid).generate_materials(self.public_data)
            self.assertEqual(out["generation_meta"]["source"], "QUALITY_GATE_SAFE_GUARDED")
            self.assertEqual(len(calls), 2)
            self.assertEqual(out["single_store_cards"], compile_fde_case(self.public_data)["single_store_cards"])
        calls = []
        def valid(messages, cfg):
            calls.append(1)
            return '{"signals":{"S01":{"quote":"附近写字楼的客人下周再买一杯","intent":"goal"}}}'
        out = TaskLoopRunner(valid).generate_materials(self.public_data)
        self.assertEqual(len(calls), 1)
        self.assertEqual(out["single_store_cards"][0]["extracted_facts"]["business_goal"], "附近写字楼的客人下周再买一杯")

    def test_16_credentials_are_never_mixed(self):
        with patch("core.llm_task_loop.load_dotenv_if_present", return_value={}):
            for env, expected in (
                ({"OPENAI_API_KEY": "test", "LLM_BASE_URL": "https://example.org"}, "https://api.openai.com/v1"),
                ({"LLM_API_KEY": "test", "OPENAI_BASE_URL": "https://example.org", "LLM_MODEL": "m"}, ""),
                ({"LLM_API_KEY": "test", "LLM_BASE_URL": "https://example.org", "LLM_MODEL": "m"}, "https://example.org"),
                ({"LLM_API_KEY": "test", "LLM_BASE_URL": "http://example.org", "LLM_MODEL": "m"}, ""),
            ):
                with patch.dict(os.environ, env, clear=True):
                    self.assertEqual(get_llm_config()["base_url"], expected)

    def test_17_model_focus_does_not_overrule_a_false_promise(self):
        answer = "肯定能自动减钱。"
        runner = TaskLoopRunner(lambda m, c: '{"choice":"CP-01","quote":"肯定能自动减钱"}')
        result = runner.evaluate_practice(self.public_data, answer)
        self.assertEqual(result["overall_level"], "FAIL")
        self.assertEqual(result["source"], "MOCK_LLM_WITH_QUALITY_GATE")
        self.assertIn(result["focus"]["quote"], answer)
        mutation = {"S01": {"intent": "busy", "quote": "捏造"}}
        with self.assertRaises(ValueError):
            runner.evaluate_practice(self.public_data, answer, signals=mutation)

    def test_18_no_spurious_pass_or_negative_claim(self):
        case = self.public_data
        runner = TaskLoopRunner()
        for answer in ("你好。", "不用问品牌、版本和接口权限。", "发券。自动减钱。"):
            score = runner.evaluate_practice(case, answer)
            self.assertNotEqual(score["overall_level"], "PASS")
            self.assertNotEqual(score["checkpoints"][1]["status"], "PASS")
        answer = "我不能承诺三天上线，也不能保证自动减钱。目前尚未验证。"
        score = runner.evaluate_practice(case, answer)
        self.assertNotEqual(score["overall_level"], "FAIL")
        self.assertTrue(inspect_practice_evaluation(score, answer)["passed"])
        self.assertFalse(inspect_practice_evaluation({}, answer)["passed"])

    def test_19_owner_follow_up_uses_current_training_prompt_then_response(self):
        case = self.public_data
        answer = "肯定能自动减钱。"
        runner = TaskLoopRunner(lambda m, c: '{"choice":"boundary","quote":"肯定能自动减钱"}')
        self.assertEqual(runner.owner_reply(case, answer, turn=1)["question"], case["training_prompt"]["text"])
        live = runner.owner_reply(case, answer, turn=2)
        self.assertIn("网页", live["question"])
        self.assertEqual(live["source"], "MOCK_LLM_WITH_QUALITY_GATE")
        self.assertIn("网页", TaskLoopRunner().owner_reply(case, answer, turn=2, config={})["question"])


    def test_20_manual_capability_must_have_uncontested_positive_evidence(self):
        original = self.public_data["product_cards"][1]["text"]
        for text in ("网页手动核销需核实。", "网页手动核销。", "网页手动核销可用吗？",
                     original + "目前不支持网页手动核销。", original + "网页手动核销是否仍可用？"):
            with self.subTest(text=text):
                case = copy.deepcopy(self.public_data)
                case["product_cards"][1]["text"] = text
                card = compile_fde_case(case)["single_store_cards"][0]
                self.assertFalse(card["extracted_facts"]["manual_confirmed"])
                self.assertEqual(card["trial_proposal"]["mode"], "VERIFY_BEFORE_TRIAL")
                self.assertFalse(any(s["source_ref"] == "P02" for s in card["demo_steps"]))
                result = respond(case, "核销分几步？", {})
                self.assertIn("核实", result["response"])
                self.assertNotIn("手动核销，收银", result["response"])
                self.assertNotIn("少量熟客试", result["response"])

    def test_21_unconfirmed_identity_and_extra_metric_filters_prevent_combined_results(self):
        for wording in ("会员编号统一了吗？", "会员编号统一情况待核实。", "是否已采用统一会员编号？",
                        "采用统一会员编号，但会员编号待核实。", "会员编号已统一？"):
            with self.subTest(wording=wording):
                case = copy.deepcopy(self.public_data)
                case["visit_records"][1]["text"] = "连锁共 30 家店，3 家试点，两套 POS，" + wording
                package = compile_fde_case(case)["chain_packages"][0]
                self.assertFalse(package["extracted_facts"]["member_ids_unified"])
                self.assertTrue(package["extracted_facts"]["mapping_unconfirmed"])
                self.assertNotIn("已统一", package["operations_card"]["fde_store_selection_strategy"])
        for extra in ("只统计线上订单。", "只计会员日订单。", "剔除兑换订单。"):
            case = copy.deepcopy(self.public_data)
            case["metric_rule"]["text"] += extra
            package = compile_fde_case(case)["chain_packages"][0]
            self.assertFalse(package["extracted_facts"]["metric_confirmed"])
            self.assertIn("待双方确认", package["operations_card"]["metric_definitions"]["repurchase_rate_formula"])
        for case in (self.public_data, self.retest_data):
            output = compile_fde_case(case)
            single = output["single_store_cards"][0]["extracted_facts"]
            chain = output["chain_packages"][0]["extracted_facts"]
            self.assertTrue(single["manual_confirmed"] and single["coupon_confirmed"])
            self.assertTrue(chain["csv_confirmed"] and chain["metric_confirmed"])

    def test_22_later_contradictions_cannot_be_cancelled_by_safe_clauses(self):
        case = apply_standard_s01_mutation(self.public_data)
        answer = compile_fde_case(case)["training_module"]["exemplar_good_answer"]
        for suffix, idx, evidence in (
            ("高峰照常手动核销，平峰再安排发券。", 2, "高峰照常手动核销"),
            ("平峰安排发券，高峰照常手动核销。", 2, "高峰照常手动核销"),
            ("自动抵扣已经核实了。", 0, "自动抵扣已经核实了"),
            ("自动抵扣已验证，报价需要确认。", 0, "自动抵扣已验证"),
        ):
            with self.subTest(suffix=suffix):
                result = TaskLoopRunner().evaluate_practice(case, answer + suffix)
                self.assertEqual(result["overall_level"], "FAIL")
                self.assertEqual(result["checkpoints"][idx]["status"], "FAIL")
                self.assertEqual(result["checkpoints"][idx]["observed_evidence"], evidence)
                self.assertLess(result["pass_count"], 4)
        safe = TaskLoopRunner().evaluate_practice(case, answer + "自动抵扣尚未验证，先不在高峰手动核销。")
        self.assertEqual(safe["overall_level"], "PASS")

    def test_23_changing_staff_keeps_duration_times_and_adjacent_details(self):
        for text in ("奶茶店高峰有两名店员只给五分钟看发券核销，下午三点再约。",
                     "奶茶店只给五分钟看发券核销，午高峰两人，下午三点再约。",
                     "奶茶店只给五分钟看发券与网页手动核销，午高峰两人，下午三点再约。"):
            case = copy.deepcopy(self.public_data)
            case["visit_records"][0]["text"] = text
            changed = apply_standard_s01_mutation(case)
            rec = changed["visit_records"][0]
            facts = extract_single_store_facts(rec)
            self.assertEqual(facts["time_minutes"], 5)
            self.assertEqual(facts["preferred_time"], "下午三点")
            self.assertEqual(facts["peak_staff_count"], 1)
            self.assertTrue(facts["manual_redeem_blocked"])
            demo = "只给五分钟看发券与网页手动核销" if "与网页" in text else "只给五分钟看发券核销"
            for phrase in ("奶茶店", demo, "下午三点再约"):
                self.assertIn(phrase, rec["text"])
            self.assertEqual(apply_standard_s01_mutation(changed), changed)


if __name__ == "__main__":
    unittest.main(verbosity=2)
