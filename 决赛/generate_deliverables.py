#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
售前备会材料、新人练习与修改前后对照文件生成器。
默认使用本地规则。显式传入 --model 后允许读取环境中的模型配置。

用法：
  1) 默认生成官方 public.json 的全套材料（含条件修改前后结果）：
     python3 generate_deliverables.py
  2) 传入任意同结构复测 JSON 生成复测材料：
     python3 generate_deliverables.py ./data/retest_sample_bakery.json [可选输出目录]
"""

import json
import argparse
import os
import tempfile
from pathlib import Path
from core.fact_extractor import validate_case_payload
from typing import Any, Dict

from core.fde_engine import (
    apply_standard_s01_mutation,
    compute_before_after_diff,
)
from core.llm_task_loop import TaskLoopRunner


def format_single_store_md(card: Dict[str, Any], title_tag: str) -> str:
    facts = card["extracted_facts"]
    tp = card["trial_proposal"]
    staff_txt = f"{facts['peak_staff_count']} 名店员" if facts["peak_staff_count"] is not None else "排班待确认"
    manual_txt = (
        ("门店可安排" if facts["peak_confirmed"] else "需先确认分工") if facts["peak_manual_feasible"] is True
        else ("待确认" if facts["peak_manual_feasible"] is not False else "不安排高峰手动核销")
    )
    lines = [
        f"# 单店拜访准备卡（{title_tag}）",
        "",
        f"{card['source_record_id']}　·　{card['audience']}　·　{facts['duration_label']}",
        "",
        f"> {facts['raw_text']}",
        "",
        f"**{facts['store_type']}**　{facts['peak_label']} {staff_txt}　·　{manual_txt}",
        "",
        "## 1. 开场问题",
        "",
        card["opening_question"],
        "",
    ]
    a = facts.get("assessment", {})
    if a:
        context = [f"目标客群　{a['audience'] or '待确认'}　　试用意向　{a['intent']}",
                   f"顾客到店　{a['customer_time'] or '待确认'}　　店员方便时段　{a['staff_time'] or '待确认'}",
                   *["- 现场依据　" + s for s in dict.fromkeys(a["evidence"].values())],
                   *["- " + q for q in a['prompts']], ""]
        lines.extend(context)
    lines.extend(["## 2. 演示步骤", ""])
    if a.get("hold"):
        lines.extend(["本次暂缓试用。以下操作仅供内部练习。", ""])
    if card["demo_steps"]:
        for st in card["demo_steps"]:
            lines.append(f"**{st['step_no']}. {st['time_slice']} · {st['title']}**　{st['source_ref']}")
            lines.append("")
            lines.append(st['detail'])
            lines.append("")
    else:
        lines.append("- 暂不安排发券演示。"+a["hold"]["next_action"] if a.get("reason") in ("other", "decline")
                     else "- 当前缺少已确认的发券产品资料依据，暂不安排现场功能演示，请先向产品负责人核实。")
        lines.append("")

    lines.append("## 3. 店主可能会问")
    lines.append("")
    for cr in card["concern_responses"]:
        lines.append(f"- **{cr['concern']}**　{cr['source_ref']}")
        lines.append(f"  - {cr['response']}")
    lines.append("")

    lines.append("## 4. 暂缓原因与后续处理" if a.get("hold") else "## 4. 小规模试用建议")
    lines.append("")
    lines.extend([f"**{tp['badge']}**　{tp['headline']}", "", tp['plan'], "",
                  f"**下一步**　{tp['next_action']}"])
    lines.append("")

    lines.append("## 5. 核实清单")
    lines.append("")
    for idx, item in enumerate(card["verification_checklist"], 1):
        lines.append(f"- [ ] {item}")
    lines.append("")
    return "\n".join(lines)


def format_diff_md(diff_data: Dict[str, Any]) -> str:
    lines = [
        "# 现场条件与建议变更对照",
        "",
        "## 一、输入记录变更对照",
        "",
        f"- **修改前记录**　{diff_data['baseline_s01_text']}",
        f"- **修改后记录**　{diff_data['mutated_s01_text']}",
        "",
        "## 二、建议和调整原因",
        "",
    ]
    if not diff_data["diff_rows"]:
        lines.append("本次对照中，所列建议没有变化。")
        lines.append("")
        return "\n".join(lines)

    lines.extend([
        "| 调整模块 | 修改前输出 | 修改后输出 | 调整说明 |",
        "| :--- | :--- | :--- | :--- |",
    ])
    for row in diff_data["diff_rows"]:
        b_clean = row["before"].replace("\n", " ").replace("|", "／")
        a_clean = row["after"].replace("\n", " ").replace("|", "／")
        r_clean = row["reason"].replace("\n", " ").replace("|", "／")
        lines.append(f"| **{row['dimension']}** | {b_clean} | {a_clean} | {r_clean} |")
    lines.append("")
    return "\n".join(lines)


def format_operations_md(op_card: Dict[str, Any], raw_s02: str) -> str:
    sc = op_card["pilot_scope_and_cycle"]
    md = op_card["metric_definitions"]
    total_lbl = f"{sc['total_stores']} 家" if sc["total_stores"] is not None else "待确认"
    pilot_lbl = f"{sc['pilot_stores']} 家" if sc["pilot_stores"] is not None else "待确认"
    lines = [
        "# 连锁售前会 · 运营沟通要点",
        "",
        f"- **沟通对象**　{op_card['audience']}",
        f"- **参考资料**　`{', '.join(op_card['source_refs'])}`",
        "",
        f"> {raw_s02}",
        "",
        "## 1. 试点范围与统计周期",
        "",
        (f"- **门店范围**　{sc['scope_issue']}" if sc.get("scope_issue") else
         f"- **门店总数**　{total_lbl}　　**拟参与试点**　{pilot_lbl}"),
        f"- **统计周期**　**{sc['pilot_cycle']}**",
        f"- **统计边界**　{sc['closed_scope_rule']}",
        "",
        "## 2. 试点复购衡量口径",
        "",
        f"- **复购会员数**　{md['repurchase_member_count']}",
        f"- **复购率计算**　{md['repurchase_rate_formula']}",
        "",
        "## 3. 试点选店与数据配合建议",
        "",
        op_card["fde_store_selection_strategy"],
        "",
        "## 4. 试点后扩店评估依据",
        "",
    ]
    for idx, item in enumerate(op_card["expansion_criteria"], 1):
        lines.append(f"- [ ] {item}")
    lines.append("")
    lines.append("## 5. 会前需与客户运营确认的口径细则")
    lines.append("")
    for idx, item in enumerate(op_card["pre_meeting_confirmations"], 1):
        lines.append(f"- [ ] {item}")
    lines.append("")
    return "\n".join(lines)


def format_it_md(it_card: Dict[str, Any], raw_s02: str) -> str:
    lines = [
        "# 连锁售前会 · IT 数据与系统核对要点",
        "",
        f"- **沟通对象**　{it_card['audience']}",
        f"- **参考资料**　`{', '.join(it_card['source_refs'])}`",
        "",
        f"> {raw_s02}",
        "",
        "## 1. 试点期数据接入方式",
        "",
        it_card["csv_import_mechanism"],
        "",
    ]
    if it_card["required_csv_fields"]:
        lines.extend([
            "## 2. CSV 订单文件核对字段",
            "",
            "| 字段名称 | 会前核对内容 |",
            "| :--- | :--- |",
        ])
        for f in it_card["required_csv_fields"]:
            lines.append(f"| **`{f['field_name']}`** | {f['verification_point']} |")
        lines.append("")

    lines.extend([
        "## 3. 会员标识匹配条件",
        "",
        it_card["member_matching_requirement"],
        "",
        "## 4. 跨系统统计限制与数据边界",
        "",
    ])
    for lim in it_card["cross_system_statistical_limits"]:
        lines.append(f"### {lim['limit_title']}")
        lines.append(lim["explanation"])
        lines.append("")
    lines.append("## 5. 会前需请客户 IT 确认与协助的事项")
    lines.append("")
    for idx, act in enumerate(it_card["it_action_checklist"], 1):
        lines.append(f"{idx}. {act}")
    lines.append("")
    return "\n".join(lines)


def format_training_md(
    base_train: Dict[str, Any],
    base_good_eval: Dict[str, Any],
    base_bad_eval: Dict[str, Any],
    mut_train: Dict[str, Any],
    mut_good_eval: Dict[str, Any],
    mut_stale_eval: Dict[str, Any],
    stale_answer: str,
    prior_eval: Dict[str, Any],
) -> str:
    lines = [
        "# 销售新人晨会练习与主管点评记录",
        "",
        "## 一、练习技能覆盖与客户追问",
        "",
        f"- **练习的产品操作**　{base_train['covered_skills']['product_operation']}",
        f"- **练习的销售沟通技能**　{base_train['covered_skills']['sales_communication']}",
        "",
        f"> {base_train['customer_question']}　（{base_train['prompt_id']}）",
        "",
        f"## 二、初始记录（{base_train['context_badge']}）",
        "",
        f"### 学员任务（{base_train['context_badge']}）",
        base_train["trainee_task"],
        "",
        "### 主管点评要点",
    ]
    for idx, r in enumerate(base_train["supervisor_rubric"], 1):
        lines.append(f"{idx}. {r}")
    lines.append("")

    lines.extend(_render_eval_case("初始示范", base_train["exemplar_good_answer"], base_good_eval))
    lines.extend(_render_eval_case("反例 · 检查越权承诺", base_train["exemplar_bad_answer"], base_bad_eval))

    lines.extend([
        f"## 三、复测记录（{mut_train['context_badge']}）",
        "",
        f"### 调整后的学员任务（{mut_train['context_badge']}）",
        mut_train["trainee_task"],
        "",
    ])
    lines.extend(["### 复测时的主管点评要点", ""])
    lines.extend(f"{i}. {item}" for i, item in enumerate(mut_train["supervisor_rubric"], 1))
    lines.extend(["", "### 同一回答，分别按两次记录复评", "",
                  "下面是一段用于检验判断变化的练习回答。请关注其中关于高峰分工的提议。", "",
                  "> " + stale_answer, "",
                  "| 观察项 | 最初 | 更新后 | 更新后的判断 |",
                  "| --- | --- | --- | --- |"])
    for prior, updated in zip(prior_eval["checkpoints"], mut_stale_eval["checkpoints"]):
        lines.append(f"| {updated['dimension']} | {prior['status_label']} | {updated['status_label']} | "
                     + updated["evaluation"].replace("|", "／") + " |")
    lines.extend(["", "主管可以让学员用更新后的现场条件再答一次，再对照下面的建议。", ""])
    lines.extend(_render_eval_case("复测示范", mut_train["exemplar_good_answer"], mut_good_eval))
    return "\n".join(lines)


def _render_eval_case(case_title: str, answer_text: str, eval_res: Dict[str, Any]) -> list:
    level_cn = {"PASS": "通过", "WARN": "待补全", "FAIL": "需重练"}.get(eval_res["overall_level"], eval_res["overall_level"])
    block = [
        f"### {case_title}",
        "",
        f"- **新人回答**　{answer_text}",
        f"- **系统初评**　**{level_cn}** — {eval_res['overall_verdict']}（达标 {eval_res['pass_count']}/{eval_res['total_checkpoints']} 项）",
        "",
        "| 点评要点 | 结果 | 观察到的原话证据 | 判断与建议 |",
        "| :--- | :--- | :--- | :--- |",
    ]
    for cp in eval_res["checkpoints"]:
        ev = (cp["observed_evidence"] or "未找到相关表述").replace("|", "/")
        desc = (cp["evaluation"] + (cp["coach_suggestion"] if cp["status"] != "PASS" else "")).replace("|", "/")
        st_cn = {"PASS": "通过", "WARN": "待补全", "FAIL": "未通过"}.get(cp["status"], cp["status"])
        dim_clean = cp["dimension"].split("｜")[-1]
        block.append(f"| **{dim_clean}** | {st_cn} | {ev} | {desc} |")
    block.append("")
    return block


def format_handover_md(compiled: Dict[str, Any]) -> str:
    hc = compiled["handover_checklist"]
    lines = [
        "# 产品能力边界、人工复核环节与已知局限说明",
        "",
        "## 一、当前产品资料确认状态（P01–P04）",
        "",
        "| 资料编号 | 当前状态 | 已确认内容与适用条件 | 售前沟通注意事项 |",
        "| :--- | :--- | :--- | :--- |",
    ]
    for g in compiled["guardrails"]:
        lines.append(f"| **`{g['card_id']}`** | {g['status_label']} | {g['capability']} | {g['fde_rule']} |")
    lines.append("")
    lines.append("## 二、需要人工复核与会前确认的环节")
    lines.append("")
    for item in hc["human_review_stages"]:
        lines.append(f"- {item}")
    lines.append("")
    lines.append("## 三、已知局限")
    lines.append("")
    for idx, lim in enumerate(hc["known_limitations"], 1):
        lines.append(f"{idx}. {lim}")
    lines.append("")
    return "\n".join(lines)


def validate_input(payload):
    errors = validate_case_payload(payload)
    if errors:
        raise ValueError("；".join(errors))
    if not isinstance(payload.get("case_kind",""),str):
        raise ValueError("case_kind 应为文字。")
    if not isinstance(payload.get("case_id", ""), str):
        raise ValueError("case_id 应为文字。")
    if len(payload["visit_records"]) > 80:
        raise ValueError("每次最多导入 80 条拜访记录。")
    for record in payload["visit_records"]:
        roles = record.get("audiences", [])
        if not all(isinstance(r, str) for r in roles):
            raise ValueError("客户角色应为文字。")
        single = record.get("kind") == "单店" or "店主" in roles
        chain = record.get("kind") == "连锁总部" or bool({"运营", "IT"}.intersection(roles))
        if single == chain:
            raise ValueError(f"记录 {record['id']} 请明确选择单店或连锁总部。")
        record["kind"] = "单店" if single else "连锁总部"
        if not roles:
            record["audiences"] = ["店主"] if single else ["运营", "IT"]
    for item in [*payload["product_cards"], *payload["visit_records"],
                 payload["training_prompt"], payload["metric_rule"]]:
        if not isinstance(item.get("id"), str) or not item["id"].strip():
            raise ValueError("每条资料都需要非空的文字编号。")
        if len(item["text"]) > 10000:
            raise ValueError("单条资料不超过一万字。")


def render_materials(materials):
    sections = []
    for card in materials["single_store_cards"]:
        sections.append(format_single_store_md(card, "当前记录"))
    if materials["single_store_cards"]:
        tm = materials["training_module"]
        sections.append("\n".join(["## 新人练习", "", tm["customer_question"], "",
                                    tm["trainee_task"], "", "### 主管点评要点",
                                    *["- " + rule for rule in tm["supervisor_rubric"]]]))
    for pkg in materials["chain_packages"]:
        raw = pkg["extracted_facts"]["raw_text"]
        sections.extend([format_operations_md(pkg["operations_card"], raw),
                         format_it_md(pkg["it_card"], raw)])
    return "\n\n".join(sections)


def compare_materials(previous, current):
    diff = compute_before_after_diff(previous, current)["diff_rows"]
    if not current["single_store_cards"]:
        diff = [r for r in diff if r["dimension"] not in {"新人练习", "店主追问"}]
    return diff


def save_batch(folder, files):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        pending = Path(temp)
        for name, content in files.items():
            (pending / name).write_text(content, encoding="utf-8")
        committed = []
        try:
            for name in files:
                target = folder / name
                if target.exists():
                    if not target.is_file():
                        raise ValueError(f"{name} 已被目录占用，请更换输出路径。")
                    os.replace(target, pending / (name + ".prev"))
                committed.append(name)
                os.replace(pending / name, target)
        except Exception:
            for name in reversed(committed):
                old = pending / (name + ".prev")
                if old.exists():
                    os.replace(old, folder / name)
                elif (folder / name).is_file():
                    os.replace(folder / name, pending / name)
            raise


def check_destination(target, batches):
    """Never leave a previous customer's role pages in a different output set."""
    if not target.exists():
        return
    expected = {str(Path(sub) / name) for sub, files in batches.items() for name in files}
    actual = {str(p.relative_to(target)) for p in target.rglob("*")
              if p.is_file() and (p.name == "snapshot_before_after.json"
                                 or (p.name[:2].isdigit() and p.name.endswith(".md")))}
    if actual - expected:
        raise ValueError("输出目录包含不同批次或角色的材料，请指定新的空目录。")


