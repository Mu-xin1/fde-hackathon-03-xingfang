"""按已选择的门店、月份和身份依据试算，原始流水仅在单次请求中使用。"""
import csv
import io
import re
from collections import Counter, defaultdict
from datetime import datetime
from decimal import Decimal
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
FIELDS = ("门店编号", "会员编号", "订单时间", "实付金额")
MAP_FIELDS = ("POS", "会员编号", "统一会员编号")


def rows(text, required):
    if not isinstance(text, str) or not text.strip():
        raise ValueError("CSV 为空，请选择包含表头和记录的 UTF-8 文件。")
    if len(text.encode("utf-8")) > 350000:
        raise ValueError("单份 CSV 仅支持 350 KB 以内的样本。")
    reader = csv.reader(io.StringIO(text.lstrip("\ufeff")), strict=True)
    try:
        header = [part.strip() for part in next(reader, [])]
        if len(set(header)) != len(header) or "" in header:
            raise ValueError("CSV 表头有空列或重复列，请修正后重试。")
        absent = [key for key in required if key not in header]
        if absent:
            raise ValueError("CSV 缺少列 " + "、".join(absent))
        count = 0
        for row in reader:
            if not any(cell.strip() for cell in row):
                continue
            count += 1
            if count > 2000:
                raise ValueError("本次试算最多接收 2,000 行，请缩小样本。")
            if len(row) != len(header):
                raise ValueError(f"第 {reader.line_num} 行列数与表头不一致。")
            values = dict(zip(header, (v.strip() for v in row)))
            for key in required:
                if not values[key] and key != "会员编号":
                    raise ValueError(f"第 {reader.line_num} 行缺少{key}。")
            yield reader.line_num, values
        if not count:
            raise ValueError("CSV 只有表头，请补充记录。")
    except csv.Error as err:
        raise ValueError(f"第 {reader.line_num} 行 CSV 格式错误。") from err


def read_map(text):
    identities = {}
    reverse = {}
    for line, row in rows(text, MAP_FIELDS):
        pos, local, global_id = (row[k] for k in MAP_FIELDS)
        if not local:
            raise ValueError(f"映射第 {line} 行会员编号为空。")
        if (identities.get((pos, local), global_id) != global_id
                or reverse.get((pos, global_id), local) != local):
            raise ValueError(f"映射第 {line} 行一对多或多对一，需先核实。")
        identities[pos, local] = global_id
        reverse[pos, global_id] = local
    return identities


def money(value, label):
    if not re.fullmatch(r"\d{1,10}(?:\.\d{1,2})?", str(value)):
        raise ValueError(f"{label}须为非负金额，最多两位小数。负数退单请先与原单冲抵。")
    return Decimal(str(value))


def parse_orders(text):
    orders = []
    stores = {}
    seen = {}
    duplicates = 0
    for line, row in rows(text, FIELDS):
        store, member, value, amount = (row[k] for k in FIELDS)
        if len(store) > 50 or len(row.get("POS", "")) > 50:
            raise ValueError(f"第 {line} 行门店编号或 POS 名称过长。")
        try:
            date = datetime.fromisoformat(value.replace("/", "-"))
            if date.tzinfo is not None:
                raise ValueError
        except ValueError as err:
            raise ValueError(f"第 {line} 行订单时间请用门店当地时间 YYYY-MM-DD HH:MM。") from err
        pos = row.get("POS", "")
        if "POS" in row and not pos:
            raise ValueError(f"第 {line} 行 POS 为空，请补全来源或移除整列。")
        if stores.setdefault(store, pos) != pos:
            raise ValueError(f"第 {line} 行门店编号对应多个 POS，请先统一门店编码。")
        status = row.get("订单状态", "完成")
        if status not in {"完成", "正常", "已支付", "部分退款", "全额退款", "已退款", "取消", "已取消"}:
            raise ValueError(f"第 {line} 行订单状态不明，请按模板标明完成、取消、部分退款或全额退款。")
        order = (store, pos, member, date.date().isoformat(), money(amount, f"第 {line} 行实付金额"), status)
        if "订单编号" in row:
            key = (store, row["订单编号"])
            if not row["订单编号"]:
                raise ValueError(f"第 {line} 行订单编号为空，无法按单号去重。")
            if key in seen:
                if seen[key] != row:
                    raise ValueError(f"第 {line} 行同店订单编号冲突，需先核对原单。")
                duplicates += 1
                continue
            seen[key] = row
        orders.append(order)
    return orders, sorted(stores), duplicates, "订单状态" in row, "订单编号" in row


