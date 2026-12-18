"""Interpret the shop's stated conditions once for visits, role play and exports."""
import re

# Keep verbatim clauses for the salesperson. A missing answer is not consent.
FOCUS = re.compile(r"写字楼(?:附近)?的?(?:白领|客人|顾客|上班族)?|办公室(?:白领|职员)?|附近(?:的)?(?:居民|上班族|学生|住户|白领)|周边(?:的)?(?:住户|居民|学生)|上班族|白领|学生|家长|宝妈|邻居|附近老客|回头客|老顾客|老客户|老客|熟客|社区居民|新顾客|新客|会员")
CUSTOMER = re.compile(FOCUS.pattern + r"|客人|顾客|客群|客户|人流|客流|目标人群|这批人|他们")
PERIOD = r"(?:午饭|中午|午间|午休|午市|午餐|午高峰|饭点|早上|早晨|上午|早高峰|早餐|下午|午后|傍晚|晚间|晚上|晚市|晚高峰|下班|早晚|夜间|夜里|周末|工作日|高峰|平峰)"
DECLINE = re.compile(
    r"(?:(?<!不)拒绝|不想|不愿意?|不接受|不同意|不考虑|不需要|没兴趣|没意愿|不打算|不让|不要|暂不|先不|不再|别再?|取消|停止|不准备|不做|不搞|不试|不(?=试用|试点|发券|发优惠券))"
    r"(?:再|做|参加|搞|用|任何|这个|这类|这种|优惠|电子|会员|搞什么|小范围|小规模|继续|安排|尝试|推销|推荐|提|送|参与|开展|拿|进行|给我|给他|给顾客|给会员|给老客|给客人|发){0,5}"
    r"(?:发.{0,4}券|用券|券活动|发放|试用|试点|试一试|优惠券|依靠打折|打折|促销|营销活动|优惠活动|活动|推券|试券|见面|联系|跟进|打扰)"
    r"|(?:不想|不愿|不打算|暂不|不再|拒绝)(?:再)?(?:做|搞|用|参加|参与|提供|安排)(?:任何|这次|这类)?(?:优惠|折扣|促销|让利)(?:了|啦|$)"
    r"|(?:发券|试用|试点|打折|优惠券|活动|推广|促销).{0,6}(?:算(?:我们|我|本店)?缺席|就?不(?:参与|参加|加入)|别算上(?:我|我们)|不算(?:我们|我|本店)|先跳过|先不参加|不跟了|不凑热闹)(?:了|吧|啦|$)"
    r"|(?:发券|试用|试点|打折|优惠券|活动).{0,5}(?:免谈|就算了|先算了|不必了|算了吧|想都别想|没兴趣|先不做|不接受|不考虑|不干|已拒绝|明确拒绝|不愿意|不做了)"
    r"|(?:店主|老板|我们|我)(?:明确|暂时|现在|就是|目前)?(?:不试了|不想试|拒绝了试用|不发券|不搞活动|不愿试|不愿意试|不参加|不做任何活动)"
    r"|明确拒绝(?:了|$)|不希望再?联系|(?:不要|不用|不必|别)再?(?:给我)?(?:打电话|打扰|跟进|找我|联系|过来|发消息)|停止推销|别再.{0,8}(?:推销|推荐|过来|来店里)|别(?:再)?来(?:了|[。！!，,]|$)|别来店里|别联系|勿扰|不再联系|别再找|别打电话|不要再来|别来推销|不许发券|不发优惠券|不愿发券|先不试[了吧]?$"
)
# A request to stop contact overrides earlier interest. Keep the original clause for review.
STOP_CONTACT = re.compile(
    r"(?:请勿|勿|别|不要|不许|不必|不希望|不需要|不用|拒绝)(?:你们?|销售|业务员)?再?(?:给我)?"
    r"(?:联系(?:我|我们)?(?:了|$)|上门|来店里|来推销|打电话|来电|打扰|找我|发消息|过来|跟进|来(?:了|$))"
    r"|(?:请勿|不要|别再|不再)联系|勿扰|停止推销"
    r"|(?:省得|甭|不用|不必|别)(?:再)?往(?:我|我们|咱们)?这(?:儿|里)?跑(?:了|啦|吧|$)"
    r"|(?:请勿|不要|别|不许|不希望|不想|不愿意?|不用|禁止|停止)(?:再|继续)?"
    r"(?:被(?:你们?|销售)?(?:联系|打扰|骚扰)|(?:给|向)(?:我|店主|店长|老板)(?:打电话|打了?$|发消息)|打给(?:我|店主|店长|老板)|联系(?:店长|老板|店主|我|我们)?(?:了|$)|接到(?:你们?|销售)?的?(?:电话|消息))"
)
OTHER_CONTACT = re.compile(
    r"(?:联[系络]|打电话|打扰|找|跟进)(?:给|这批|我的|我们的)?(?:收银|供应|软件|系统|POS|产品|设备|合作|服务)?"
    r"(?:顾客|会员|客人|用户|店员|员工|厂商|供应商|服务商|商家|商|厂家|团队|伙伴|公司|客服)", re.I
)
MARGIN = re.compile(r"往里搭.{0,7}(?:钱|毛|块|元)|贴进去.{0,6}(?:元|块|毛)|每卖.{1,10}赔|(?:这笔|这个|这单)?账.{0,6}(?:算不算得过来|算不过来|划不划算|算得过来吗)|亏(?:本|损|钱|了|不起)|赚不|倒贴|赔[本钱]|毛利|利润|净利|保本|单品成本|每.{0,5}成本|让利|补贴|优惠预算|折扣成本|优惠成本|活动成本|优惠.{0,24}谁[来出承担]|越卖越亏|算清.{0,24}账|每单.{0,15}赚|一杯.{0,15}赚|会不会亏|怕亏|亏不亏|亏了|折扣.{0,8}谨慎|(?:打折|折后|优惠|发券|让利|扣完).{0,12}(?:赚|剩|划算|亏)|(?:一杯|每份|每个|每件|一单).{0,8}(?:赚|就剩|只剩).{0,8}(?:钱|块|元|毛)|(?:券|折扣).{0,8}(?:谁承担|谁出|划算|亏)")
AUTO = r"(?:(?:自动|自己)(?:抵扣|减钱|扣减|扣款|优惠|减免|核销|折扣|扣钱|打折|减价|减掉|扣掉|抵掉|扣优惠|减优惠|立减)|(?:结[账帐]|收款|收银(?:台|系统|机)?)(?:时)?(?:能|可以|会)?直接(?:扣掉优惠|抵扣|减钱|扣减|减免|打折)|自动化|收银(?:端|台|系统|机)?(?:联动|打通)|POS\s*(?:对接|联动|打通))"
REQUIRES = re.compile(
    rf"(?:必须|必需|前提是|一定要|硬性要求|只接受|只考虑|只能|非得|要求|离不开|得先|坚持只接受).{{0,18}}{AUTO}"
    rf"|{AUTO}.{{0,12}}(?:是.{{0,3}}(?:前提|硬条件|硬要求|硬性要求|底线|先决条件|必需的|必须的|必要条件)|才[会肯愿行能]|否则|必须|才能|才考虑|再试用|再合作|才试|才做|没验证.{{0,4}}不想试|不行就算了)"
    rf"|(?:不能|没法|无法|没有|不支持|做不到).{{0,8}}{AUTO}.{{0,12}}(?:不[做试用买考合作]|免谈|就算了|就算啦|就别|别谈)"
    rf"|{AUTO}.{{0,14}}(?:做不到|办不到|不行|没法|无法|不能|不支持).{{0,8}}(?:不试|不做|算了|免谈|别谈|不考虑)", re.I)