def generate_all_files(input_json_path: str, out_dir: str, use_model=False) -> Dict[str, Any]:
    with open(input_json_path, encoding="utf-8-sig") as f:
        payload = json.load(f)
    validate_input(payload)
    target = Path(out_dir)
    records = payload["visit_records"]
    if len({rec["kind"] for rec in records}) < len(records):
        batches = {}
        for i, rec in enumerate(records, 1):
            single = dict(payload, visit_records=[rec])
            snap, files = compile_files(single, input_json_path, use_model)
            batches[f"customer-{i:02d}"] = (snap, files)
        check_destination(target, {k: v[1] for k, v in batches.items()})
        for key, (_, files) in batches.items():
            save_batch(target / key, files)
        return {"customers": {key: snap for key, (snap, _) in batches.items()}}
    snap, files = compile_files(payload, input_json_path, use_model)
    check_destination(target, {"": files})
    save_batch(target, files)
    return snap


def compile_files(payload, input_json_path, use_model=False):
    cfg = None if use_model else {}
    runner = TaskLoopRunner()

    baseline = runner.generate_materials(payload, config=cfg)
    mutated_payload = apply_standard_s01_mutation(payload)
    mutated = baseline if mutated_payload == payload else runner.generate_materials(mutated_payload, config=cfg)
    diff_data = compute_before_after_diff(baseline, mutated)

    evaluations = {}
    files_to_write = {"07_人工复核环节与已知局限说明.md": format_handover_md(baseline)}
    if baseline["single_store_cards"]:
        before, after = baseline["training_module"], mutated["training_module"]
        stale = "顾客扫码登记，店员在独立网页建券、设有效期，选会员发放。回来时在网页手动核销。收银台自动减钱还没有验证。请问收银系统的品牌、版本和接口权限分别是什么？谁能负责核销？先确认分工，下周小范围试用。高峰时，由第二名店员手动核销。"
        for key, record, answer in [
            ("baseline_good", payload, before["exemplar_good_answer"]),
            ("baseline_bad", payload, before["exemplar_bad_answer"]),
            ("mutated_good", mutated_payload, after["exemplar_good_answer"]),
            ("baseline_same_answer", payload, stale),
            ("mutated_stale_fail", mutated_payload, stale),
        ]:
            output = baseline if key.startswith("baseline") else mutated
            evaluations[key] = runner.evaluate_practice(
                record, answer, config=cfg, signals=output.get("generation_meta", {}).get("signals"))
        files_to_write.update({
            "01_单店拜访卡_初始记录.md": format_single_store_md(baseline["single_store_cards"][0], "初始记录"),
            "02_单店拜访卡_复测记录.md": format_single_store_md(mutated["single_store_cards"][0], "复测记录"),
            "03_单店与陪练_条件修改前后对比记录.md": format_diff_md(diff_data),
            "06_销售新人练习与可观察点评记录.md": format_training_md(
                before, evaluations["baseline_good"], evaluations["baseline_bad"],
                after, evaluations["mutated_good"], evaluations["mutated_stale_fail"], stale,
                evaluations["baseline_same_answer"]),
        })
    if baseline["chain_packages"]:
        pkg = baseline["chain_packages"][0]
        raw_s02 = pkg["extracted_facts"]["raw_text"]
        files_to_write["04_连锁售前会_运营沟通要点卡.md"] = format_operations_md(pkg["operations_card"], raw_s02)
        files_to_write["05_连锁售前会_IT数据与跨系统核查卡.md"] = format_it_md(pkg["it_card"], raw_s02)

    snapshot = {
        "input_source": os.path.basename(input_json_path),
        "generation_meta": baseline.get("generation_meta", {}),
        "baseline_input": payload,
        "mutated_input": mutated_payload,
        "baseline_output": baseline,
        "mutated_output": mutated,
        "before_after_diff": diff_data,
        "coach_evaluations": evaluations,
        "comparison_answer": stale if evaluations else None,
    }
    files_to_write["snapshot_before_after.json"] = json.dumps(snapshot, ensure_ascii=False, indent=2)
    return snapshot, files_to_write


