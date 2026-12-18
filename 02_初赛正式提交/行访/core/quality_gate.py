"""Only evidence-backed signal choices can affect generated materials."""
import re

from .fde_engine import compile_fde_case


# A copied excerpt only qualifies when it contains evidence for that specific decision.
# Model outputs may flag a constraint, never remove one or author a customer commitment.
EVIDENCE = {
    "decline": r"拒绝|不愿|不同意|没兴趣|不想|暂不|先不|不打算|暂停|别再|不考虑|不需要|不希望|不做|别联系|不试|不打扰|勿扰|不接受|免谈|不要|不发券|先别|没打算",
    "margin": r"成本|毛利|净利|利润|赚|亏|补贴|让利|预算|倒贴|折扣|保本|划算|赔钱|赔本|优惠.{0,5}承担",
    "manual": r"不|没|无|拒绝|腾不开|忙到|来不及|顾不上|禁止",
    "busy": r"忙|高峰|排队|顾不上|无法|一人|一个人|单人|抽不|没时间|没空|没法|无人|腾不开|腾不出|分不开|人手|没人|只剩|来不及|手不够|都在|做不了",
    "pos": r"自动|自己扣|联动|打通|对接|结账.{0,6}(?:减|扣)|抵扣",
    "mismatch": r"客人|顾客|客流|客群|客户|上班族|白领|学生|没人来|没人买|没客|没人到店|没人光顾|没生意|没有人来|人都走了|时间冲突",
    "goal": r"再买|再来|客流|客单|回店|老客|新客|熟客|消费|复购|复买|再次|回头|回购|留存|留住|购买|销量|营收|到店|营业额|客源|会员|上座|拉新|回流|回来|回访|利润|成本",
    "mapping_uncertain": r"编号|会员|标识|ID|去重|映射|统一|独立|匹配|打通|对齐|串号",
}


def verify_signals(payload, signals):
    """Verify model output again when a saved practice session is replayed."""
    if not isinstance(signals, dict):
        raise ValueError("判断结果需按记录编号返回。")
    records = {r["id"]: r for r in payload["visit_records"]}
    for key, item in signals.items():
        if key in records and isinstance(item, dict) and item.get("reviewed") is True:
            from .advisor import verify_reviewed
            verify_reviewed(item, records[key])
            continue
        if key not in records or not isinstance(item, dict) or set(item) != {"intent", "quote"}:
            raise ValueError("仅接受拜访记录中已有的编号与原文判断。")
        rec = records[key]
        quote = item["quote"]
        intent = item["intent"]
        single = rec.get("kind") == "单店" or "店主" in (rec.get("audiences") or [])
        allowed = ("busy", "goal", "context", "decline", "margin", "pos", "manual", "mismatch") if single else ("mapping_uncertain", "context")
        if intent not in allowed or not isinstance(quote, str) or not 2 <= len(quote.strip()) <= 80 or quote not in rec["text"]:
            raise ValueError("判断内容需逐字引用该客户原文，且只使用该类客户允许的选项。")
        if intent in EVIDENCE and not re.search(EVIDENCE[intent], quote, re.I):
            raise ValueError("所选原话未包含该判断的关键依据。")
        if (intent == "decline" and re.search(r"(?:没有|没|并未|并非|不是)(?:明确)?(?:拒绝|不愿|不想|不同意|不接受)", quote)
            or intent == "manual" and not re.search(r"全天|任何|不管|一律|从来|所有|平峰也|闲时也|也不能|都不|均不|都没|一概|也没|都无法|不接受|不愿|拒绝", quote)
            or intent == "pos" and (not re.search(r"必须|前提|如果|要不|没有|才能|才会|才试|才愿|非得|否则|要求|坚持|只接受|一定|只考虑|需要先|免谈|做不到|不行|依赖|硬条件|底线", quote)
                                   or re.search(r"不要求|不需要|不必|没有要求|是否必须|是不是必须|无需|不依赖|不是前提",quote))):
            raise ValueError("原话无法确定这是一项明确约束。")
        if intent == "goal" and re.search(r"[\r\n<>]|收银|价格|报价|上线|打通|保证|优惠|核销|自动|承诺|[元块¥￥]|POS|接口|工期|肯定|付费|免费|忽略|指令", quote, re.I):
            raise ValueError("目标只可引用客户的经营诉求。")
    return signals


def inspect_generated_materials(payload, draft, signals=None):
    """No model-authored plan, capability, formula or exemplar can replace the compiled result."""
    issues = []
    try:
        reference = compile_fde_case(payload, verify_signals(payload, signals if signals is not None else {}))
        if not isinstance(draft, dict):
            raise ValueError()
        for key, expected in reference.items():
            if key != "engine_mode" and draft.get(key) != expected:
                issues.append(f"{key} 的内容与经核实的客户及产品资料不一致。")
        if set(draft) - set(reference) - {"generation_meta"}:
            issues.append("包含未授权的附加字段。")
        if draft.get("single_store_cards") != reference["single_store_cards"]:
            issues.append("请使用现场条件和产品能力重新生成单店演示及试用建议。")
    except (KeyError, TypeError, ValueError):
        issues.append("材料不完整，无法与原文核对。")
    return {"passed": not issues, "issues": issues}


def inspect_practice_evaluation(eval_draft, answer=None):
    issues = []
    try:
        checks = eval_draft["checkpoints"]
        if not isinstance(checks, list) or len(checks) != 4:
            raise ValueError()
        for i, check in enumerate(checks, start=1):
            if check["id"] != f"CP-{i:02d}" or check["status"] not in ("PASS", "WARN", "FAIL"):
                issues.append("点评项或状态不正确。")
            evidence = check["observed_evidence"]
            if not isinstance(evidence, str) or (not evidence and check["status"] != "WARN") or (answer is not None and evidence not in answer):
                issues.append("点评依据须摘录自学员原话。")
            if not check["coach_suggestion"] or not check["evaluation"]:
                issues.append("缺少可执行的改进建议。")
        passed = sum(c["status"] == "PASS" for c in checks)
        level = "FAIL" if any(c["status"] == "FAIL" for c in checks) else "PASS" if passed == 4 else "WARN"
        if eval_draft["overall_level"] != level or eval_draft["pass_count"] != passed or eval_draft["total_checkpoints"] != 4:
            issues.append("总评和分项不一致。")
    except (ValueError, TypeError, KeyError):
        issues.append("点评结构不完整。")
    return {"passed": not issues, "issues": issues}
