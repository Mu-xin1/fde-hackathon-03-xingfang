/* 决赛整合层：商汤 AgentOS 双智能体实时调用、状态胶囊、一键变体演示、资料边界表与人工复核签认 */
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

  let ctx = null;
  let lastResultByClient = new Map();
  let lastErrorByClient = new Map();
  let activeJobByClient = new Map();
  let cachedServerResults = [];
  let cachedResultsLoaded = false;

  function esc(v) {
    return ctx ? ctx.esc(v) : String(v ?? '');
  }

  function shortVer(v, fallback = 'v1') {
    const s = String(v || '').trim();
    if (!s) return fallback;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) || s.length > 18) return fallback;
    return s;
  }

  function formatElapsed(ms) {
    const sec = Math.max(0, Math.floor((ms || 0) / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}分${String(s).padStart(2, '0')}秒` : `${s}秒`;
  }

  function statusText(st) {
    const map = {
      connecting: '正在直连商汤 AgentOS…',
      start: '已连接，提交推理请求…',
      accepted: '平台已受理，排队/启动智能体中…',
      running: '智能体推理执行中…',
      thinking: '智能体深度思考中…',
      ping: '保持长连接，等待模型返回…',
      heartbeat: '保持长连接，等待模型返回…',
      completed: '推理完成，正在执行红线扫描…',
      node_started: '智能体工作流节点执行中…',
      node_finished: '智能体节点完成，汇总输出中…',
    };
    return map[String(st || '').toLowerCase()] || (st ? `状态：${st}` : '正在等待商汤 AgentOS 响应…');
  }

  function agentStatus() {
    return ctx?.cfg?.agentos || { online: false, agents: {}, recent_traces: [] };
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

  function renderAgentResultHTML(res) {
    if (!res) return '';
    const t = res.trace || {};
    const g = res.claim_guard || { passed: true, violation_count: 0 };
    const fallbackVer = t.slot === 'coach' ? 'v2' : 'v3';
    return `<section class="aos-panel" aria-label="商汤 AgentOS 实时调用结果">
      <div class="aos-head">
        <div class="aos-title">
          <span>商汤小浣熊 AgentOS 实时返回</span>
          <span class="aos-badge">${esc(res.label || t.task_label || '智能体调用')}</span>
        </div>
        <div class="aos-meta">
          <span>智能体 <code>${esc(t.agent_name || '')}</code></span>
          <span>编号 <code>${esc((t.agent_id || '').slice(0, 13))}…</code></span>
          <span>版本 <code>${esc(shortVer(t.version, fallbackVer))}</code></span>
          <span>任务 <code>${esc((t.task_id || '').slice(0, 12))}</code></span>
          <span>耗时 <code>${esc(t.latency_ms ? (t.latency_ms / 1000).toFixed(2) + 's' : '-')}</code></span>
        </div>
      </div>
      <div class="aos-body">${esc(res.answer || '')}</div>
      <div class="aos-foot">
        <span>本地禁忌承诺红线扫描（Claim Guard）：<b>${g.passed ? '通过 · 禁忌承诺 0' : '命中 ' + g.violation_count + ' 处风险提示'}</b></span>
        <span>协议：SSE 流式 · 仅展示内部参考，须经销售核对后对外使用</span>
      </div>
    </section>`;
  }

  function renderStreamingHTML(job) {
    const elapsed = formatElapsed(Date.now() - job.startedAt);
    const hasPartial = Boolean(job.partial && job.partial.trim());
    return `<section class="aos-panel loading" aria-label="商汤 AgentOS 流式推理中">
      <div class="aos-head">
        <div class="aos-title">
          <span class="aos-spinner" aria-hidden="true"></span>
          <span>商汤小浣熊 AgentOS 实时流式推理中</span>
          <span class="aos-badge">${esc(job.label)}</span>
        </div>
        <div class="aos-meta">
          <span>智能体 <code>${esc(job.agentName)}</code></span>
          ${job.taskId ? `<span>任务 <code>${esc(job.taskId.slice(0, 12))}</code></span>` : ''}
          <span>已耗时 <code id="aosElapsed">${esc(elapsed)}</code></span>
          <button type="button" class="aos-cancel" id="aosCancelBtn">取消等待</button>
        </div>
      </div>
      <div class="aos-body">${hasPartial ? esc(job.partial) : `<div class="aos-wait-note">${esc(statusText(job.status))}<br><small>商汤平台高峰排队时可能需要 1–5 分钟，后台保持 SSE 心跳直连，请勿关闭本地服务窗口；即使切页也会在后台继续接收并缓存结果。</small></div>`}</div>
      <div class="aos-foot">
        <span>实时状态：<b>${esc(statusText(job.status))}</b></span>
        <span>协议：SSE 实时透传 · 完成后自动执行本地 Claim Guard 红线扫描</span>
      </div>
    </section>`;
  }

  function renderErrorHTML(errMsg, label) {
    return `<section class="aos-panel error" aria-label="商汤 AgentOS 调用未完成">
      <div class="aos-head">
        <div class="aos-title">
          <span>商汤 AgentOS 本次未返回结果</span>
          <span class="aos-badge">${esc(label || '调用异常')}</span>
        </div>
        <div class="aos-meta">
          <button type="button" class="aos-cancel" id="aosRetryBtn">重新调用</button>
        </div>
      </div>
      <div class="aos-body">${esc(errMsg || '商汤 AgentOS 调用未完成，当前已安全保留本地规则结果。')}</div>
      <div class="aos-foot">
        <span>本地规则护栏已兜底，页面业务卡片不受影响</span>
        <span>若刚超时，可稍后点「恢复后端最近结果」查看后台是否已完成</span>
      </div>
    </section>`;
  }

  function updatePanelDOM(key, c, tab) {
    const box = document.getElementById('agentosPanel');
    if (!box || box.dataset.owner !== key) return;
    const job = activeJobByClient.get(key);
    const saved = lastResultByClient.get(key);
    const errObj = lastErrorByClient.get(key);
    if (job) {
      box.innerHTML = renderStreamingHTML(job);
      const cancelBtn = box.querySelector('#aosCancelBtn');
      if (cancelBtn) {
        cancelBtn.onclick = () => {
          job.cancelled = true;
          job.ctrl.abort();
        };
      }
      return;
    }
    if (errObj) {
      box.innerHTML = renderErrorHTML(errObj.message, errObj.label) + (saved ? renderAgentResultHTML(saved) : '');
      const retryBtn = box.querySelector('#aosRetryBtn');
      if (retryBtn) {
        retryBtn.onclick = () => {
          const runBtn = document.getElementById('runAosBtn');
          if (runBtn) runDirectAgentOS(c, tab, runBtn);
        };
      }
      return;
    }
    if (saved) {
      box.innerHTML = renderAgentResultHTML(saved);
      const guardPill = document.getElementById('aosGuardPill');
      if (guardPill) {
        const cnt = saved.claim_guard?.violation_count || 0;
        guardPill.className = `f-pill ${cnt === 0 ? 'ok' : 'warn'}`;
        guardPill.textContent = `禁忌承诺 ${cnt}`;
      }
      return;
    }
    const slot = tab === 'coach' ? 'coach' : 'visit';
    const matching = cachedServerResults.find(r => r?.trace?.slot === slot);
    if (matching) {
      box.innerHTML = `<div class="aos-cached-bar">
        <span>后端内存中有刚完成的商汤返回（${esc(matching.label || matching.trace?.task_label || '智能体调用')} · ${esc(matching.trace?.at || '')} · 耗时 ${esc(matching.trace?.latency_ms ? (matching.trace.latency_ms / 1000).toFixed(1) + 's' : '-')}）</span>
        <button type="button" class="f-btn" id="aosRestoreCached">立即展开查看</button>
      </div>`;
      const restoreBtn = box.querySelector('#aosRestoreCached');
      if (restoreBtn) {
        restoreBtn.onclick = () => {
          lastResultByClient.set(key, matching);
          updatePanelDOM(key, c, tab);
        };
      }
      return;
    }
    box.innerHTML = '';
  }

  async function loadCachedResultsOnce(c, tab) {
    if (cachedResultsLoaded || window.browserApi) return;
    cachedResultsLoaded = true;
    try {
      const r = await fetch('/api/agentos/results');
      if (!r.ok) return;
      const data = await r.json();
      if (Array.isArray(data.results)) {
        cachedServerResults = data.results;
        updatePanelDOM(c.key + ':' + tab, c, tab);
      }
    } catch {}
  }

  function openAgentOSModal(onConnected) {
    const st = agentStatus();
    const v = st.agents?.visit || { name: '行访-拜访事实与变更分析Agent', agent_id: '722c81e6-a676-4032-92a0-d8bff8384b13', version: 'v3', configured: false };
    const co = st.agents?.coach || { name: '行访-新人陪练原话点评官', agent_id: '3a0285b3-f996-4963-a78b-cc4285ce203d', version: 'v2', configured: false };
    ctx.modal('连接商汤小浣熊 AgentOS（双智能体）', `
      <p class="muted">密钥仅保存在本机 Python 服务进程内存，不写盘、不入提交压缩包。也支持在本地 <code>.env</code> 中预配置。</p>
      <div class="aos-cfg-grid">
        <label>AgentOS 服务地址
          <input id="aosBase" type="text" value="${esc(st.base_url || 'https://180.184.249.160')}">
        </label>
        <div class="aos-cfg-box">
          <h4><span>Agent 1 · ${esc(v.name)}</span><small>${esc(shortVer(v.version, 'v3'))} · ${v.configured ? '已配置' : '待配 Key'}</small></h4>
          <small>UUID: ${esc(v.agent_id)}</small>
          <label>后端服务 API Key（单店/连锁/变更分析）
            <input id="aosVisitKey" type="password" autocomplete="off" placeholder="${v.configured ? '已配置（留空保持不变，输入新值可覆盖）' : '在 Raccoon X → 访问 → API Key 生成后粘贴'}">
          </label>
          <div id="probeVisit"></div>
        </div>
        <div class="aos-cfg-box">
          <h4><span>Agent 2 · ${esc(co.name)}</span><small>${esc(shortVer(co.version, 'v2'))} · ${co.configured ? '已配置' : '待配 Key'}</small></h4>
          <small>UUID: ${esc(co.agent_id)}</small>
          <label>后端服务 API Key（新人陪练 4 检查点复评）
            <input id="aosCoachKey" type="password" autocomplete="off" placeholder="${co.configured ? '已配置（留空保持不变，输入新值可覆盖）' : '在 Raccoon X → 访问 → API Key 生成后粘贴'}">
          </label>
          <div id="probeCoach"></div>
        </div>
      </div>
      <div class="inline">
        <button type="button" class="btn primary" id="aosSave">保存并实测连通性</button>
        ${st.online ? '<button type="button" class="btn" id="aosClear">断开并清除内存密钥</button>' : ''}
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
      const body = { base_url: panel.querySelector('#aosBase').value.trim(), probe: true };
      const vk = panel.querySelector('#aosVisitKey').value.trim();
      const ck = panel.querySelector('#aosCoachKey').value.trim();
      if (vk) body.visit_api_key = vk;
      if (ck) body.coach_api_key = ck;
      if (!vk && !ck && !st.online) {
        errBox.textContent = '请至少粘贴一个智能体的 API Key。';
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
        if (pv) {
          panel.querySelector('#probeVisit').innerHTML = pv.ok
            ? `<div class="aos-probe-ok">✓ 连通成功 · 版本 ${esc(pv.version)} · ${pv.latency_ms}ms</div>`
            : `<div class="aos-probe-err">✗ ${esc(pv.error)}</div>`;
        }
        if (pc) {
          panel.querySelector('#probeCoach').innerHTML = pc.ok
            ? `<div class="aos-probe-ok">✓ 连通成功 · 版本 ${esc(pc.version)} · ${pc.latency_ms}ms</div>`
            : `<div class="aos-probe-err">✗ ${esc(pc.error)}</div>`;
        }
        const anyOk = (pv && pv.ok) || (pc && pc.ok) || res.status.online;
        if (anyOk && !(pv && !pv.ok) && !(pc && !pc.ok)) {
          ctx.toast('商汤 AgentOS 已连接，可直接在业务界面实时调用！');
          setTimeout(() => {
            if (panel.open) panel.close();
            ctx.refresh();
            if (typeof onConnected === 'function') onConnected();
          }, 550);
        } else {
          btn.disabled = false;
          btn.textContent = '重新测试并保存';
        }
      } catch (err) {
        errBox.textContent = err.message || '连接失败，请核对地址与 API Key。';
        btn.disabled = false;
        btn.textContent = '保存并实测连通性';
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

  async function consumeSSEStream(body, job, onUpdate) {
    const res = await fetch('/api/agentos/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal: job.ctrl.signal,
    });
    if (!res.ok) {
      let msg = 'AgentOS 流式调用失败';
      try {
        const j = await res.json();
        if (j?.error) msg = j.error;
      } catch {}
      throw new Error(msg);
    }
    if (!res.body || typeof res.body.getReader !== 'function') {
      return await ctx.api('/api/agentos/analyze', body, false);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finalResult = null;
    let streamError = '';

    const handleBlock = block => {
      const lines = block.split(/\r?\n/);
      let evName = 'message';
      const dataLines = [];
      for (const line of lines) {
        if (line.startsWith('event:')) evName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
      }
      if (!dataLines.length) return;
      let parsed = null;
      try {
        parsed = JSON.parse(dataLines.join('\n'));
      } catch {
        return;
      }
      if (parsed.task_id) job.taskId = parsed.task_id;
      if (evName === 'start' || evName === 'status' || evName === 'heartbeat') {
        if (parsed.status) job.status = parsed.status;
        else if (evName === 'start') job.status = 'start';
        onUpdate();
      } else if (evName === 'chunk') {
        job.status = 'running';
        if (typeof parsed.answer === 'string' && parsed.answer) job.partial = parsed.answer;
        onUpdate();
      } else if (evName === 'result') {
        finalResult = parsed;
      } else if (evName === 'error') {
        streamError = parsed.error || 'AgentOS 执行返回异常。';
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || '';
      for (const blk of blocks) {
        if (blk.trim()) handleBlock(blk);
      }
    }
    if (buffer.trim()) handleBlock(buffer);
    if (streamError) throw new Error(streamError);
    if (!finalResult) throw new Error('商汤 AgentOS 流提前结束，未收到完整结果。');
    return finalResult;
  }

  async function runDirectAgentOS(c, tab, btn) {
    const st = agentStatus();
    const slot = tab === 'coach' ? 'coach' : 'visit';
    if (!st.agents?.[slot]?.configured) {
      openAgentOSModal(() => {
        const freshBtn = document.getElementById('runAosBtn');
        if (freshBtn) runDirectAgentOS(c, tab, freshBtn);
      });
      return;
    }
    const key = c.key + ':' + tab;
    if (activeJobByClient.has(key)) {
      ctx.toast('当前任务正在商汤 AgentOS 推理中，请稍候…');
      return;
    }
    const prevRecord = c.history?.[0]?.payload?.visit_records?.[0]?.text || '';
    const task = tab === 'coach' ? 'coach' : tab === 'chain' ? 'chain' : prevRecord ? 'change' : 'visit';
    const labelMap = {
      visit: '单店拜访事实分析',
      change: '条件变更对比分析',
      chain: '连锁运营/IT双卡分析',
      coach: '新人陪练原话复评',
    };
    const body = { payload: c.payload, task };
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

    const ctrl = new AbortController();
    const timeoutId = setTimeout(() => ctrl.abort(), 600000);
    const job = {
      key,
      ctrl,
      cancelled: false,
      startedAt: Date.now(),
      status: 'connecting',
      taskId: '',
      partial: '',
      label: labelMap[task] || '智能体调用',
      agentName: st.agents?.[slot]?.name || (slot === 'coach' ? '行访-新人陪练原话点评官' : '行访-拜访事实与变更分析Agent'),
      ticker: null,
    };
    activeJobByClient.set(key, job);
    lastErrorByClient.delete(key);

    const oldLabel = btn ? btn.textContent : '';
    if (btn && btn.isConnected) {
      btn.disabled = true;
      btn.textContent = '商汤 AgentOS 流式推理中…';
    }
    updatePanelDOM(key, c, tab);

    job.ticker = setInterval(() => {
      const el = document.getElementById('aosElapsed');
      if (el) el.textContent = formatElapsed(Date.now() - job.startedAt);
    }, 1000);

    try {
      const res = await consumeSSEStream(body, job, () => updatePanelDOM(key, c, tab));
      lastResultByClient.set(key, res);
      cachedServerResults = [res, ...cachedServerResults.filter(x => x?.trace?.task_id !== res?.trace?.task_id)].slice(0, 12);
      if (res.trace) recordTrace(res.trace);
      ctx.toast(`商汤 AgentOS 调用成功（${shortVer(res.trace?.version, slot === 'coach' ? 'v2' : 'v3')} · ${(res.trace.latency_ms / 1000).toFixed(1)}s）`);
    } catch (err) {
      const msg = job.cancelled
        ? '已取消前端等待（若商汤后台稍后完成，可在页面恢复查看）。'
        : err?.name === 'AbortError'
          ? '等待超过 10 分钟已停止，当前保留本地规则结果。'
          : (err?.message || 'AgentOS 调用未完成，当前保留本地规则结果。');
      lastErrorByClient.set(key, { message: msg, label: job.label });
      ctx.toast(msg);
    } finally {
      clearTimeout(timeoutId);
      clearInterval(job.ticker);
      activeJobByClient.delete(key);
      updatePanelDOM(key, c, tab);
      const liveBtn = document.getElementById('runAosBtn');
      const restoredLabel = tab === 'coach'
        ? '🤖 调用商汤 Agent 2 原话复评'
        : tab === 'chain'
          ? '🤖 调用商汤 Agent 1 拆双卡'
          : `🤖 调用商汤 Agent 1 ${c.history?.length ? '做变更分析' : '实时分析'}`;
      if (liveBtn && liveBtn.isConnected) {
        liveBtn.disabled = false;
        liveBtn.textContent = restoredLabel || oldLabel;
      } else if (btn && btn.isConnected) {
        btn.disabled = false;
        btn.textContent = restoredLabel || oldLabel;
      }
    }
  }

  function recordTrace(trace) {
    if (!trace || !ctx?.cfg?.agentos) return;
    ctx.cfg.agentos.recent_traces = [trace, ...(ctx.cfg.agentos.recent_traces || [])].slice(0, 8);
  }

  function mount(c, tab) {
    const strip = document.getElementById('finalsBar');
    const panelBox = document.getElementById('agentosPanel');
    const footBox = document.getElementById('finalsFoot');
    if (!strip || !c || !c.materials) return;

    const st = agentStatus();
    const versionNum = (c.history?.length || 0) + 1;
    const pendingCount = countPending(c);
    const savedRes = lastResultByClient.get(c.key + ':' + tab);
    const guardCount = savedRes?.claim_guard?.violation_count || 0;

    let presetsHTML = '';
    if (tab === 'store') {
      presetsHTML = `
        <button type="button" class="f-btn" data-preset="s01Base">📌 S01 基线（2人）</button>
        <button type="button" class="f-btn hot" data-preset="s01Mutated">⚡ 改条件：1人无法核销</button>
        <button type="button" class="f-btn" data-preset="s01Mismatch">🔍 反例：时段错位</button>
        <button type="button" class="f-btn agentos" id="runAosBtn">🤖 调用商汤 Agent 1 ${c.history?.length ? '做变更分析' : '实时分析'}</button>`;
    } else if (tab === 'chain') {
      presetsHTML = `
        <button type="button" class="f-btn" data-preset="s02Base">📌 S02 映射未验证</button>
        <button type="button" class="f-btn" data-preset="s02Verified">✅ 变体：手机号映射已验证</button>
        <button type="button" class="f-btn agentos" id="runAosBtn">🤖 调用商汤 Agent 1 拆双卡</button>`;
    } else if (tab === 'coach') {
      presetsHTML = `
        <button type="button" class="f-btn" id="fillTraineeBtn">📝 填入标准学员回答（4/4→3/4）</button>
        <button type="button" class="f-btn agentos" id="runAosBtn">🤖 调用商汤 Agent 2 原话复评</button>`;
    }

    const aosBadgeText = st.online
      ? `商汤 AgentOS 在线 · ${shortVer(st.agents?.visit?.version, 'v3')} / ${shortVer(st.agents?.coach?.version, 'v2')}`
      : '商汤 AgentOS 未配 Key（点击连接）';

    strip.innerHTML = `<div class="finals-strip">
      <div class="finals-pills">
        <button type="button" class="f-pill agent ${st.online ? 'ok' : 'warn'}" id="aosPill">
          <span class="f-dot ${st.online ? 'on' : 'off'}"></span>${esc(aosBadgeText)}
        </button>
        <span class="f-pill ${guardCount === 0 ? 'ok' : 'warn'}" id="aosGuardPill">禁忌承诺 ${guardCount}</span>
        <span class="f-pill info">待核实 ${pendingCount} 项</span>
        <span class="f-pill info">版本 v${versionNum}</span>
      </div>
      <div class="finals-presets">${presetsHTML}</div>
    </div>`;

    strip.querySelector('#aosPill').onclick = () => openAgentOSModal();
    strip.querySelectorAll('[data-preset]').forEach(btn => {
      btn.onclick = () => applyPresetText(c, PRESETS[btn.dataset.preset], btn.textContent.replace(/^[^\u4e00-\u9fa5A-Za-z]+/, ''));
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
    const key = c.key + ':' + tab;
    const runBtn = strip.querySelector('#runAosBtn');
    if (runBtn) {
      if (activeJobByClient.has(key)) {
        runBtn.disabled = true;
        runBtn.textContent = '商汤 AgentOS 流式推理中…';
      }
      runBtn.onclick = () => runDirectAgentOS(c, tab, runBtn);
    }

    if (panelBox) {
      panelBox.dataset.owner = key;
      updatePanelDOM(key, c, tab);
      loadCachedResultsOnce(c, tab);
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
      footBox.innerHTML = `<div class="finals-bottom">
        <details class="fb-card" open>
          <summary>资料边界核对表（P01–P04 / S04 · 生成内容严禁越界）</summary>
          <table class="fb-tbl">
            <thead><tr><th style="width:52px">依据</th><th style="width:140px">边界状态</th><th>已证实能力与限制</th></tr></thead>
            <tbody>${boundaryRows.map(r => `<tr>
              <td><b>${esc(r.id)}</b></td>
              <td><span class="fb-tag ${r.tag}">${esc(r.label)}</span></td>
              <td>${esc(r.text)}</td>
            </tr>`).join('')}</tbody>
          </table>
        </details>
        <details class="fb-card" open>
          <summary>交付前人工复核签认（HITL 三道关口）</summary>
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
  }

  window.xfFinals = { init, mount, openAgentOSModal, recordTrace, PRESETS };
})();
