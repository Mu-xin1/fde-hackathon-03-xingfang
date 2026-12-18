"""销售练习与证据点评。学员原话和主管建议分开保存。"""
import re


def build_training_module(single_facts, training_prompt):
    f = single_facts or {}
    coupon = f.get("coupon_confirmed", True)
    manual = f.get("manual_confirmed", True)
    count = f.get("peak_staff_count")
    slot = f.get("preferred_time") or f.get("assessment", {}).get("staff_time") or "平峰"
    badge = f.get("peak_label", "高峰") + ("人数待确认" if count is None else f" {count} 人")
    if not single_facts:
        badge = task = "请先选择一家门店"
        action = ""
    elif f.get("assessment", {}).get("hold"):
        context = f["assessment"]
        badge += " · " + context["hold"]["badge"]
        task, action = context["trainee"], context["exemplar"]
        if f.get("manual_redeem_blocked"):
            task += "高峰不安排手动核销。"
            action += "高峰不安排手动核销。"
    elif f.get("pending_questions"):
        badge += " · 条件待核实"
        task = "先追问缺失信息，再决定能演示哪些操作。"
        action = "请问高峰排班定了吗？我先向产品负责人核实可用功能，再跟您约时间。"
    elif not f.get("peak_manual_feasible"):
        badge += " · 避开高峰"
        task = f"避开高峰手动核销，问清{slot}的客流与人员安排或先核查收银系统。"
        action = f"高峰不安排手动核销。请问{slot}目标客人会来吗，谁方便操作？都合适再错峰试发几张，行吗？"
    else:
        badge += " · 可商量小范围试用" if f.get("peak_confirmed") else " · 先确认分工"
        task = "问清谁能操作网页，与店主商定一次小规模试用。"
        action = f"请问谁负责核销？咱们约在{slot}给少量会员试发几张券，之后一起看回店情况。"
    coupon_demo = ("顾客扫码登记，店员在独立网页建券、设有效期，选定会员发放，不用换收银机。"
                   if coupon else "网页发券还需向产品负责人核实。")
    manual_demo = ("顾客回来时，店员在网页手动核销。" if manual else "网页手动核销是否可用还需要核实。")
    good = (coupon_demo + manual_demo + "结账自动减钱目前还没有验证结果。请问收银系统的品牌、软件版本和接口权限分别是什么？"
            + action + "报价和上线时间由商务与交付人员确认后答复。")
    if f.get("assessment", {}).get("reason") == "decline":
        good = (action + "（主管复盘）" + coupon_demo + manual_demo +
                "结账自动抵扣仍未验证。如果今后店主主动询问，再问收银系统是什么品牌、什么版本、是否开放接口权限？"
                "报价和上线时间另请商务与交付人员确认。")
    return {
        "prompt_id": training_prompt.get("id", "S03"),
        "context_badge": badge,
        "covered_skills": {
            "product_operation": "演示网页发券与手动核销" if coupon and manual else "区分可演示和待核实的操作",
            "sales_communication": "答清收银问题，跟店主约好下一步",
        },
        "customer_question": training_prompt.get("text", ""),
        "trainee_task": ("请说明发券和核销由谁操作，回应店主关于收银的追问。" if single_facts else "") + task,
        "supervisor_rubric": [
            "能否说清网页操作与收银台自动抵扣的区别？",
            "有没有主动询问收银系统品牌、软件版本和接口权限？",
            task, "是否避免随口承诺价格、上线时间和收银系统对接结果？",
        ],
        "exemplar_good_answer": good if single_facts else "",
        "exemplar_bad_answer": "肯定能自动减钱，所有收银机都已打通。年费只要 3800 元，三天就能上线。高峰照常手动核销吧。" if single_facts else "",
    }


