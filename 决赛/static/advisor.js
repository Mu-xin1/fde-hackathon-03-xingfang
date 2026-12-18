/* Only this closure sees the visitor's credential. Never include it in client objects,
   workers, logs or a URL. Requests go directly to a fixed Model Studio origin. */
(() => {
  'use strict';
  const targets = {
    beijing: {label:'中国内地 · 北京', host:'dashscope.aliyuncs.com', zone:'cn-beijing'},
    singapore: {label:'国际 · 新加坡', host:'dashscope-intl.aliyuncs.com', zone:'ap-southeast-1'}
  };
  const titles={visit:'分析拜访',chain:'分析试点',coach:'店主追问与点评',ask:'分析店主的问题',review:'复盘最近一次回访'};
  const glyph='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="m10 4 2.1 6L18 12l-5.9 2.1L10 20l-2.1-5.9L2 12l5.9-2zM19 2l.9 2.2L22 5l-2.1.9L19 8l-.9-2.1L16 5l2.1-.8z"/></svg>';
  const errText = {
    400:'请求未通过。请确认模型权限和当前地域，或改用 qwen-plus。',
    401:'密钥无效或已过期。请检查 API Key 与所选地域是否一致。',
    402:'账户可用额度不足。请检查百炼账户，或使用本地规则。',
    403:'当前密钥没有调用权限。请核对业务空间、模型授权和账户状态。',
    404:'没有找到模型或业务空间。请核对地域与空间 ID。',
    429:'请求过于频繁或额度不足。请稍后再试，或使用本地规则。'
  };
  const problem = message => Object.assign(new Error(message),{plain:true});
  const safe = error => error?.plain ? error.message : '请求未完成。当前材料已保留，请检查网络后重试。';
  let conn=null, pending=null, scope=0, expireTimer, ctx;
  const id=s=>document.getElementById(s);
  const el=s=>ctx.panel.querySelector(s);
  function stop(){
    scope++;
    if(pending)pending.abort();
    pending=null;
    if(id('aiKey'))id('aiKey').value='';
  }
  function reset(){
    stop();conn=null;clearTimeout(expireTimer);
    if(ctx){ctx.local(false);paint();}
  }
  function renew(){
    clearTimeout(expireTimer);
    expireTimer=setTimeout(()=>{
      reset();
      if(ctx.panel.open&&el('[data-ai-window]'))ctx.panel.close();
      ctx.toast('模型连接已过期，当前使用本地规则。');
    },1800000);
  }
  function paint(){
    const mode=id('mode');
    const isAos=conn?.provider==='agentos';
    mode.textContent=isAos?'商汤 AgentOS 已连接':conn?(conn.local?'本机模型':'千问已连接'):'商汤 AgentOS';
    mode.setAttribute('aria-label',isAos?'管理商汤 AgentOS 三专职智能体连接':conn?'管理 AI 连接，断开并清除密钥':'连接商汤 AgentOS 三专职智能体');
    mode.classList.toggle('connected',!!conn);
    const banner=id('aiHome');
    if (banner) {
      const aosMeta=ctx?.cfg?.agentos;
      const vVer=aosMeta?.agents?.visit?.version||'v3';
      const cVer=aosMeta?.agents?.coach?.version||'v2';
      const chVer=aosMeta?.agents?.chain?.version||'v2';
      banner.innerHTML=`<div class="ai-flag">${glyph}</div><div class="ai-home-text">
        <b>${isAos?'已接入商汤小浣熊 AgentOS 三专职智能体 + 知识库（'+ctx.esc(vVer)+' / '+ctx.esc(cVer)+' / '+ctx.esc(chVer)+'）':conn?'已连接 '+ctx.esc(conn.model):'接入商汤小浣熊 AgentOS 三专职智能体 + 知识库'}</b>
        <span>${isAos?'单店/变更走 Agent 1，新人陪练走 Agent 2，连锁双卡走 Agent 3（绑定 P01–P04/S04 知识库），结果均经本地三态护栏与 Claim Guard 核验。':conn?'打开客户后点击「AI 分析」，逐次预览再发送。':'当前使用本地规则引擎。点击配置 Raccoon X API Key，即可在现场实时调度已发布的 3 个专职智能体与知识库。'}</span></div>
        <button type="button" class="btn ai-btn" id="homeKey">${conn?'管理 AgentOS':'连接商汤 AgentOS'}</button>`;
      id('homeKey').onclick=()=>window.xfFinals?window.xfFinals.openAgentOSModal():settings();
    }
    document.querySelectorAll('[data-ai-trigger]').forEach(b=>b.title=conn?'预览并调用商汤 AgentOS / AI':'点击先配置商汤 AgentOS API Key');
  }
  function show(title,body){
    stop();
    ctx.modal(title,`<div class="ai-content" data-ai-window>${body}</div>`);
    return scope;
  }
  function endpoint(region,workspace) {
    if(!Object.hasOwn(targets,region))throw problem('请选择百炼服务地域。');
    if(workspace&&(/^sk-/i.test(workspace)||!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(workspace)))throw problem('请只填写业务空间 ID，不能包含域名或路径。');
    const r=targets[region];
    return 'https://'+(workspace?workspace+'.'+r.zone+'.maas.aliyuncs.com':r.host)+'/compatible-mode/v1/chat/completions';
  }
  async function send(c,messages,probe){
    const controller=new AbortController();
    pending=controller;
    const timer=setTimeout(()=>controller.abort(),probe?22000:42000);
    try{
      const response=await fetch(c.address,{
        method:'POST',mode:'cors',cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
        headers:{Authorization:'Bearer '+c.key,'Content-Type':'application/json'},
        body:JSON.stringify({model:c.model,messages,temperature:0.1,stream:false,enable_thinking:false,
          max_tokens:probe?40:680,response_format:{type:'json_object'}}),
        signal:controller.signal
      });
      if(!response.ok)throw problem(errText[response.status]||'百炼暂时不可用，请稍后重试。');
      const result=await response.json(), choice=result?.choices?.[0], content=choice?.message?.content;
      if(choice?.finish_reason==='length'||typeof content!=='string'||!content.trim()||content.length>16000||content.includes(c.key))
        throw problem('未收到完整、安全的回答。可精简输入或稍后再试。');
      return content;
    }catch(e){
      if(e.plain)throw e;
      throw problem(controller.signal.aborted?'请求已取消或超时，未自动重试。':'无法访问百炼。请检查网络、地域和浏览器跨域限制，或用本机服务端配置。');
    }finally{
      clearTimeout(timer);
      if(pending===controller)pending=null;
    }
  }
  function settings(then){
    const esc=ctx.esc;
    if(conn){
      show('管理 AI 连接',`<div class="ai-status"><b>${esc(conn.model)}</b> · ${esc(conn.label)}</div>
        <p>${conn.local?'使用本机服务单独配置的模型。':'已收到百炼测试回复。密钥只留在当前标签页内存，刷新、离开或闲置 30 分钟即清除。'}</p>
        <p>选择 AI 分析时会先展示拟发送的文本。未确认的内容不会自动发送，已采用的工作记录保存在当前浏览器。</p>
        <button class="btn wide" id="disconnect">${conn.local?'停用本次模型连接':'断开并清除 API Key'}</button>`);
      id('disconnect').onclick=()=>{reset();ctx.panel.close();ctx.toast('已断开，新任务使用本地规则。');};
      return;
    }
    const token=show('连接通义千问',`<div class="ai-status">${glyph}<div><b>阿里云百炼</b> · 使用你自己的额度<br><small>不填密钥也能使用本地拜访、试算和陪练。</small></div></div>
      <div class="two">
      <label>密钥所在地域<select id="aiRegion"><option value="beijing">中国内地 · 北京</option><option value="singapore">国际 · 新加坡</option></select></label>
      <label>模型<select id="aiModel"><option value="qwen-plus">qwen-plus</option><option value="qwen-flash">qwen-flash</option></select></label></div>
      <label for="aiKey" class="pair">百炼 API Key <a href="https://help.aliyun.com/zh/model-studio/get-api-key" rel="noreferrer noopener" target="_blank">如何获取</a></label>
      <input id="aiKey" type="password" maxlength="256" aria-label="百炼 API Key" autocomplete="off" spellcheck="false" autocorrect="off" autocapitalize="off" placeholder="粘贴你自己的临时或专用密钥">
      <details><summary>业务空间 ID（可选）</summary>
      <label>只填 ID，无需粘贴接口地址<input id="aiWorkspace" type="text" autocomplete="off" maxlength="63" placeholder="留空使用通用域名"></label></details>
      <p class="ai-host">浏览器直连 <span id="aiHost"></span></p>
      <p class="muted">密钥仅保留在当前标签页内存，刷新、断开或闲置 30 分钟后清除。建议使用限额专用密钥，共用设备请用无痕窗口。</p>
      <p class="ai-terms">测试只发送一条固定验证消息，不含客户资料。测试及后续调用可能产生费用，由密钥所属账号承担。</p>
      <button type="button" class="btn primary wide" id="connectKey">测试并连接</button>
      <button type="button" class="flat wide mt" id="skipKey">继续使用本地规则</button>
      ${ctx.cfg.online?`<div class="ai-private"><p>本机服务已配置 ${esc(ctx.cfg.model)}，目标为 ${esc(ctx.cfg.target)}。仅在你控制的电脑上使用。</p><button id="switch" class="btn">使用已配置的本机模型</button></div>`:''}`);
    const host=()=>{
      try{
        const ws=id('aiWorkspace').value.trim(), typed=id('aiKey').value.trim();
        if(ws&&(/^sk-/i.test(ws)||(typed&&ws===typed))){
          id('aiWorkspace').value='';id('aiHost').textContent='请勿将密钥填入业务空间 ID。';return;
        }
        id('aiHost').textContent=new URL(endpoint(id('aiRegion').value,ws)).host;
      }
      catch{id('aiHost').textContent='请核对业务空间 ID';}
    };
    host();
    id('aiRegion').onchange=host;id('aiWorkspace').oninput=host;id('aiKey').oninput=host;
    id('skipKey').onclick=()=>{stop();ctx.panel.close();};
    const connected=c=>{
      conn=c;renew();paint();
      if(then)then();
      else {
        show('模型已连接',`<div class="ai-status">${glyph}<b>${esc(c.model)}</b> · ${esc(c.label)}</div>
          <p>${c.local?'将在下次确认发送时验证服务。':'已收到正确的测试回复。没有发送客户记录。'}</p>
          <p>进入单店或连锁客户，点「AI 分析」预览本次输入。核对结果与原话后再采用。</p>
          <button class="btn primary wide" id="doneConnect">知道了</button>`);
        id('doneConnect').onclick=()=>ctx.panel.close();
      }
    };
    if(id('switch'))id('switch').onclick=()=>connected({model:ctx.cfg.model,address:ctx.cfg.target,label:'本机配置',local:true});
    id('connectKey').onclick=async e=>{
      const btn=e.currentTarget, field=id('aiKey'), message=el('.error');
      message.textContent='';
      if(location.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(location.hostname)){
        message.textContent='请在 HTTPS 站点或本机地址连接。';return;
      }
      if(!/^[A-Za-z0-9._~-]{10,256}$/.test(field.value.trim())){
        message.textContent='请填写完整的百炼 API Key，检查是否包含空格或说明文字。';field.focus();return;
      }
      if(id('aiWorkspace').value.trim()===field.value.trim()){
        id('aiWorkspace').value='';host();message.textContent='请勿将密钥填入业务空间 ID。';return;
      }
      const region=id('aiRegion').value;
      let c;
      try{c={model:id('aiModel').value,key:field.value.trim(),address:endpoint(region,id('aiWorkspace').value.trim()),label:targets[region].label};}
      catch(err){message.textContent=safe(err);return;}
      field.value='';
      btn.textContent='正在验证百炼接口…';
      const controls=ctx.panel.querySelectorAll('input,select,#switch,#connectKey');
      controls.forEach(x=>x.disabled=true);
      try{
        const raw=await send(c,[{role:'user',content:'仅返回此 JSON 对象 {"ok":true}'}],true);
        if(token!==scope||!ctx.panel.open)return;
        let ok=false;try{ok=JSON.parse(raw).ok===true;}catch{}
        if(!ok)throw problem('测试回复格式不符，请确认模型支持 JSON 输出。');
        connected(c);
      }catch(err){
        if(token===scope&&ctx.panel.open){
          message.textContent=safe(err)+' 输入已清除。';
          message.scrollIntoView({block:'nearest'});
          controls.forEach(x=>x.disabled=false);btn.textContent='重新测试并连接';
        }
      }
    };
    id('aiKey').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();id('connectKey').click();}};
  }
  function errorPage(error,provider=false){
    let message=safe(error);
    if(!provider&&typeof error?.message==='string'&&/^(模型未|请先|没有在|原文位置|产品能力|本机模型|请将本次|请核对|当前材料)/.test(error.message)){
      message=error.message;
    }
    show('这次没有采用 AI 结果',`<p role="alert">${ctx.esc(message)}</p>
      <p class="muted">本地材料仍可使用。系统没有自动重发客户内容。</p>
      <div class="pair"><button type="button" class="btn" id="aiChange">管理连接</button>
      <button type="button" class="btn primary" id="aiReturn">返回当前客户</button></div>`);
    id('aiChange').onclick=()=>settings();
    id('aiReturn').onclick=()=>ctx.panel.close();
  }
  function noteHTML(note) {
    const esc=ctx.esc;
    const details=[];
    if(note.priority_quote)details.push('优先核对　'+note.priority_quote);
    if(note.total_quote)details.push('总数　'+note.total_quote);
    if(note.pilot_quote)details.push('首批　'+note.pilot_quote);
    const ask=note.question_source?'模型选题 · 本地问法':note.task==='coach'?'店主可追问':'可进一步核对';
    return `<div class="ai-reading"><b>${esc(note.label)}</b>
      <blockquote>${esc(note.quote)}</blockquote>
      ${details.map(x=>`<p class="muted">${esc(x)}</p>`).join('')}
      ${note.insight?`<p>${esc(note.insight)}</p>`:''}
      ${note.question?`<p class="ai-say"><small>${ask}</small>${esc(note.question)}</p>`:''}
      <p><small>${note.task==='coach'?'按本轮回答核查':note.task==='ask'?'依据产品资料作答':'建议的下一步'}</small>${esc(note.action)}</p>
      ${note.sales_corrected?'<p class="ai-caption">销售已在本地修订判断，未再次调用模型。</p>':''}
      ${note.corrected?'<p class="ai-terms">模型判断与现场条件冲突，已按原话修正。请核实后再选用。</p>':''}
    </div>`;
  }
  function approved(c,task,note,meta,changed,apply,fix){
    const esc=ctx.esc, plan=task==='visit'||task==='chain';
    const state=c.materials.single_store_cards[0]?.trial_proposal;
    const changeText=changed?(state?'当前建议　'+state.headline:'当前试点范围或数据条件将更新。'):'';
    const correction=!fix?'':`<details id="aiCorrection"><summary>判断不合适？在本地修正</summary>
      <label>核对本次判断<select id="salesIntent">${Object.entries(fix.categories).map(([v,t])=>`<option value="${esc(v)}" ${v===note.intent?'selected':''}>${esc(t)}</option>`).join('')}</select></label>
      <details><summary>查看本次原文</summary><p>${esc(fix.text)}</p></details>
      <label>连续摘录依据（2 至 90 字）<textarea id="salesQuote" maxlength="90" rows="3">${esc(note.quote)}</textarea></label>
      <p class="muted">按新判断重算，原有明确的限制仍然有效。不会再次调用模型。</p>
      <button type="button" id="aiRecheck" class="btn">本地重算并预览</button></details>`;
    const token=show('核对 AI 建议' ,`<p class="ai-caption">${esc(meta.model)} · ${esc(meta.origin)} · ${esc(titles[task])}</p>
      ${noteHTML(note)}${correction}
      ${changeText?`<p class="ai-terms">${esc(changeText)}<br>采用后，原材料和练习可从历史查看，现有安排需要重新核实。</p>`:''}
      <p class="muted">引文已逐字核对。请判断意思和场景是否相符，推测和追问只供内部参考。${task==='coach'?'最终评分仍按本地标准计算。':''}</p>
      <div class="ai-actions"><button type="button" id="aiDiscard" class="btn">暂不采用</button>
        <button type="button" class="btn primary" id="aiAdopt">${plan?'核对并采用建议':task==='coach'?'采用本轮点评':'记入工作记录'}</button></div>`);
    id('aiDiscard').onclick=()=>ctx.panel.close();
    if(id('aiRecheck')){
      const correction=id('aiCorrection');
      correction.ontoggle=()=>{if(id('aiAdopt'))id('aiAdopt').disabled=correction.open;};
      id('aiRecheck').onclick=async e=>{
        const btn=e.currentTarget;
        if(btn.disabled)return;
        const quote=id('salesQuote').value.trim(),intent=id('salesIntent').value;
        if(quote.length<2||!fix.text.includes(quote)||quote.includes('〔已隐藏〕')){
          el('.error').textContent='请直接从本次原文摘录未被遮盖的连续内容。';return;
        }
        btn.disabled=true;
        const revised={intent,quote};
        if(task==='chain')Object.assign(revised,{total_quote:note.total_quote||'',pilot_quote:note.pilot_quote||''});
        try{await fix.run(revised,()=>scope===token&&ctx.panel.open);}
        catch{if(token===scope){btn.disabled=false;el('.error').textContent='请核对原话和判断后再试。';}}
      };
    }
    id('aiAdopt').onclick=async e=>{
      const button=e.currentTarget;
      if(button.disabled)return;
      button.disabled=true;
      try{
        await apply(()=>token===scope&&ctx.panel.open&&button.isConnected);
      }catch{
        if(token===scope&&ctx.panel.open){
          button.disabled=false;el('.error').textContent='未能更新工作记录，请返回当前客户重试。';
        }
      }
    };
  }
  async function request(c,task,evidence='',after){
    if(!c||!c.materials||ctx.current()!==c)return;
    if(!conn){
      if(window.xfFinals){window.xfFinals.openAgentOSModal(()=>request(c,task,evidence,after));return;}
      settings(()=>request(c,task,evidence,after));return;
    }
    const c0=conn, esc=ctx.esc;
    const original=c.materials, input=c.payload, base={payload:input,task,evidence,
      signals:original.generation_meta?.signals||{}};
    const valid=token=>token===scope&&ctx.panel.open&&ctx.current()===c&&
      original===c.materials&&c.payload===input&&c0===conn;
    let token=show('准备发送预览','<p role="status">正在本地整理和遮盖常见敏感字段…</p>');
    let messages, data, categories;
    try{
      ({messages,categories}=await ctx.api('/api/advice',{...base,prepare:true},false));
      data=JSON.parse(messages[1].content);
    }catch(e){if(valid(token))errorPage(e);return;}
    if(!valid(token))return;
    const isAos=c0.provider==='agentos';
    const aosSlot=task==='coach'?'coach':'visit';
    const aosAgent=ctx.cfg?.agentos?.agents?.[aosSlot];
    const host=isAos?(aosAgent?.endpoint||'https://180.184.249.160'):c0.local?c0.address+'/chat/completions':new URL(c0.address).host;
    const displayModel=isAos?`${aosAgent?.name||'商汤 AgentOS'} (${aosAgent?.version||'v1'})`:c0.model;
    const identity={model:displayModel,origin:isAos?'商汤小浣熊 AgentOS · SSE':'本机服务配置'};
    if(!isAos&&!c0.local)identity.origin='阿里云百炼 · '+c0.label;
    const fieldLabel=task==='review'?'回访情况':task==='coach'?'学员本次回答':task==='ask'?'店主的问题':'客户原话';
    if(!c0.local && !isAos && JSON.stringify(messages).includes(c0.key)){
      errorPage(problem('文本含本次凭据，请先删除再试。'));return;
    }
    token=show('确认发送内容',`<div class="ai-status">${glyph}<div><b>${esc(titles[task])} · ${esc(displayModel)}</b>
        <small>${esc(isAos?'商汤小浣熊 AgentOS · SSE 流式':c0.label)}　${esc(host)}</small></div></div>
      <div class="ai-preview">
        <h4>${fieldLabel}</h4><p>${esc(data.evidence)}</p>
        ${data.background?`<h4>拜访背景</h4><p>${esc(data.background)}</p>`:''}
        <details><summary>查看一并发送的分析指令</summary><p>${esc(messages[0].content)}</p><p>${esc(data['任务'])}</p></details>
      </div>
      <p class="ai-terms">已尝试遮盖手机号和邮箱等信息，仍需检查人名、地址和商业信息。只发送已获授权的脱敏内容。${isAos?'将由本地后端实时调用商汤 AgentOS 并经过本地三态护栏逐字核验。':c0.local?'将发给所示服务，若使用云端服务可能计费。':'可能消耗你的百炼额度并产生费用。'}</p>
      <div class="ai-actions"><button id="aiCancel" class="btn">返回修改</button>
      <button id="aiSend" class="btn primary">确认并发送一次</button></div>`);
    id('aiCancel').onclick=()=>ctx.panel.close();
    id('aiSend').onclick=async e=>{
      if(!valid(token)||e.currentTarget.disabled)return;
      renew();
      token=show('正在分析',`<p class="ai-wait" role="status">${glyph} ${esc(displayModel)} 正在核对客户原话…</p><p class="muted">关闭可放弃本次结果。</p>`);
      let remote=!c0.local&&!isAos;
      try{
        const body={...base};
        if(task==='visit'||task==='chain')body.previous=original;
        if(isAos){
          body.provider='agentos';
        }else if(remote){
          body.completion=await send(c0,messages,false);
          if(!valid(token))return;
          remote=false;
        }else Object.assign(body,{invoke:true,target:c0.address,model:c0.model});
        const result=await ctx.api('/api/advice',body,!!c0.local&&!isAos);
        if(!valid(token))return;
        if(result.agentos_trace&&window.xfFinals)window.xfFinals.recordTrace(result.agentos_trace);
        const review=result=>{
        const changed=!!result.materials&&ctx.changed(original,result.materials);
        approved(c,task,result.note,identity,changed,async live=>{
          if(ctx.current()!==c||original!==c.materials||input!==c.payload||!live())return;
          await ctx.adopt(c,result,identity,after,live);
        },{categories,text:data.evidence,run:async(correction,active)=>{
          const corrected=await ctx.api('/api/advice',{...base,previous:original,manualCorrection:true,completion:JSON.stringify(correction)},false);
          if(active()&&ctx.current()===c&&original===c.materials&&input===c.payload)review(corrected);
        }});
        };
        review(result);
      }catch(err){if(valid(token))errorPage(err,remote);}
    };
  }
  function reviewText(c){
    const r=c.book?.reviews?.[0];
    if(!r)return '';
    return [['执行',r.execution],['店主反馈',r.feedback],['观察期',r.period],['可追踪人数',r.base],
      ['再次消费人数',r.repeat],['已核销张数',r.used],['店员负担',r.load],['成本',r.cost],['后续决定',r.decision]]
      .filter(([,v])=>v!==''&&v!=null).map(([k,v])=>k+'　'+v).join('\n');
  }
  function mount(c,tab){
    const dock=id('aiDock');
    if(!dock||!c.materials)return;
    const notes=c.aiNotes||[], esc=ctx.esc, latest=notes[0];
    const role=tab==='chain'?'chain':'visit';
    const label=role==='chain'?'识别试点范围和数据风险':'识别客户真正的顾虑，给出下一步建议';
    dock.innerHTML=`<div class="ai-row">
      <div class="ai-tools"><div class="ai-how">${glyph}<span>${latest?'已核对 · '+esc(latest.model)+'　'+esc(latest.note.label):label}</span></div>
      <div class="inline">
        ${tab==='store'&&reviewText(c)?'<button type="button" data-ai-trigger class="flat" id="aiReview">AI 复盘回访</button>':''}
        <button type="button" class="btn ai-btn" data-ai-trigger id="aiAnalyze">${notes.some(n=>n.note.task===role)?'重新分析原话':'AI 分析'}</button>
      </div></div>
      ${notes.map(n=>`<details class="ai-saved">
        <summary>${esc(titles[n.note.task])} · ${esc(n.at)} · 查看原话和建议</summary>
        <small>${esc(n.model)} · ${esc(n.origin)} · 内部参考</small>${noteHTML(n.note)}
        </details>`).join('')}
    </div>`;
    id('aiAnalyze').onclick=()=>request(c,role);
    if(id('aiReview'))id('aiReview').onclick=()=>request(c,'review',reviewText(c));
    paint();
  }
  function syncAgentOS(aos){
    if(aos&&aos.online){
      conn={provider:'agentos',model:'商汤 AgentOS 双智能体',address:aos.base_url,label:'Raccoon X · SSE',local:true};
    }else if(conn?.provider==='agentos'){
      conn=null;
    }
    paint();
  }
  function init(context) {
    ctx=context;
    id('mode').onclick=()=>window.xfFinals?window.xfFinals.openAgentOSModal():settings();
    ctx.panel.addEventListener('close',()=>{
      if(!ctx.panel.open&&el('[data-ai-window]')){
        stop();ctx.panel.replaceChildren();
      }
    });
    window.addEventListener('pagehide',()=>{
      reset();
      if(el('[data-ai-window]')){ctx.panel.close();ctx.panel.replaceChildren();}
    });
    syncAgentOS(ctx.cfg?.agentos);
  }
  function mountHome(){
    const stats=document.querySelector('#main .statboard');
    if(stats&&!id('aiHome'))stats.insertAdjacentHTML('beforebegin','<section id="aiHome" aria-label="AI 连接"></section>');
    paint();
  }
  function markdown(c){
    if(!c.aiNotes?.length)return '';
    return ['## 已核对的 AI 工作记录（内部参考）',...c.aiNotes.map(n=>{
      const x=n.note;
      return ['### '+titles[x.task]+' · '+n.at,n.model+' · '+n.origin+(x.sales_corrected?' · 销售已本地修订':''),x.label,'原文　'+x.quote,x.priority_quote?'优先核对　'+x.priority_quote:'',x.insight,
        x.question?'备选追问　'+x.question:'','按业务规则核实　'+x.action].filter(Boolean).join('\n\n');
    })].join('\n\n');
  }
  window.xfAdvisor={init,mountHome,mount,request,markdown,syncAgentOS,openQwenSettings:()=>settings()};
})();
