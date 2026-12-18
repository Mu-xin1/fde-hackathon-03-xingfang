"""Answer shop-owner questions from the current record and supported product scope."""
import re
import unicodedata

from .fde_engine import compile_fde_case
from .llm_task_loop import TaskLoopRunner
from .quality_gate import verify_signals
from .intent_ranker import suggest


INTENTS = {
    "replace": r"(?:换|改造|升级|改动|更换|重买|新买|另买).{0,5}(?:收银|机器|系统|pos)|(?:原来|现在|现有|旧).{0,6}(?:收银|机器|pos).{0,5}(?:保留|继续|还用|改吗)|(?:pos|收银机).{0,5}(?:更换|要换|得换|能用|还能用)|换机",
    "pos": r"自动.{0,8}(?:减|扣|抵|抹|算|优惠|打折|核销|用券)|减钱|减价|扣款|抵扣|抵钱|少收|结账|买单|结算|收款时|免操作|减免",
    "connect": r"对接|接入|打通|接得上|接上|连上|能接(?!着)|接不接|兼容|适配|接口|联动|同步|连通|支持.{0,6}(?:收银|pos)|pos.{0,8}(?:行吗|能用|支持|连接)|接哪些|接过|接了哪些",
    "price": r"报价|价格|价钱|费用|收费|付费|收钱|付钱|多少钱|多少[元块]|要价|给个价|打包价|怎么卖|怎么算钱|多钱|几[元块]|年费|月费|服务费|成本|免费|优惠价|折扣价|付多少钱|贵不贵|预算|便宜|[¥￥]|[0-9]+元",
    "schedule": r"上线|工期|交付|部署|实施周期|落地|排期|开通|装好|多久能|几天能|什么时候能|哪(?:一)?天.{0,8}(?:能.{0,3}(?:用|开始)|可以.{0,3}(?:用|开始))|明天能|下周能|赶得上|何时能",
    "steps": r"几步|多少步|步骤|操作流程|怎么操作|怎么用|怎么弄|发(?:一张|个|张|优惠)?券|领券|用券|核销|销券|验券|扫码|登记会员|有效期|建券|创建.*券|发给谁|顾客回来|客人回来|点几下|几下|演示",
    "busy": r"高峰|忙时|饭点|排队|忙不过来|忙得|手忙脚乱|忙起来|忙的时候|只[剩有]?我|一人|一个人|1个?人|单人|人手(?!里|中|上)|没空|没时间|腾不出|抽不出|顾不上|来不及|没法切|不想切|不能切|没时间切|没法操作|无法操作|不方便操作|操作不了|忙得过来",
    "trial": r"试用|试点|试一试|试试|试一下|先试|小范围|怎么开始|下一步|先做什么|什么时候试|回头客|复购|再来买",
}
UNKNOWN = re.compile(r"称重|专票|断网|充值|拍照识别|会员积分|储值|退款|退货|开票|发票|库存|小程序|支付方式|微信|支付宝|短信|配送|外卖|隐私|安全|离线|没网|联网|打印|过期补|叠加|群发|批量|保证.{0,5}(?:效果|复购|收入)|提升多少")
OPTIONS = {
    "pos": "收银端结账自动优惠或系统能否连接",
    "replace": "能否保留现有收银设备",
    "price": "商务报价", "schedule": "实施排期",
    "steps": "独立网页发券或核销操作", "busy": "忙时人手限制",
    "trial": "安排小范围试用", "unknown": "含义不清或其他未列明的能力",
}


def _classify(question, cfg):
    text = re.sub(r"\s+", "", unicodedata.normalize("NFKC", question)).lower()
    found = {key for key, pattern in INTENTS.items() if re.search(pattern, text)}
    # Mentioning manual redemption in an objection need not trigger a full walkthrough.
    if "busy" in found and not re.search(r"几步|多少步|步骤|演示|发券|怎么(?:用|操作|弄)", text):
        found.discard("steps")
    if UNKNOWN.search(text):
        found.add("unknown")
    if found:
        # Preserve every explicit topic. A model may never downgrade a risk.
        return found, "LOCAL_FALLBACK"
    if cfg and cfg.get("api_key"):
        result = TaskLoopRunner().choose_option(
            {}, "为店主的口语问题选择意图，不适用或不确定一律选 unknown。", OPTIONS, question, cfg)
        if result.get("choice") in OPTIONS:
            return {result["choice"]}, result["source"]
    return {"unknown"}, "LOCAL_FALLBACK"