def calculate(body):
    """Return JSON-safe counts; never add denominators across unrelated ID spaces."""
    if not isinstance(body, dict):
        raise ValueError("请提供试点设置。")
    sample = "csv" not in body
    text = (DATA / "pilot_orders.csv").read_text(encoding="utf-8") if sample else body["csv"]
    orders, available, duplicates, has_status, has_order_ids = parse_orders(text)
    months = sorted({o[3][:7] for o in orders})
    month = body.get("month") or months[0]
    if not isinstance(month, str) or not re.fullmatch(r"[1-9]\d{3}-(0[1-9]|1[0-2])", month):
        raise ValueError("请选择有效的自然月。")
    count = body.get("pilot_count")
    if count is not None and (type(count) is not int or count < 1):
        raise ValueError("请先核实计划试点门店数。")
    selected = body.get("stores", available[:count] if count else [])
    if not isinstance(selected, list) or not all(isinstance(v, str) and v in available for v in selected):
        raise ValueError("所选门店未在本次订单中找到，请重新选择。")
    picked = set(selected)
    if len(picked) != len(selected):
        raise ValueError("试点门店不能重复。")
    threshold = money(body.get("min_amount", "0.01"), "最低实付")
    policy = body.get("refund", "exclude")
    dedup = body.get("dedup", "orders")
    if policy not in ("exclude", "net") or dedup not in ("orders", "days"):
        raise ValueError("请确认退款方式和同日多单规则。")
    unified = body.get("unified") is True
    mapped = body.get("mapped") is True and not unified
    single_pos = body.get("single_pos") is True
    local_ids = body.get("store_level_ids") is True
    if local_ids and (mapped or unified):
        raise ValueError("会员号仅在各店有效。仅凭 POS 和会员编号无法跨店匹配，请先核实含门店编号的身份映射。")
    mapping = {}
    if sample and mapped:
        mapping = read_map((DATA / "pilot_mapping.csv").read_text(encoding="utf-8"))
    elif mapped:
        if body.get("verified") is not True:
            raise ValueError("请确认 IT 已复核本次映射。")
        mapping = read_map(body.get("mapping"))
    by_pos = any(o[1] for o in orders) and not (sample and single_pos)
    if mapped and not by_pos:
        raise ValueError("跨系统映射需要订单 CSV 的 POS 列。")
    mode = "unified" if unified else "mapped" if mapped else "pos" if by_pos else "store"
    if single_pos and by_pos and len({o[1] for o in orders}) > 1:
        raise ValueError("客户记录仅有一套 POS，上传数据含多套，请核对来源。")
    # When a single POS has no verified cross-store ID scheme, stay store-local.
    if local_ids or (single_pos and not unified and not mapped):
        mode = "store"
    result = {
        "sample": sample, "month": month, "months": months, "stores": available,
        "selected": sorted(picked), "mode": mode, "rows": len(orders) + duplicates,
        "duplicates": duplicates, "order_ids": has_order_ids,
        "has_status": has_status, "groups": [], "daily": [], "excluded": {},
    }
    if not picked:
        result["notice"] = "请选择本次参与试算的门店。"
        return result
    excluded = Counter()
    groups = defaultdict(Counter)
    daily = defaultdict(lambda: [0, Decimal("0")])
    visited = set()
    for store, pos, member, day, amount, status in orders:
        if store not in picked or day[:7] != month:
            excluded["范围外"] += 1
            continue
        if not member:
            excluded["非会员"] += 1
            continue
        if status in {"全额退款", "已退款", "取消", "已取消"} or (status == "部分退款" and policy == "exclude"):
            excluded["退单或取消"] += 1
            continue
        if amount < threshold:
            excluded["低于门槛"] += 1
            continue
        if mode == "mapped":
            if (pos, member) not in mapping:
                raise ValueError("有有效订单未匹配会员，已停止合算。请补齐映射或改回分组。")
            member = mapping[pos, member]
        group = {"unified": "统一编号", "mapped": "映射后合计", "pos": f"POS {pos}", "store": store}[mode]
        daily[day, store][0] += 1
        daily[day, store][1] += amount
        if dedup == "days" and (group, member, day) in visited:
            continue
        visited.add((group, member, day))
        groups[group][member] += 1
    for label, counts in sorted(groups.items()):
        repeat = sum(n >= 2 for n in counts.values())
        result["groups"].append({"label": label, "repeat": repeat, "members": len(counts),
                                 "rate": round(100 * repeat / len(counts), 1)})
    result["excluded"] = dict(excluded)
    result["daily"] = [{"date": day, "store": store, "orders": orders_n, "amount": f"{amount:.2f}"}
                       for (day, store), (orders_n, amount) in sorted(daily.items())]
    if not groups:
        result["notice"] = "本月所选门店没有符合条件的会员订单，复购率暂不可计算。"
    return result
