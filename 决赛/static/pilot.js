(() => {
  "use strict";

  const modeNames = {
    pos: "按 POS 分组", store: "按门店分组", mapped: "使用会员映射", unified: "使用统一会员编号"
  };
  const roles = {ops: "运营", it: "IT"};

  function ruleText(config) {
    const refund = config.refund === "net" ? "部分退款按净额计入" : "剔除全部退款单";
    const dedup = config.dedup === "days" ? "同会员同日只计一次" : "同日多单分别计入";
    return `实付至少 ${config.min_amount} 元，${refund}，${dedup}。`;
  }

  function scopeWarning(result, config) {
    if (!config.pilot_count) return "计划店数待确认，试算仅覆盖勾选门店。";
    if (result.selected.length !== config.pilot_count) {
      return `当前选择 ${result.selected.length} 家，与计划的 ${config.pilot_count} 家不同。仅供范围对比。`;
    }
    return "";
  }

  window.pilotMarkdown = function (state) {
    if (!state?.roles) return "";
    const lines = ["### 连锁试点会议记录", ""];
    const run = state.calculation;
    if (run) {
      const {config, result, source} = run;
      lines.push(`试算来源 · ${source}，${result.month}，${result.selected.join("、") || "未选门店"}。`);
      lines.push(`核算规则 · ${ruleText(config)}${modeNames[result.mode]}。`);
      if (result.sample && result.mode === "mapped") lines.push("本次使用模拟映射，客户实际映射待核实。");
      if (!result.has_status) lines.push("订单无状态列，按已处理退单的净数据试算。");
      if (!result.order_ids) lines.push("流水无订单编号，按每行一单试算。");
      if (result.mode === "store") lines.push("本次各店分别统计，未跨店去重。");
      if (result.mode === "unified") lines.push("假设编号已统一，按订单文件原始会员编号去重。");
      if (result.mode === "pos") lines.push("假设各 POS 内编号有效，不能跨 POS 直接累计人数。");
      const excluded = Object.entries(result.excluded).map(([k,n])=>k+" "+n+" 行").join("、") || "0 行";
      lines.push(`原始 ${result.rows} 行，按同店订单编号去重 ${result.duplicates} 行。${result.selected.length?"另排除 "+excluded+"。":"未选门店。"}`);
      if (result.selected.length) lines.push(`符合条件的会员订单 ${result.daily.reduce((n,x)=>n+x.orders,0)} 笔（同日合并前）。`);
      lines.push(scopeWarning(result, config), result.notice || "");
      result.groups.forEach(g => lines.push(`- ${g.label} · 复购 ${g.repeat} 人，消费 ${g.members} 人，复购率 ${g.rate.toFixed(1)}%`));
    } else {
      lines.push(state.blocked || "尚未试算。");
    }
    for (const id of Object.keys(roles)) {
      const r = state.roles[id];
      lines.push("", `#### ${roles[id]} · ${r.owner || "负责人待定"}`, "");
      r.items.forEach(item => lines.push(`- [${item.done ? "x" : " "}] ${item.text}`));
      if (r.due) lines.push("约定完成日　"+r.due);
      if (r.notes) lines.push("", `会议约定 · ${r.notes}`);
    }
    return lines.join("\n");
  };

  window.renderPilot = function (container, ctx) {
    const {pkg, state, save, api, esc} = ctx;
    if (!pkg) {
      container.innerHTML = '<div class="card">请先选择或添加一条连锁拜访记录。</div>';
      return;
    }
    const {operations_card: op, it_card: it, extracted_facts: facts} = pkg;
    const counts = facts.pilot_stores;
    const signature = JSON.stringify([facts, op.pre_meeting_confirmations, it.it_action_checklist]);
    if (state.signature !== signature) {
      const role = items => ({owner: "", notes: "", items: items.map(text => ({text, done: false}))});
      state.roles = {ops: role(op.pre_meeting_confirmations), it: role(it.it_action_checklist)};
      state.signature = signature;
      state.calculation = null;
      state.role = "ops";
    }
    state.blocked = "";
    if (!facts.csv_confirmed) state.blocked = "请先确认产品支持的 CSV 模板与字段，再试算复购。";
    else if (facts.metric_conflict) state.blocked = "客户要求与现有复购口径有冲突，请先核对统计周期、订单笔数和会员范围。";
    else if (!facts.metric_confirmed) state.blocked = "统计规则待核实。本次试算支持同一自然月、仅试点门店、至少两笔有效订单的去重会员口径。";
    else if (facts.scope_issue) state.blocked = facts.scope_issue;

    const root = document.createElement("div");
    root.className = "pilot-root";
    container.replaceChildren(root);
    const countLabel = n => n != null ? n + " 家" : "待确认";
    const baseConfig = () => ({
      pilot_count: counts, store_level_ids: !!facts.store_level_ids, single_pos: facts.pos_count === 1, unified: facts.member_ids_unified === true && !facts.member_id_independent,
      min_amount: "0.01", refund: "exclude", dedup: "orders", mapped: Boolean(facts.mapping_verified)
    });
    root.innerHTML = `
      <section class="card pilot-brief">
        <div class="pilot-top">
          <div class="pilot-switch" aria-label="会议对象">
            <button type="button" data-role="ops">运营沟通</button>
            <button type="button" data-role="it">IT 核查</button>
          </div>
          <div class="pilot-facts">
            <span>全部门店 <b>${esc(countLabel(facts.total_stores))}</b></span>
            <span>计划试点 <b>${esc(countLabel(counts))}</b></span>
            <span>收银系统 <b>${facts.pos_count ? esc(String(facts.pos_count)) + " 套" : "待核实"}</b></span>
          </div>
        </div>
        <div data-view="brief"></div>
      </section>
      <section class="card pilot-calc" aria-label="试点复购试算">
        <div class="pilot-top">
          <h3>复购试算</h3>
          <div class="pilot-action" ${state.blocked ? "hidden" : ""}>
            <a href="/data/pilot_orders.csv" download>订单模板</a>
            <button type="button" data-do="reset">恢复模拟数据</button>
            <button type="button" class="btn" data-do="import">导入订单 CSV</button>
            <input type="file" accept=".csv,text/csv" aria-label="导入订单 CSV" data-upload="csv" hidden>
            <input type="file" accept=".csv,text/csv" aria-label="导入会员映射" data-upload="map" hidden>
          </div>
        </div>
        <div class="pilot-error" role="alert" hidden></div>
        <div data-view="result" aria-live="polite"></div>
      </section>
      <section class="card pilot-check" data-view="tasks"></section>`;
    const find = selector => root.querySelector(selector);
    const brief = find('[data-view="brief"]');
    const tasks = find('[data-view="tasks"]');
    const resultBox = find('[data-view="result"]');
    const error = find(".pilot-error");
    const list = items => `<ul class="pilot-list">${items.map(t => `<li>${esc(t)}</li>`).join("")}</ul>`;

    function changeRole(id) {
      state.role = id;
      root.querySelectorAll("[data-role]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.role === id)));
      brief.innerHTML = id === "ops" ? `
        <h3>${esc(op.metric_definitions.repurchase_member_count)}</h3>
        <p>${esc(op.fde_store_selection_strategy)}</p>
        <details><summary>查看试点范围与扩店条件</summary>
          <p>${esc(op.pilot_scope_and_cycle.closed_scope_rule)}</p>
          <p>${esc(op.metric_definitions.repurchase_rate_formula)}</p>
          ${list(op.expansion_criteria)}
        </details>` : `
        <h3>${esc(it.member_matching_requirement)}</h3>
        <p>${esc(it.csv_import_mechanism)}</p>
        <div class="pilot-tags">${it.required_csv_fields.map(f => `<span>${esc(f.field_name)}</span>`).join("")}</div>
        <details><summary>查看字段要求与统计限制</summary>
          ${list(it.required_csv_fields.map(f => f.field_name + " · " + f.verification_point))}
          ${list(it.cross_system_statistical_limits.map(i => i.explanation))}
        </details>`;
      const role = state.roles[id];
      tasks.innerHTML = `
        <div class="pilot-top"><h3>${roles[id]}会前确认</h3>
          <label class="pilot-owner">负责人 <input type="text" data-field="owner" maxlength="60" value="${esc(role.owner)}" placeholder="填写姓名或岗位"></label>
        </div>
        <div class="pilot-checks">${role.items.map((item, i) => `
          <label><input type="checkbox" data-task="${i}" ${item.done ? "checked" : ""}> <span>${esc(item.text)}</span></label>
        `).join("")}</div>
        <label class="pilot-note">会议约定与下一步
          <textarea rows="2" data-field="notes" maxlength="1200" placeholder="记录双方约定、截止时间和待核实问题">${esc(role.notes)}</textarea>
        </label>
        <div class="pair mt"><label>约定完成日<input type="date" data-field="due" value="${esc(role.due)}"></label>
        <button class="btn" type="button" data-do="assign">${role.taskId?'更新工作台待办':'转为工作台待办'}</button></div>`;
    }

    function renderResult() {
      if (state.blocked) {
        resultBox.innerHTML = `<p class="pilot-warn">${esc(state.blocked)}</p>`;
        return;
      }
      const run = state.calculation;
      if (!run) {
        resultBox.innerHTML = '<p class="pilot-sub">正在核对订单与试点范围…</p>';
        return;
      }
      const {config: c, result: r, source} = run;
      const warning = scopeWarning(r, c);
      const sampleMap = r.sample && !c.unified && !c.single_pos && !c.store_level_ids;
      const uploadMap = !r.sample && !c.unified && !c.single_pos && !c.store_level_ids;
      const canMap = sampleMap || (uploadMap && c.mapping);
      const mapButton = canMap ? `
        <button type="button" class="pilot-toggle" data-do="map" aria-pressed="${c.mapped}">
          ${c.mapped ? "返回分组" : sampleMap ? "演示已核实映射" : "使用已核实映射"}
        </button>` : "";
      const modeHint = {
        pos: "假设各 POS 内会员号唯一。映射未确认时，各组人数不能相加。",
        mapped: r.sample ? "模拟映射将 A01 和 B91 认作同一会员，跨店购买可识别。客户映射仍需 IT 核实。" : "仅对上传并已确认的映射范围合算。",
        store: c.store_level_ids ? "各店会员号独立，按门店分别统计。即使同一 POS 也不跨店合并。" : "缺少可核验的跨店身份依据，按门店分别统计。",
        unified: "假设各店编号已统一，按订单文件原始编号去重。正式使用前请核验空号与重号。"
      };
      resultBox.innerHTML = `
        <div class="pilot-source">${esc(source)} · ${r.rows} 行 · 已核对 4 个必需字段 · 仅导入脱敏样本</div>
        <div class="pilot-grid">
          <div class="pilot-inputs">
            <label>试点自然月
              <input type="month" data-setting="month" value="${esc(r.month)}" aria-label="试点自然月">
            </label>
            <div class="pilot-shop-label">试点门店 <span>已选 ${r.selected.length} 家</span></div>
            <div class="pilot-shops">${r.stores.map(s => `
              <label><input type="checkbox" data-shop value="${esc(s)}" ${r.selected.includes(s) ? "checked" : ""}><span>${esc(s)}</span></label>
            `).join("")}</div>
            ${warning ? `<p class="pilot-warn">${esc(warning)}</p>` : ""}
            <details class="pilot-rules" ${run.open ? "open" : ""}>
              <summary>调整有效订单与去重规则</summary>
              <label>最低实付（元）<input type="number" data-setting="min_amount" min="0" step="0.01" value="${esc(c.min_amount)}"></label>
              <label>退款订单<select data-setting="refund">
                <option value="exclude">剔除全部退款单</option>
                <option value="net" ${c.refund === "net" ? "selected" : ""}>部分退款按实付净额计入</option>
              </select></label>
              <label>同日多笔<select data-setting="dedup">
                <option value="orders">每笔订单单独计入</option>
                <option value="days" ${c.dedup === "days" ? "selected" : ""}>同一会员每日只计一次</option>
              </select></label>
            </details>
          </div>
          <div class="pilot-metrics">
            <div class="pilot-top"><b>${modeNames[r.mode]}</b>${mapButton}</div>
            <p class="pilot-sub">${modeHint[r.mode]}</p>
            ${uploadMap ? `<div class="pilot-action">
              <a href="/data/pilot_mapping.csv" download>映射模板</a>
              <button type="button" data-do="loadmap">导入已核实映射</button>
            </div>` : ""}
            ${r.notice ? `<p class="pilot-warn">${esc(r.notice)}</p>` : `
              <div class="pilot-rows">${r.groups.map(g => `
                <div class="pilot-metric"><div class="pilot-top">
                  <strong>${esc(g.label)}</strong><span>${g.repeat} 人复购 / ${g.members} 人消费</span><b>${g.rate.toFixed(1)}%</b>
                </div><div class="pilot-track"><div style="width:${g.rate}%"></div></div></div>
              `).join("")}</div>
              <p class="pilot-sub">仅统计所选门店当月会员。复购率按至少 2 笔有效订单人数除以至少 1 笔人数计算，两项均去重。</p>`}
          </div>
        </div>
        <div class="pilot-sub">${esc(ruleText(c))}${!r.has_status ? "无状态列，按已冲抵退单的净数据试算。" : ""}${!r.order_ids ? "无订单编号，每行按一单计。" : ""}</div>
        <details class="pilot-detail">
          <summary>订单明细汇总与导入说明</summary>
          <p>按同店订单编号去重 ${r.duplicates} 行。另排除 ${Object.entries(r.excluded).map(([k,n]) => esc(k) + " " + n + " 行").join("、") || "0 行"}。</p>
          <p>UTF-8 CSV 需含门店编号、会员编号、订单时间、实付金额。可加 POS、订单编号、订单状态。金额请用冲抵后的净额，跨月退单需先与原单核对。按门店当地时间取自然月。以下按有效会员订单汇总，未合并同日多单。</p>
          <div class="pilot-scroll"><table>
            <thead><tr><th>日期</th><th>门店</th><th>订单</th><th>实付（元）</th></tr></thead>
            <tbody>${r.daily.map(d => `<tr><td>${esc(d.date)}</td><td>${esc(d.store)}</td><td>${d.orders}</td><td>${esc(d.amount)}</td></tr>`).join("")}</tbody>
          </table></div>
        </details>`;
    }

    let requestId = 0;
    function report(message) {
      error.textContent = message;
      error.hidden = false;
    }

    async function calculate(config, source) {
      const id = ++requestId;
      const open = find(".pilot-rules")?.open || false;
      error.hidden = true;
      resultBox.setAttribute("aria-busy", "true");
      try {
        const result = await api("/api/pilot", config);
        if (id !== requestId || !container.contains(root) || !root.isConnected) return;
        config.month = result.month;
        config.stores = result.selected;
        state.calculation = {config, result, source, open};
        renderResult();
        save();
      } catch (err) {
        if (id !== requestId || !container.contains(root)) return;
        report(err.message + (state.calculation ? " 已保留上一次有效试算。" : ""));
        if (state.calculation) renderResult();
        else resultBox.innerHTML = '<button type="button" class="btn" data-do="reset">重新载入模拟数据</button>';
      } finally {
        if (id === requestId) resultBox.removeAttribute("aria-busy");
      }
    }

    async function importFile(input) {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      const id = ++requestId;
      try {
        if (file.size > 350000) throw new Error("请选择 350 KB 以内的 CSV 样本。");
        const text = new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer());
        if (id !== requestId || !container.contains(root)) return;
        if (input.dataset.upload === "map") {
          if (!window.confirm("IT 已核实这份映射能识别同一会员，并确认用于本次试算吗？")) return;
          const run = state.calculation;
          await calculate({...run.config, mapping:text, mapped:true, verified:true}, run.source);
        } else {
          const config = baseConfig();
          if (config.unified) {
            config.unified = window.confirm("请确认订单中的会员编号已经统一，能跨店识别同一会员。取消将按来源分组。");
          }
          await calculate({...config, csv:text}, file.name);
        }
      } catch (err) {
        if (id !== requestId) return;
        report(err instanceof TypeError ? "读取失败，请将 CSV 另存为 UTF-8。" : err.message);
      } finally {
        if (id === requestId) resultBox.removeAttribute("aria-busy");
      }
    }

    const example = () => calculate(baseConfig(), "模拟订单");
    root.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.dataset.role) changeRole(button.dataset.role);
      switch (button.dataset.do) {
        case "assign": {
          const role=state.roles[state.role], pending=role.items.filter(x=>!x.done).map(x=>x.text);
          const task=role.notes.trim()||pending.join('。');
          if(!task){ctx.toast('请先输入会议约定。');break;}
          ctx.meetingTask(role,roles[state.role]+'　'+task,state.role==='it'?'核实':'跟进');
          break;
        }
        case "reset": example(); break;
        case "import": find('[data-upload="csv"]').click(); break;
        case "loadmap": find('[data-upload="map"]').click(); break;
        case "map": {
          const run = state.calculation;
          calculate({...run.config, mapped:!run.config.mapped}, run.source);
          break;
        }
      }
    });
    root.addEventListener("input", event => {
      const field = event.target.dataset.field;
      if (field) {
        state.roles[state.role][field] = event.target.value;
        save();
      }
    });
    root.addEventListener("change", event => {
      const input = event.target;
      if (input.dataset.task !== undefined) {
        state.roles[state.role].items[Number(input.dataset.task)].done = input.checked;
        save();
      } else if (input.dataset.upload) importFile(input);
      else if (input.dataset.shop !== undefined || input.dataset.setting) {
        const run = state.calculation;
        const config = {...run.config};
        config.stores = [...root.querySelectorAll("[data-shop]:checked")].map(el => el.value);
        root.querySelectorAll("[data-setting]").forEach(el => { config[el.dataset.setting] = el.value; });
        calculate(config, run.source);
      }
    });
    changeRole(state.role);
    renderResult();
    if (!state.blocked && !state.calculation) example();
  };
})();