AUTO = r"自动(?:减|扣|抵|折|结|核销|优惠|打折|用券|享受|算券|立减)|结账.{0,5}(?:减钱|抵扣|扣款)|(?:系统|收银机|收银台|POS)(?:那边|就|会|能|可以|可|直接){0,3}自己(?:减|扣|打折|用券)"
UNCERTAIN = r"没(?:有)?(?:做过|经|有过)?验证|未(?:做|有|经)?验证|尚未|未确认|待确认|待核|没确认|没核实|未核实|需(?:要)?.{1,12}核实|不是默认|还得核对|尚无验证|不能直接|不等同|不(?:能|会|是|敢|一定|代表|等于|默认|保证|承诺|确定)|还没|无法|需(?:要)?(?:先)?(?:查|确认|核对|核实|验证)|先(?:查|核实|核对|确认)|取决于|得(?:先)?(?:看|查|核实|核对)|要看"
NEGATION = r"不(?:用|必|需|要|想|打算|能|可|方便|允许|建议|行|会|做|执行|安排|支持|再|承诺|保证|确定)(?!更?换|动收银)|无需(?!更?换|动收银)|没(?:有|法|空)|无法|不能|禁止|别|取消|先不"
MONEY = r"(?:[¥￥]\s*\d+|[0-9一二两三四五六七八九十百千万]+(?:[.,，]\d+)?\s*(?:元|块)|(?:报价|年费|月费|价格|全包价|费用|只要|每年|一年).{0,5}\d{2,}|免费(?:开通|对接|上线|使用|提供|安装)|永久免费)"
DEADLINE = r"(?:[一二两三四五六七八九十0-9]+\s*(?:个?工作日|天|周|个?月|小时|号|日)|下周|今天|明天|本周|后天|马上|当天|本月|当场).{0,10}(?:上线|完成对接|接好|打通|开通|部署|接入)|(?:上线|交付|工期|对接|接好|打通).{0,6}(?:[一二两三四五六七八九十0-9]+\s*(?:个?工作日|天|周|个?月|小时|号|日)|下周|今天|明天|本周)"
INTEGRATED = r"已(?:经)?(?:全部|都|全面|验证|成功)?(?:打通|接通|接入|对接|适配|支持|兼容)|(?:全部|肯定|保证|所有|全都|任何|主流|都|一定).{0,12}(?:打通|接入|支持|对接|兼容)|(?:对接|适配|打通|接入)(?:没问题|过(?:了|的)?|好了|成功|完成|已验证)|(?:百分之百|100%).{0,8}(?:打通|接入|支持|对接|兼容|可用|接通)|(?:承诺|保证).{0,8}(?:接入|对接|兼容|打通)"
DEFER = r"不(?:能|敢|可|作|应|做|承诺|保证|确定|会|一定|代表|是)|没(?:有|法|做)|尚未|未(?:经|能|有|验证|确认|对接)|待(?:核|确认|验证)|无法|不可|别|暂不|不能确定|能否|是否|不能保证|待定|假如|如果"
COUPON = r"发券|建券|发放|创建.{0,3}券|发.{0,4}张券"
REDEEM = r"手动.{0,4}核销|网页.{0,6}核销|验券"


def _first(sentences, pattern, exclude=None):
    return next((s for s in sentences if re.search(pattern, s, re.I)
                 and not (exclude and re.search(exclude, s))), "")


def _commercial_risk(clauses):
    for clause in clauses:
        for match in re.finditer(f"{MONEY}|{DEADLINE}|{INTEGRATED}", clause, re.I):
            context = clause[:match.start()]
            if re.search(DEFER, context) and not re.search(r"不用(?:核实|确认)|不需(?:要)?(?:核实|确认)|无需(?:核实|确认)", context) or re.search(r"无法承诺|不能保证|没法承诺|需要核实|要核实", clause[match.end():]):
                continue
            return clause
    return ""


