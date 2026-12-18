"""Compile visit cards, coaching tasks and handover from one set of verified facts."""
import copy
import re
from typing import Any, Dict, List

from .business import assess, opening_line
from .coach_evaluator import build_training_module
from .fact_extractor import (
    extract_chain_facts,
    extract_single_store_facts,
    validate_case_payload,
)

MUTATION_APPEND_TEXT = "高峰时只有一人，无法手动核销。"


def apply_standard_s01_mutation(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Replace peak constraints in the selected single store. Preserve other customer facts."""
    mutated = copy.deepcopy(payload)
    for rec in mutated.get("visit_records", []):
        if rec.get("kind") != "单店" and "店主" not in (rec.get("audiences") or []):
            continue
        facts = extract_single_store_facts(rec)
        if facts["peak_staff_count"] == 1 and facts["manual_redeem_blocked"]:
            return mutated
        # Replace only the matched staffing / availability spans. Customer goals, demo
        # durations and preferred appointment times can occur in the very same clause.
        staff = (r"[0-9一单二两俩三四五六七八九十]+\s*"
                 r"(?:名店员|个店员|名员工|名同事|位同事|位店员|个人手|个人|人手|人|位员工|名营业员)")
        shift = (r"(?:午间高峰|午休排队|晚间下班高峰|[早午晚]高峰|高峰|忙时|中午|午间|饭点|午休|排班|当班|人手|最忙|店里|只有|仅剩|只剩)"
                 r"(?:时候|时|期|排队|排班|人数|人手|还|尚|暂|仍|的|有|共|只|仅|剩|安排|通常|是|为|改为|改成|增到|减至|目前|最多|最少|\s){0,8}"
                 r"(?:" + staff + r"(?:看店|值班|当班|在岗)?|没定|未定|未确认|不确定|待定|待确认|没确定)")
        manual = (r"(?:但|仍)?(?:可以|可|安排|能|允许|不能|无法|没法|没空|无暇|不方便|腾不出手|抽不出手|照常)"
                  r"(?:安排|使用|在|操作|照常|切到|切换到|网页){0,5}"
                  r"(?:手动核销|网页核销|切换?网页|操作网页|核券|验券|核销)"
                  r"|(?:手动核销|网页核销)(?:可以安排|可安排|没问题|不可行|可行|不方便)")
        chunks = []
        inserted = False
        for match in re.finditer(r"([^，,。；;！!\n]+)([，,。；;！!\n]?)", rec["text"]):
            clause, separator = match.groups()
            # A corrected roster may follow a previous headcount in several short
            # clauses. Drop only staffing-only restatements and keep all other facts.
            if inserted and re.fullmatch(
                    r"\s*(?:(?:更正|现场确认|现在|目前|经核实|最新排班|最新确认)[：:]?)?"
                    r"(?:(?:[早午晚]间?|午休)?高峰(?:时|期)?)?(?:增加|现有|有|为|只剩|改为|改成|安排|增到|现在有)?"
                    r"(?:" + staff + r"|店长|老板|另一个人|另一个|另一人|另一位)?"
                    r"(?:(?:负责|专门|能够|可以|能|安排|帮忙)(?:网页|手动|网页手动|切到网页)?(?:核销|核券|验券))?\s*",
                    clause) and re.search(r"高峰|核销|核券|验券|同事|店员|排班",clause):
                if chunks and re.fullmatch(r"(?:最新排班|经核实|现场确认|更正|最新确认)[，,：:]?",chunks[-1]):
                    chunks.pop()
                if chunks and separator in ("。","；",";") and chunks[-1].endswith(("，",",")):
                    chunks[-1]=chunks[-1][:-1]+separator
                continue
            if not re.search(r"平峰|错峰|下午|闲时|低峰|空闲|平时|不忙时|非高峰", clause):
                if inserted and re.fullmatch(r"\s*(?:其中|另)?(?:一个|一人|一位|一名)(?:店员)?(?:负责|专门|能|可以|帮忙|在|操作|负责做|切|手动|网页|会员|帮着)*(?:收银|出品|做饮品|做奶茶|打包|核销|核券|操作会员网页|会员网页)\s*", clause):
                    continue
                if not re.search("全天|所有时段|任何时候|拒绝|不接受|不愿|自动",clause):
                    clause = re.sub(manual, "", clause)
            found = re.search(shift, clause)
            if found:
                prefix, suffix = clause[:found.start()], clause[found.end():]
                # Do not drop adjacent “只给五分钟…” or any unrecognized detail.
                if not inserted:
                    clause = prefix + MUTATION_APPEND_TEXT.rstrip("。") + ("。" if suffix.strip() else "") + suffix
                    inserted = True
                else:
                    clause = prefix + suffix
            if clause.strip():
                chunks.append(clause + separator)
        preserved = "".join(chunks).rstrip("，,。；;！! \n")
        end = "" if not preserved or re.search(r"[。！？!?][”」’\"]?$", preserved) else "。"
        rec["text"] = preserved + end + ("" if inserted else MUTATION_APPEND_TEXT)
        break
    return mutated


def build_capability_guardrails(product_cards: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """基于 P01-P04 构建三态产品能力护栏矩阵。"""
    card_map = {c.get("id"): c.get("text", "") for c in product_cards}
    guards = [
        {
            "card_id": "P01",
            "status": "READY",
            "status_label": "已确认 · 可现场演示",
            "capability": "网页扫码登记会员 + 独立网页创建优惠券、设置有效期、向选定会员发放",
            "fde_rule": "在独立网页演示，核对有效期和发放对象。",
            "source_text": card_map.get("P01", ""),
        },
        {
            "card_id": "P02",
            "status": "VERIFY_REQUIRED",
            "status_label": "部分就绪 · 自动抵扣待核实",
            "capability": "已确认网页手动核销。POS 自动抵扣需要单独核实。",
            "fde_rule": "先问高峰时谁方便操作。收银端自动抵扣需核对品牌、版本和接口权限，技术验证后再答复。",
            "source_text": card_map.get("P02", ""),
        },
        {
            "card_id": "P03",
            "status": "VERIFY_REQUIRED",
            "status_label": "模板就绪 · 跨系统映射待核实",
            "capability": "支持按模板导入四字段 CSV（门店编号、会员编号、订单时间、实付金额），按门店和日期汇总",
            "fde_rule": "跨收银系统识别同一会员需要可靠的会员标识映射。未确认前分组统计。",
            "source_text": card_map.get("P03", ""),
        },
        {
            "card_id": "P04",
            "status": "FORBIDDEN",
            "status_label": "待商务、技术和交付确认",
            "capability": "客户专属报价、已验证 POS 对接清单、具体上线工期均未提供",
            "fde_rule": "请商务确认报价，交付确认工期，技术人员核实能否对接。",
            "source_text": card_map.get("P04", ""),
        },
    ]

    patterns = {
        "P01": ["独立网页", "扫码", "会员", "选定|指定|定向", r"(?:建|创)[^。；]{0,6}券", "有效期", "发(?:放|券)"],
        "P02": [r"网页.{0,10}手动核销"],
        "P03": ["CSV", "模板", "导入", "日期", "门店编号", "会员编号", "订单时间", "实付金额", "汇总"],
    }
    # A term alone ("网页手动核销") is not an assertion that this feature is available.
    affirm = re.compile(r"支持|可(?:以|用|在|通过|直接|按|网页|手动|扫码|导入|设置|创建)|能够|允许|已开放|已启用|已确认|已上线")
    withdrawn = re.compile(
        r"不支持|不具备|未能|未验证|不开放|不允许|不再|不能|不可|无法|没有|暂停|暂不|撤回|取消|停止|已关闭|已下线|已禁用|已停用|不提供|不确定"
        r"|[？?]|能否|可否|是否|吗|需(?:要)?(?:先|另行|进一步)?(?:核实|确认|验证|核对|测试)|待(?:确认|核实|验证|开放|评估|开发|测试|定)"
        r"|尚未|暂未|未(?:启用|证实|确认|支持|开放|开通|上线|实现|提供|核实)|未来|计划|拟(?:上线|支持)|预计|开发中|评估中|可能|仅供参考|并非|否认"
    )
    for guard in guards:
        key = guard["card_id"]
        source = guard["source_text"]
        if key == "P04" and source.strip():
            continue
        clauses = re.split(r"[。；;！!\n]|[，,](?=(?:但)?(?:POS|收银端|自动抵扣|跨系统))", source, flags=re.I)
        if key == "P02":
            clauses = [s for s in clauses if "手动" in s or not re.search(r"POS|自动|收银系统|接口", s, re.I)]
        elif key == "P03":
            clauses = [s for s in clauses if re.search("CSV|导入|汇总", s, re.I)
                       or not re.search("跨系统|会员标识映射", s)]
        evidence = "。".join(clauses)
        positive = any(affirm.search(s) and (key != "P02" or re.search(patterns["P02"][0], s))
                       for s in clauses)
        if key == "P02":
            # The official prose uses a direct declarative statement without “可”.
            positive = positive or any(re.fullmatch(r"\s*店员在网页上?手动核销(?:优惠券|券)?\s*", s) for s in clauses)
        if not positive or withdrawn.search(evidence) or not all(re.search(p, evidence, re.I) for p in patterns.get(key, [])):
            guard.update(status="MISSING_EVIDENCE", status_label="待核实", capability="现有资料未证实该项能力",
                         fde_rule="请产品负责人补充当前能力说明后再安排演示。")
    return guards


def single_store_questions(facts, guards):
    labels = {"P01": "扫码登记与网页发券", "P02": "网页手动核销"}
    questions = [
        f"请产品负责人核实{labels[g['card_id']]}能力（{g['card_id']} 资料待补）。"
        for g in guards if g["card_id"] in labels and g["status"] == "MISSING_EVIDENCE"
    ]
    if facts["peak_staff_count"] is None and not facts["manual_redeem_blocked"]:
        questions.append("请店主确认高峰排班、谁能操作网页以及可试用的时段。")
    elif facts["peak_manual_feasible"] is None and facts["manual_confirmed"]:
        questions.append("请店主确认排班分工与可操作网页的时段。")
    return questions


def _trial(facts):
    if facts["assessment"]["hold"]:
        return facts["assessment"]["hold"]
    slot = facts["preferred_time"] or facts["assessment"]["staff_time"] or "平峰时段"
    if facts["pending_questions"]:
        return {
            "mode": "VERIFY_BEFORE_TRIAL", "badge": "条件待核实",
            "headline": "先确认可用条件",
            "plan": "先核对资料和门店分工，再定试用时间。",
            "next_action": " ".join(facts["pending_questions"]),
        }
    if facts["peak_manual_feasible"]:
        when = slot if slot != "平峰时段" else "目标顾客回店时"
        plan = (f"已有人能配合。先核对{when}的客流和结账方式，再选一款商品给少量熟客试发，观察回店和排队情况。"
                if facts["peak_confirmed"] else
                "先确认谁能在目标顾客回店时核销、收银怎么记账，再选一款商品给少量熟客试发。高峰另核实分工。")
        return {
            "mode": "STANDARD_MANUAL_TRIAL",
            "badge": "可商量小范围试用" if facts["peak_confirmed"] else "先确认分工",
            "headline": "和店主确认一款商品、一小组熟客的试用条件",
            "plan": plan,
            "next_action": "和店主约定试用客群、操作人、时段与回访日，核对回店人数、操作负担及让利成本。",
        }
    return {
        "mode": "CONSTRAINED_FALLBACK_TRIAL", "badge": "避开高峰",
        "headline": "撤回高峰手动核销方案，核对错峰条件",
        "plan": f"高峰不安排手动核销。先确认{slot}能否覆盖这批顾客、由谁操作。条件都满足再错峰小范围试发，否则暂缓并核查收银接口。",
        "next_action": f"请店主确认{slot}能否试用、由谁核销。记录收银系统品牌与版本，向技术人员核实接口权限。",
    }


def compile_single_store_card(facts: Dict[str, Any], training_prompt: Dict[str, Any]) -> Dict[str, Any]:
    goal = facts["business_goal"]
    a = facts["assessment"]
    hold = a["hold"]
    steps = []
    if facts["coupon_confirmed"]:
        steps.extend([
            {"step_no": 1, "time_slice": "首次到店", "title": "顾客扫码登记",
             "detail": "顾客自己扫码登记会员，店员无需代填。请店主选一个不影响点单的位置。", "source_ref": "P01"},
            {"step_no": 2, "time_slice": "店员闲时", "title": "建券、设有效期、选会员发放",
             "detail": f"围绕“{goal}”，店员在独立网页做 3 件事，建券、设有效期、选会员发放。演示时只选测试会员。", "source_ref": "P01"},
        ])
        if facts["manual_confirmed"]:
            feasible = facts["peak_manual_feasible"]
            steps.append({
                "step_no": 3, "time_slice": "顾客回店",
                "title": "网页手动核销" if feasible else "约好时段再演示手动核销",
                "detail": "回店时店员多做 1 项工作，核对券后在网页手动核销。收款另按原流程处理，优惠怎么算还要确认。"
                          if feasible else "回店时仍需店员核对券后在网页手动核销。避开高峰，只在模拟环境展示。先核实顾客到店和店员可操作的时段。",
                "source_ref": "P02",
            })

    concerns = [
        {"concern": "做活动要换收银机吗？",
         "response": "扫码登记、建券和发券可以在独立网页完成，现有收银机能继续用。"
                     if facts["coupon_confirmed"] else "我先向产品负责人核实扫码登记、建券和发放是否能独立完成。",
         "source_ref": "P01" if facts["coupon_confirmed"] else "需补充发券资料"},
        {"concern": "结账会自动减钱吗？",
         "response": "收银端自动抵扣还没有验证结果。请问收银系统是什么品牌、哪个版本，厂商开放接口权限了吗？",
         "source_ref": "P02" if facts["manual_confirmed"] else "需补充核销资料"},
    ]
    if re.search(r"报价|工期|多少钱|价格|上线|几天|年费", training_prompt.get("text", "") + facts["raw_text"]):
        concerns.append({"concern": "多少钱，什么时候能用？",
                         "response": "先核实门店需要的功能和收银系统条件，再请商务与交付负责人确认报价和排期。",
                         "source_ref": "商务与实施待核实"})
    if a["reason"] in ("other", "decline"):
        steps = []
        concerns = []
    if hold:
        concerns.insert(0, {"concern": a["owner_question"], "response": a["exemplar"], "source_ref": facts["record_id"]})
    return {
        "audience": "单店店主", "source_record_id": facts["record_id"], "extracted_facts": facts,
        "opening_question": opening_line(a["reason"], goal),
        "demo_steps": steps, "concern_responses": concerns, "trial_proposal": _trial(facts),
        "verification_checklist": ([hold["next_action"]] if a["reason"] in ("decline", "other") else
                                   [hold["next_action"]] + facts["pending_questions"]) if hold else facts["pending_questions"] + [
            "记录收银系统品牌与软件版本", "向厂商确认接口开放权限",
            "与店主确认试用对象、操作人和时段", "约定回访时间和观察指标",
        ],
    }


def compile_chain_cards(facts: Dict[str, Any]) -> Dict[str, Any]:
    """根据同一条连锁记录 S02 + P03 + S04，分别为连锁运营与连锁 IT 生成协同卡片。"""
    total_n = facts["total_stores"]
    pilot_n = facts["pilot_stores"]
    pilot_label = pilot_n if pilot_n is not None else "待确认"
    pos_n = facts["pos_count"]
    rec_id = facts["record_id"]
    m_id = facts["metric_rule_id"]
    fields = facts["csv_fields"]

    if facts.get("store_level_ids"):
        strategy, identity_check, limit = (
            "各店会员号独立。先分店核算，不能按收银系统直接合并。",
            "请 IT 核实每家店的会员编码，映射必须能区分门店、来源系统和会员编号。",
            "同一套 POS 内也可能同号不同人。当前仅按门店统计，不能用仅含 POS 和会员号的映射跨店合算。",
        )
    elif facts["member_ids_unified"]:
        strategy, identity_check, limit = (
            '会员编号已统一，抽样验证跨店匹配后再汇总。',
            '抽查统一会员编号是否为空、重复或在不同门店指向不同顾客。',
            '样本中同一会员的多笔订单应归到同一编号。',
        )
    elif facts.get("mapping_verified"):
        strategy, identity_check, limit = (
            '两套 POS 会员编号虽独立，但已验证可靠映射（如手机号匹配）；抽样复核空值与一对多冲突后，可按统一映射合并试点复购。',
            '抽查映射表是否存在空值、一对多或多对一冲突，并保留样本核对记录。',
            '映射验证通过后可按统一会员口径合并出数；若新增门店或换字段规则仍须重新抽验。',
        )
    elif pos_n == 1:
        strategy, identity_check, limit = (
            '试点使用同一套 POS，先确认店间会员编号的使用范围。',
            '用跨店订单样本确认同一会员的编号是否一致。',
            '在编号一致性核实前，先按店复核复购人数。',
        )
    elif facts["member_id_independent"] or (pos_n and pos_n > 1):
        strategy, identity_check, limit = (
            '会员编号尚未核实能否跨系统匹配。优先选同一套 POS 内的店，并确认编号在这些店通用。',
            '请 IT 提供可核验的会员标识映射，抽查跨系统同一会员和编号冲突。',
            '独立编号直接合并可能漏计跨店复购，或误合并同号的不同顾客。映射未验证前按 POS 分组出数，不合报跨系统复购率。',
        )
    else:
        strategy, identity_check, limit = (
            '先确认 POS 配置及会员编号是否统一，再决定各店数据能否合并。',
            '请 IT 提供订单样本和编号规则，确认会员标识的适用范围。',
            '核实编号适用范围之前，按来源分别统计。',
        )
    pos_label = f"{pos_n} 套 POS" if pos_n is not None else "POS 套数待核实"

    operations_card = {
        "audience": "连锁总部 · 运营负责人",
        "source_refs": [rec_id, "P03", m_id, "P04"],
        "pilot_scope_and_cycle": {
            "total_stores": total_n, "scope_issue": facts.get("scope_issue", ""),
            "pilot_stores": pilot_n,
            "pilot_cycle": "1 个完整自然月（同一自然月）",
            "closed_scope_rule": f"只覆盖选定的 {pilot_label} 家试点门店，其余门店订单不计入分子或分母。" if pilot_n else "试点门店范围待确认",
        },
        "metric_definitions": {
            "repurchase_member_count": f"同一自然月内在 {pilot_label} 家试点门店至少有 2 笔有效订单的去重会员数。",
            "repurchase_rate_formula": (
                f"月度复购率 = 同自然月试点门店内至少有 2 笔有效订单的去重会员数 ÷ "
                f"同自然月试点门店内至少有 1 笔有效订单的去重会员数。"
            ),
        },
        "fde_store_selection_strategy": f"{pos_label}，计划选 {pilot_label} 家试点。{strategy}",
        "expansion_criteria": [
            f"抽查 {pilot_label} 家试点店一个自然月的 CSV 订单，核对复购人数。",
            "复购人数或复购率达到双方事先约定的目标。",
            f"扩店前先完成会员核验。{identity_check}",
        ],
        "pre_meeting_confirmations": [
            "明确最低实付金额，确认是否剔除免单和员工测试单。",
            "分别约定全额退款、部分退款和跨月退单的处理方式。",
            "同一会员同日连续下两单，按两笔订单还是一次到店处理？",
        ],
    }

    it_card = {
        "audience": "连锁总部 · IT 负责人",
        "source_refs": [rec_id, "P03", m_id, "P02"],
        "csv_import_mechanism": (
            f"请 IT 导出订单并按模板整理为 CSV，导入后可按门店和日期汇总。"
        ),
        "required_csv_fields": [
            {
                "field_name": fields[0] if len(fields) > 0 else "门店编号",
                "verification_point": f"确认 {pilot_label} 家试点门店在试点订单导出表中的门店编码唯一、无冲突或具备明确映射表。",
            },
            {
                "field_name": fields[1] if len(fields) > 1 else "会员编号",
                "verification_point": "确认会员单与非会员散客单的标识区分方式（散客空值/默认码须在复购分母计算前过滤或标注）。",
            },
            {
                "field_name": fields[2] if len(fields) > 2 else "订单时间",
                "verification_point": "核对 POS 导出时间戳格式、时区及自然月切分边界（按自然日 00:00 还是营业日打烊切分）。",
            },
            {
                "field_name": fields[3] if len(fields) > 3 else "实付金额",
                "verification_point": "核对币种精度及逆向退款单在 CSV 中的表达形式（负数金额行、正数带状态列或独立退单表）。",
            },
        ],
        "member_matching_requirement": identity_check,
        "cross_system_statistical_limits": [
            {"limit_title": "会员去重边界", "explanation": limit},
            {"limit_title": "统计范围", "explanation": "仅纳入试点门店当月的有效订单。确认退款及去重规则后再出数。"},
        ],
        "it_action_checklist": [
            "请 IT 提供少量脱敏订单样本，核对四项必填字段及退单记录。",
            identity_check,
            "与运营约定导出频率、数据负责人及异常记录的核对方式。",
        ],
    }

    if facts.get("scope_issue"):
        issue = facts["scope_issue"]
        operations_card["pilot_scope_and_cycle"]["closed_scope_rule"] = issue
        operations_card["fde_store_selection_strategy"] = issue
        operations_card["metric_definitions"].update(repurchase_member_count=issue, repurchase_rate_formula="核实试点范围后再计算。")
        operations_card["expansion_criteria"] = ["核实试点范围后再与运营约定扩店条件。", "核实会员标识覆盖范围。"]
        operations_card["pre_meeting_confirmations"].insert(0, issue)
        it_card["it_action_checklist"].insert(0, issue)
        it_card["required_csv_fields"][0]["verification_point"] = "试点名单待核实。确认后检查门店编码的唯一性。"
        it_card["cross_system_statistical_limits"][1]["explanation"] = issue
    if not facts["metric_confirmed"]:
        note = "当前口径与内置试点月规则不一致。先与运营核对周期、范围、分子和分母，再安排计算。"
        if facts.get("metric_conflict"):
            note = "客户的统计要求与现有复购口径有冲突。请先核实统计周期、订单笔数和会员范围。"
        if facts.get("scope_issue"):
            note = facts["scope_issue"] + note
        operations_card["pilot_scope_and_cycle"].update(pilot_cycle="待确认", closed_scope_rule=note)
        operations_card["metric_definitions"].update(repurchase_member_count=note, repurchase_rate_formula="待双方确认")
        operations_card["pre_meeting_confirmations"].insert(0, note)
        operations_card["expansion_criteria"][0] = "先确认指标口径，再确定核对办法。"
        it_card["cross_system_statistical_limits"][1]["explanation"] = note
        operations_card["expansion_criteria"][1] = "口径确认后，再与运营约定试点目标。"
        operations_card["pre_meeting_confirmations"][2] = "约定全额、部分退款或跨期退单如何处理。"
        it_card["required_csv_fields"][2]["verification_point"] = "核对订单时间格式、时区和统计周期。"
    if not facts.get("csv_confirmed", True):
        requirement = "请产品负责人提供可导入的订单模板与支持字段，确认后再安排数据试点。"
        it_card.update(csv_import_mechanism=requirement, required_csv_fields=[], it_action_checklist=[requirement, identity_check])
        operations_card["expansion_criteria"][0] = requirement
        facts["csv_fields"] = []
        for card in (operations_card, it_card):
            card["source_refs"].remove("P03")

    return {
        "source_record_id": rec_id,
        "extracted_facts": facts,
        "operations_card": operations_card,
        "it_card": it_card,
    }


def compute_before_after_diff(baseline_out, mutated_out):
    def values(out):
        single = (out.get("single_store_cards") or [{}])[0]
        steps = single.get("demo_steps", [])
        trial = single.get("trial_proposal", {})
        chain = (out.get("chain_packages") or [{}])[0]
        ops = chain.get("operations_card", {})
        it = chain.get("it_card", {})
        return [
            trial.get("badge", ""), steps[-1]["title"] if steps else "暂无演示步骤",
            trial.get("plan", "") + " " + trial.get("next_action", ""),
            out["training_module"]["trainee_task"], ops.get("fde_store_selection_strategy", ""),
            it.get("member_matching_requirement", ""), it.get("csv_import_mechanism", ""),
            ops.get("metric_definitions", {}).get("repurchase_rate_formula", ""),
            single.get("opening_question", ""), out["training_module"]["customer_question"],
            ops.get("pilot_scope_and_cycle",{}).get("closed_scope_rule",""),
            " / ".join(str(chain["extracted_facts"].get(k) if chain["extracted_facts"].get(k) is not None else "待确认")
                       for k in ("total_stores","pilot_stores","pos_count")) if chain else "",
            " ".join(x["response"] for x in single.get("concern_responses", [])),
        ]

    labels = ["现场约束", "演示重点", "试用建议", "新人练习", "连锁选店", "IT 会员核查", "订单导入", "统计口径", "开场问题", "店主追问", "试点范围", "总门店 / 试点 / 收银系统套数", "顾虑回应"]
    primary = (mutated_out["single_store_cards"] or [{}])[0]
    facts = primary.get("extracted_facts", {})
    reason = "、".join(facts.get("assessment",{}).get("evidence",{}).values()) or " ".join(facts.get("pending_questions", [])) or facts.get("peak_evidence") or "门店分工或试用时段有变化"
    rows = []
    for index, (label, old, new) in enumerate(zip(labels, values(baseline_out), values(mutated_out))):
        if old != new:
            rows.append({"dimension": label, "before": old, "after": new,
                         "reason": reason if index < 4 else "按新记录和产品资料核对"})

    def single_text(out):
        return (out.get("single_store_cards") or [{}])[0].get("extracted_facts", {}).get("raw_text", "")

    return {"baseline_s01_text": single_text(baseline_out), "mutated_s01_text": single_text(mutated_out), "diff_rows": rows}


def compile_fde_case(payload: Dict[str, Any], signals=None) -> Dict[str, Any]:
    """Apply optional, verified model signals before compiling every affected role."""
    errors = validate_case_payload(payload)
    if errors:
        raise ValueError("；".join(errors))

    product_cards = payload["product_cards"]
    training_prompt = payload["training_prompt"]
    guards = build_capability_guardrails(product_cards)
    available = {g["card_id"] for g in guards if g["status"] in ("READY", "VERIFY_REQUIRED")}
    singles = []
    chains = []
    for rec in payload["visit_records"]:
        aud = rec.get("audiences") or []
        signal = (signals or {}).get(rec["id"], {})
        if rec.get("kind") == "单店" or "店主" in aud:
            facts = extract_single_store_facts(rec)
            facts["coupon_confirmed"] = "P01" in available
            facts["manual_confirmed"] = "P02" in available
            if signal.get("intent") == "busy":
                facts.update(peak_manual_feasible=False, peak_confirmed=False,
                             manual_redeem_blocked=True, peak_evidence=signal["quote"])
            if signal.get("intent") == "goal":
                facts["business_goal"] = signal["quote"]
            if not facts["manual_confirmed"]:
                facts.update(peak_manual_feasible=None, peak_confirmed=False)
            facts["pending_questions"] = single_store_questions(facts, guards)
            facts["assessment"] = assess(facts, signal)
            singles.append(compile_single_store_card(facts, training_prompt))
        if rec.get("kind") == "连锁总部" or {"运营", "IT"}.intersection(aud):
            facts = extract_chain_facts(rec, product_cards, payload["metric_rule"])
            facts["csv_confirmed"] = "P03" in available
            if signal.get("reviewed"):
                from .advisor import apply_scope
                apply_scope(facts, signal)
            if signal.get("intent") == "mapping_uncertain":
                facts.update(mapping_unconfirmed=True, member_ids_unified=False)
            chains.append(compile_chain_cards(facts))
    primary = singles[0]["extracted_facts"] if singles else None
    return {
        "case_id": payload.get("case_id", "FDE-03"), "case_kind": payload.get("case_kind", ""),
        "engine_mode": "LOCAL_RULES", "guardrails": guards,
        "single_store_cards": singles, "chain_packages": chains,
        "training_module": build_training_module(primary, training_prompt),
        "handover_checklist": {
            "human_review_stages": [
                "销售向店主核对操作人、时段和收银系统信息，技术人员确认接口权限与验证结果。",
                "IT 抽查订单字段与会员编号，运营确认有效订单、退款和去重口径。",
                "商务与交付负责人确认报价和排期。主管复核新人原话及实际操作。",
            ],
            "known_limitations": [
                "资料或客户记录缺失时先追问。模拟发券和核销不改变真实收银账单。",
                "未完成可靠的跨系统会员映射时，分来源统计，不能将两份结果相加作为去重人数。",
                "练习点评只针对文字回答，主管另行观察实际操作和现场沟通。",
            ],
        },
    }
