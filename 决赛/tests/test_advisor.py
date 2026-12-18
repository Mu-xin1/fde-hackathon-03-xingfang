"""Offline checks. No provider credentials or external calls required."""
import json
import unittest
from pathlib import Path
from unittest.mock import patch

import server
from core import advisor
from core.fact_extractor import extract_chain_facts


class AdvisorTests(unittest.TestCase):
    def setUp(self):
        self.sample = json.loads((Path(__file__).resolve().parents[1]/"data"/"public.json").read_text(encoding="utf-8"))
        self.config = {"base_url":"http://127.0.0.1:18716/v1", "model":"qwen-plus", "api_key":"fixture-only"}

    def payload(self, text, chain=False):
        return dict(self.sample, visit_records=[dict(self.sample["visit_records"][int(chain)], text=text)])

    def advise(self, text, intent, task="visit", quote=None, **extra):
        payload = self.payload(text if task in ("visit","chain") else "面包房想让上班族下周再来。", task=="chain")
        completion = json.dumps(dict(intent=intent,quote=quote or text,**extra),ensure_ascii=False)
        return server.route("/api/advice",dict(payload=payload,task=task,evidence=text,completion=completion))

    def test_destinations(self):
        for domain in ("dashscope.aliyuncs.com", "dashscope-intl.aliyuncs.com",
                       "ws-abc.cn-beijing.maas.aliyuncs.com","ws-abc.ap-southeast-1.maas.aliyuncs.com"):
            base = "https://"+domain+"/compatible-mode/v1"
            self.assertEqual(advisor.approved_target(dict(self.config,base_url=base)), base)
        for base in ("http://dashscope.aliyuncs.com/compatible-mode/v1","https://other.example/v1",
                     "https://dashscope.aliyuncs.com.other.example/compatible-mode/v1","http://localhost:8123/v1?token=whatever"):
            self.assertFalse(advisor.approved_target(dict(self.config,base_url=base)))
        self.assertFalse(advisor.approved_target(dict(self.config,model=self.config["api_key"])))
        self.assertFalse(advisor.approved_target({}))

    def test_preview_redacts_and_omits_records(self):
        with patch("core.advisor.default_chat_completion") as invoke:
            p=self.payload("咖啡店联系人 13800000000，邮箱 mock-inbox@example.org。希望学生回店。")
            pp=server.route("/api/advice",dict(payload=p,task="visit",prepare=True,previous={"notes":"历史纪要"},orders="订单明细"))
            body=json.dumps(pp,ensure_ascii=False)
            for item in ("13800000000","mock-inbox","历史纪要","订单明细",self.sample["visit_records"][1]["text"]):
                self.assertNotIn(item,body)
            self.assertIn("〔已隐藏〕",body)
            self.assertEqual(len(pp["messages"]),2)
            server.route("/api/generate",dict(payload=p))
            invoke.assert_not_called()

    def test_background_and_length(self):
        d=json.loads(advisor.prepare("review","等待时间更长了。","忙"*700)[1]["content"])
        self.assertEqual(len(d["background"]),600)
        self.assertNotIn("background",json.loads(advisor.prepare("ask","得花多少钱？","另一笔业务")[1]["content"]))
        self.assertNotIn("background",json.loads(advisor.prepare("visit","店主拒绝","其他客户")[1]["content"]))
        for item in ["","x"*4001,None]:
            with self.assertRaises(ValueError):
                advisor.prepare("visit",item)

    def test_changed_server_target_does_not_call(self):
        p=self.payload("社区店今天很忙。")
        b=dict(task="visit",invoke=True,target=self.config["base_url"],model=self.config["model"])
        with patch("core.advisor.default_chat_completion") as invoke:
            for key in ("model","target"):
                with self.assertRaises(ValueError):
                    advisor.analyze(p,dict(b,**{key:"changed"}),self.config)
            invoke.assert_not_called()

    def test_confirmation_is_single_call(self):
        p=self.payload("再降价就得倒贴了。")
        b=dict(task="visit",invoke=True,target=self.config["base_url"],model=self.config["model"])
        with patch("core.advisor.default_chat_completion",return_value="malformed") as invoke:
            with self.assertRaises(ValueError):
                advisor.analyze(p,b,self.config)
            invoke.assert_called_once()
        with patch("core.advisor.default_chat_completion",side_effect=RuntimeError("fixture-only")):
            with self.assertRaises(ValueError) as caught:
                advisor.analyze(p,b,self.config)
            self.assertNotIn("fixture-only",str(caught.exception))

    def test_wrong_record_or_unsupported_label(self):
        for quote,intent in (("别的门店","busy"),("回店","give_discount"),("忙","busy")):
            with self.assertRaises(ValueError):
                self.advise("店主说希望回店。",intent,quote=quote)

    def test_forbidden_generated_promises_do_not_reach_plan(self):
        r=self.advise("煎饼卖一个连燃气钱都收不回。","margin",
                      insight="收银机支持自动减钱",question="我保证三天上线，可以吗？",price="特价一万元")
        self.assertFalse(r["note"]["insight"] or r["note"]["question"])
        self.assertNotIn("特价一万",str(r))
        self.assertEqual(r["materials"]["single_store_cards"][0]["trial_proposal"]["mode"],"HOLD_MARGIN")

    def test_keep_decline_even_with_price_question(self):
        r=self.advise("以后别再联系我了，干这个我要掏多少？","price","ask",quote="干这个我要掏多少")
        self.assertEqual(r["note"]["reply"]["new_condition"],"decline")
        self.assertFalse(r["note"]["question"])

    def test_question_uses_explicit_timeline_over_background(self):
        n=self.advise("哪一天柜台上才能真的用起来？","busy","ask")["note"]
        self.assertEqual(n["intent"],"schedule")
        self.assertIn("交付",n["action"])

    def test_no_auto_redemption_inference(self):
        n=self.advise("老板明确不要求自动抵扣。","pos")["note"]
        self.assertEqual(n["intent"],"clarify")

    def test_do_not_treat_temporary_refusal_as_no_contact(self):
        n=self.advise("这季就不参加了，明年开春咱们再坐坐。","stop")["note"]
        self.assertEqual(n["intent"],"decline")
        self.assertFalse(n["question"])

    def test_restricted_staff_remains_restricted(self):
        r=self.advise("店主想让学生回店。高峰时只有一人，无法手动核销。","context",quote="店主想让学生回店")
        self.assertEqual(r["materials"]["single_store_cards"][0]["trial_proposal"]["mode"],"CONSTRAINED_FALLBACK_TRIAL")

    def test_activity_refusal_overrides_model_availability(self):
        for text in ("厨房忙。本次活动算我缺席。","今天很忙。这个试点我们不参与了。","店里最近很忙。不想搞优惠。"):
            result = self.advise(text, "busy")
            self.assertEqual(result["materials"]["single_store_cards"][0]["trial_proposal"]["mode"],"HOLD_DECLINE")
            self.assertFalse(result["note"]["question"])
            self.assertIn("拒绝",result["note"]["label"])
        n=self.advise("厨房正忙。这个月的活动算我缺席。","busy",quote="厨房正忙")["note"]
        self.assertIn("缺席",n["priority_quote"])
        for text in ("活动那天有人缺席，能不能换班？","不想搞优惠太大的券，先小范围试试。","顾客不参加会员日，想让他们再回来。"):
            card=server.route("/api/generate",dict(payload=self.payload(text)))["materials"]["single_store_cards"][0]
            self.assertNotEqual(card["trial_proposal"]["mode"],"HOLD_DECLINE")

    def test_busy_window_is_not_a_blanket_refusal(self):
        n=self.advise("早点高峰挪不出手，十点之后有人能帮忙。","manual")["note"]
        self.assertEqual(n["intent"],"busy")

    def test_scope_disambiguation(self):
        for text,n in [
            ("集团一共三十家门店，选三家试点，会员编号还没确认能否匹配。",3),
            ("连锁共30家，考虑选 3 家试点，至少有两笔订单才算复购。",3),
            ("总部共30家，首批东区三家、西区两家试点。",5),
            ("总部共30家，试点三家还是五家没定。",None),
            ("总部共30家，考虑选三家试点，还没定。",None),
            ("总部共30家，一家也没确认要试点。",None)]:
            p=self.payload(text,True)
            f=extract_chain_facts(p["visit_records"][0],p["product_cards"],p["metric_rule"])
            self.assertEqual(f["pilot_stores"],n,text)
            self.assertEqual(bool(f["scope_issue"]),n is None,text)
            if n is None:
                self.assertIn("尚未确定",f["scope_issue"])

    def test_quoted_scope_with_punctuation(self):
        n=self.advise("总部下有 18 家餐厅，先在同一套 POS 的 4 家餐厅做一轮。","context","chain",
                      total_quote="18 家餐厅",pilot_quote="先在同一套 POS 的 4 家餐厅做一轮。")["note"]
        self.assertIn("试点 4 家",n["action"])

    def test_partial_scope_and_mapping(self):
        r=self.advise("共有四十七家分店。首批东区三家，西区再加一家试跑。两边收钱的软件各自发号。","context","chain",
                      quote="两边收钱的软件各自发号",pilot_quote="东区三家")
        self.assertEqual(r["note"]["intent"],"mapping_uncertain")
        self.assertEqual(r["materials"]["chain_packages"][0]["extracted_facts"]["pilot_stores"],4)
        self.assertIn("分开统计",r["note"]["action"])

    def test_edited_without_model(self):
        text="卖得多了还是在亏。"
        with patch("core.advisor.default_chat_completion") as invoke:
            result=server.route("/api/advice",dict(payload=self.payload(text),task="visit",manualCorrection=True,
                completion=json.dumps({"intent":"margin","quote":"还是在亏","insight":"任意观点"})))
            invoke.assert_not_called()
            self.assertTrue(result["note"]["sales_corrected"])
            self.assertEqual(result["note"]["insight"],"")

    def test_coach_and_review(self):
        n=self.advise("我保证明天就能上线。","risk","coach",question="我保证明天上线？",score=100)["note"]
        self.assertIn("依据",n["question"])
        self.assertNotIn("score",n)
        n=self.advise("前面排队有人走了。","queue","review")["note"]
        self.assertIn("暂停",n["action"])


if __name__=="__main__":
    unittest.main()