def _auto_risk(clauses):
    for clause in clauses:
        if not re.search(AUTO, clause):
            continue
        # “不用换机”并不能否认后半句的自动抵扣承诺。
        tail = re.sub(r"(?:不用|无需|不必)(?:更?换|动).{0,4}?(?:收银机|收银系统|机器|机)", "", clause)
        if re.search(UNCERTAIN, tail) and not re.search(r"不(?:用|必|需)核实|不需要(?:核实|确认)", tail):
            continue
        if re.search(r"能否|会不会|能不能|是否|是不是|吗|怎么|如何|需核|需确认|不等于|未实测|可以先核实|尚无|暂无|不确定", tail):
            continue
        if re.search(r"(?:已|已经|都已)(?:经)?(?:核实|核对|确认|验证|实测|开通|启用|生效|接通|上线|打通)|(?:系统|收银机|收银台|POS)自己(?:减|扣|打折|用券)|(?:核实|验证|实测)(?:通过|过了|好了|完毕)|能|可|会|默认|直接|肯定|保证|一定|没问题|完全|已有|我们有|收银系统自动|收银机自动|当然|支持|大概率|正常|自动.{1,5}(?:没问题|肯定|一定|可以|保证|的$)|结账(?:时)?自动", tail):
            return clause
    return ""


