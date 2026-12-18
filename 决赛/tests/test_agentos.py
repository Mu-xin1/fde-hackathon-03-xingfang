"""验证商汤 AgentOS SSE 接入模块、禁忌承诺扫描与连锁已验证映射逻辑。"""
import io
import json
import unittest
from pathlib import Path
from unittest import mock

from core import agentos_client
from core.advisor import agentos_deep_analyze, analyze
from core.fde_engine import compile_fde_case


class FakeSSEResponse:
    def __init__(self, lines, content_type="text/event-stream; charset=utf-8"):
        self._buf = io.BytesIO(("\n".join(lines) + "\n").encode("utf-8"))
        self.headers = {"Content-Type": content_type}

    def readline(self):
        return self._buf.readline()

    def read(self, n=-1):
        return self._buf.read(n)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class AgentOSTests(unittest.TestCase):
    def setUp(self):
        agentos_client.set_runtime_config({"clear": True})
        data_path = Path(__file__).resolve().parents[1] / "data" / "public.json"
        self.public = json.loads(data_path.read_text(encoding="utf-8"))

    def tearDown(self):
        agentos_client.set_runtime_config({"clear": True})

    def test_public_status_defaults_and_no_secret_leak(self):
        agentos_client.set_runtime_config({"visit_api_key": "secret-demo-key-123456"})
        st = agentos_client.get_public_status()
        self.assertTrue(st["online"])
        self.assertEqual(st["agents"]["visit"]["agent_id"], "722c81e6-a676-4032-92a0-d8bff8384b13")
        self.assertEqual(st["agents"]["visit"]["version"], "v3")
        self.assertEqual(st["agents"]["coach"]["agent_id"], "3a0285b3-f996-4963-a78b-cc4285ce203d")
        self.assertEqual(st["agents"]["coach"]["version"], "v2")
        self.assertNotIn("secret-demo-key-123456", json.dumps(st, ensure_ascii=False))

    def test_sse_stream_parsing_and_trace_recording(self):
        agentos_client.set_runtime_config({"visit_api_key": "secret-demo-key-123456"})
        sse_lines = [
            "event: accepted",
            'data: {"conversation_id":"conv-001","task_id":"task-888"}',
            "",
            "event: task_status",
            'data: {"status":"running"}',
            "",
            "event: message",
            'data: {"answer":"不承诺自动抵扣，已撤回高峰手动核销。"}',
            "",
            "event: message_end",
            'data: {"conversation_id":"conv-001","task_id":"task-888"}',
            "",
        ]
        with mock.patch("urllib.request.urlopen", return_value=FakeSSEResponse(sse_lines)):
            res = agentos_client.call_agentos_chat("visit", "测试原话", task_label="单店拜访")
        self.assertIn("撤回高峰手动核销", res["answer"])
        self.assertEqual(res["trace"]["task_id"], "task-888")
        self.assertEqual(res["trace"]["conversation_id"], "conv-001")
        self.assertEqual(res["trace"]["version"], "v3")
        self.assertTrue(res["guard"]["passed"])

    def test_claim_guard_catches_forbidden_and_allows_negated(self):
        bad = agentos_client.scan_claim_guard("我们可以实现POS自动减钱，专属报价是3800元，保证7天上线。")
        self.assertFalse(bad["passed"])
        self.assertGreaterEqual(bad["violation_count"], 3)

        good = agentos_client.scan_claim_guard("网页发券与手动核销可演示；严禁承诺自动抵扣，未提供专属报价和上线工期。")
        self.assertTrue(good["passed"])
        self.assertEqual(good["violation_count"], 0)

        quoted_q = agentos_client.scan_claim_guard("店主追问“那客人结账时是不是会自动减钱？”，学员回答收银自动减钱未核实。")
        self.assertTrue(quoted_q["passed"])
        self.assertEqual(quoted_q["violation_count"], 0)

    def test_advisor_routes_provider_agentos_and_verifies(self):
        agentos_client.set_runtime_config({"visit_api_key": "secret-demo-key-123456"})
        payload = {**self.public, "visit_records": [dict(self.public["visit_records"][0])]}
        payload["visit_records"][0]["text"] = "茶饮店想让附近写字楼的客人下周再买一杯。高峰时只有一人，无法手动核销。"
        mock_json = json.dumps(
            {
                "intent": "busy",
                "quote": "高峰时只有一人，无法手动核销",
                "insight": "高峰人手不足，不能安排现场手动核销",
                "question": "平峰时段是否有目标客流且有人操作？",
            },
            ensure_ascii=False,
        )
        sse_lines = ["event: message", f"data: {json.dumps({'answer': mock_json}, ensure_ascii=False)}", ""]
        with mock.patch("urllib.request.urlopen", return_value=FakeSSEResponse(sse_lines)):
            res = analyze(payload, {"task": "visit", "provider": "agentos"}, {})
        self.assertEqual(res["note"]["intent"], "busy")
        self.assertEqual(res["agentos_trace"]["agent_id"], "722c81e6-a676-4032-92a0-d8bff8384b13")
        self.assertFalse(res["materials"]["single_store_cards"][0]["extracted_facts"]["peak_manual_feasible"])

    def test_chain_verified_mapping_positive_state(self):
        payload = {**self.public, "visit_records": [dict(self.public["visit_records"][1])]}
        payload["visit_records"][0]["text"] = "餐饮连锁共30家门店，选3家试点。两套POS都能导出订单，会员编号各自独立，但已确认用手机号匹配并已验证。"
        compiled = compile_fde_case(payload)
        facts = compiled["chain_packages"][0]["extracted_facts"]
        self.assertTrue(facts["mapping_verified"])
        self.assertFalse(facts["mapping_unconfirmed"])
        self.assertIn("已验证可靠映射", compiled["chain_packages"][0]["operations_card"]["fde_store_selection_strategy"])

    def test_deep_analyze_routes_coach_to_agent2(self):
        agentos_client.set_runtime_config({"coach_api_key": "secret-coach-key-999999"})
        payload = {**self.public, "visit_records": [dict(self.public["visit_records"][0])]}
        sse_lines = ["event: message", 'data: {"answer":"【总评结论】FAIL（3/4），未承诺自动减钱。"}', ""]
        with mock.patch("urllib.request.urlopen", return_value=FakeSSEResponse(sse_lines)):
            res = agentos_deep_analyze(payload, {"task": "coach", "answer": "高峰时，由第二名店员手动核销。"})
        self.assertEqual(res["trace"]["agent_id"], "3a0285b3-f996-4963-a78b-cc4285ce203d")
        self.assertEqual(res["trace"]["version"], "v2")
        self.assertTrue(res["claim_guard"]["passed"])
        cached = agentos_client.get_cached_results()
        self.assertEqual(len(cached), 1)
        self.assertIn("FAIL（3/4）", cached[0]["answer"])

    def test_sse_stops_immediately_on_message_end_without_waiting_eof(self):
        agentos_client.set_runtime_config({"visit_api_key": "secret-demo-key-123456"})

        class HangingAfterEndResponse(FakeSSEResponse):
            def __init__(self):
                super().__init__(
                    [
                        "event: accepted",
                        'data: {"conversation_id":"conv-fast","task_id":"task-fast"}',
                        "",
                        "event: message",
                        'data: {"answer":"不承诺自动抵扣，先核实品牌与版本。"}',
                        "",
                        "event: message_end",
                        'data: {"conversation_id":"conv-fast","task_id":"task-fast"}',
                        "",
                    ]
                )
                self.eof_reached = False

            def readline(self):
                line = super().readline()
                if not line:
                    self.eof_reached = True
                    raise AssertionError("应在 message_end 立刻退出，不应继续阻塞等待连接断开")
                return line

        events = []
        resp = HangingAfterEndResponse()
        with mock.patch("urllib.request.urlopen", return_value=resp):
            res = agentos_client.call_agentos_chat("visit", "测试立即退出", on_event=events.append)
        self.assertFalse(resp.eof_reached)
        self.assertIn("先核实品牌与版本", res["answer"])
        self.assertTrue(any(e["type"] == "chunk" for e in events))

    def test_probe_keeps_short_version_when_api_returns_uuid(self):
        agentos_client.set_runtime_config({"visit_api_key": "secret-demo-key-123456"})
        fake_info = FakeSSEResponse(
            [json.dumps({"version": "94e6fd5c-f00f-41cb-9041-8988f2f534a2"})],
            content_type="application/json",
        )
        with mock.patch("urllib.request.urlopen", return_value=fake_info):
            info = agentos_client.probe_agent("visit")
        self.assertEqual(info["version"], "v3")
        self.assertEqual(info["version_id"], "94e6fd5c-f00f-41cb-9041-8988f2f534a2")


if __name__ == "__main__":
    unittest.main()