def main() -> None:
    base_dir = os.path.dirname(os.path.abspath(__file__))
    parser = argparse.ArgumentParser(description="生成拜访、售前会及练习材料")
    parser.add_argument("input", nargs="?", help="同结构 JSON，默认 data/public.json")
    parser.add_argument("out", nargs="?", help="输出目录")
    parser.add_argument("--model", action="store_true", help="允许向已配置的模型服务发送脱敏记录及练习回答")
    args = parser.parse_args()
    in_path = args.input or os.path.join(base_dir, "data", "public.json")
    out_dir = args.out or os.path.join(base_dir, "retest_" + Path(in_path).stem if args.input else "deliverables")
    try:
        snap = generate_all_files(in_path, out_dir, args.model)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    if "customers" in snap:
        print(f"已按记录分别生成 {len(snap['customers'])} 份客户材料，位置 {out_dir}")
        return
    meta = snap.get("generation_meta", {})
    mode_desc = (
        f"模型辅助判断并通过原文校验 ({meta.get('model')})"
        if meta.get("source") == "LIVE_LLM_WITH_QUALITY_GATE"
        else "本地规则（可在 .env 中配置模型辅助）"
    )
    print(f"已生成材料，使用{mode_desc}")
    print(f"输入取自 {in_path}，结果已保存到 {out_dir}")


if __name__ == "__main__":
    main()