def respond(payload, answer, cfg, signals=None, *, include_context=False):
    if not isinstance(answer, str) or not answer.strip() or len(answer) > 12000:
        raise ValueError("请填写店主的具体问题，最多 12000 字。")
    if signals is not None:
        signals = verify_signals(payload, signals)
    cards = compile_fde_case(payload, signals)["single_store_cards"]
    if len(cards) != 1:
        raise ValueError("请先选择一家单店。")
    facts = cards[0]["extracted_facts"]
    sources = {c["id"]: c["text"] for c in payload["product_cards"] if c["text"].strip()}
    coupon, manual = facts["coupon_confirmed"], facts["manual_confirmed"]
    topics, source = _classify(answer.strip(), cfg)
    from .business import assess
    added = assess({**facts, "raw_text": answer})
    a = facts["assessment"]
    # A contact preference takes priority over any incidental question about pricing or timing.
    for preference in (added, a):
        if preference["evidence"].get("contact_stop"):
            return {"response": "明白，我会记下您的要求，不安排试用，也不会再主动联系。",
                    "next_action": preference["hold"]["next_action"],
                    **({"new_condition": "decline" if preference is added else ""} if include_context else {}),
                    "source": source, "refs": [facts["record_id"]]}
    if added["reason"] and (not a["reason"] or added["reason"] == "decline"):
        a = added
    if added["reason"] == "margin" and not re.search(r"报价|软件|年费|每年|服务费|你们.*收费",answer):
        topics.discard("price")
    if a["hold"] and (added["reason"] or "trial" in topics or "busy" in topics):
        topics.discard("unknown") if added["reason"] and not UNKNOWN.search(answer) else None
        topics.add("condition")
    responses, tasks, refs = [], [], [facts["record_id"]]

    def add(message, action, *ids):
        responses.append(message)
        if action and action not in tasks:
            tasks.append(action)
        refs.extend(key for key in ids if key in sources and key not in refs)

    if a["reason"] == "decline" and ("condition" in topics or "trial" in topics):
        topics.difference_update({"steps", "trial", "busy", "replace"})
        topics.add("condition")
    if topics.intersection({"replace", "steps", "trial"}):
        if coupon:
            if "steps" in topics:
                add("顾客自己扫码登记。店员在独立网页做三件事，建券、设有效期、选会员发放。"
                    + ("这些操作不用更换收银机。" if "replace" in topics else ""), "", "P01")
            else:
                add("扫码登记、建券和发券都在独立网页上完成，这些操作不用更换收银机。", "", "P01")
        else:
            add("我先核实能否独立完成扫码登记和发券，暂时不能保证沿用现有设备就能操作。",
                "请产品负责人核实网页发券条件", "P01")

    if ("steps" in topics or "trial" in topics or ("pos" in topics and manual)) and a["reason"] != "decline":
        if manual:
            add("顾客回来时，店员多做一项工作，核对券后在网页手动核销。收银仍按店里的流程办理。", "", "P02")
        else:
            add("网页手动核销目前也需要核实，先不安排顾客实际用券。", "向产品负责人核实核销方式", "P02")

    if a["hold"] and topics.intersection({"steps","trial","busy","condition","pos"}):
        add(a["exemplar"], a["hold"]["next_action"])
    elif facts["pending_questions"] and topics.intersection({"steps","trial","busy"}):
        add("开始试用前，还需要核对现场分工和可用条件。", " ".join(facts["pending_questions"]))
    elif "busy" in topics or (topics.intersection({"steps", "trial", "pos"}) and
                            (facts["manual_redeem_blocked"] or facts["peak_manual_feasible"] is False)):
        if coupon and manual:
            add("高峰先不安排手动核销。错峰时这批顾客还会来吗？有人方便操作吗？如果不合适，就先核实收银接口。",
                "确认错峰时段、客流和操作人", "P02")
        else:
            add("先不在高峰增加操作，等我确认可用方式，再和您约时间。", "核实条件后再约错峰演示")
    elif topics.intersection({"steps", "trial"}) and coupon and manual and not topics.intersection({"unknown", "pos", "connect"}):
        add("我们先选一款商品和少量熟客试一下。哪个时段方便，谁来操作？",
            "约定试用时段、操作人和回访时间")
    elif "replace" in topics and coupon and not topics.intersection({"pos", "connect"}):
        tasks.append("请店主确认是否还需收银端自动抵扣")

    if topics.intersection({"pos", "connect"}):
        intro = "收银机自动抵扣还没有验证结果。" if "pos" in topics else ""
        if "connect" in topics:
            intro += "我不能直接确认哪款收银机已经打通。"
        pos_refs = ("P02", "P04") if "connect" in topics else ("P02",)
        add(intro + "您用的收银系统是什么品牌、哪个软件版本？还要向厂商核实接口权限。",
            "记录收银品牌和版本，请技术人员核查接口权限", *pos_refs)

    if "price" in topics:
        add("费用要看使用范围。我先记下您的需求，请商务核实后再给您正式报价。", "请商务确认报价", "P04")
    if "schedule" in topics:
        add("上线时间要等交付人员核对实施条件后再定。", "请交付负责人确认排期", "P04")
    if "unknown" in topics:
        add("您方便具体说说想在哪一步使用吗？这部分我先记下来，向产品负责人核实后回复您。",
            "记录具体场景，转产品负责人核实")
    follow = "，".join(dict.fromkeys(t.rstrip("。，") for t in tasks if t.strip()))
    alternative = None
    if include_context and topics == {"unknown"} and not UNKNOWN.search(answer) and not a["hold"]:
        alternative = suggest(answer)
    return {**({"similar": alternative} if alternative else {}),
            "response": "".join(responses), "next_action": (follow or "请店主补充现场条件后再确认") + "。",
            **({"new_condition": added["reason"] or ("busy" if "busy" in topics else "")} if include_context else {}),
            "source": source, "refs": refs}