NEVER_MANUAL = re.compile(r"(?:所有时段|任何时[间段]|全天|整天|任何时候|不管忙不忙|平峰也|空闲时也|闲时也|错峰也|下午也|从来|一律).{0,14}(?:不能|无法|不许|没法|没空|拒绝|不想|不愿|不做|没时间|不允许|不接受|不可能|不准|不可|不支持).{0,10}(?:手动|核销|网页|验券|核券|切屏)|(?:不接受|禁止|拒绝|不允许|不考虑|不愿意?|不想|不做).{0,5}(?:一切|任何|网页|人工|手工|手动).{0,4}核销")
SITUATION = {
    "decline": (
        "暂不试用", "尊重店主决定，暂停发券",
        "店主尚未接受试用，先停止推介和试用安排。",
        "记录店主的决定，未经同意不再跟进。", "您先别推活动了，能记下我的顾虑吗？",
        "撤回发券提议，尊重意愿，记录原因。", "明白，先不发券，也不安排试用。我记下您的决定，等您需要时再说。"),
    "margin": (
        "先算成本", "先确认优惠后还能赚多少",
        "暂缓发券。先和店主核对单品售价、变动成本、每单让利和预算上限。",
        "请店主确认单品成本和最低可接受毛利，核算后再决定是否试用。", "这笔优惠谁承担？卖一份还能剩多少钱？",
        "先询问成本、让利和毛利底线，算清前暂缓试用。", "先不发券。请问单品成本、优惠预算和最低毛利是多少？我先和您核算。"),
    "pos": (
        "先查收银", "先验证收银系统能否自动抵扣",
        "店主要求收银端自动抵扣，目前没有验证结果。先暂停发券试用。",
        "请技术人员核实收银品牌、软件版本和接口权限，实测可行后再商议试用。", "要是结账不能自动减钱，这个活动我就做不了，你怎么确认？",
        "先核查收银系统，不能承诺自动抵扣或用手工操作替代。", "先不安排试用。我先记录收银品牌和版本，请技术人员核查接口权限并实测。"),
    "manual": (
        "暂停核销试用", "先找到门店接受的核销方式",
        "门店无法接受网页手动核销，单纯改时间也无法解决。暂停核销试用。",
        "询问店主能接受的操作方式，请技术人员核实收银品牌、软件版本和接口权限。", "平时我也没办法手动核销，你还有什么办法？",
        "不建议改时段手动核销，先核实门店能接受的方式。", "我先暂停试用，请问您能接受哪些操作方式？我先核实收银接口权限。"),
    "mismatch": (
        "时段不匹配", "店员有空时，目标顾客不在店",
        "暂缓发券。只改到店员空闲的时段，可能覆盖不到这批顾客。",
        "请店主核对客流和排班，找出双方都合适的时间。没有重合时段就先暂停。", "这批客人那个时间不来，发出去的券谁来用呢？",
        "指出客流和排班不匹配，暂缓试用并核对两者的交集。", "先不发券。请问目标顾客到店的时段和店员能操作的时间有没有重合？"),
    "clarify": (
        "需要澄清", "核对现场说法",
        "记录中有冲突或条件未定，先向店主确认，不承诺试用。",
        "核对最新意愿与高峰分工，更新拜访记录后再决定。", "上次说的情况变了，你得先和我核对什么？",
        "核对最新意愿和分工，暂缓试用。", "先暂停试用，请问现在的意愿和高峰分工是什么？"),
    "other": (
        "先问目标", "先确认本次要解决的问题",
        "当前诉求与回店发券的关系尚不清楚，暂缓推荐活动。",
        "请店主明确希望改善的经营指标，核实产品能否支持后再决定。", "我关心的事情跟这张券有什么关系？",
        "追问业务目标，先不推动试用。", "先不发券，请问您最希望改善哪个经营指标？我再核实产品能力。"),
}


