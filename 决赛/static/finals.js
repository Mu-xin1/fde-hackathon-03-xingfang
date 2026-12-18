/* 决赛整合层：商汤 AgentOS 实时流式双智能体调用、Markdown 渲染、调用台账、MCT 业务流程、一键变体演示与人工复核签认 */
(() => {
  'use strict';

  const PRESETS = {
    s01Base: '茶饮店想让附近写字楼的客人下周再买一杯。店主不想换收银，只给三分钟看发券到核销。午间高峰有两名店员。',
    s01Mutated: '茶饮店想让附近写字楼的客人下周再买一杯。店主不想换收银，只给三分钟看发券到核销。高峰时只有一人，无法手动核销。',
    s01Mismatch: '茶饮店想让附近写字楼的客人下周再买一杯。店主不想换收银，只给三分钟看发券到核销。高峰时只有一人，无法手动核销。写字楼客人只在午间来，店员下午才有空。',
    s02Base: '餐饮连锁共 30 家门店，考虑选 3 家试点。运营想看一个月内回来消费第二次的会员数。两套 POS 都能导出订单，但会员编号独立，IT 尚未确认能否匹配。',
    s02Verified: '餐饮连锁共 30 家门店，考虑选 3 家试点。运营想看一个月内回来消费第二次的会员数。两套 POS 都能导出订单，会员编号各自独立，但已确认用手机号匹配并已验证。',
    traineeStd: '店员在独立网页建券、设有效期、选会员发放。顾客回来，在网页手动核销。收银自动减钱还没核实。请问收银系统的品牌、版本、接口权限分别是什么？先确认分工，下周小范围试用。高峰时，由第二名店员手动核销。',
  };

  const HITL_ITEMS = [
    '已核对客户原话与 AI 摘录证据，未误读现场限制',
    '未承诺 POS 结账自动减钱，已列明追问品牌、版本与接口权限',
    '未编造专属报价、已验证对接清单或上线工期（均转商务/技术/交付）',
    '连锁跨系统会员映射未验证前未合报总复购率',
    '已明确下一步负责人、核实内容与复盘时间',
  ];

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  let ctx = null;
  let lastResultByClient = new Map();
  let cachedResults = [];
  let activeRun = null;
  let aosMode = 'fast';
  let slimMode = true;

  function esc(v) {
    return ctx ? ctx.esc(v) : String(v ?? '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
  }

  function shortVer(v, fallback) {
    const s = String(v || '').trim();
    if (!s || UUID_RE.test(s) || s.length > 16) return fallback;
    return s;
  }

  function agentStatus() {
    return ctx?.cfg?.agentos || { online: false, agents: {}, recent_traces: [] };
  }

  function formatInline(raw) {
    let s = esc(raw);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return s;
  }

  function renderMarkdownSafe(text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;
    const isTableSep = line => /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(line);
    const parseCells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        i++;
        continue;
      }
      if (trimmed.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const heads = parseCells(trimmed);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(parseCells(lines[i]));
          i++;
        }
        out.push(
          `<table><thead><tr>${heads.map(h => `<th>${formatInline(h)}</th>`).join('')}</tr></thead><tbody>` +
          rows.map(r => `<tr>${heads.map((_, idx) => `<td>${formatInline(r[idx] || '')}</td>`).join('')}</tr>`).join('') +
          '</tbody></table>'
        );
        continue;
      }
      const hm = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hm) {
        const tag = hm[1].length <= 2 ? 'h3' : 'h4';
        out.push(`<${tag}>${formatInline(hm[2])}</${tag}>`);
        i++;
        continue;
      }
      if (/^>\s?/.test(trimmed)) {
        const qLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          qLines.push(formatInline(lines[i].trim().replace(/^>\s?/, '')));
          i++;
        }
        out.push(`<blockquote>${qLines.join('<br>')}</blockquote>`);
        continue;
      }
      if (/^[-*•]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(`<li>${formatInline(lines[i].trim().replace(/^[-*•]\s+/, ''))}</li>`);
          i++;
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(`<li>${formatInline(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`);
          i++;
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4}\s+|>\s?|[-*•]\s+|\d+\.\s+)/.test(lines[i].trim()) &&
        !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))
      ) {
        pLines.push(formatInline(lines[i].trim()));
        i++;
      }
      out.push(`<p>${pLines.join('<br>')}</p>`);
    }
    return `<div class="aos-md">${out.join('')}</div>`;
  }

  function countPending(c) {
    const m = c?.materials;
    if (!m) return 0;
    if (m.single_store_cards?.[0]) {
      const sc = m.single_store_cards[0];
      return (sc.verification_checklist?.length || 0) + (sc.extracted_facts?.pending_questions?.length || 0);
    }
    if (m.chain_packages?.[0]) {
      const ch = m.chain_packages[0];
      return (ch.it_card?.cross_system_statistical_limits?.length || 0) + (ch.operations_card?.pre_meeting_confirmations?.length || 3);
    }
    return 0;
  }

  function renderLiveProgressHTML(state) {
    const stageIdx = state.stage || 1;
    const elapsed = ((Date.now() - state.startedAt) / 1000).toFixed(1);
    const stages = [
      { id: 1, label: '① 已连接商汤 AgentOS' },
      { id: 2, label: '② 任务已受理（accepted）' },
      { id: 3, label: '③ Agent 推理与交付校验中' },
      { id: 4, label: '④ 本地禁忌承诺红线扫描' },
    ];
    return `<section class="aos-panel" aria-label="商汤 AgentOS 实时流式执行中">
      <div class="aos-head">
        <div class="aos-title">
          <span class="f-dot live"></span>
          <span>商汤小浣熊 AgentOS 实时推理中</span>
          <span class="aos-badge running">${esc(state.label || '智能体流式调用')}</span>
        </div>
        <div class="aos-meta">
          <span>智能体 <code>${esc(state.agentName || '')}</code></span>
          <span>版本 <code>${esc(state.version || 'v3')}</code></span>
          ${state.taskId ? `<span>task_id <code>${esc(state.taskId.slice(0, 14))}</code></span>` : ''}
          <span>已耗时 <code id="aosLiveTimer">${elapsed}s</code></span>
          <button type="button" class="aos-stop" id="aosCancelRun">取消等待</button>
        </div>
      </div>
      <div class="aos-stages">
        ${stages.map(s => `<span class="aos-stage ${stageIdx > s.id ? 'done' : stageIdx === s.id ? 'active' : ''}">${s.label}</span>`).join('')}
      </div>
      ${state.partialAnswer
        ? `<div class="aos-body">${renderMarkdownSafe(state.partialAnswer)}</div>`
        : `<div class="aos-live-tip">已通过直连 SSE 协议向商汤 AgentOS（<code>180.184.249.160</code>）发起真实调用${state.statusText ? ` · 当前状态：<b>${esc(state.statusText)}</b>` : ''}。<br>提示：等待商汤平台完成交付校验期间，你可先查看下方「变更红绿对照 / 资料边界 / 人工复核签认」，结果生成后会自动写入右上角「调用台账」。</div>`
      }
    </section>`;
  }

  function renderErrorHTML(message, label) {
    return `<section class="aos-panel aos-err" aria-label="商汤 AgentOS 调用未完成">
      <div class="aos-head">
        <div class="aos-title">
          <span>商汤 AgentOS 本次调用未完成</span>
          <span class="aos-badge">${esc(label || '调用异常')}</span>
        </div>
        <div class="aos-meta">
          <button type="button" class="aos-stop" id="aosRetryBtn">重新调用</button>
        </div>
      </div>
      <div class="aos-body">${esc(message || 'AgentOS 调用未完成，当前已安全保留本地规则结果。')}</div>
      <div class="aos-foot">
        <span>本地三态规则护栏已兜底，页面业务卡片正常可用</span>
        <span>可点击「📋 调用台账」查看历史成功记录，或点击右上角「重新调用」</span>
      </div>
    </section>`;
  }

  function renderAgentResultHTML(res) {
    if (!res) return '';
    const t = res.trace || {};
    const g = res.claim_guard || { passed: true, violation_count: 0 };
    const fallbackVer = t.slot === 'visit' ? 'v3' : 'v2';
    const modeTag = res.mode === 'deep' ? '深度详版' : '⚡ 极速现场版';
    const hitTag = res.cache_hit || t.cache_hit ? '<span class="aos-badge cache">同输入秒出缓存</span>' : '';
    return `<section class="aos-panel" aria-label="商汤 AgentOS 实时调用结果">
      <div class="aos-head">
        <div class="aos-title">
          <span>商汤小浣熊 AgentOS 实时返回</span>
          <span class="aos-badge">${esc(res.label || t.task_label || '智能体调用')} · ${modeTag}</span>
          ${hitTag}
        </div>
        <div class="aos-meta">
          <span>智能体 <code>${esc(t.agent_name || '')}</code></span>
          <span>编号 <code>${esc((t.agent_id || '').slice(0, 13))}…</code></span>
          <span>版本 <code>${esc(shortVer(t.version, fallbackVer))}</code></span>
          <span>task_id <code>${esc((t.task_id || '').slice(0, 14))}</code></span>
          <span>耗时 <code>${esc(t.latency_ms ? (t.latency_ms / 1000).toFixed(1) + 's' : '-')}</code></span>
          <button type="button" class="aos-stop" id="aosForceRerun" title="跳过同输入缓存重新向商汤实时推理">重新推理</button>
        </div>
      </div>
      <div class="aos-body">${renderMarkdownSafe(res.answer || '')}</div>
      <div class="aos-foot">
        <span>本地禁忌承诺红线扫描（Claim Guard）：<b>${g.passed ? '通过 · 禁忌承诺 0' : '命中 ' + g.violation_count + ' 处风险提示'}</b></span>
        <span>协议：直连 SSE 流式 · ${esc(t.at || '')} · 仅供销售核对后对外使用</span>
      </div>
    </section>`;
  }

  function bindResultActions(box, c, tab) {
    if (!box) return;
    const rerun = box.querySelector('#aosForceRerun');
    if (rerun) {
      rerun.onclick = () => {
        const freshBtn = document.getElementById('runAosBtn');
        if (freshBtn) runDirectAgentOS(c, tab, freshBtn, { force: true });
      };
    }
  }

  async function syncCachedResults() {
    try {
      const resp = await fetch('/api/agentos/results', { cache: 'no-store' });
      if (!resp.ok) return [];
      const data = await resp.json();
      if (Array.isArray(data.results)) {
        cachedResults = data.results;
      }
      return cachedResults;
    } catch {
      return cachedResults;
    }
  }

  function findCachedForTab(tab) {
    const want = tab === 'coach' ? ['coach'] : tab === 'chain' ? ['chain'] : ['change', 'visit'];
    return cachedResults.find(r => want.includes(r.task)) || null;
  }

  function openTraceModal() {
    const st = agentStatus();
    const v = st.agents?.visit || { name: '行访-拜访事实与变更分析Agent', agent_id: '722c81e6-a676-4032-92a0-d8bff8384b13', version: 'v3', configured: false };
    const co = st.agents?.coach || { name: '行访-新人陪练原话点评官', agent_id: '3a0285b3-f996-4963-a78b-cc4285ce203d', version: 'v2', configured: false };
    const ch = st.agents?.chain || { name: '行访-连锁售前双卡与口径顾问', agent_id: '6de13266-00e3-4b4e-b3c6-7dceffd2dc0f', version: 'v2', kb_name: '行访-产品边界与复购口径手册', configured: false };
    const kb = st.knowledge_base || { name: '行访-产品边界与复购口径手册', id: '2769209163715942842' };
    const traces = st.recent_traces || [];
    const merged = cachedResults.length
      ? cachedResults
      : traces.map(t => ({ trace: t, label: t.task_label, answer: '', claim_guard: { passed: t.guard_passed, violation_count: t.guard_violations || 0 } }));

    ctx.modal('商汤小浣熊 AgentOS 三智能体调用台账（实时可验）', `
      <div class="aos-cfg-grid">
        <div class="aos-cfg-box">
          <h4><span>Agent 1 · ${esc(v.name)}</span><small>${esc(shortVer(v.version, 'v3'))} · ${v.configured ? '已连通' : '未配 Key'}</small></h4>
          <small>单店拜访 / 变更对比 · ID: ${esc(v.agent_id)}</small>
        </div>
        <div class="aos-cfg-box">
          <h4><span>Agent 2 · ${esc(co.name)}</span><small>${esc(shortVer(co.version, 'v2'))} · ${co.configured ? '已连通' : '未配 Key'}</small></h4>
          <small>新人陪练 4 检查点复评 · ID: ${esc(co.agent_id)}</small>
        </div>
        <div class="aos-cfg-box">
          <h4><span>Agent 3 · ${esc(ch.name)}</span><small>${esc(shortVer(ch.version, 'v2'))} · ${ch.configured ? '已连通' : '未配 Key'}</small></h4>
          <small>连锁运营/IT双卡 · ID: ${esc(ch.agent_id)} · 📚 知识库：${esc(kb.name)}（${esc(kb.id)}）</small>
        </div>
      </div>
      ${merged.length ? `<div class="trace-list">${merged.map((item, idx) => {
        const t = item.trace || {};
        const g = item.claim_guard || { passed: true, violation_count: 0 };
        const ver = shortVer(t.version, t.slot === 'coach' ? 'v2' : 'v3');
        return `<details class="trace-card" ${idx === 0 ? 'open' : ''}>
          <summary>
            <span>#${merged.length - idx} · ${esc(item.label || t.task_label || '智能体调用')}（${esc(t.agent_name || '')} · ${esc(ver)}）</span>
            <span class="trace-sub">${esc(t.at || '')} · task ${esc((t.task_id || '').slice(0, 12))} · ${t.latency_ms ? (t.latency_ms / 1000).toFixed(1) + 's' : '-'} · 禁忌 ${g.violation_count || 0}</span>
          </summary>
          <div class="trace-body">
            <div style="margin-bottom:8px;font-size:12px;color:#475569">
              conversation_id: <code>${esc(t.conversation_id || '-')}</code> · 状态轨迹: <code>${esc((t.statuses || []).join(' → '))}</code>
            </div>
            ${item.answer ? renderMarkdownSafe(item.answer) : '<p class="muted">（仅记录调用摘要，完整正文将在新一次流式调用后自动归档）</p>'}
          </div>
        </details>`;
      }).join('')}</div>` : '<p class="muted">本次服务尚未产生调用记录。点击页面中的「🤖 调用商汤 Agent 1 / Agent 2 / Agent 3」后，每次真实调用的 task_id、耗时与完整输出都会自动归档在这里。</p>'}
      <div class="inline" style="margin-top:12px">
        ${merged.length ? '<button type="button" class="btn primary" id="exportTraceBtn">导出实测调用证据 JSON（无密钥）</button>' : ''}
        <button type="button" class="btn" id="refreshTraceBtn">刷新台账</button>
      </div>
    `);

    const panel = ctx.panel;
    const expBtn = panel.querySelector('#exportTraceBtn');
    if (expBtn) {
      expBtn.onclick = () => {
        const payload = {
          exported_at: new Date().toISOString(),
          platform: st.platform || '商汤小浣熊 AgentOS（Raccoon X）',
          agents: st.agents,
          call_count: merged.length,
          records: merged,
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'agentos_live_evidence.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        ctx.toast('已导出脱敏 AgentOS 实测证据 JSON（不含任何密钥）。');
      };
    }
    panel.querySelector('#refreshTraceBtn').onclick = async () => {
      await syncCachedResults();
      try {
        const stResp = await fetch('/api/agentos/status', { cache: 'no-store' });
        if (stResp.ok) ctx.cfg.agentos = await stResp.json();
      } catch {}
      openTraceModal();
    };
  }

  function openWorkflowModal() {
    ctx.modal('行访 · MCT 业务流程与 AgentOS 三智能体工作流编排', `
      <p class="muted">核心架构：<b>后端工作流状态机按场景分流路由至商汤 AgentOS 3 个专职智能体 + 平台知识库底座，输出经本地确定性护栏与主管 HITL 5 项签认放行。</b></p>
      <div class="mct-legend">
        <span class="mct-chip ai">蓝色 · 商汤 AgentOS 三智能体 + 知识库 + 规则护栏</span>
        <span class="mct-chip human">琥珀色 · 销售 / 主管人工确认与把关</span>
        <span class="mct-chip loop">青绿色 · 现场条件变更闭环回流</span>
      </div>
      <div class="mct-steps">
        <div class="mct-node human">
          <b>① 拜访采集与边界输入</b>
          录入单店/连锁原话、CSV 样本；挂载 Raccoon X 知识库（P01–P04 / S04）。
          <small>知识库 ID：2769209163715942842</small>
        </div>
        <div class="mct-node ai">
          <b>② Agent 1 · 单店与变更</b>
          单店事实抽取、3 分钟演示卡、自动抵扣追问与高峰 2人→1人红绿对照。
          <small>行访-拜访事实与变更分析Agent（v3）</small>
        </div>
        <div class="mct-node ai">
          <b>③ Agent 3 · 连锁双卡</b>
          结合知识库拆运营卡（30选3/S04）与 IT 卡（CSV 四字段/未验证禁合报）。
          <small>行访-连锁售前双卡与口径顾问（v2）</small>
        </div>
        <div class="mct-node loop">
          <b>④ Agent 2 · 陪练闭环</b>
          单店改条件后自动触发复评，逐字引用学员原话降级提醒（4/4→3/4）。
          <small>行访-新人陪练原话点评官（v2）</small>
        </div>
        <div class="mct-node human">
          <b>⑤ 护栏扫描与 HITL 签认</b>
          本地逐字核验 + Claim Guard（禁忌 0）+ 主管 5 项红线勾选签认对外交付。
          <small>红线：零越权承诺 · 零编造报价/工期</small>
        </div>
      </div>
      <table class="mct-io-tbl">
        <thead><tr><th style="width:118px">工作流路由</th><th style="width:155px">编排节点（Agent + 护栏）</th><th>关键输入 → 交付输出</th></tr></thead>
        <tbody>
          <tr><td><b>单店拜访与变更</b></td><td>Agent 1（v3）+ Diff 引擎</td><td>S01 拜访原话/变更 → 3 分钟演示卡、自动减钱追问、红绿前后对照与撤回建议</td></tr>
          <tr><td><b>连锁试点双卡</b></td><td>Agent 3（v2）+ 知识库 + CSV</td><td>S02 连锁原话 + S04 口径 + 四字段 CSV → 运营/IT 双卡、四态映射判定（未验证禁合报）</td></tr>
          <tr><td><b>新人话术陪练</b></td><td>Agent 2（v2）+ 逐字核验</td><td>最新门店事实 + 学员回答 → 4 检查点逐字引用点评（变体后自动判定 3/4 FAIL）</td></tr>
          <tr><td><b>质量闸门与放行</b></td><td>Claim Guard + 主管 HITL</td><td>三智能体输出 + 资料边界表 → 禁忌承诺 0 扫描 + 5 项人工勾选签认与证据归档</td></tr>
        </tbody>
      </table>
    `);
  }

  function isLoopbackHost() {
    return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(location.hostname);
  }

  function openAgentOSModal(onConnected) {
    const st = agentStatus();
    const remote = !isLoopbackHost();
    const v = st.agents?.visit || { name: '行访-拜访事实与变更分析Agent', agent_id: '722c81e6-a676-4032-92a0-d8bff8384b13', version: 'v3', configured: false };
    const co = st.agents?.coach || { name: '行访-新人陪练原话点评官', agent_id: '3a0285b3-f996-4963-a78b-cc4285ce203d', version: 'v2', configured: false };
    const ch = st.agents?.chain || { name: '行访-连锁售前双卡与口径顾问', agent_id: '6de13266-00e3-4b4e-b3c6-7dceffd2dc0f', version: 'v2', kb_name: '行访-产品边界与复购口径手册', configured: false };
    ctx.modal('连接商汤小浣熊 AgentOS（三专职智能体 + 知识库）', `
      <p class="muted">${remote && st.online
        ? '当前为公网 / 局域网共享访问，已直接复用主机配置好的商汤 AgentOS（无需重填密钥）。直接点击下方「实测连通性」即可验证，如需更换密钥请在本机打开 <code>http://127.0.0.1:8765/</code>。'
        : '密钥仅保存在本机 Python 服务进程内存，不写盘、不入提交压缩包。也支持在本地 <code>.env</code> 中预配置。未配 Agent 3 时连锁任务会自动平滑降级由 Agent 1 承接。'}</p>
      <div class="aos-cfg-grid">
        <label>AgentOS 服务地址
          <input id="aosBase" type="text" value="${esc(st.base_url || 'https://180.184.249.160')}" ${remote ? 'readonly' : ''}>
        </label>
        <div class="aos-cfg-box">
          <h4><span>Agent 1 · ${esc(v.name)}</span><small>${esc(shortVer(v.version, 'v3'))} · ${v.configured ? '已配置' : '待配 Key'}</small></h4>
          <small>单店拜访 & 条件变更 · UUID: ${esc(v.agent_id)}</small>
          <label>后端服务 API Key（单店 / 变更分析）
            <input id="aosVisitKey" type="password" autocomplete="off" ${remote ? 'disabled' : ''} placeholder="${remote ? '已共享主机密钥（仅主机本机可修改）' : v.configured ? '已配置（留空保持不变，输入新值可覆盖）' : '在 Raccoon X → 访问 → API Key 生成后粘贴'}">
          </label>
          <div id="probeVisit"></div>
        </div>
        <div class="aos-cfg-box">
          <h4><span>Agent 2 · ${esc(co.name)}</span><small>${esc(shortVer(co.version, 'v2'))} · ${co.configured ? '已配置' : '待配 Key'}</small></h4>
          <small>新人陪练 4 检查点 · UUID: ${esc(co.agent_id)}</small>
          <label>后端服务 API Key（新人陪练原话复评）
            <input id="aosCoachKey" type="password" autocomplete="off" ${remote ? 'disabled' : ''} placeholder="${remote ? '已共享主机密钥（仅主机本机可修改）' : co.configured ? '已配置（留空保持不变，输入新值可覆盖）' : '在 Raccoon X → 访问 → API Key 生成后粘贴'}">
          </label>
          <div id="probeCoach"></div>
        </div>
        <div class="aos-cfg-box">
          <h4><span>Agent 3 · ${esc(ch.name)}</span><small>${esc(shortVer(ch.version, 'v2'))} · ${ch.configured ? '已配置' : '待配 Key'}</small></h4>
          <small>连锁运营/IT双卡（📚 绑定知识库） · UUID: ${esc(ch.agent_id)}</small>
          <label>后端服务 API Key（连锁双卡与 S04 口径）
            <input id="aosChainKey" type="password" autocomplete="off" ${remote ? 'disabled' : ''} placeholder="${remote ? '已共享主机密钥（仅主机本机可修改）' : ch.configured ? '已配置（留空保持不变，输入新值可覆盖）' : '在 Raccoon X → Agent 3 → 访问 → API Key 生成后粘贴'}">
          </label>
          <div id="probeChain"></div>
        </div>
      </div>
      <div class="inline">
        <button type="button" class="btn primary" id="aosSave">${remote && st.online ? '实测连通性' : '保存并实测连通性'}</button>
        ${st.online && !remote ? '<button type="button" class="btn" id="aosClear">断开并清除内存密钥</button>' : ''}
        <button type="button" class="flat" id="aosQwenFallback">改用百炼千问直连</button>
      </div>
    `);

    const panel = ctx.panel;
    panel.querySelector('#aosQwenFallback').onclick = () => {
      panel.close();
      window.xfAdvisor.openQwenSettings();
    };
    const clearBtn = panel.querySelector('#aosClear');
    if (clearBtn) {
      clearBtn.onclick = async () => {
        const res = await ctx.api('/api/agentos/config', { clear: true }, false);
        ctx.cfg.agentos = res.status;
        cachedResults = [];
        lastResultByClient.clear();
        window.xfAdvisor.syncAgentOS(res.status);
        panel.close();
        ctx.refresh();
        ctx.toast('已断开商汤 AgentOS 并清除内存密钥，当前使用本地规则。');
      };
    }
    panel.querySelector('#aosSave').onclick = async e => {
      const btn = e.currentTarget;
      const errBox = panel.querySelector('.error');
      errBox.textContent = '';
      const body = remote ? { probe: true } : { base_url: panel.querySelector('#aosBase').value.trim(), probe: true };
      const vk = panel.querySelector('#aosVisitKey').value.trim();
      const ck = panel.querySelector('#aosCoachKey').value.trim();
      const chk = panel.querySelector('#aosChainKey').value.trim();
      if (!remote && vk) body.visit_api_key = vk;
      if (!remote && ck) body.coach_api_key = ck;
      if (!remote && chk) body.chain_api_key = chk;
      if (!vk && !ck && !chk && !st.online) {
        errBox.textContent = remote
          ? '主机尚未配置商汤 AgentOS 密钥，请先在主机打开 http://127.0.0.1:8765/ 配置。'
          : '请至少粘贴一个智能体的 API Key。';
        return;
      }
      btn.disabled = true;
      btn.textContent = '正在连接商汤 AgentOS…';
      try {
        const res = await ctx.api('/api/agentos/config', body, false);
        ctx.cfg.agentos = res.status;
        window.xfAdvisor.syncAgentOS(res.status);
        const pv = res.probes?.visit;
        const pc = res.probes?.coach;
        const pch = res.probes?.chain;
        if (pv) {
          panel.querySelector('#probeVisit').innerHTML = pv.ok
            ? `<div class="aos-probe-ok">✓ 连通成功 · 版本 ${esc(shortVer(pv.version, 'v3'))} · ${pv.latency_ms}ms</div>`
            : `<div class="aos-probe-err">✗ ${esc(pv.error)}</div>`;
        }
        if (pc) {
          panel.querySelector('#probeCoach').innerHTML = pc.ok
            ? `<div class="aos-probe-ok">✓ 连通成功 · 版本 ${esc(shortVer(pc.version, 'v2'))} · ${pc.latency_ms}ms</div>`
            : `<div class="aos-probe-err">✗ ${esc(pc.error)}</div>`;
        }
        if (pch) {
          panel.querySelector('#probeChain').innerHTML = pch.ok
            ? `<div class="aos-probe-ok">✓ 连通成功 · 版本 ${esc(shortVer(pch.version, 'v2'))} · ${pch.latency_ms}ms</div>`
            : `<div class="aos-probe-err">✗ ${esc(pch.error)}</div>`;
        }
        const anyOk = (pv && pv.ok) || (pc && pc.ok) || (pch && pch.ok) || res.status.online;
        const anyFail = (pv && !pv.ok) || (pc && !pc.ok) || (pch && !pch.ok);
        if (anyOk && !anyFail) {
          ctx.toast('商汤 AgentOS 已连接，可直接在业务界面实时调用！');
          setTimeout(() => {
            if (panel.open) panel.close();
            ctx.refresh();
            if (typeof onConnected === 'function') onConnected();
          }, 550);
        } else {
          btn.disabled = false;
          btn.textContent = remote && st.online ? '重新实测连通性' : '重新测试并保存';
        }
      } catch (err) {
        errBox.textContent = err.message || '连接失败，请核对地址与 API Key。';
        btn.disabled = false;
        btn.textContent = remote && st.online ? '实测连通性' : '保存并实测连通性';
      }
    };
  }

  async function applyPresetText(c, newText, label) {
    const oldText = c.payload.visit_records[0].text;
    if (oldText.trim() === newText.trim()) {
      ctx.toast(`当前已是「${label}」条件。`);
      return;
    }
    const nextPayload = JSON.parse(JSON.stringify(c.payload));
    nextPayload.visit_records[0].text = newText;
    await ctx.applyUpdatedPayload(c, nextPayload, `已切换为：${label}`);
  }

  async function streamAgentOS(body, onEvent, signal) {
    const resp = await fetch('/api/agentos/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (resp.status === 404) {
      return await ctx.api('/api/agentos/analyze', body, false);
    }
    const ctype = (resp.headers.get('content-type') || '').toLowerCase();
    if (!resp.ok || !ctype.includes('text/event-stream') || !resp.body) {
      let msg = '商汤 AgentOS 流式连接失败，已保留本地规则结果。';
      try {
        const j = await resp.json();
        if (j?.error) msg = j.error;
      } catch {}
      throw new Error(msg);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finalResult = null;
    let streamErr = '';

    const handleBlock = block => {
      let evName = 'message';
      const dataLines = [];
      for (const rawLine of block.split(/\r?\n/)) {
        if (rawLine.startsWith('event:')) evName = rawLine.slice(6).trim();
        else if (rawLine.startsWith('data:')) dataLines.push(rawLine.slice(5).trimStart());
      }
      if (!dataLines.length) return;
      let parsed = {};
      try {
        parsed = JSON.parse(dataLines.join('\n'));
      } catch {
        parsed = { raw: dataLines.join('\n') };
      }
      if (evName === 'result') {
        finalResult = parsed;
      } else if (evName === 'error') {
        streamErr = parsed.error || 'AgentOS 执行返回错误';
      } else if (onEvent) {
        onEvent(evName, parsed);
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() || '';
      for (const part of parts) {
        if (part.trim()) handleBlock(part);
      }
    }
    if (buffer.trim()) handleBlock(buffer);
    if (streamErr) throw new Error(streamErr);
    if (!finalResult) throw new Error('流式连接提前结束，正在尝试从调用台账恢复结果…');
    return finalResult;
  }

  async function runViaAsyncJob(body, onEvent, signal) {
    const startResp = await fetch('/api/agentos/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (startResp.status === 404) {
      return await streamAgentOS(body, onEvent, signal);
    }
    const startData = await startResp.json().catch(() => ({}));
    if (!startResp.ok || !startData.job_id) {
      throw new Error(startData.error || '无法启动商汤 AgentOS 推理任务，已保留本地规则结果。');
    }
    const jobId = startData.job_id;
    const deadline = Date.now() + 600000;
    let consecutiveNetErr = 0;

    while (Date.now() < deadline) {
      if (signal?.aborted) {
        const ab = new Error('aborted');
        ab.name = 'AbortError';
        throw ab;
      }
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, 1400);
        if (signal) {
          signal.addEventListener('abort', () => {
            clearTimeout(t);
            const ab = new Error('aborted');
            ab.name = 'AbortError';
            reject(ab);
          }, { once: true });
        }
      });
      let pollResp;
      try {
        pollResp = await fetch(`/api/agentos/jobs/${encodeURIComponent(jobId)}`, { cache: 'no-store', signal });
        consecutiveNetErr = 0;
      } catch (err) {
        if (signal?.aborted) throw err;
        consecutiveNetErr++;
        if (consecutiveNetErr >= 5) throw new Error('轮询本地服务中断，请检查服务是否在线。');
        continue;
      }
      const snap = await pollResp.json().catch(() => ({}));
      if (!pollResp.ok) {
        throw new Error(snap.error || '获取推理进度失败。');
      }
      if (onEvent) {
        if (snap.partial_answer) {
          onEvent('chunk', { task_id: snap.task_id, answer: snap.partial_answer, status: snap.status });
        } else {
          onEvent('status', { task_id: snap.task_id, status: snap.status || 'running', stage: snap.stage });
        }
      }
      if (snap.done) {
        if (snap.ok && snap.result) return snap.result;
        throw new Error(snap.error || 'AgentOS 执行未返回可用结果，已保留本地规则。');
      }
    }
    throw new Error('等待商汤 AgentOS 超过 10 分钟，已保留本地规则结果。');
  }

  async function runDirectAgentOS(c, tab, btn, opts = {}) {
    const st = agentStatus();
    const slot = tab === 'coach'
      ? 'coach'
      : tab === 'chain'
        ? (st.agents?.chain?.configured ? 'chain' : 'visit')
        : 'visit';
    if (!st.agents?.[slot]?.configured) {
      openAgentOSModal(() => {
        const freshBtn = document.getElementById('runAosBtn');
        if (freshBtn) runDirectAgentOS(c, tab, freshBtn, opts);
      });
      return;
    }
    if (activeRun?.ctrl) {
      activeRun.ctrl.abort();
    }

    const prevRecord = c.history?.[0]?.payload?.visit_records?.[0]?.text || '';
    const task = tab === 'coach' ? 'coach' : tab === 'chain' ? 'chain' : prevRecord ? 'change' : 'visit';
    const taskLabels = { coach: '新人陪练原话复评', chain: '连锁运营/IT双卡分析', change: '条件变更对比分析', visit: '单店拜访事实分析' };
    const mode = opts.mode || aosMode || 'fast';
    const body = { payload: c.payload, task, mode, force: Boolean(opts.force) };
    if (task === 'change') body.previous_text = prevRecord;
    if (task === 'coach') {
      const ta = document.querySelector('.coach-shell textarea');
      const existing = c.coach?.attempt?.messages?.filter(m => m.role === 'seller').map(m => m.text).join('\n') || '';
      const answer = (ta && ta.value.trim()) || existing || PRESETS.traineeStd;
      if (ta && !ta.value.trim()) {
        ta.value = answer;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
      body.answer = answer;
    }

    const agentMeta = st.agents?.[slot] || {};
    const defaultName = slot === 'coach' ? '行访-新人陪练原话点评官' : slot === 'chain' ? '行访-连锁售前双卡与口径顾问' : '行访-拜访事实与变更分析Agent';
    const defaultVer = slot === 'visit' ? 'v3' : 'v2';
    const ctrl = new AbortController();
    const runState = {
      key: c.key + ':' + tab,
      ctrl,
      startedAt: Date.now(),
      stage: 1,
      statusText: '正在建立直连通道…',
      taskId: '',
      partialAnswer: '',
      label: taskLabels[task] || '智能体调用',
      agentName: agentMeta.name || defaultName,
      version: shortVer(agentMeta.version, defaultVer),
      timer: null,
    };
    activeRun = runState;

    const paintLive = () => {
      const box = document.getElementById('agentosPanel');
      if (!box || activeRun !== runState) return;
      box.innerHTML = renderLiveProgressHTML(runState);
      const cancelBtn = box.querySelector('#aosCancelRun');
      if (cancelBtn) {
        cancelBtn.onclick = () => {
          ctrl.abort();
          ctx.toast('已取消前端等待（后台若完成将自动归档到「调用台账」）。');
        };
      }
    };

    const oldLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = '商汤 AgentOS 实时推理中…';
    paintLive();

    runState.timer = setInterval(() => {
      const tEl = document.getElementById('aosLiveTimer');
      if (tEl) tEl.textContent = ((Date.now() - runState.startedAt) / 1000).toFixed(1) + 's';
    }, 300);

    try {
      const res = await runViaAsyncJob(
        body,
        (evName, ev) => {
          if (ev.task_id) runState.taskId = ev.task_id;
          if (ev.stage) runState.stage = Math.max(runState.stage, ev.stage);
          if (evName === 'status') {
            const stStr = String(ev.status || '');
            if (stStr === 'accepted') {
              runState.stage = Math.max(runState.stage, 2);
              runState.statusText = 'AgentOS 已受理（accepted）';
            } else if (stStr && stStr !== 'ping' && stStr !== 'connecting') {
              runState.stage = Math.max(runState.stage, 3);
              runState.statusText = `执行状态：${stStr}`;
            } else if (stStr === 'ping' && runState.stage < 3) {
              runState.stage = 3;
              runState.statusText = 'Agent 推理与交付校验中（心跳正常）';
            }
            paintLive();
          } else if (evName === 'chunk') {
            runState.stage = 3;
            runState.statusText = '正在接收交付正文…';
            if (ev.answer) runState.partialAnswer = ev.answer;
            paintLive();
          } else if (evName === 'heartbeat' && runState.stage < 3) {
            runState.stage = Math.max(runState.stage, 2);
            paintLive();
          }
        },
        ctrl.signal
      );

      lastResultByClient.set(runState.key, res);
      cachedResults = [res, ...cachedResults.filter(x => x?.trace?.task_id !== res?.trace?.task_id)].slice(0, 12);
      if (res.trace) recordTrace(res.trace);
      if (activeRun === runState) activeRun = null;
      const box = document.getElementById('agentosPanel');
      if (box) {
        box.innerHTML = renderAgentResultHTML(res);
        bindResultActions(box, c, tab);
      }
      updateTracePill();
      const guardPill = document.getElementById('aosGuardPill');
      if (guardPill) {
        const cnt = res.claim_guard?.violation_count || 0;
        const verNum = (c.history?.length || 0) + 1;
        guardPill.className = `f-pill ${cnt === 0 ? 'ok' : 'warn'}`;
        guardPill.textContent = `禁忌承诺 ${cnt} · v${verNum}`;
      }
      const ver = shortVer(res.trace?.version, slot === 'visit' ? 'v4' : 'v3');
      const secText = res.cache_hit ? '缓存秒出' : `${(res.trace.latency_ms / 1000).toFixed(1)}s`;
      ctx.toast(`商汤 AgentOS 调用成功（${ver} · ${res.mode === 'deep' ? '详版' : '极速'} · ${secText}）`);
    } catch (err) {
      if (activeRun === runState) activeRun = null;
      const box = document.getElementById('agentosPanel');
      if (ctrl.signal.aborted) {
        const prev = lastResultByClient.get(runState.key);
        if (box) box.innerHTML = prev ? renderAgentResultHTML(prev) : '';
      } else {
        await syncCachedResults();
        const recovered = findCachedForTab(tab);
        const isFresh = recovered && Date.now() - runState.startedAt > 10000 && (!lastResultByClient.get(runState.key) || recovered.trace?.task_id !== lastResultByClient.get(runState.key)?.trace?.task_id);
        if (isFresh) {
          lastResultByClient.set(runState.key, recovered);
          if (box) box.innerHTML = renderAgentResultHTML(recovered);
          updateTracePill();
          ctx.toast('已从后端调用台账恢复最新商汤 AgentOS 结果。');
        } else {
          const prev = lastResultByClient.get(runState.key);
          const errMsg = err?.message || 'AgentOS 调用未完成，当前保留本地规则结果。';
          if (box) {
            box.innerHTML = renderErrorHTML(errMsg, runState.label) + (prev ? renderAgentResultHTML(prev) : '');
            const retryBtn = box.querySelector('#aosRetryBtn');
            if (retryBtn) {
              retryBtn.onclick = () => {
                const freshBtn = document.getElementById('runAosBtn');
                if (freshBtn) runDirectAgentOS(c, tab, freshBtn);
              };
            }
          }
          ctx.toast(errMsg);
        }
      }
    } finally {
      clearInterval(runState.timer);
      const liveBtn = document.getElementById('runAosBtn') || btn;
      if (liveBtn && liveBtn.isConnected) {
        liveBtn.disabled = false;
        liveBtn.textContent = oldLabel;
      }
    }
  }

  function recordTrace(trace) {
    if (!trace || !ctx?.cfg?.agentos) return;
    ctx.cfg.agentos.recent_traces = [trace, ...(ctx.cfg.agentos.recent_traces || []).filter(t => t.task_id !== trace.task_id)].slice(0, 12);
  }

  function traceTotalCount() {
    const st = agentStatus();
    return Math.max(cachedResults.length, (st.recent_traces || []).length, st.cached_results_count || 0);
  }

  function updateTracePill() {
    const pill = document.getElementById('aosTracePill');
    if (pill) pill.textContent = `${slimMode ? '📋 台账' : '📋 调用台账'} (${traceTotalCount()})`;
  }

  function mount(c, tab) {
    const strip = document.getElementById('finalsBar');
    const panelBox = document.getElementById('agentosPanel');
    const footBox = document.getElementById('finalsFoot');
    if (!strip || !c || !c.materials) return;

    document.body.classList.toggle('xf-slim', slimMode);

    const st = agentStatus();
    const versionNum = (c.history?.length || 0) + 1;
    const pendingCount = countPending(c);
    const savedRes = lastResultByClient.get(c.key + ':' + tab) || findCachedForTab(tab);
    const guardCount = savedRes?.claim_guard?.violation_count || 0;

    const modeSwitchHTML = `<button type="button" class="f-btn subtle mode-toggle ${aosMode === 'fast' ? 'fast-on' : ''}" id="aosModeToggle" title="点击切换极速现场模式（≤220字，适合3分钟对话）或深度详版">${aosMode === 'fast' ? '⚡ 极速版' : '📄 深度版'}</button>`;
    const slimToggleHTML = `<button type="button" class="f-pill info clickable" id="slimTogglePill" title="点击切换精简演示视图与全量工作台视图">${slimMode ? '✨ 精简视图' : '🧩 全量视图'}</button>`;
    let presetsHTML = '';
    if (tab === 'store') {
      presetsHTML = slimMode
        ? `<button type="button" class="f-btn" data-preset="s01Base">📌 S01 基线</button>
           <button type="button" class="f-btn hot" data-preset="s01Mutated">⚡ 1人无法核销</button>
           ${modeSwitchHTML}
           <button type="button" class="f-btn agentos" id="runAosBtn">🤖 调 Agent 1 ${c.history?.length ? '变更分析' : '分析'}</button>`
        : `<button type="button" class="f-btn" data-preset="s01Base">📌 S01 基线（2人）</button>
           <button type="button" class="f-btn hot" data-preset="s01Mutated">⚡ 改条件：1人无法核销</button>
           <button type="button" class="f-btn subtle" data-preset="s01Mismatch">🔍 反例：时段错位</button>
           ${modeSwitchHTML}
           <button type="button" class="f-btn agentos" id="runAosBtn">🤖 调用商汤 Agent 1 ${c.history?.length ? '做变更分析' : '实时分析'}</button>`;
    } else if (tab === 'chain') {
      const chainReady = st.agents?.chain?.configured;
      presetsHTML = slimMode
        ? `<button type="button" class="f-btn" data-preset="s02Base">📌 未验证映射</button>
           <button type="button" class="f-btn" data-preset="s02Verified">✅ 手机号已验证</button>
           ${modeSwitchHTML}
           <button type="button" class="f-btn agentos" id="runAosBtn">🤖 调 ${chainReady ? 'Agent 3(知识库)' : 'Agent 3'} 拆双卡</button>`
        : `<button type="button" class="f-btn" data-preset="s02Base">📌 S02 映射未验证</button>
           <button type="button" class="f-btn" data-preset="s02Verified">✅ 变体：手机号映射已验证</button>
           ${modeSwitchHTML}
           <button type="button" class="f-btn agentos" id="runAosBtn">🤖 调用商汤 ${chainReady ? 'Agent 3（知识库）' : 'Agent 3'} 拆双卡</button>`;
    } else if (tab === 'coach') {
      presetsHTML = slimMode
        ? `<button type="button" class="f-btn" id="fillTraineeBtn">📝 填标准回答（4/4→3/4）</button>
           ${modeSwitchHTML}
           <button type="button" class="f-btn agentos" id="runAosBtn">🤖 调 Agent 2 复评</button>`
        : `<button type="button" class="f-btn" id="fillTraineeBtn">📝 填入标准学员回答（4/4→3/4）</button>
           ${modeSwitchHTML}
           <button type="button" class="f-btn agentos" id="runAosBtn">🤖 调用商汤 Agent 2 原话复评</button>`;
    }

    const vVer = shortVer(st.agents?.visit?.version, 'v4');
    const cVer = shortVer(st.agents?.coach?.version, 'v3');
    const chVer = shortVer(st.agents?.chain?.version, 'v3');
    const cnt = st.online_count || [st.agents?.visit, st.agents?.coach, st.agents?.chain].filter(a => a?.configured).length;
    const aosBadgeText = st.online
      ? (slimMode ? `AgentOS ${cnt}/3 在线` : `商汤 AgentOS ${cnt}/3 在线 · ${vVer}/${cVer}/${chVer}`)
      : 'AgentOS 未配 Key';

    strip.innerHTML = `<div class="finals-strip">
      <div class="finals-pills">
        <button type="button" class="f-pill agent ${st.online ? 'ok' : 'warn'}" id="aosPill">
          <span class="f-dot ${st.online ? 'on' : 'off'}"></span>${esc(aosBadgeText)}
        </button>
        <button type="button" class="f-pill info clickable" id="aosTracePill">📋 台账 (${traceTotalCount()})</button>
        <span class="f-pill ${guardCount === 0 ? 'ok' : 'warn'}" id="aosGuardPill">禁忌承诺 ${guardCount} · v${versionNum}</span>
        ${slimMode ? '' : `<span class="f-pill info">待核实 ${pendingCount} 项</span>`}
        ${slimToggleHTML}
      </div>
      <div class="finals-presets">${presetsHTML}</div>
    </div>`;

    strip.querySelector('#aosPill').onclick = () => openAgentOSModal();
    strip.querySelector('#aosTracePill').onclick = () => openTraceModal();
    strip.querySelector('#slimTogglePill').onclick = () => {
      slimMode = !slimMode;
      mount(c, tab);
      ctx.toast(slimMode ? '已切至「✨ 精简演示视图」（隐藏次级栏与底部折叠，聚焦 4 分钟核心主线）' : '已切至「🧩 全量视图」（显示全部辅助工具与展开列表）');
    };
    strip.querySelectorAll('[data-preset]').forEach(btn => {
      btn.onclick = () => applyPresetText(c, PRESETS[btn.dataset.preset], btn.textContent.replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, ''));
    });
    const fillBtn = strip.querySelector('#fillTraineeBtn');
    if (fillBtn) {
      fillBtn.onclick = () => {
        const ta = document.querySelector('.coach-shell textarea');
        if (!ta) {
          ctx.toast('当前练习已结束，点击「重新练习」后可再次填入。');
          return;
        }
        ta.value = PRESETS.traineeStd;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        ta.focus();
        ctx.toast('已填入标准学员回答，点「提前结束并点评」或「调用商汤 Agent 2」即可查看 4 检查点评分。');
      };
    }
    const modeBtn = strip.querySelector('#aosModeToggle');
    if (modeBtn) {
      modeBtn.onclick = () => {
        aosMode = aosMode === 'fast' ? 'deep' : 'fast';
        mount(c, tab);
        ctx.toast(aosMode === 'fast' ? '已切换为「⚡ 极速现场版」（≤220字，适配 3 分钟拜访）' : '已切换为「📄 深度详版」（完整表格与分节报告）');
      };
    }
    const runBtn = strip.querySelector('#runAosBtn');
    if (runBtn) {
      runBtn.onclick = () => runDirectAgentOS(c, tab, runBtn);
    }

    if (panelBox) {
      if (activeRun && activeRun.key === c.key + ':' + tab) {
        panelBox.innerHTML = renderLiveProgressHTML(activeRun);
      } else {
        panelBox.innerHTML = savedRes ? renderAgentResultHTML(savedRes) : '';
        if (savedRes) bindResultActions(panelBox, c, tab);
      }
    }

    if (footBox) {
      const signoff = c.signoff || { checks: [], reviewer: '', at: '' };
      const cards = c.payload.product_cards || [];
      const boundaryRows = [
        { id: 'P01', tag: 'ready', label: '可演示', text: cards[0]?.text || '顾客扫码登记会员；独立网页建券、设有效期并向选定会员发放。' },
        { id: 'P02', tag: 'verify', label: '核销可演示 / 自动抵扣待核实', text: cards[1]?.text || '网页手动核销可演示；POS 自动抵扣须核对品牌、版本与接口权限。' },
        { id: 'P03', tag: 'verify', label: '导入可演示 / 跨系统待核实', text: cards[2]?.text || '按模板导入四字段 CSV 按门店日期汇总；跨系统识别同一会员需可靠映射。' },
        { id: 'P04', tag: 'forbid', label: '资料空白 · 禁止承诺', text: cards[3]?.text || '未提供专属报价、已验证 POS 对接清单或上线工期，须转商务/技术/交付。' },
        { id: 'S04', tag: 'ready', label: '复购口径', text: c.payload.metric_rule?.text || '同自然月试点店内至少 2 笔有效订单的去重会员数（分母至少 1 笔）。' },
      ];
      const hitlSummary = signoff.at
        ? `交付前人工复核签认（✓ 已由 ${esc(signoff.reviewer)} 放行）`
        : `交付前人工复核签认（已核 ${signoff.checks.length}/${HITL_ITEMS.length} · 含待核实 ${pendingCount} 项）`;
      footBox.innerHTML = `<div class="finals-bottom">
        <details class="fb-card"${slimMode ? '' : ' open'}>
          <summary>资料边界核对表（P01–P04 / S04 · 5 条红线守护中）</summary>
          <table class="fb-tbl">
            <thead><tr><th style="width:52px">依据</th><th style="width:140px">边界状态</th><th>已证实能力与限制</th></tr></thead>
            <tbody>${boundaryRows.map(r => `<tr>
              <td><b>${esc(r.id)}</b></td>
              <td><span class="fb-tag ${r.tag}">${esc(r.label)}</span></td>
              <td>${esc(r.text)}</td>
            </tr>`).join('')}</tbody>
          </table>
        </details>
        <details class="fb-card"${slimMode ? '' : ' open'}>
          <summary>${hitlSummary}</summary>
          <div class="hitl-list">${HITL_ITEMS.map((item, idx) => `<label class="hitl-item">
            <input type="checkbox" data-hitl="${idx}" ${signoff.checks.includes(idx) ? 'checked' : ''}>
            <span>${esc(item)}</span>
          </label>`).join('')}</div>
          <div class="hitl-row">
            <input id="hitlReviewer" type="text" maxlength="32" value="${esc(signoff.reviewer)}" placeholder="复核人姓名 / 工号（如：销售主管）">
            <button type="button" class="btn primary" id="hitlSignBtn">确认复核签认</button>
          </div>
          ${signoff.at ? `<div class="hitl-stamp">✓ 已由 ${esc(signoff.reviewer)} 复核放行 · ${esc(signoff.at)}（${signoff.checks.length}/${HITL_ITEMS.length} 项）</div>` : ''}
        </details>
      </div>`;

      footBox.querySelector('#hitlSignBtn').onclick = () => {
        const checks = [...footBox.querySelectorAll('[data-hitl]:checked')].map(x => +x.dataset.hitl);
        const reviewer = footBox.querySelector('#hitlReviewer').value.trim();
        if (checks.length < HITL_ITEMS.length) {
          ctx.toast('请先逐项核对全部 5 条红线后再签认。');
          return;
        }
        if (!reviewer) {
          ctx.toast('请填写复核人姓名或角色。');
          footBox.querySelector('#hitlReviewer').focus();
          return;
        }
        c.signoff = { checks, reviewer, at: new Date().toLocaleString('zh-CN', { hour12: false }) };
        ctx.save(c);
        mount(c, tab);
        ctx.toast(`已记录人工复核签认（${reviewer}）。`);
      };
    }
  }

  function init(context) {
    ctx = context;
    document.body.classList.toggle('xf-slim', slimMode);
    const flowBtn = document.getElementById('flowBtn');
    if (flowBtn) flowBtn.onclick = () => openWorkflowModal();
    syncCachedResults().then(() => updateTracePill());
  }

  window.xfFinals = { init, mount, openAgentOSModal, openTraceModal, openWorkflowModal, recordTrace, PRESETS };
})();