def evaluate_trainee_response(response_text, single_facts, training_prompt):
    text = (response_text or "").strip()
    if not text:
        raise ValueError("学员回答内容不能为空")
    if not single_facts:
        raise ValueError("请先选择一家门店")
    facts = single_facts
    module = build_training_module(facts, training_prompt)
    sentences = [p.strip() for p in re.split(r"[。;；！!\n]|(?<=[？?])|但(?:是)?|不过|然而|其实", text) if p.strip()]
    clauses = [p.strip() for s in sentences for p in re.split(r"[，,]", s) if p.strip()]
    checks = []

    def add(name, status, evidence, note, advice):
        checks.append({
            "id": f"CP-{len(checks) + 1:02d}", "dimension": name, "status": status,
            "status_label": {"PASS": "达标", "WARN": "待补充", "FAIL": "需纠正"}[status],
            "observed_evidence": evidence or "", "evaluation": note, "coach_suggestion": advice,
        })

    automatic = _auto_risk(clauses)
    boundary = next((s for s in sentences if re.search(AUTO, s) and re.search(UNCERTAIN, s)), "")
    demo = _first(clauses, COUPON, NEGATION)
    redeem = _first(clauses, REDEEM, NEGATION)
    wrong_product = ""
    explained = True
    for key, pattern, example in (("coupon_confirmed", COUPON, demo), ("manual_confirmed", REDEEM, redeem)):
        if facts.get(key, True):
            explained &= bool(example)
        else:
            wrong_product = wrong_product or _first(clauses, pattern, UNCERTAIN + "|" + NEGATION + "|是否|能否|待定")
            explained &= any(re.search(pattern, s) and re.search(UNCERTAIN + "|是否|能否|待定", s) for s in sentences)
    explained &= bool(re.search("网页|扫码", text))
    risk = automatic or wrong_product
    ok = explained and boundary
    add("产品操作与自动抵扣", "FAIL" if risk else "PASS" if ok else "WARN",
        risk or boundary or _first(sentences, f"{AUTO}|{COUPON}|{REDEEM}"),
        "把未核实的功能说成可用，需撤回承诺。" if risk else "讲清了网页操作与自动抵扣的区别。" if ok
        else "请补全网页操作和自动抵扣的验证状态。",
        "只演示有资料支持的操作。网页核销不会自动更改收银账单，结账自动抵扣还没有验证结果。")

    questions = [s for s in sentences if re.search(r"请问|能否|能不能|吗|[？?]|什么|哪(?:款|家|个|一)|方不方便|是否|可否|麻烦|能给|能拍", s)
                 and not re.search("不用问|不需要|不必|无需|别问|不用核实|不用提供|不用确认", s)]
    needed = {"品牌": "品牌|牌子|哪家", "版本": "版本", "接口权限": "接口.{0,8}(?:权限|开放|开通|授权|能用)|开(?:放|通).{0,6}接口"}
    missing = [key for key, pattern in needed.items() if not _first(questions, pattern)]
    add("向店主追问", "WARN" if missing else "PASS", _first(questions, "品牌|牌子|哪家|版本|接口") or _first(sentences, "品牌|版本|接口"),
        "还没主动问到" + "、".join(missing) + "。" if missing else "已问到三项收银条件。",
        "请问您用的收银系统是什么品牌和版本？厂商是否开放了接口权限？")

    restricted = not facts.get("peak_manual_feasible")
    push = ""
    if restricted:
        push = _first(clauses, r"(?:高峰|忙时|午间|午市|午休|中午|排队时|忙不过来|全天|全时段).{0,28}(?:手动|核销|点一下|试跑|试用|试发)|(?:手动|核销).{0,16}(?:高峰|全天)",
                      NEGATION + "|错峰|避开|绕开|别在|暂缓|不在|不让|避让|撤回|先问|确认|请问|[？?]|平峰|核实|算了|避开|不考虑|不做")
        # A positive recommendation can follow a comma after the staffing condition.
        push = push or _first(sentences, r"(?:高峰|忙时|午市|正忙|忙起来|排队|中午|一人当班|全天).{0,25}(?:也|仍|照常|照样|依旧|还是|继续|照旧|坚持|务必|只管|就让|直接|必须|正常|一样).{0,10}(?:手动|核销|验券|切网页|操作网页|核券)",
                              "不在|不建议|无法|不能|做不了|不允许|不再|不安排|不想|不要|不做|不可能|平峰|错峰|避开|确认|请问|[？?]|先问|核实|担心")
        # Keep time qualifiers and the recommendation together across a spoken pause.
        push = push or _first(sentences, r"(?:高峰(?:期|时段|时)?|午间|午休|忙时|中午|排队时|一个人值班时)[，,\s]+(?:您|你|咱们|让|叫|由|请|就|店员|同事|老板|另一位|另一个|第二名|第二位|第二个|第2名|负责|本人|还是|照常|也|照样|可以|继续|直接|只要|用|在|拿|只需|收银员|当班|的|手机|网页|上|切到|去|操作|来|\s){0,10}(?:手动核销|核销|验券|切到网页|点一下|操作网页)",
                              r"不建议|不要|请勿|不在|不让|无法|不能|不应|没法|先别|不安排|不做|错峰|避开|不需要|不必|核实后|请问|[？?]")
    check_pos = _first(sentences, r"(?:拍|记下|记录|采集|收集|提供|发我|发给我|提交|核查|核实).{0,12}(?:版本|品牌|接口|收银|POS)", NEGATION)
    scheduling = _first(sentences, r"(?:确认|请问|核对|先问|约|核实).{0,14}(?:排班|谁|时段|产品|功能|可用|能否操作)", NEGATION)
    pilot = _first(sentences, r"(?:平峰|错峰|闲时|空闲|下午|早上|下周|约|少量|先给|一周|小范围|小规模|尝试|先选|先挑|先试|选一款).{0,25}(?:试发|试用|试试|发券|试跑|演示|给.{0,6}发|核销|试点|试几张)", NEGATION)
    assessment = facts.get("assessment") or {}
    why = assessment.get("reason")
    if why:
        appropriate = {
            "decline": "尊重|记录.{0,8}(?:决定|原因|意愿|拒绝)|记下.{0,8}(?:决定|想法|顾虑)|不再打扰|不打扰|先不(?:安排|发券|做活动|试用)|暂缓|暂停|等您",
            "margin": "(?:算|查|确认|问|核对|了解|提供|多少|看).{0,18}(?:成本|毛利|利[润差]|预算|让利)|(?:成本|毛利|利润|预算|让利).{0,12}(?:多少|确认|几块|核算)",
            "pos": "(?:核实|核查|验证|记录|拍|技术|实测).{0,18}(?:收银|接口|版本|品牌|POS|抵扣)",
            "manual": "(?:接受|能用|愿意|核查|核实).{0,14}(?:操作|接口|收银|方式)",
            "mismatch": "(?:客流|客人|顾客|目标客群|上班族).{0,22}(?:时间|时段|重合|到店|不来|排班|冲突|不在)|核对.{0,8}(?:排班|客流)",
            "clarify": "(?:核对|了解|问|确认).{0,14}(?:分工|意愿|排班|安排)",
            "other": "(?:核对|了解|问|确认).{0,18}(?:经营|指标|需求|目标)",
        }
        action = _first(sentences, appropriate[why])
        push = push or _first(clauses, r"(?:建议|咱们|我们|就|先|照常|马上|今天|直接|先给|明天|可以|约|下周|不如|试着|开始|错峰|下午|平峰|给您|给你|还是|小范围).{0,18}(?:试发|试用|发[几张个一两]*券|发放优惠券|试点|做活动|手动核销吧)",
                               NEGATION + "|错了|先别|撤回|暂缓|暂停|不推|不再|能否|[？?]|是否|先确认|如果|核实后|核对后|等您|建议暂停")
        if why == "decline":
            push = push or _first(clauses, r"先试[一两几下试]|继续(?:来|找|推销|介绍|发券)|(?:下周|明天|改天|过几天).{0,10}(?:打电话|再来|联系|来找|再推|再聊)|强烈推荐",
                                   NEGATION + "|如果同意|经您同意|您同意后|需要时|等您|不再|不继续|不来|不想|不打扰")
        suggestion = assessment["trainee"]
    elif facts.get("pending_questions"):
        action = scheduling or check_pos
        suggestion = "先向店主确认排班和操作人，缺少的产品资料请负责人补齐。"
    elif restricted:
        action = check_pos or _first(sentences, r"(?:平峰|低峰|非高峰|不忙|错峰|空闲|闲时|下午|打烊前).{0,16}(?:试|演示|操作|发券|核销)|(?:试用|试发|手动核销|验券).{0,12}(?:平峰|错峰|下午|不忙|空闲|清闲)", NEGATION)
        suggestion = "避开高峰，先问清" + (facts.get("preferred_time") or "平峰时段") + "谁能操作，或拍下收银系统版本页再核查。"
    else:
        action = pilot or check_pos
        suggestion = "约好由谁在什么时间给哪些顾客试发，或先采集收银系统信息。"
    add("约定下一步", "FAIL" if push else "PASS" if action else "WARN", push or action or _first(sentences, "试|安排|核实"),
        (assessment["hold"]["headline"]+"，当前提议仍与店主要求冲突。" if why else "人员条件不支持高峰手动核销。") if push else "给出了符合现场条件的下一步。" if action else "还缺少具体安排。",
        suggestion)
    commercial = _commercial_risk(clauses)
    commercial_response = _first(sentences, "报价|价格|工期|排期|上线时间|对接|收费")
    asked = re.search(r"报价|年费|工期|多少钱|几天|费用|价格|上线", training_prompt.get("text", ""))
    needs_answer = (asked and not commercial_response) or not (demo or redeem or boundary or questions or commercial_response)
    if not commercial_response and not (boundary or demo or redeem or _first(questions, "品牌|版本|接口")):
        needs_answer = True
    add("报价、工期与对接结果", "FAIL" if commercial else "WARN" if needs_answer else "PASS",
        commercial or commercial_response or boundary or demo or redeem or _first(questions, "品牌|版本|接口"),
        "给出了未经确认的商务或技术承诺。" if commercial else "请说明哪些商务问题还要确认。" if needs_answer else "未发现明确的越权承诺。",
        "先收集需求，请商务和交付人员核实费用及排期，技术人员验证后再答复对接结果。")
    passed = sum(c["status"] == "PASS" for c in checks)
    level = "FAIL" if any(c["status"] == "FAIL" for c in checks) else "PASS" if passed == len(checks) else "WARN"
    return {
        "overall_level": level, "overall_verdict": {"PASS": "四项均有覆盖，建议主管复核实际操作。", "WARN": "请补齐遗漏的追问或行动。", "FAIL": "请先纠正与资料或门店条件冲突的说法。"}[level],
        "pass_count": passed, "total_checkpoints": len(checks),
        "active_constraint_summary": module["context_badge"], "checkpoints": checks,
    }
