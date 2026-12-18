/* Only this closure sees the visitor's credential. Never include it in client objects,
   workers, logs or a URL. Requests go directly to a fixed Model Studio origin. */
(() => {
  'use strict';
  const targets = {
    beijing: {label:'北京', host:'dashscope.aliyuncs.com', zone:'cn-beijing'},
    singapore: {label:'新加坡', host:'dashscope-intl.aliyuncs.com', zone:'ap-southeast-1'}
  };
  const titles={visit:'分析拜访',chain:'分析试点',coach:'店主追问与点评',ask:'分析店主的问题',review:'复盘最近一次回访'};
  const glyph='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="m10 4 2.1 6L18 12l-5.9 2.1L10 20l-2.1-5.9L2 12l5.9-2zM19 2l.9 2.2L22 5l-2.1.9L19 8l-.9-2.1L16 5l2.1-.8z"/></svg>';
  const errText = {
    400:'请求未通过，请检查地区和模型权限。',
    401:'密钥无效或已过期。请检查密钥所属地区。',
    402:'账户可用额度不足，请检查余额。',
    403:'当前密钥没有调用权限。请核对业务空间、模型授权和账户状态。',
    404:'没有找到模型或业务空间。请核对地区与空间 ID。',
    429:'请求过于频繁或额度不足，请稍后再试。'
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
      ctx.toast('连接已过期，需分析时请重新连接。');
    },1800000);
  }
  function paint(){
    const mode=id('mode');
    mode.textContent='分析设置';
    mode.title=conn?'已连接，管理连接':'连接分析服务';
    mode.setAttribute('aria-label',conn?'分析设置，已连接':'分析设置');
    mode.classList.toggle('connected',!!conn);
    document.querySelectorAll('[data-ai-trigger]').forEach(b=>b.title=conn?'核对发送内容':'连接分析服务');
  }
  function show(title,body){
    stop();
    ctx.modal(title,`<div class="ai-content" data-ai-window>${body}</div>`);
    return scope;
  }
  function endpoint(region,workspace) {
    if(!Object.hasOwn(targets,region))throw problem('请选择服务地区。');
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
      if(!response.ok)throw problem(errText[response.status]||'服务暂时不可用，请稍后重试。');
      const result=await response.json(), choice=result?.choices?.[0], content=choice?.message?.content;
      if(choice?.finish_reason==='length'||typeof content!=='string'||!content.trim()||content.length>16000||content.includes(c.key))
        throw problem('未收到完整、安全的回答。可精简输入或稍后再试。');
      return content;
    }catch(e){
      if(e.plain)throw e;
      throw problem(controller.signal.aborted?'请求已取消或超时，未自动重试。':'连接失败，请检查网络和地区设置。');
    }finally{
      clearTimeout(timer);
      if(pending===controller)pending=null;
    }
  }
  function settings(then){
    const esc=ctx.esc;
    if(conn){
      show('分析设置',`<div class="ai-status"><b>${conn.local?'本机服务':'通义千问'}</b> · 已连接</div>
        <p>${conn.local?'接收地址　'+esc(conn.address):esc(conn.label)+' · '+(conn.model==='qwen-flash'?'快速版':'标准版')}</p>
        ${conn.local?'':'<p class="muted">刷新、断开或闲置 30 分钟后清除密钥。</p>'}
        <button class="btn wide" id="disconnect">${conn.local?'断开连接':'断开并清除密钥'}</button>`);
      id('disconnect').onclick=()=>{reset();ctx.panel.close();ctx.toast('连接已断开');};
      return;
    }
    const token=show('分析设置',`<div class="ai-status"><b>通义千问</b></div>
      <label for="aiKey" class="pair">API Key <a href="https://help.aliyun.com/zh/model-studio/get-api-key" rel="noreferrer noopener" target="_blank">如何获取</a></label>
      <input id="aiKey" type="password" maxlength="256" aria-label="API Key" autocomplete="off" spellcheck="false" autocorrect="off" autocapitalize="off" placeholder="输入个人密钥">
      <div class="two">
        <label>所属地区<select id="aiRegion"><option value="beijing">北京</option><option value="singapore">新加坡</option></select></label>
        <label>模型<select id="aiModel"><option value="qwen-plus">标准版（Plus）</option><option value="qwen-flash">快速版（Flash）</option></select></label>
      </div>
      <details><summary>高级设置</summary>
        <label>业务空间 ID（可选）<input id="aiWorkspace" type="text" autocomplete="off" maxlength="63" placeholder="使用默认空间时留空"></label>
        <p class="ai-host">接收地址　<span id="aiHost"></span></p>
      </details>
      <p class="muted">测试不含客户资料。测试和分析可能产生费用。<br>刷新、断开或闲置 30 分钟后清除密钥。</p>
      <button type="button" class="btn primary wide" id="connectKey">测试并连接</button>
      <button type="button" class="flat wide mt" id="skipKey">暂不连接</button>
      ${ctx.cfg.online?`<div class="ai-private"><p>接收地址　${esc(ctx.cfg.target)}</p><button id="switch" class="btn">使用本机配置</button></div>`:''}`);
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
        show(c.local?'已选择本机服务':'连接成功',`<p>${c.local?'首次发送时验证连接。':'打开客户，选择「分析原话」即可查看发送内容。'}</p>
          <button class="btn primary wide" id="doneConnect">完成</button>`);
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
        if(!ok)throw problem('未收到有效回复，请检查设置后重试。');
        connected(c);
      }catch(err){
        if(token===scope&&ctx.panel.open){
          message.textContent=safe(err)+' 已清空密钥栏。';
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
    show('本次分析未采用',`<p role="alert">${ctx.esc(message)}</p>
      <p class="muted">原有记录未更改。</p>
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
    const ask=note.task==='coach'?'店主追问':'建议追问';
    return `<div class="ai-reading"><b>${esc(note.label)}</b>
      <blockquote>${esc(note.quote)}</blockquote>
      ${details.map(x=>`<p class="muted">${esc(x)}</p>`).join('')}
      ${note.insight?`<details><summary>查看初步判断</summary><p>${esc(note.insight)}</p></details>`:''}
      ${note.question?`<p class="ai-say"><small>${ask}</small>${esc(note.question)}</p>`:''}
      <p><small>${note.task==='coach'?'按本轮回答核查':note.task==='ask'?'依据产品资料作答':'建议的下一步'}</small>${esc(note.action)}</p>
      ${note.sales_corrected?'<p class="ai-caption">销售已修正</p>':''}
      ${note.corrected?'<p class="ai-terms">已按现场限制调整，请复核。</p>':''}
    </div>`;
  }
  function approved(c,task,note,meta,changed,apply,fix){
    const esc=ctx.esc, plan=task==='visit'||task==='chain';
    const state=c.materials.single_store_cards[0]?.trial_proposal;
    const changeText=changed?(state?'当前建议　'+state.headline:'当前试点范围或数据条件将更新。'):'';
    const correction=!fix?'':`<details id="aiCorrection"><summary>修正判断</summary>
      <label>核对本次判断<select id="salesIntent">${Object.entries(fix.categories).map(([v,t])=>`<option value="${esc(v)}" ${v===note.intent?'selected':''}>${esc(t)}</option>`).join('')}</select></label>
      <details><summary>查看完整原话</summary><p>${esc(fix.text)}</p></details>
      <label>摘录连续原文（2 至 90 字）<textarea id="salesQuote" maxlength="90" rows="3">${esc(note.quote)}</textarea></label>
      <p class="muted">已确认的现场限制仍然有效。</p>
      <button type="button" id="aiRecheck" class="btn">重新预览</button></details>`;
    const token=show('核对建议',`
      ${noteHTML(note)}${correction}
      ${changeText?`<p class="ai-terms">${esc(changeText)}<br>采用后请复核原安排。旧版可在历史中查看。</p>`:''}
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
    if(!conn){settings(()=>request(c,task,evidence,after));return;}
    const c0=conn, esc=ctx.esc;
    const original=c.materials, input=c.payload, base={payload:input,task,evidence,
      signals:original.generation_meta?.signals||{}};
    const valid=token=>token===scope&&ctx.panel.open&&ctx.current()===c&&
      original===c.materials&&c.payload===input&&c0===conn;
    let token=show('准备发送预览','<p role="status">正在整理本次内容…</p>');
    let messages, data, categories;
    try{
      ({messages,categories}=await ctx.api('/api/advice',{...base,prepare:true},false));
      data=JSON.parse(messages[1].content);
    }catch(e){if(valid(token))errorPage(e);return;}
    if(!valid(token))return;
    const host=c0.local?c0.address+'/chat/completions':new URL(c0.address).host;
    const identity={model:c0.model,origin:c0.local?'本机服务配置':'阿里云百炼 · '+c0.label};
    const fieldLabel=task==='review'?'回访情况':task==='coach'?'学员本次回答':task==='ask'?'店主的问题':'客户原话';
    if(!c0.local && JSON.stringify(messages).includes(c0.key)){
      errorPage(problem('文本含本次凭据，请先删除再试。'));return;
    }
    token=show('确认发送',`<div class="ai-preview">
        <h4>${fieldLabel}</h4><p>${esc(data.evidence)}</p>
        ${data.background?`<h4>拜访背景</h4><p>${esc(data.background)}</p>`:''}
      </div>
      <p>接收方　${c0.local?esc(host):'通义千问（'+esc(c0.label)+'）'}</p>
      ${c0.local?'':`<details><summary>查看接收地址</summary><p class="ai-host">${esc(host)}</p></details>`}
      <p class="muted">请先移除个人及商业敏感信息。本次发送可能计费。</p>
      <div class="ai-actions"><button id="aiCancel" class="btn">返回修改</button>
      <button id="aiSend" class="btn primary">确认发送</button></div>`);
    id('aiCancel').onclick=()=>ctx.panel.close();
    id('aiSend').onclick=async e=>{
      if(!valid(token)||e.currentTarget.disabled)return;
      renew();
      token=show('正在分析',`<p class="ai-wait" role="status">${glyph} 正在核对原话…</p><p class="muted">关闭后放弃结果，已发送的请求仍可能计费。</p>`);
      let remote=!c0.local;
      try{
        const body={...base};
        if(task==='visit'||task==='chain')body.previous=original;
        if(remote){
          body.completion=await send(c0,messages,false);
          if(!valid(token))return;
          remote=false;
        }else Object.assign(body,{invoke:true,target:c0.address,model:c0.model});
        const result=await ctx.api('/api/advice',body,!!c0.local);
        if(!valid(token))return;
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
    const label=role==='chain'?'试点建议':'拜访建议';
    dock.innerHTML=`<div class="ai-row">
      <div class="ai-tools"><div class="ai-how">${glyph}<span>${latest?'已核对　'+esc(latest.note.label):label}</span></div>
      <div class="inline">
        ${tab==='store'&&reviewText(c)?'<button type="button" data-ai-trigger class="flat" id="aiReview">复盘回访</button>':''}
        <button type="button" class="btn ai-btn" data-ai-trigger id="aiAnalyze">${notes.some(n=>n.note.task===role)?'重新分析':'分析原话'}</button>
      </div></div>
      ${notes.map(n=>`<details class="ai-saved">
        <summary>${esc(titles[n.note.task])} · ${esc(n.at)} · 查看详情</summary>
        ${noteHTML(n.note)}
        </details>`).join('')}
    </div>`;
    id('aiAnalyze').onclick=()=>request(c,role);
    if(id('aiReview'))id('aiReview').onclick=()=>request(c,'review',reviewText(c));
    paint();
  }
  function init(context) {
    ctx=context;
    id('mode').onclick=()=>settings();
    ctx.panel.addEventListener('close',()=>{
      if(!ctx.panel.open&&el('[data-ai-window]')){
        stop();ctx.panel.replaceChildren();
      }
    });
    window.addEventListener('pagehide',()=>{
      reset();
      if(el('[data-ai-window]')){ctx.panel.close();ctx.panel.replaceChildren();}
    });
    paint();
  }
  function mountHome(){paint();}
  function markdown(c){
    if(!c.aiNotes?.length)return '';
    return ['## 已核对的建议',...c.aiNotes.map(n=>{
      const x=n.note;
      return ['### '+titles[x.task]+' · '+n.at,x.label,'原话　'+x.quote,x.priority_quote?'优先核对　'+x.priority_quote:'',
        x.question?'备选追问　'+x.question:'','下一步　'+x.action].filter(Boolean).join('\n\n');
    })].join('\n\n');
  }
  window.xfAdvisor={init,mountHome,mount,request,markdown};
})();
