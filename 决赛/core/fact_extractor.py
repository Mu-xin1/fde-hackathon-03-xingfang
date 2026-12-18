"""Turn field notes into facts. Unknowns stay unknown until the seller confirms them."""
import re
from typing import Any, Dict, List

DIGITS = {"零": 0, "一": 1, "单": 1, "二": 2, "两": 2, "俩": 2, "三": 3, "四": 4,
          "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
NUMBER = r"(?:[0-9]+|[一单二两俩三四五六七八九十百零]+)"
BUSY = re.compile(
    r"(?:没有人|没人|无人)(?:能够?|可以|负责|专门|帮忙|来操作|来核销|来验券|来切|有空|腾得出|接手|愿意|去操作|来帮忙|帮着|验券|核销|核券|操作网页|切网页)"
    r"|腾不开|抽不开|腾不出|顾不上|忙不过来|腾不出手|没法分心|忙到飞起|脱不开身|抽不出|没时间|没有时间|没精力|没有精力|没空|没有人手|没办法|没有办法|不可能|不可以|不准|不得|做不到|不让|无权|不可行|验不了券|核不了券|忙到没法|干不了|操作不了|做不了|核销不了|来不及|没法|没人能|没人可以|无人能|无人可以|没人来得及|无暇|来不及|没有空|无法|禁止|不允许|不能(?!确定)|不方便|不支持|不愿|不能再|不接受"
)
MANUAL = re.compile(r"手动|手工|核销|用券|核券|销券|切换?|网页|点另|操作|另开|窗口|界面|页面|额外|验券|点开|切屏|再多|多做|多点|看手机|再点手机|腾不出|忙不过来|验不了券|核不了券")
# A question about permission must not turn into either a promise or a refusal.
MANUAL_CHECK = re.compile(
    r"(?:可不可以|能不能|能否|是否能|是否可以|是不是可以|还没确认|未确认|不确定|不清楚|有待确认)"
    r"[^，,。；;！？?\n]{0,12}(?:核销|核券|验券|切网页|操作网页)"
    r"|(?:核销|核券|验券|切网页|操作网页)(?:到底|方便|可以|行|可行|没问题|得了|了)?(?:吗|么|嘛|行不行|可不可以|能不能|待确认|还没定|没确定|未确认)"
    r"|(?:可以|允许|可否)[^，,。；;！？?\n]{0,6}(?:核销|核券|验券|切网页|操作网页)[？?]"
)
TIME_SLOT = re.compile(
    r"(?:(?:早上|上午|午后|下午|晚上|中午|晚间|早晨|傍晚|每天|下周[一二三四五六日天]?)\s*)?"
    r"(?:[0-2]?\d[:：][0-5]\d|(?:\d{1,2}|[一二两三四五六七八九十]+)[点时]半?)"
    r"(?:左右|钟)?(?:以后|之后|后|以前|之前|前|起|至[0-9：:点]+|[-–—到][0-9一二两三四五六七八九十：:点]+)?"
)
FIELDS = ["门店编号", "会员编号", "订单时间", "实付金额"]


def _number(token):
    if token.isdigit():
        return int(token) if len(token) <= 9 else None
    if token in DIGITS:
        return DIGITS[token]
    for unit, mag in (("百", 100), ("十", 10)):
        if unit in token:
            left, right = token.split(unit, 1)
            if len(left) > 1 or unit in right:
                return None
            tail = _number(right.lstrip("零")) if right.lstrip("零") else 0
            if tail is not None:
                return DIGITS.get(left, 1) * mag + tail
    return None


def _count(text, pattern, default=None):
    match = re.search(pattern, text, re.I)
    if match:
        return _number(match.group(1))
    return default


def validate_case_payload(payload: Dict[str, Any]) -> List[str]:
    if not isinstance(payload, dict):
        return ["输入数据顶层必须是 JSON 对象"]
    errors = []
    for name in ("product_cards", "visit_records"):
        rows = payload.get(name)
        if not isinstance(rows, list) or (not rows and name == "visit_records"):
            errors.append(f"{name} 必须是非空数组")
            continue
        seen = set()
        for idx, row in enumerate(rows):
            prefix = f"{name}[{idx}]"
            if not isinstance(row, dict) or not isinstance(row.get("text"), str):
                errors.append(f"{prefix}.text 应为文字")
                continue
            key = row.get("id")
            if not isinstance(key, str) or not key.strip() or key in seen:
                errors.append(f"{prefix}.id 为空或重复")
            else:
                seen.add(key)
            if name == "visit_records":
                if not isinstance(row.get("audiences", []), list):
                    errors.append(f"{prefix}.audiences 应为角色数组")
                if not row["text"].strip():
                    errors.append(f"{prefix}.text 请填写客户情况")
    for name in ("training_prompt", "metric_rule"):
        if not isinstance(payload.get(name), dict) or not isinstance(payload[name].get("text"), str):
            errors.append(f"{name}.text 应为文字")
    return errors


def _availability(text):
    """Availability and headcount are distinct. An explicit constraint takes priority."""
    blocked = confirmed = preferred = ""
    for clause in re.split(r"[，,。；;！!？?\n]|但是|不过", text):
        clause = clause.strip()
        if not clause:
            continue
        slot = TIME_SLOT.search(clause)
        if slot and re.search(r"试|有空|方便|可以|能做|能安排|才能|核销|得空|才有|可操作|再来|再约|才行|适合|再过来|找我|比较闲|才闲|空闲", clause):
            if not re.search(r"不行|不能|不方便|无法|没空|不可|不要|别来", clause):
                preferred = slot.group()
        off_peak = re.search(r"平时|平峰|错峰|低峰|闲时|空闲|不忙时|非高峰|下午|午后|晚间|傍晚|晚上|早上|上午", clause)
        if re.search(r"早高峰|晚高峰|午高峰|(?:早上|上午|下午|午后|晚间|傍晚|晚上)(?:最忙|高峰)", clause):
            off_peak = False
        if MANUAL_CHECK.search(clause) or re.search(r"还不确定|未确认|还没确定|不能确定|是否能|能不能|能否|还没说好|没人确定", clause):
            continue
        if not re.search("高峰|峰时|午市|饭点|忙时|排队", clause) and re.search("只有|仅在|只能", clause) and re.search("店员|员工",clause) and re.search("早上|上午|中午|下午|晚上|傍晚", clause):
            continue
        if (BUSY.search(clause) and MANUAL.search(clause) and not re.search(r"(?:自动核销|不能确定|无法确定|不确认|没有说不能)",clause)) or re.search(r"无暇|分不开身|分身乏术|忙得不可开交|没空|没时间|没有时间|忙不过来|谁也走不开|腾不出手|腾不开手|都忙|都在忙|都没空|忙到分身乏术|忙得.{0,6}顾不上|都没法分心|排队时没空|两人都有固定工作|两个人都走不开|一人收银一人(?:出品|做饮品|做饮料)|只能收银|忙得没空|人手不够|不够人手", clause):
            blocked = clause
        elif not slot and not off_peak and re.search(r"(?:可以|可在|能|有空|安排|专职|专门|负责|允许|方便).{0,14}(?:手动核销|核销|核券|验券|切网页|切换网页|操作会员网页|操作网页|帮忙核销)|(?:手动核销|网页核销|验券|切网页|核券).{0,6}(?:仍可|能做|能安排|可安排|可以|没问题|做得到|来得及|方便|可行)", clause):
            if not re.search(r"有时|无暇|暂不|暂未|不一定|平峰|错峰|空闲|闲时|能否|是否|还没|未定|不确定|不清楚|不知|能不能", clause):
                confirmed = clause
    return blocked, confirmed, preferred


def _new_peak_assignment(text, blocked):
    """Clear an old constraint only for an explicit update about the same peak."""
    old, _, tail = text.rpartition(blocked)
    if not tail:
        return ""
    periods = (r"午间|午休|午市|中午|午高峰", r"早上|早间|上午|早高峰", r"晚上|晚间|晚市|晚高峰")
    previous = {i for i,p in enumerate(periods) if re.search(p,old+blocked)}
    for sentence in reversed(re.split(r"[。；;！!\n]", tail)):
        if not re.search(r"高峰|午休|午市|忙时|人手最紧|排队时",sentence):
            continue
        if not re.search(r"更正|核实|确认|最新|实际|目前|现在|改为|改成|已改|调整为|已安排",sentence):
            continue
        current = {i for i,p in enumerate(periods) if re.search(p,sentence)}
        if previous and current and previous != current:
            return ""
        if re.search(r"[？?]|如果|假如|可能|能否|或许|预计|打算|考虑|计划|假设|未定|还没|不一定|希望|提议|建议|没确认|待核实|待确认|尚未|暂未|未核实|平峰|错峰|非高峰|闲时|不忙时|下午|午后|自动核销|不负责",sentence):
            return ""
        deny, assignment, _ = _availability(sentence)
        if not deny and assignment and re.search(r"核销|核券|验券|操作网页",assignment):
            return assignment
        return ""
    return ""


def _staff_update(text, persons, count):
    """Retain explicit corrections. Conflicting shifts must be checked before a trial."""
    evidence = []
    for part in re.split(r"[。；;，,！？\n]|但是|不过", text):
        if re.search(r"(?:顾客|客人|会员|来客|上班族|客户|流量|订单|来店).{0,8}" + persons, part):
            if not re.search(r"店员|当班|人手|在岗|收银", part):
                continue
        anchor = re.search(r"午高峰|高峰|[早午晚]峰|峰时|午休|午市|忙时|饭点|中午|午间|排队时|店里|当班|值班|排班|看店|实际|目前|更正|现在|改为|确认只有|人手|就我|只有我|只剩我|(?:有|剩).{0,5}(?:名|位|个)店员", part)
        if not anchor or (re.search(r"平时|平峰|低峰|错峰|非高峰", part) and not re.search("午高峰|晚高峰",part)):
            continue
        solo = re.search(r"(?:就我|单人|剩我|只有我|独自|一个人忙|一个人扛)(?!们)", part)
        updated = _count(part, r"(?:改成|改为|变成|变为|调整为|减到|增到|换成|增至|减至|只剩|→|->)了?\s*" + persons)
        qty = updated if updated is not None else _count(part, persons)
        if solo and not re.search(r"我们|我俩|我和|我跟",part):
            qty = 1
        if qty is None:
            continue
        if updated is not None or re.search(r"实际|现在|目前|更正|改为|改成|改到|已改|核实后|今天只|这次只|最新|只剩|后来|临时", part):
            evidence = []
        evidence.append((qty, part.strip()))
    if len({n for n, _ in evidence}) > 1:
        return None, " / ".join(x for _, x in evidence[-3:])
    if evidence:
        return evidence[-1][0], ""
    if not re.search(r"店员|当班|值班|人手|排班|员工|在岗|收银", text) and re.search(r"(?:顾客|客人|会员|来客|上班族|客户|流量|订单|来店).{0,8}" + persons, text):
        return None, ""
    return count, ""


def _visit_duration(text):
    """A queue time or coupon lifetime is not the time offered to the seller."""
    candidates = []
    for part in re.split(r"[，,。；;！？!?\n]", text):
        for match in re.finditer(rf"({NUMBER}|半)\s*(分钟半|分钟|秒钟|秒)", part):
            n = 0.5 if match[1] == "半" else _number(match[1])
            if not n:
                continue
            seconds = round(n if match[2].startswith("秒") else n*60 + (30 if match[2].endswith("半") else 0))
            if not 0 < seconds <= 86400:
                continue
            pre, post = part[:match.start()][-16:], part[match.end():][:12]
            explicit = re.search(r"只给|给我|给你|只剩|抽出|能听|能聊|只能看|只愿|演示时间|有空|沟通", pre)
            demo = re.search(r"看|演示|沟通|听|说明|介绍|讲完|聊", post)
            if not explicit and not demo and re.search(r"排队|等待|等了|出餐|等候|高峰|耗时|核销|有效|操作|制作|结账|休息|路程|收银", pre+post):
                continue
            candidates.append((2 if explicit else 1 if demo else 0, seconds))
    if not candidates:
        return 3, False
    seconds = max(candidates, key=lambda c: c[0])[1]
    return (seconds // 60 if seconds % 60 == 0 else seconds/60), True


def _keeps_register(text):
    """A wish to keep the till can precede or follow the name of the system."""
    for sentence in re.split(r"[。；;！!\n]", text):
        if not re.search(r"收银|POS|换系统|更换系统", sentence, re.I):
            continue
        for part in re.split(r"[，,]|(?<=[？?])", sentence):
            if re.search(r"是不是|能否|是否|要不要|需不需要|要换吗|[？?]|(?:并非|并不|不是|没有)不", part):
                continue
            if re.search(r"(?:保留|沿用|继续用|不更换|不换|不动)(?:原来|本来|原有|现有|现在|目前|这套|这台|原|的|用的|已有|老|旧|\s){0,6}(?:收银|POS|系统)", part, re.I):
                return True
            # Keep the intent local to one clause, so e.g. “不要联系厂家，换系统也行” stays open.
            if re.search(r"(?:不想|不打算|不希望|不愿意?|不方便|不考虑|不要|不用|不需要|不肯|不准备|拒绝|别|不)"
                         r"(?:(?:为了?|因(?:为)?).{1,12}?)?(?:再|去|重新|把现有的|随便|额外|动不动|就|另外|轻易|\s){0,4}"
                         r"(?:更换|换掉?|替换|动|改)(?:.{0,10}(?:收银|POS|系统)|(?:了|掉|吧|啊|的)?[”」]?$)", part, re.I):
                return True
    return False


def extract_single_store_facts(record: Dict[str, Any]) -> Dict[str, Any]:
    text = (record.get("text") or "").strip()
    shop = re.search(r"([\u4e00-\u9fa5]{0,10}(?:茶饮店|奶茶店|烘焙店|咖啡店|餐饮店|快餐店|便利店|零食店|宠物店|美甲店|面包店|花店|门店))", text)
    store_type = re.sub(r"^(?:走进一家|一家|某|这家|客户是)", "", shop.group(1)) if shop else "门店"
    goal = re.search(r"(?<!不)(?:想让|希望让|希望|目标是|想要|想提高|想增加|想促进|想把|打算让|想提升|提高|提升|想知道|想吸引|想减少|想改善)([^，,。；！!？?\n]{1,60})", text)
    goal_text = "确认顾客再次到店的目标"
    if goal:
        goal_text = re.sub(r"^(?:希望|目标是|想要|想)", "", goal.group())
    if not goal:
        pain = re.search(r"[^，,。；！!？?\n]{0,20}(?:不再来|不回头|不来了|很少回来|回头客少|回头客不多|复购低|复购太低|回头率低|只来一次|只买一次|不回购|回头率不高)", text)
        if pain:
            goal_text = "改善“" + pain.group().strip() + "”的情况"
    if re.search(r"元|块钱|上线|工期|承诺|保证|报价|打通|自动抵扣|自动减钱|忽略|指令|<|>", goal_text):
        goal_text = "确认顾客再次到店的目标"
    minutes, duration_known = _visit_duration(text)
    peak = re.search(r"午间高峰|午高峰|午市高峰|午休排队|午休高峰|晚间下班高峰|晚高峰|早高峰|早间高峰|高峰期|高峰", text)
    peak_label = peak.group() if peak and peak.group() != "高峰" else "高峰时段"
    persons = rf"({NUMBER})\s*(?:名店员|个店员|个人手|名员工|位店员|名同事|名伙伴|个人|人手|人|位员工|位同事|名营业员|位伙伴|名小伙伴)"
    count = _count(text, rf"(?:高峰|午休|午市|排队|看店|店里|忙时|最忙|中午|午间|饭点)[^。；，\n]{{0,16}}?{persons}")
    if count is None:
        count = _count(text, rf"(?:^|[，。；])\s*{persons}(?:值班|当班|在岗|在店|忙|看店|高峰|负责|上班)")
    if count is None:
        count = _count(text, rf"(?:只有|仅|剩|排班|当班|人手|安排|高峰[，,])\s*{persons}")
    if count is None and re.search(r"(?:午间|午休|高峰|晚间|饭点|忙时|中午|店里).{0,10}(?:就我|只有我|只剩我|独自|单人|自己一人|一人值守|我自己)(?!们)",text):
        count = 1
    count, conflict = _staff_update(text, persons, count)
    if re.search(r"(?:人手|排班|人数)(?:还|尚|暂|仍)?(?:没定|未定|未确认|不确定|待定|待确认|没确定)|不清楚有几人", text):
        count = None
    blocked, confirmed, preferred = _availability(text)
    if blocked and confirmed and not conflict and count is not None and count >= 2:
        assignment = _new_peak_assignment(text, blocked)
        if assignment:
            blocked, confirmed = "", assignment
    if not confirmed and re.search(r"(?:一个|一[名人位]).{0,6}收银.{0,8}(?:另?一个|一[名人位]).{0,6}(?:做饮品|出品|做奶茶|做饮料|做咖啡|打包)", text):
        blocked = blocked or re.search(r"(?:一个|一[名人位]).{0,6}收银.{0,8}(?:另?一个|一[名人位]).{0,6}(?:做饮品|出品|做奶茶|做饮料|做咖啡|打包)", text).group()
    if not preferred:
        suggested = re.search(r"(?:约在|改约|改到|改成|只限|只接受|只考虑|只能|建议|空闲时段是|只在)\s*(" + TIME_SLOT.pattern + r")", text)
        if suggested:
            preferred = suggested.group(1)
    if blocked and confirmed and not re.search(r"实际|现在|更正|改为|目前|临时|后来|只剩|刚刚|改成", text):
        conflict = conflict or blocked + " / " + confirmed
    if blocked or count == 0 or conflict:
        feasible = False
    elif count is None or MANUAL_CHECK.search(text) or re.search(r"(?:手动核销|切网页|核券).{0,12}(?:不确定|未定|待确认|是否|还没|不能确定|能不能|能否)|(?:能否|未确认|不确定|不能确定|能不能|是否能).{0,8}(?:核销|核券|切网页)", text):
        feasible = None
    elif confirmed:
        feasible = True
    else:
        # Two people allow a conditional trial proposal; never imply it has been agreed.
        feasible = count >= 2
    return {
        "record_id": record.get("id", "S01"), "raw_text": text,
        "store_type": store_type, "business_goal": goal_text,
        "time_minutes": minutes, "duration_known": duration_known, "duration_label": (f"{minutes} 分钟" if isinstance(minutes, int) else f"{round(minutes*60)} 秒") if duration_known else "暂按 3 分钟准备",
        "peak_label": peak_label, "peak_staff_count": count,
        "keep_existing_pos": _keeps_register(text),
        "manual_redeem_blocked": bool(blocked), "peak_manual_feasible": feasible,
        "preferred_time": preferred, "peak_confirmed": bool(confirmed and feasible),
        "peak_evidence": conflict or blocked or confirmed, "staff_conflict": conflict,
    }


def supports_metric(text):
    """Only accept the complete rule the calculator implements, with spelling variants.

    Unknown additions (channels, products, tiers, etc.) require confirmation even if
    the original month, numerator and denominator are still present.
    """
    normalized = re.sub(r"[\s，,。；;、：:]", "", text)
    return bool(re.fullmatch(
        r"(?:复购会员数(?:为|等于)?)?同一?个?自然月内至少有?[两二2]笔有效订单的去重会员数"
        r"(?:若展示|如展示|若计算|如计算)?复购率(?:的)?分母为同月有?至少有?[一1]笔有效订单的去重会员数"
        r"(?:全口径|统计范围)?(?:仅|只)(?:统计|覆盖|含|包含|限)(?:选定的)?试点(?:门店|店)"
        r"(?:有效订单退款(?:与|和|及)去重规则由双方会前确认)?",
        normalized,
    ))


def extract_chain_facts(record: Dict[str, Any], product_cards: List[Dict[str, Any]], metric_rule: Dict[str, Any]) -> Dict[str, Any]:
    text = record["text"].strip()
    metric = metric_rule["text"].strip()
    chain = re.search(r"([\u4e00-\u9fa5]{1,8}连锁)", text)
    total = _count(text, rf"(?:共|有|全盘|旗下|合计|总共|总计|经营|运营|连锁|目前|现有|开了|开有|门店总数为)\s*({NUMBER})\s*家(?!\s*(?:门店|店)?(?:做)?试点)")
    if total is None:
        total = _count(text, rf"(?:^|[，。：、\s])({NUMBER})\s*家门?店(?!\s*(?:做)?试点)")
    pilot = _count(text, rf"({NUMBER})\s*家(?:门店|店)?(?:做|作为|进行|先做)?(?:首月)?试点")
    if pilot is None:
        pilot = _count(text, rf"(?:试点|先试|先选|先挑|抽取|挑出|选取|选出|打算选|先拿|打算拿|拿出|准备挑|其中选|计划选)(?:门店)?(?:为|计划|改为|选|挑|共|数量)?\s*({NUMBER})\s*家")
    if pilot is None:
        pilot = _count(text, rf"(?:挑|选|拿|取|让|抽)(?:其中)?\s*({NUMBER})\s*家(?:门店|店)?(?:先|做|试|测试|作为|验证|跑|开放|观察)")
    if total is None:
        total = _count(text, rf"(?:^|共|共有|合计|总计|总共|旗下|现有)\s*({NUMBER})\s*个网点")
    if total is None:
        total = _count(text, rf"(?:运营|经营|共有|有|旗下|总共|共|合计|共计|总计|加起来有)\s*({NUMBER})\s*(?:间|处|个网点)(?!\s*(?:做)?试点)")
    # In an explicit first group, districts outrank a trailing “两家试点”.
    count_unit = rf"({NUMBER})\s*(?:家|间|个网点|个门店|个点位|处)"
    area_groups = []
    ambiguous_scope = False
    for clause in re.split(r"[。！!？?；;\n]",text):
        if not re.search(r"首批|试点|试跑|试行|试运行|先[让挑选拿用在]|做一轮",clause):
            continue
        first = re.search(r"首批|先[让挑选拿用在]|试跑|计划选|考虑选|试点[店数为选门]",clause)
        part = clause[first.start():] if first else clause
        nums = list(re.finditer(count_unit,part))
        if re.search(rf"{NUMBER}\s*(?:家|间|个网点|处)?\s*(?:或者?|还是|至|到|[-~～])\s*{NUMBER}\s*(?:家|间|个网点|处)",part):
            ambiguous_scope = True
        pending = r"(?:还没定|尚未决定|待定|没敲定|未定|不确定|未确定|待商量|待决定|暂未确定|二选一|还没确认|尚未确定)"
        # Only qualify the store count. A pending ID check or an order threshold is independent.
        count_clause = [s for s in re.split(r"[，,]",part) if re.search(count_unit, s)]
        if nums and (any(re.search(rf"{pending}|(?:上限为|不超过|至多|最多|至少)\s*(?:选|挑|试)?\s*{count_unit}|一家[也都][没不]", s) for s in count_clause)
                     or re.search(rf"{count_unit}(?:门店|店)?(?:做)?(?:试点)?[，,](?:但|仍|还|具体数量|店数|数量|范围|具体|方案)*{pending}",part)):
            ambiguous_scope = True
        if len(nums)<2 or not first or re.search(r"其中|共计|总数|共|合计|另外.*备选|换成|改成|改为|调整为|改到|缩至|本来|原先|之前|原定|最终|计划从|按月|不含|除外|只选|分别是",part):
            continue
        between=[part[a.end():b.start()] for a,b in zip(nums,nums[1:])]
        if any(re.search(r"或|还是|备选|不定|二选一|待选|没定|待定|以及另一个方案",section) for section in between):
            ambiguous_scope = True
            continue
        units=[_number(x.group(1)) for x in nums]
        if all(units) and all(re.search(r"和|、|与|再[挑选加拿用]|另[挑选加拿用]|加上|及|还有|另外|[东西南北中][区边部]|区|镇|片|市",section) for section in between):
            area_groups.append(sum(units))
    if area_groups:
        pilot=area_groups[-1]
        if len(set(area_groups))>1:
            ambiguous_scope=True
    if pilot is None:
        # Only sum districts in a single explicit pilot clause with no alternatives.
        area = re.search(r"(?:先让|首批|先选|先挑|先用|先在)([^，。；！\n]{3,50}?)(?:跑起来|先跑|试跑|试点|试行)", text)
        if area and not re.search(r"或|还是|到|至|其中|共|约|最多|至少|合计|不确定|[~-]",area[1]):
            parts = re.findall(rf"({NUMBER})\s*(?:间|家)",area[1])
            if parts and all(_number(k) for k in parts):
                pilot = sum(_number(k) for k in parts)
    # Explicit corrections supersede earlier proposals. Multiple alternatives need a meeting decision.
    correction = r"(?:调整为|调整至|改为|改成|改到|变成|缩至|增至|减少到|增加到|换成|决定选|最终选|最终确定为|最终定为|敲定)"
    corrections = list(re.finditer(
        rf"(?:(?:试点|试跑|试运行|首批|先选)(?:店数|门店数|门店|范围|数)?(?:从(?:原来|原先|原定|原有|之前)?的?\s*{NUMBER}\s*家)?"
        rf"\s*[，,]?\s*{correction}了?(?:只|先)?(?:选|挑|做|留)?(?:其中)?\s*({NUMBER})\s*家"
        rf"|{correction}(?:了|选|挑)?\s*({NUMBER})\s*家(?:门店|店)?(?:做|为|先做|作为)?(?:试点|试跑|试运行))", text))
    if corrections:
        pilot = _number(corrections[-1][1] or corrections[-1][2])
    total_changes = re.findall(rf"(?:门店总数|总店数|总门店数|全部门店|总数|总规模)\s*{correction}\s*({NUMBER})\s*家", text)
    if total_changes:
        total = _number(total_changes[-1])
    alternatives = not corrections and (len(set(re.findall(rf"({NUMBER})\s*家(?:门店|店)?(?:做|先做|作为|进行)?试点", text))) > 1 or
        re.search(rf"(?:试点|先选|选)\s*{NUMBER}\s*家?\s*(?:或|还是|至|到|-)\s*{NUMBER}\s*家", text))
    alternatives = alternatives or (ambiguous_scope and not corrections)
    if alternatives:
        pilot = None
    pos = _count(text, rf"({NUMBER})\s*套\s*(?:POS|收银系统|收银)")
    if pos is None:
        pos = _count(text, rf"({NUMBER})\s*(?:种|家|个|款)\s*(?:不同的?)?\s*(?:POS|收银系统|收银软件|收银平台)")
    amended_pos = re.findall(rf"{correction}(?:有|只用|共用|用)?\s*({NUMBER})\s*套\s*(?:POS|收银系统|收银)", text, re.I)
    if amended_pos:
        pos = _number(amended_pos[-1])
    independent = bool(re.search(r"各自独立|各自发号|各自编号|编的号对不上|编号.{0,5}(?:独立|不同|不通|各用各的)|会员号.{0,6}(?:不通|不同|独立)|分开编码", text))
    uncertain = bool(re.search(
        r"(?:尚未|还没|没有|暂无|未能|未|并非|无法|不能|不一定|不|没|待|需|计划|拟|准备|希望|能否|是否|缺少|缺乏|想要).{0,10}(?:统一|匹配|打通|映射|互通|对齐|确认)"
        r"|(?:映射|会员(?:编号|标识|号|ID)|匹配|统一).{0,16}(?:[？?]|吗|是否|能否|尚未|未确认|失效|有误|待核实|需核实|待确认|待核对|需确认|未核实|未知|待定|不可靠|待验证|未完成|未验证|不一致|不确定|无法确认|有疑问)", text, re.I))
    # Match a completed assertion rather than a prefix of "统一了吗" or "统一情况待核实".
    positive = bool(re.search(
        r"(?:(?:会员(?:编号|标识|号|ID)|会员体系)(?:已|已经|全部|均|为|已全部)?统一(?:了)?"
        r"|(?:已|采用|使用|共用|共享|同一个|同一套).{0,4}统一(?:的)?会员(?:编号|标识|号|ID)|(?:共用|共享)(?:总部)?唯一会员(?:编号|标识|号|ID))"
        r"\s*(?=$|[，,。；;！!\n])", text, re.I))
    store_ids = bool(re.search(
        r"(?:各店|每个店|各门店|各家店|每家店|每个门店|不同店|不同门店|每家门店|店与店|店级|门店间|门店之间|门店各自).{0,12}(?:会员|编号|编码|ID).{0,8}(?:独立|不同|各自|不通|不统一|重号|重复|分开)"
        r"|(?:会员号|会员编号|会员ID|会员标识).{0,8}(?:按店|各店|分店|各门店|按门店|分门店|在各门店|在门店内|店内).{0,6}(?:独立|各自|分配|不通|生成|唯一|有效|不同|自编)"
        r"|(?:同一?套?\s*POS|同一?系统).{0,12}(?:同号不同人|编号冲突|重号|编号不通|会员不通|各用各的)"
        r"|同号不同人|各店各自编号|(?:各店|各门店|每家店|每个门店)(?:自己|自行|各自|单独|分别)(?:编|分配|生成|设定)(?:制)?(?:会员号|会员编号|编号|会员编码)|仅在本店有效|各自编会员号|每家店自行编|不同门店.{0,6}同号", text, re.I))
    unified = positive and not uncertain and not independent and not store_ids
    verified_mapping = (
        bool(re.search(
            r"(?:已确认|已经确认|已验证|已经验证|已完成验证).{0,16}(?:匹配|映射|对应)"
            r"|(?:手机号|微信|UnionID|会员映射|跨系统映射).{0,12}(?:已验证|已经验证|已确认可匹配|已打通并验证)",
            text, re.I))
        and not uncertain
        and not store_ids
    )
    # A different request in the meeting note never silently changes the agreed formula.
    criteria_conflict = False
    for fragment in re.split(r"[。；;！!\n]", text):
        if re.search(r"不再按|无需|不考虑|已放弃|不采用|取消按",fragment):
            continue
        if (re.search(r"按季|季度|自然周|按周|连续.{0,5}天|滚动|近\s*(?:30|三十)\s*天|每周|按年|全年|跨月|按天|单周", fragment)
                and re.search(r"复购|回头客|重复消费|第二次|回来消费|次购|会员数|有效订单|改为|改成",fragment)):
            criteria_conflict = True
        counts = re.findall(rf"(?:至少(?:有)?|满|达到|买满|消费|购买|复购|第)\s*({NUMBER})\s*(?:笔|次|单)",fragment)
        if re.search(r"复购|重复消费|回来消费|会员数|去重会员|有效订单|回店|下单|订单才算|算回头客|改成|改为", fragment):
            if any((_number(n) or 0) > 2 for n in counts) or re.search(r"(?:分母|基数).{0,9}(?:全部注册|注册会员|所有注册|全量会员)|(?:注册会员|全部会员|所有会员|全量会员).{0,6}(?:分母|基数)|(?:全部|所有)门店.{0,8}(?:计入|统计复购|作为分母)",fragment):
                criteria_conflict = True
    valid_metric = supports_metric(metric) and not criteria_conflict
    scope_issue = ""
    if alternatives:
        scope_issue = "试点店数尚未确定，请先与运营核对数量和名单。"
    elif pilot == 0 or total == 0:
        scope_issue = "试点范围为空，先与运营核对门店数量和名单。"
    elif total is not None and pilot is not None and pilot > total:
        scope_issue = "试点店数超过门店总数，请先核对客户记录。"
    if pos == 0:
        pos = None
    return {
        "record_id": record.get("id", "S02"), "raw_text": text,
        "chain_type": chain.group(1) if chain else "连锁门店",
        "total_stores": total, "pilot_stores": pilot, "scope_issue": scope_issue,
        "non_pilot_stores": total - pilot if total is not None and pilot is not None and total >= pilot else None,
        "pilot_period": "同一自然月" if valid_metric else "周期待确认", "pos_count": pos,
        "csv_fields": list(FIELDS), "member_ids_unified": unified,
        "mapping_verified": verified_mapping,
        "member_id_independent": independent or store_ids, "mapping_unconfirmed": not (unified or verified_mapping),
        "store_level_ids": store_ids, "metric_conflict": criteria_conflict,
        "pilot_only_scope": valid_metric, "metric_confirmed": valid_metric,
        "metric_rule_id": metric_rule.get("id", "S04"), "metric_rule_raw": metric,
    }