def _period(slot):
    for label, pattern in (("午间", "午饭|中午|午间|午休|午市|午餐|午高峰|饭点"), ("下午", "下午|午后"),
                           ("上午", "早上|早晨|上午|早高峰|早餐"), ("晚间", "傍晚|晚间|晚上|晚市|晚高峰|下班|夜间|夜里")):
        if re.search(pattern, slot):
            return label
    match = re.search(r"(\d{1,2})(?=[:：点时])", slot)
    if match:
        h = int(match.group())
        if 6 <= h <= 10:
            return "上午"
        if 11 <= h <= 13:
            return "午间"
        if 14 <= h <= 17:
            return "下午"
        if 18 <= h <= 23:
            return "晚间"
    return ""


def assess(f, signal=None):
    text = f["raw_text"]
    clauses = [s.strip() for s in re.split(r"[，,。；;！!\n]", text) if s.strip()]
    evidence = {}
    only, absent, slot = "", "", f["preferred_time"]
    audience = FOCUS.search(text)
    ready = ""
    contact_stop = ""
    if f.get("staff_conflict"):
        evidence["clarify"] = f["staff_conflict"]
    for s in clauses:
        # A request about contacting a supplier or member is not the owner's refusal.
        third_party = bool(OTHER_CONTACT.search(s) and re.search(r"不要|请勿|别|不需要|不用|停止|不再|不许|不希望|不想",s))
        if third_party:
            evidence.setdefault("clarify",s)
        intent = OTHER_CONTACT.sub("",s) if third_party else s
        if not re.search(r"(?:没有|并未|并非|并不|未曾|没|不是|不再|不会)(?:明确)?(?:拒绝|不同意|不愿|不考虑|不接受)|不(?:是|想|会)不", s) and DECLINE.search(intent):
            if not re.search(r"能否|是否|不一定|如果.{0,14}不试用|不试用可以吗|不试用行吗|[？?]", s):
                evidence["decline"] = s
        if STOP_CONTACT.search(intent) and not re.search(
                r"如果|假如|除非|(?:并非|不是|从未|没有)(?:说过|说|要求)?(?:请)?(?:勿|别|不要|不需要|不用|停止|不想|不希望)|[？?]"
                r"|(?:会员|客户群|顾客|客人|消费者|供应商|厂商).{0,6}被(?:联系|打扰)|(?:给|向)(?:会员|顾客|客人|厂商|供应商)打电话",s):
            contact_stop = s
        if MARGIN.search(s) and not re.search(r"(?:已经?|刚)(?:算好|算清|核实|核算|确认|核对)了?.{0,5}(?:毛利|利润|成本|预算)|(?:毛利|利润|成本|预算).{0,6}(?:没问题|已确认|(?<!没)(?<!未)(?<!没能)算(?:好|清)了|已核实|已算清|已经算清|已核算|已经核算|可接受|在预算内)|不(?:担心|考虑|在意|怕).{0,6}(?:毛利|利润|亏)|(?<!会)(?<!会不)不会亏", s):
            evidence["margin"] = s
        if NEVER_MANUAL.search(s) and not re.search(r"(?:高峰|忙时).{0,5}(?:不接受|禁止|不能|拒绝|不允许)", s):
            evidence["manual"] = s
        if CUSTOMER.search(s) and re.search(r"(?:只|仅|都在|集中|只会|才来|才有空|主要在|就来|都赶在)", s) and (re.search(PERIOD, s) or re.search(r"\d+[点:：]", s)):
            only = s
        if re.search(r"没人来(?!得及|帮忙|操作|核销|收银)|没人到店|没人买|(?:平峰|闲时|错峰|下午|晚上).{0,6}(?:没客|不来客|没生意)|没有.{0,5}(?:客人|客流|顾客|人来(?!得及|帮忙|操作|核销|验券|收银|切网页))|(?:客人|顾客|白领|熟客|客群|他们|上班族).{0,10}(?:不来|不在|不会来|不到店|都走了|不光顾|来不了)|(?:不来|不会来).{0,4}(?:店里|消费)", s):
            absent = s
        if re.search(r"(?:愿意|同意|接受|答应|可以)(?:小范围|少量|小规模|先)?(?:试|发券)|想试试|能试一试", s) and not re.search(r"不|没|拒绝|是否|[吗？?]", s):
            ready = s
        if (not slot and re.search(r"有空|能抽空|可以抽空|能操作|能切网页|人手充足|可以.{0,6}核销|有人核销|才方便|有时间操作|腾得出手|忙得过来|才闲下来", s)
                and re.search(PERIOD,s) and not re.search("没空|无法|不能|不方便|不可以|不想|没法|是否|能否|不确定|高峰有人手|没人|无人|没有人",s)
                and (not CUSTOMER.search(s) or re.search("店员|员工|核销|操作|商家|人手", s))):
            slot = re.search(PERIOD,s).group()
    for sentence in re.split(r"[。；;！!\n]", text):
        trigger = REQUIRES.search(sentence)
        if trigger and not re.search(r"(?:不|并非|没有|无需)(?:要求|必须|一定要|只接受|非得)|自动.{0,5}(?:不是|并非)(?:硬性?)?(?:前提|必须|条件|要求)|(?:是否|是不是|要不要|需不需要|有没有)必须|必须.{0,18}(?:吗|么|[？?])", sentence):
            evidence["pos"] = trigger.group()
            if re.search(r"否则|没验证|要是|不能|如果|做不到|不支持|无法|没有|没法", sentence) and evidence.get("decline") and evidence["decline"] in sentence and not re.search(r"不再联系|拒绝发券|拒绝试用|别联系|勿扰",sentence):
                evidence.pop("decline")
    exclusive = only and re.search(r"只|仅|才来|才有空", only)
    if (absent and (not f.get("peak_confirmed") or (slot and _period(absent) and _period(slot) == _period(absent)))) or (
            exclusive and not f.get("peak_confirmed") and (
                (slot and _period(only) and _period(slot) and _period(slot) != _period(only))
                or ("高峰" in only and not f["peak_manual_feasible"])
                or (f["peak_manual_feasible"] is False and _period(only) and re.search(r"只有|仅能|只能|才有空", only) and "高峰" in text and not slot and not _period(f["peak_label"]) and re.search("午休|午饭|午高峰|高峰",only))
                or (f["peak_manual_feasible"] is False and _period(f["peak_label"]) and _period(only) == _period(f["peak_label"])))
            ):
        evidence["mismatch"] = absent or only
    if signal and signal.get('intent') in ("decline", "margin", "pos", "manual", "mismatch"):
        evidence.setdefault(signal["intent"], signal["quote"])
    if signal and signal.get("reviewed"):
        if signal["intent"] == "stop":
            contact_stop = signal["quote"]
        elif signal["intent"] in ("other", "clarify"):
            evidence.setdefault(signal["intent"], signal["quote"])
    if contact_stop:
        evidence["decline"] = contact_stop
        evidence["contact_stop"] = contact_stop
    elif ready and "decline" in evidence:
        later_refusal = text.rfind(evidence["decline"]) > text.rfind(ready) and re.search("今天|这次|目前|现在|改口|最新|刚|如今|决定|后来",evidence["decline"])
        if not later_refusal:
            evidence["clarify"] = ready
    if re.search(r"只想|只关心|只考虑|只需要|只要|目标是|希望|想解决|想减少|想降低|想避免",text) and re.search(r"库存|盘点|外卖配送|员工排班|工资|发票|账务|仓储|报损|采购|食材损耗|冷链|爽约|预约提醒|排号候补",text) and not re.search(r"复购|老客|再来|回店|再次消费|会员活动", text):
        evidence["other"] = next(s for s in clauses if re.search("库存|盘点|外卖配送|员工排班|工资|发票|账务|仓储|报损|采购|食材损耗|冷链|爽约|预约提醒|排号候补", s))
    reason = next((k for k in ("decline", "pos", "manual", "mismatch", "margin", "clarify", "other") if k in evidence), "")
    if not contact_stop and reason == "decline" and "clarify" in evidence and evidence["clarify"] == ready and ready:
        reason = "clarify"
    if reason:
        badge, headline, plan, action, question, task, example = SITUATION[reason]
        if "margin" in evidence and reason != "margin":
            plan += "另有毛利顾虑，须先算清成本和优惠预算。"
            if reason == "decline":
                action = "记录拒绝原因。若店主另行同意，再核算单品成本、让利与毛利。"
        if contact_stop:
            headline = "尊重店主要求，停止联系"
            plan = "暂停发券和试用安排。不再主动致电、上门或推送试用消息。"
            action = "标记停止联系。除非店主另行同意，不再主动跟进。"
            task = "记录停止联系的要求，不再推销、约期或回电。"
        if "pos" in evidence and reason != "pos":
            plan += "收银端自动抵扣仍需核实品牌、软件版本和接口权限。"
        if not f["peak_manual_feasible"] and f["manual_confirmed"] and f["peak_staff_count"] is not None:
            plan += "高峰不安排手动核销。"
        hold = dict(mode="HOLD_" + reason.upper(), badge=badge, headline=headline, plan=plan, next_action=action)
    else:
        hold, question, task, example = None, "", "", ""
    if reason:
        prompts = [action]
    elif f["pending_questions"]:
        prompts = f["pending_questions"][:2]
        if len(prompts) < 2:
            prompts.append("希望哪一批顾客回来，他们通常几点到店？")
    elif not f["peak_manual_feasible"]:
        prompts = ["店员能操作的时段，目标顾客也会到店吗？", "如果没有合适时段，您愿意先核查收银系统吗？"]
    else:
        prompts = ["这批顾客通常什么时候回来？", "谁能在顾客回店时核销？优惠在收银台怎么记账？"]
    prompts += ["一次试用后，您更看重回店人数、排队时间还是单品毛利？"] if not reason else []
    return dict(reason=reason, hold=hold, evidence=evidence, audience=audience.group() if audience else "",
                customer_time=only or absent, staff_time=slot, intent="暂不接受" if reason == "decline" else ("待澄清" if reason == "clarify" else "有试用意向" if ready else "待确认"),
                prompts=prompts, owner_question=question, trainee=task, exemplar=example)


def opening_line(reason, goal):
    if reason:
        return {"decline":"明白，今天不安排试用。我先记下您的决定。",
                "pos":"您希望结账自动抵扣才能试，对吗？能先核对一下收银系统吗？",
                "margin":"咱们先算一下优惠后每单还能赚多少，您希望至少留多少毛利？",
                "mismatch":"您想留住的客人通常几点来？那时店里有人能核销吗？",
                "manual":"您希望店员在收银时省掉哪些动作？",
                "clarify":"之前的情况有变化，能再核对一下现在的分工和意愿吗？",
                "other":"您最希望先解决哪个经营问题？我们先核对适用范围。"}[reason]
    if goal.startswith("确认顾客"):
        return "您最希望哪一批顾客回来？通常什么时候方便操作网页？"
    return f"您希望{goal}，对吗？这批客人通常什么时候来？"
