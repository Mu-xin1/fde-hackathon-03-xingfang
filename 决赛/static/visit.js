'use strict';
(() => {
const stamp=()=>new Date().toLocaleString('zh-CN',{hour12:false});
const $=(root,s)=>root.querySelector(s);
const ticket=(esc,name,expiry,mark)=>`<div class="ticket"><div><small>会员专享 · 模拟券</small><strong>${esc(name)}</strong><span>${esc(expiry)}</span></div><b>${esc(mark)}</b></div>`;
const icon=`<svg viewBox="0 0 48 48" fill="none" width="48" height="48" stroke="currentColor" stroke-width="3" aria-hidden="true">
<path d="M17 5H7v10M31 5h10v10M17 43H7V33M31 43h10V33M4 24h40"/><path d="M15 13h5v5h-5zm13 0h5v5h-5zM15 30h5v5h-5zM28 30v5h5v-5" stroke-width="2"/></svg>`;
window.couponDemo=(ctx,c,practice=false,resume=null)=>new Promise(resolve=>{
  const {panel,modal,esc}=ctx, f=c.materials.single_store_cards[0].extracted_facts;
  if(!f.coupon_confirmed) {ctx.toast('请先核实发券资料。');resolve(false);return;}
  let stage=resume?2:0,done=false;
  const data=resume?{...resume}:{name:'回店礼遇券',days:7,number:'XF-'+String(Date.now()).slice(-7),member:'小林',issued:'',redeemed:''};
  panel.addEventListener('close',()=>resolve(done),{once:true});
  function draw() {
    const available=!!f.manual_confirmed;
    const line=`<ol class="progress">${['登记会员','创建并发券',available?'回店核销':'完成发券'].map((n,i)=>`<li class="${stage>=i?'on':''}">${i+1}　${n}</li>`).join('')}</ol>`;
    let body;
    if(!stage) body=`<div class="scan">${icon}<h3>顾客扫码进入登记页</h3><p>由顾客在手机上完成。店员无需代填。</p></div>
      <label>模拟顾客姓名<input id="member" required maxlength="20" value="小林"></label>
      <button class="btn primary wide">模拟扫码并登记</button>`;
    else if(stage===1) body=`<p class="success">${esc(data.member)} 已登记为测试会员</p>
      <p class="muted">店员做 3 件事，建券、设有效期、选会员发放。</p><label>券名称<input id="ticketName" value="回店礼遇券" required maxlength="32"></label>
      <div class="two"><label>有效天数<input id="days" type="number" min="1" max="365" required value="7"></label>
      <label>发放对象<select id="recipient"><option>${esc(data.member)}</option><option>测试会员 02</option></select></label></div>
      <button class="btn primary wide">创建并发给选中会员</button>`;
    else if(stage===2) body=`${ticket(esc,data.name,`${data.member} · ${data.days} 天内有效`,'待使用')}
      <p>模拟顾客回店，向店员出示券号 <b>${esc(data.number)}</b>。</p>
      <p class="muted">回店时多做 1 项工作，核对券后在网页手动核销。</p><label>演示时段<select id="slot"><option>平峰</option><option ${f.peak_manual_feasible?'':'disabled'}>高峰</option></select></label>
      <p class="${f.peak_manual_feasible?'muted':'notice'}">${f.peak_manual_feasible?'现场试用前需向店主确认分工。':'高峰不安排手动核销。这里只模拟平峰流程，实际时段先与店主确认。'} 网页核销不改变收银金额。</p>
      <button class="btn primary wide">网页手动核销</button>`;
    else body=`${ticket(esc,data.name,`${data.member} · ${data.number}`,data.redeemed?'已核销':'已发放')}
      <p>${data.redeemed?'本券已使用，不能重复核销。结账自动抵扣仍需核实品牌、版本及接口权限。':'手动核销能力待核实，本次只演示发券。'}</p>
      <button class="btn primary wide">完成演示</button>`;
    modal('发券与回店演示',`${line}<form>${body}</form><p class="muted">模拟操作，不会创建真实会员、发出优惠券或连接收银机。</p>`);
    $(panel,'form').onsubmit=e=>{
      e.preventDefault();
      if(stage===0) {
        data.member=$(panel,'#member').value.trim();
        if(!data.member){$(panel,'.error').textContent='请填入测试姓名。';return;}
        stage++;
      } else if(stage===1) {
        data.name=$(panel,'#ticketName').value.trim();
        if(!data.name){$(panel,'.error').textContent='请填写券名称。';return;}
        data.days=Number($(panel,'#days').value);data.member=$(panel,'#recipient').value;data.issued=stamp();
        stage=available?2:3;
      } else if(stage===2) {
        data.slot=$(panel,'#slot').value;
        if(data.redeemed||!available||(!f.peak_manual_feasible&&data.slot==='高峰'))return;
        data.redeemed=stamp();stage++;
      } else {panel.close();return;}
      if(data.issued&&!practice){c.demo={...data};ctx.save();}
      done=stage===3;draw();
    };
  }
  draw();
});
window.renderVisit=(root,ctx,c)=>{
  const {esc,api,toast,save}=ctx;
  const card=c.materials.single_store_cards[0],f=card.extracted_facts,t=card.trial_proposal;
  const follow=c.follow, checklist=card.verification_checklist;
  follow.checks ||= [];follow.answers ||= {};
  const a=f.assessment, held=!!a.hold;
  const known=f.business_goal!=='确认顾客再次到店的目标';
  const visitGoal=held?t.headline:!known?'了解目标客群与经营诉求':f.pending_questions.length?'补清门店条件，再讨论试用':'确认目标顾客回店时，店员能否配合';
  const facts=[['经营目标',known?f.business_goal:'尚未说清，先向店主了解'],['目标客群',a.audience||'待确认'],['顾客时段',a.customer_time||'待确认'],
    ['门店分工',f.peak_evidence||'还没确认谁来核销'],['可操作时段',a.staff_time||'待确认'],['试用意愿',a.intent],
    ['收银要求',f.keep_existing_pos?'保留现有收银系统':'待确认'],['交流时间',f.duration_label||(f.duration_known?f.time_minutes+' 分钟':'暂按 3 分钟准备')]];
  const proof=Array.from(new Set(Object.values(a.evidence)));
  const prompts=a.prompts;
  const prep=`<details class="prepare"><summary>拜访准备 · 客户需求与现场限制</summary>
    <dl>${facts.map(([l,v])=>`<div><dt>${l}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    ${proof.length?`<div class="evidence">有关原话　${proof.map(s=>esc(s)).join(' / ')}</div>`:''}
    <div class="inline"><button id="fixFacts" class="flat">修正记录并重算</button><button id="verifyFacts" class="btn">${follow.reviewed?'已核对 · 取消确认':'我已核对'}</button></div></details>`;
  const askList=`<div class="priorities"><div class="pair"><h3>${held?'本次处理':'优先确认'}</h3>
      <small>现场记录自动保存</small></div>${prompts.map((q,i)=>`<div class="probe"><label><span>${esc(q)}</span><input data-prompt="${i}" maxlength="240" value="${esc(follow.answers[i])}" placeholder="${held?'记录处理结果':'记下店主的回答'}"></label></div>`).join('')}
      <button class="flat" id="appendNotes">将补充内容带入拜访记录</button></div>`;
  c.guide ||= 0;
  root.innerHTML=`<div class="visit-grid">
    <div class="stack">
      <section class="card guide">
        <div class="pair"><div class="inline"><h2>现场拜访</h2><span id="clock" class="clock"></span></div><button class="flat" id="start"></button></div>
        <div class="visit-goal"><small>本次目标</small><strong>${esc(visitGoal)}</strong></div>
        ${prep}
        <div class="segments">${['开场',held?'操作':'演示','顾虑',held?'后续':'试用'].map((s,i)=>`<button data-step="${i}"><em>0${i+1}</em> ${s}</button>`).join('')}</div>
        <div id="guidance"></div>
      </section>
      <section class="card">
        <div class="pair"><h2>店主现场追问</h2><button class="flat" id="rehearse">去陪练</button></div>
        <div class="inline mt chips">${['结账能自动减钱吗？','店员要做几步？','多少钱，多久能上线？'].map(q=>`<button>${q}</button>`).join('')}</div>
        <form id="ask" class="inline mt"><input aria-label="店主的问题" maxlength="500" required placeholder="输入店主刚刚问的问题…" value="${esc(c.askDraft)}"><button class="btn primary">获取建议</button></form>
        <div class="ai-ask-row"><small>遇到陌生问法？</small><button id="aiAsk" data-ai-trigger type="button" class="flat">用 AI 分析再回答</button></div>
        <div id="answers"></div>
      </section>
    </div>
    <div class="stack">
      <section class="card sample"><div class="pair"><h2>回店券演示</h2><small>模拟操作</small></div>
        ${held?'<p class="notice">当前暂缓试用，仅供内部演练。</p>':''}
        <div id="voucher"></div>
        <button id="simulate" class="btn primary wide" ${f.coupon_confirmed?'':'disabled'}>${f.coupon_confirmed?'模拟发券':'请先确认发券能力'}</button>
      </section>
      <section class="card todo">
        <div class="pair"><h2>跟进安排</h2><span class="badge" id="completed"></span></div>
        <div class="checks">${checklist.map((s,i)=>`<label><input type="checkbox" data-check="${i}" ${follow.checks.includes(s)?'checked':''}><span>${esc(s)}</span></label>`).join('')}</div>
        <form id="schedule"><label>下一步<textarea name="task" rows="2" maxlength="1500" placeholder="待核实事项或试用约定">${esc(follow.task??t.next_action)}</textarea></label>
          <div class="two"><label>负责人<input name="owner" required maxlength="50" placeholder="姓名" value="${esc(follow.owner)}"></label>
            <label>回访日期<input name="date" required type="date" value="${esc(follow.date)}"></label></div>
          <label>现场备注<textarea name="notes" rows="2" maxlength="3000" placeholder="记录店主反馈、分工与试用时段">${esc(follow.notes)}</textarea></label>
          <div class="pair"><small id="saved"></small><button class="btn" type="submit">保存安排</button></div>
        </form>
      </section>
    </div></div>`;
  const find=s=>$(root,s);
  find('#fixFacts').onclick=()=>ctx.edit();
  find('#verifyFacts').onclick=()=>{
    follow.reviewed=follow.reviewed?'':stamp();
    find('#verifyFacts').textContent=follow.reviewed?'已核对 · 取消确认':'我已核对';
    save();toast(follow.reviewed?'已标记为销售核对过的准备材料':'已取消核对');
  };
  function clock() {
    const seconds=Math.max(0,Math.ceil(Math.round(f.time_minutes*60)-(c.visitStart?(Date.now()-c.visitStart)/1000:0)));
    find('#clock').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
    find('#start').textContent=c.visitStart?'结束计时':'开始拜访';
    root.classList.toggle('in-person',!!c.visitStart);
  }
  clock();
  const timer=setInterval(()=>{if(!ctx.valid()||!find('#clock'))clearInterval(timer);else clock();},1000);
  find('#start').onclick=()=>{
    c.visitStart=c.visitStart?null:Date.now();
    if(c.visitStart){
      ctx.journal.record(c,'开始拜访',visitGoal);
      guide(0);find('.prepare').open=false;
      find('.guide').scrollIntoView({block:'start'});
    }
    clock();save();
  };
  function voucher() {
    const d=c.demo;
    find('#voucher').innerHTML=ticket(esc,d?.name||'回店礼遇券',d?d.member+' · '+d.days+' 天内有效':'可自定有效期与领取会员',d?.redeemed?'已核销':d?.issued?'待使用':'体验')+
      `<p>${d?.issued?'上次模拟 · '+esc(d.number)+'　<button class="flat" id="againDemo">重新演示</button>':'顾客登记　→　店员发券'+(f.manual_confirmed?'　→　回店核销':'')}</p>`;
    if(find('#againDemo'))find('#againDemo').onclick=()=>runDemo(true);
    if(f.coupon_confirmed)find('#simulate').textContent=d?.issued&&!d.redeemed&&f.manual_confirmed?'继续核销':d?.issued?'再次模拟发券':'模拟发券';
  }
  async function runDemo(restart=false) {
    const resume=!restart&&c.demo?.issued&&!c.demo.redeemed&&f.manual_confirmed;
    await window.couponDemo(ctx,c,false,resume?c.demo:null);
    if(ctx.valid()) voucher();
  }
  voucher();find('#simulate').onclick=()=>runDemo();
  const noDemo=['decline','other'].includes(f.assessment.reason);
  if(noDemo){
    find('#voucher').hidden=true;
    find('.sample h2').textContent='当前决定';
    find('.sample small').textContent='暂缓推广';
    find('.sample .notice').textContent=t.next_action;
    find('#simulate').disabled=true;find('#simulate').textContent='暂停发券演示';
  }
  function guide(n) {
    c.guide=n;save();
    root.querySelectorAll('[data-step]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.step===n));
    const detail=[
      `<div class="quote">${esc(card.opening_question)}</div>
       <div class="inline"><span class="badge">${esc(f.peak_label)} · ${f.peak_staff_count==null?'人手待确认':esc(f.peak_staff_count)+' 人'}</span><span class="badge ${!f.peak_manual_feasible?'amber':''}">${esc(t.badge)}</span></div>
       <p class="hint">${esc(t.plan)}</p>${askList}`,
      `${held?'<p class="notice">当前只供销售内部准备，店主未同意前不做现场推介。</p>':''}<ol class="steps">${card.demo_steps.map(s=>`<li><b>${esc(s.title)}</b><p>${esc(s.detail)}</p></li>`).join('')}</ol>
        ${f.coupon_confirmed?'<button class="flat" id="openDemo">打开模拟操作</button>':'请先向产品负责人确认发券资料。'}`,
      card.concern_responses.map(r=>`<h4>${esc(r.concern)}</h4><p>${esc(r.response)}</p>`).join(''),
      `<h3>${esc(t.headline)}</h3><p>${esc(t.plan)}</p><p class="notice">${esc(t.next_action)}</p><button id="agreeTrial" class="btn">${held?'记录暂缓原因':'填写试用安排'}</button>`
    ][n];
    if(noDemo&&n===1){
      find('#guidance').innerHTML='<p class="notice">'+esc(t.next_action)+'</p><button id="adjust" class="flat">核对记录</button>';
      find('#adjust').onclick=ctx.edit;return;
    }
    find('#guidance').innerHTML=`${detail}<div class="pair next"><button class="flat" id="adjust">调整现场条件</button><button class="btn" id="next">${[held?'回应顾虑':'演示发券','回应顾虑',held?'记录决定':'商量试用','填写跟进安排'][n]}</button></div>`;
    if(find('#openDemo'))find('#openDemo').onclick=()=>runDemo();
    if(find('#agreeTrial'))find('#agreeTrial').onclick=held?()=>ctx.journal.finishVisit(c):ctx.trial;
    find('#next').onclick=()=>{
      if(n<3) {guide(n===0&&held?2:n+1);find('.guide').scrollIntoView({block:'nearest'});}
      else find('[name=task]').focus();
    };
    root.querySelectorAll('[data-prompt]').forEach(input=>input.oninput=()=>{follow.answers[input.dataset.prompt]=input.value;save();});
    if(find('#appendNotes'))find('#appendNotes').onclick=()=>{
      const notes=prompts.map((_,i)=>follow.answers[i]?.trim()).filter(Boolean);
      if(!notes.length){find('[data-prompt]')?.focus();toast('请先记录店主补充的内容');return;}
      ctx.edit();
      const field=$(ctx.panel,'#note');
      field.value+='\n'+notes.join('。');
      field.focus();field.setSelectionRange(field.value.length,field.value.length);
      field.scrollTop=field.scrollHeight;
    };
    find('#adjust').onclick=ctx.edit;
  }
  root.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>guide(+b.dataset.step));
  guide(c.guide);
  find('#rehearse').onclick=ctx.coach;
  const ask=find('#ask'),question=$(ask,'input'),submit=$(ask,'button');
  find('#aiAsk').onclick=()=>{
    const line=question.value.trim()||c.questions[0]?.question;
    if(!line||submit.disabled){toast('请先输入店主的问题');question.focus();return;}
    ctx.advice('ask',line,note=>{
      const reply=note.reply||{response:note.action,next_action:note.label,refs:[c.payload.visit_records[0].id]};
      c.questions.unshift({question:line,...reply,source:'MODEL_REVIEWED'});
      c.askDraft=question.value='';answers();
    });
  };
  question.oninput=()=>{c.askDraft=question.value;save();};
  root.querySelectorAll('.chips button').forEach(b=>b.onclick=()=>{if(!submit.disabled){question.value=b.textContent;ask.requestSubmit();}});
  function answers() {
    find('#answers').innerHTML=c.questions.map((a,i)=>`<details ${i===0?'open':''}><summary>${esc(a.question)}</summary>
    ${a.clarified?`<small>销售已确认意图 · ${esc(a.clarified)}</small>`:''}
    <p>${esc(a.response)}</p>
    ${a.similar?`<div class="notice">本机找到相似问法，确认意思相同再使用。<br><button class="flat" data-similar="${i}">按「${esc(a.similar.question)}」查看答法</button></div>`:''}
    <p class="muted">${esc(a.next_action)}</p>${a.new_condition?`<div class="notice">如为新情况，请更新拜访记录后再约定试用。<button class="flat" data-include="${i}">带入记录核对</button></div>`:''}<div class="pair"><small>${ctx.sourceLabel(a.source)} · ${esc(a.refs.join(' / '))}</small><div class="inline"><button class="flat" data-add="${i}">＋ 加入跟进</button><button class="btn" data-create-task="${i}">创建核实事项</button></div></div></details>`).join('');
    root.querySelectorAll('[data-similar]').forEach(b=>b.onclick=async()=>{
      const original=c.questions[b.dataset.similar],clarified=original.similar.question;
      b.disabled=true;
      try{
        const updated=await api('/api/ask',{payload:c.payload,answer:clarified,include_context:true});
        if(!ctx.valid()||!ask.isConnected||!c.questions.includes(original))return;
        c.questions.splice(c.questions.indexOf(original),1);
        c.questions.unshift({question:original.question,clarified,...updated});
        save();answers();
      }catch(err){if(ctx.valid())toast(err.message);}
      finally{b.disabled=false;}
    });
    root.querySelectorAll('[data-include]').forEach(b=>b.onclick=()=>{
      const text=c.questions[b.dataset.include].question;
      ctx.edit();
      const field=$(ctx.panel,'#note');
      if(!field.value.includes(text))field.value+='\n'+text;
      field.focus();field.setSelectionRange(field.value.length,field.value.length);
      field.scrollTop=field.scrollHeight;
    });
    root.querySelectorAll('[data-create-task]').forEach(b=>b.onclick=()=>{
      const a=c.questions[b.dataset.createTask];
      ctx.todo({kind:'核实',task:a.next_action,owner:follow.owner||'本人',date:follow.date});
    });
    root.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>{
      const task=find('[name=task]'),action=c.questions[b.dataset.add].next_action;
      if(!task.value.includes(action))task.value+=(task.value?'\n':'')+action;
      draft();task.focus();toast('已加入跟进草稿');
    });
  }
  answers();
  ask.onsubmit=async e=>{
    e.preventDefault();
    const q=question.value.trim();if(!q||submit.disabled)return;
    submit.disabled=true;question.disabled=true;
    try {
      const result=await api('/api/ask',{payload:c.payload,answer:q,include_context:true});
      if(!ctx.valid()||!ask.isConnected)return;
      c.questions.unshift({question:q,...result});c.askDraft=question.value='';save();answers();
    } catch(err){if(ctx.valid())toast(err.message);}
    finally{submit.disabled=false;question.disabled=false;}
  };
  const form=find('#schedule');
  function count() {find('#completed').textContent=follow.checks.length+' / '+checklist.length+' 已核实';}
  count();
  root.querySelectorAll('[data-check]').forEach(b=>b.onchange=()=>{
    follow.checks=[...root.querySelectorAll('[data-check]:checked')].map(box=>checklist[box.dataset.check]);count();save();
  });
  function draft(){
    Object.assign(follow,Object.fromEntries(new FormData(form)),{saved:''});save();saved();
  }
  function saved(){find('#saved').textContent=follow.saved?'已保存 '+follow.saved:'待确认 · 草稿';}
  form.oninput=draft;saved();
  form.onsubmit=async e=>{
    e.preventDefault();draft();
    if(!follow.task.trim()||!follow.owner.trim()){toast('请补充下一步及负责人');return;}
    follow.saved=stamp();
    ctx.journal.fromFollow(c);ctx.activity();
    const ok=await save();
    if(!ctx.valid()||!follow.saved) return;
    if(!ok)follow.saved='';
    saved();toast(ok?'已保存并同步工作台':'本次仅临时保存，请导出');

  };
};
window.followLines=c=>{
  const f=c.follow;
  if(!f.saved&&![f.task,f.date,f.owner,f.notes].some(v=>v?.trim()))return [];
  const item=f.id&&c.book?.tasks?.find(t=>t.id===f.id);
  const status=f.saved?(item?.done?'已完成':item?.review?'待复核':'已记录')+'　'+f.saved:'补充跟进草稿，未保存为待办';
  return [status,f.task,[f.owner&&'负责人　'+f.owner,f.date&&'回访日期　'+f.date].filter(Boolean).join('　'),f.notes].filter(Boolean);
};
window.visitMarkdown=c=>{
  const f=c.follow,d=c.demo, extra=window.followLines(c);
  const lines=[...(extra.length?['## 现场跟进',...extra]:[]),'## 现场核实清单（销售手动勾选）',
    ...c.materials.single_store_cards[0].verification_checklist.map(s=>'- ['+(f.checks?.includes(s)?'x':' ')+'] '+s)];
  if(f.reviewed)lines.push('准备材料已核对　'+f.reviewed);
  c.materials.single_store_cards[0].extracted_facts.assessment?.prompts?.forEach((q,i)=>{if(f.answers?.[i]?.trim())lines.push(q+'　'+f.answers[i]);});
  if(d?.issued)lines.push('## 模拟操作',d.name+' · '+d.days+' 天 · '+d.member+' · '+d.number,
    '模拟发券 '+d.issued+(d.redeemed?' · '+d.slot+'模拟核销 '+d.redeemed:' · 未核销'));
  if(c.questions.length)lines.push('## 店主现场追问',...c.questions.map(a=>`### ${a.question}\n\n${a.source==='MODEL_REVIEWED'?'AI 辅助 · 销售已核对':/^LIVE_LLM/.test(a.source||'')?'模型辅助':'本地规则'}\n\n${a.clarified?'销售确认问题含义　'+a.clarified+'\n\n':''}${a.response}\n\n下一步　${a.next_action}（${a.refs.join(' / ')}）`));
  return lines.join('\n\n');
};
})();
