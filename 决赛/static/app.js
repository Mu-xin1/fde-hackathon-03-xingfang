'use strict';
(() => {
const $ = (q, root=document) => root.querySelector(q);
const esc = v => String(v ?? '').replace(/[&<>"']/g, x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const clone = v => JSON.parse(JSON.stringify(v));
const uid = () => Array.from(crypto.getRandomValues(new Uint32Array(3))).join('-');
const now = () => new Date().toLocaleString('zh-CN', {hour12:false});
const main = $('#main'), panel = $('#panel');
const tabNames = {home:'工作台',store:'单店拜访',chain:'连锁试点',coach:'新人陪练'};
let tab='home', focus='', people=[], defaults, db, seq=0, toastTimer, clientId=uid();
let cfg={online:false}, useModel=false;
const filter={scope:'',query:'',kind:'全部'};
const journal=window.visitJournal({clientLabel,esc,uid,now,save,modal,panel,toast,download,people:()=>people,refresh,history:showHistory});
const current = () => people.find(c=>c.key===focus);
const row = c => c.payload.visit_records[0];
const isChain = c => row(c).kind==='连锁总部';
const latest = c => c.history?.[0];
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>$('#toast').hidden=true,3800);
}
function warn(s) { $('#warn').textContent=s; $('#warn').hidden=false; }
function request(req) {
  return new Promise((ok,fail)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);});
}
async function storage() {
  const r = indexedDB.open('xingfang-visits-v2',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('visits',{keyPath:'key'});
  db=await request(r);
  const records = await request(db.transaction('visits').objectStore('visits').getAll());
  people=records.filter(c=>c.payload).sort((a,b)=>b.created-a.created);
  for(const c of people)if(c.derivedName)c.name=suggestedName(row(c));
  const pref = records.find(c=>c.key==='menu');
  if (pref && tabNames[pref.tab]) {tab=pref.tab; focus=pref.focus;}
}
function save(c) {
  if (!db) return Promise.resolve(false);
  try {
    const tx=db.transaction('visits','readwrite');
    const store=tx.objectStore('visits');
    if(Array.isArray(c))c.forEach(item=>store.put(item));else if(c) store.put(c);
    store.put({key:'menu',tab,focus,clientId});
    return new Promise(resolve=>{
      tx.oncomplete=()=>resolve(true);
      tx.onabort=()=>{warn('本机保存失败，请导出快照后检查浏览器存储空间。');resolve(false);};
    });
  } catch {warn('本机保存不可用，关闭前请先导出快照。');return Promise.resolve(false);}
}
async function api(path,body,model=useModel) {
  if(window.browserApi)return window.browserApi(path,body);
  const ctrl=new AbortController();
  const isAgentOS=path.startsWith('/api/agentos/')||body?.provider==='agentos';
  const timer=setTimeout(()=>ctrl.abort(),isAgentOS?420000:65000);
  try {
    const res=await fetch(path,{method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...body,use_model:model}), signal:ctrl.signal});
    const result=await res.json();
    if(!res.ok) throw Error(result.error||'处理失败，请重新操作。');
    return result;
  } catch(e) {
    if(e instanceof TypeError || e.name==='AbortError') throw Error(isAgentOS?'商汤 AgentOS 响应超时或连接中断，已保留本地规则结果。':'服务未响应，请检查启动窗口后重试。');
    throw e;
  } finally {clearTimeout(timer);}
}
function modal(title,body) {
  panel.innerHTML=`<div class="pair cap"><h2 id="modalTitle">${esc(title)}</h2><button class="close" aria-label="关闭">×</button></div>${body}<div class="error" role="alert"></div>`;
  $('.close',panel).onclick=()=>panel.close();
  if (!panel.open) panel.showModal();
  panel.scrollTop=0;
}
function busy(button,fn) {
  if (button.disabled) return;
  const name=button.innerHTML, tick=seq;
  button.disabled=true;button.textContent='处理中…';
  if (panel.open) $('.error',panel).textContent='';
  Promise.resolve().then(fn).catch(e=>{
    if(tick!==seq) return;
    if(panel.open && panel.contains(button)) $('.error',panel).textContent=e.message;
    else toast(e.message);
  }).finally(()=>{button.disabled=false;button.innerHTML=name;});
}
function normalize(payload) {
  const card=({id,text})=>({id,text});
  return {case_id:payload.case_id,case_kind:payload.case_kind,
    training_prompt:card(payload.training_prompt),metric_rule:card(payload.metric_rule),
    product_cards:payload.product_cards.map(card),visit_records:payload.visit_records.map(r=>({
      ...card(r),kind:r.kind==='单店'||r.audiences?.includes('店主')?'单店':'连锁总部',audiences:r.audiences
    }))};
}
// 自动取名只用记录开头可识别的门店称谓，避免把人员、店数或意愿作为店名。
function suggestedName(record) {
  const first=record.text.trim().split(/[，,。；;！!?？:“”\n]/u,1)[0];
  const name=first.match(/^(.{0,18}?(?:连锁总部|连锁|门店|咖啡馆|餐厅|茶铺|面馆|烘焙坊|饭馆|店))(?=$|老板|店主|说|想|希望|计划|打算|午间|午市|高峰|晚班|早|晚|只|有|现|共|一共|总共|目前|需要|的|不|考虑|要)/u)?.[1];
  if(!name||/[0-9零〇一二两三四五六七八九十百千万]\s*家|总共|一共|原先|试点|选出|希望|想让|^(?:我们|目前|现在|只有|共有|这家|这次)/u.test(name))return record.kind;
  return name;
}
// 记录号只用于内部定位。同名同号重复导入时，原记录始终排在第一份。
function clientLabel(c) {
  const who=row(c), peers=people.filter(p=>p.name===c.name);
  if(c.name!==who.kind&&peers.length<2)return c.name;
  const same=peers.filter(p=>row(p).id===who.id);
  const index=same.findIndex(p=>p.key===c.key);
  const suffix=same.length>1&&index>=0?' · 第'+(same.length-index)+'份':'';
  return c.name+' · '+who.id+suffix;
}
function clients(payload,origin) {
  const group=uid(),created=Date.now();
  return payload.visit_records.map((record,i)=>{
    const label=suggestedName(record);
    return {key:uid(),group,created:created-i,origin,name:label||record.kind,derivedName:true,
      payload:clone({...payload,visit_records:[record]}),history:[],follow:{},questions:[],coach:{},pilot:{}};
  });
}
function download(name,data,mime) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([data],{type:mime+';charset=utf-8'}));
  link.download=name;document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
}
const suggestions=new WeakMap();
async function suggestTasks(container,tick){
  const candidates=people.filter(p=>!journal.book(p).tasks.length&&!journal.book(p).reviews.length).slice(0,2);
  if(!candidates.length)return;
  const entries=await Promise.all(candidates.map(async c=>{
    const payload=c.payload;
    try{
      if(!c.materials&&!suggestions.has(payload)){
        const result=await api('/api/generate',{payload},false);
        suggestions.set(payload,result.materials);
      }
      if(tick!==seq||payload!==c.payload)return;
      const materials=c.materials||suggestions.get(payload);
      const sc=materials.single_store_cards[0], chain=materials.chain_packages[0];
      const question=sc?sc.extracted_facts.assessment.hold?.next_action||sc.extracted_facts.pending_questions[0]||
        (!sc.extracted_facts.peak_manual_feasible?sc.trial_proposal.next_action:'和店主核对目标顾客到店时段，确认由谁核销。'):
        chain.extracted_facts.scope_issue||(!chain.extracted_facts.csv_confirmed?chain.it_card.csv_import_mechanism:chain.it_card.member_matching_requirement);
      if(sc?.extracted_facts.assessment.reason==='decline')return;
      return {c,question};
    } catch {return;}
  }));
  if(tick!==seq||!container.isConnected)return;
  const useful=entries.filter(Boolean);
  if(!useful.length)return;
  container.innerHTML=`<div class="suggest-title">建议先核实<small>确认后才会列入待办</small></div>${useful.map(({c,question},i)=>`<article class="suggestion" data-client="${c.key}"><div class="pair"><button data-open class="flat">${esc(clientLabel(c))}</button>
    <button data-suggest="${i}" class="flat">＋ 记为待办</button></div><p>${esc(question)}</p></article>`).join('')}`;
  container.querySelectorAll('[data-suggest]').forEach(b=>b.onclick=()=>{
    const {c,question}=useful[+b.dataset.suggest];
    journal.todo(c,null,{task:question,kind:'核实'});
  });
}
function openClient(c){
  focus=c.key;tab=isChain(c)?'chain':'store';refresh();window.scrollTo(0,0);
}
function pickPlan(){
  modal('为谁安排拜访？',`<div class="pick-client">${people.map(c=>`<button data-key="${c.key}" ${journal.contactStopped(c)?'disabled':''}><b>${esc(clientLabel(c))}${journal.contactStopped(c)?' · 已停止联系':''}</b> <small>${esc(row(c).kind)} · ${esc(c.origin)}</small></button>`).join('')}</div>`);
  panel.querySelectorAll('[data-key]').forEach(b=>b.onclick=()=>journal.plan(people.find(x=>x.key===b.dataset.key)));
}
function activity(c){
  const b=journal.book(c),t=b.trial,done=b.tasks.filter(x=>!x.done),icon=window.workIcon;
  const tools=$('#actions');
  if(!tools)return;
  const stopped=journal.contactStopped(c),plan=b.plan&&!b.plan.done&&!stopped;
  const related=stopped?'已停止联系':plan?b.plan.date+' '+(b.plan.time||'')+(b.plan.review?' · 待复核':''):'安排拜访';
  const recent=b.reviews[0];
  tools.innerHTML=`<div class="actions"><div class="inline">
    <button id="arrange" ${stopped?'disabled title="未经同意，请勿按原计划联系"':'title="安排拜访"'}>${icon('date')}${esc(related)}</button>
    <button id="timeline">${icon('record')}历史与待办${done.length?' ('+done.length+')':''}</button>
    ${!isChain(c)?`<button id="trial">${icon('notes')}试用安排${t?' · '+esc(t.status):''}</button>
    <button id="review">${icon('talk')}记录回访</button>`:''}
    </div><div class="inline"><button id="customerView">${icon('shop')}客户简版</button><button id="endVisit">${icon('check')}完成${isChain(c)?'会议':'拜访'}</button></div></div>
    ${(plan&&b.plan.purpose)||recent||done.some(x=>x.review)?`<div class="activity-note">${plan?'本次目标　'+esc(b.plan.purpose):''}${recent?'　上次回访　'+esc(recent.decision)+' · '+esc(recent.feedback):''}${done.some(x=>x.review)?'<button class="flat" id="recheck">旧待办需复核</button>':''}</div>`:''}`;
  const measured=b.reviews.find(v=>v.execution==='已执行'&&!v.historical);
  if(measured&&recent&&tools.querySelector('.activity-note')){
    const detail=document.createElement('details');
    detail.innerHTML=`<summary>${esc(measured.visited)} · 上次试用观察</summary><p>${esc([measured.observedGroup,measured.period].filter(Boolean).join('　'))}</p>
      <p>${esc(journal.outcomeNote(measured))}</p><p>店员负担　${esc(measured.load||'未记录')}<br>让利与成本　${esc(measured.cost||'未记录')}<br>依据　${esc(measured.source||'待核实')}</p>`;
    tools.querySelector('.activity-note').append(detail);
  }
  $('#arrange').onclick=()=>journal.plan(c);
  $('#timeline').onclick=()=>journal.log(c);
  if($('#recheck'))$('#recheck').onclick=()=>journal.log(c);
  $('#endVisit').onclick=()=>journal.finishVisit(c);
  $('#customerView').onclick=()=>journal.customer(c);
  if($('#trial'))$('#trial').onclick=()=>journal.trial(c);
  if($('#review'))$('#review').onclick=()=>journal.review(c);
}
function changeTab(next) {
  if(next==='home'){tab=next;filter.scope='';refresh();window.scrollTo(0,0);return;}
  const c=current();
  const match=p=>isChain(p)===(next==='chain');
  const candidate=(c && match(c) && c) || people.filter(p=>p.group===c?.group&&match(p)).sort((a,b)=>(b.lastUsed||0)-(a.lastUsed||0))[0] ||
    people.filter(match).sort((a,b)=>(b.lastUsed||0)-(a.lastUsed||0))[0];
  if(!candidate) {toast('请先新建或导入对应的客户。');return;}
  tab=next;focus=candidate.key;
  if(c && candidate.group!==c.group) toast(`已切换到${candidate.origin} · ${candidate.name}，当前资料没有对应角色。`);
  refresh();
}
function refresh() {
  const c=current(), tick=++seq;
  $('#export').disabled=true;
  document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-current',b.dataset.tab===tab?'page':'false'));
  main.onclick=null;
  $('#export').hidden=tab==='home';
  if(tab==='home'){
    save();
    window.renderDashboard(main,{people,clientLabel,esc,journal,editor,filter,open:openClient,redraw:refresh,pickPlan,persistent:!!db});
    window.xfAdvisor.mountHome();
    if($('#suggestions'))suggestTasks($('#suggestions'),tick);
    return;
  }
  journal.book(c);
  c.lastUsed=Date.now();save(c);
  const identity=clientLabel(c);
  const options=people.filter(p=>isChain(p)===isChain(c)).map(p=>`<option value="${esc(p.key)}" ${p===c?'selected':''}>${esc(clientLabel(p))} · ${esc(p.origin)}${clientLabel(p)===p.name?' / '+esc(row(p).id):''}</option>`).join('');
  main.innerHTML=`<div class="pair titleline"><div class="inline"><h1>${tabNames[tab]}</h1><span class="divider"></span>
    <select id="customer" aria-label="当前客户">${options}</select></div><button class="btn" id="new">＋ 新建客户</button></div>
    <section class="brief card"><div><div class="inline"><b>拜访记录</b><small>${esc(c.origin)} · ${esc(identity===c.name?row(c).id:identity)}</small><button class="flat" id="sources">查看依据</button></div>
    <p>${esc(row(c).text)}</p></div><div class="inline"><button id="edit" class="btn">编辑记录</button><button id="regen" class="btn primary">重新生成</button></div></section>
    <div id="finalsBar"></div><div id="agentosPanel"></div>
    <div id="aiDock"></div><div id="actions"></div><div id="diff"></div><div id="desk" aria-live="polite"><div class="card">正在整理拜访材料…</div></div>
    <div id="finalsFoot"></div>
    <footer><span id="source"></span><span>${db?'记录仅保存在此浏览器':'本次仅临时保存'} · 请使用脱敏样本</span></footer>`;
  $('#new').onclick=()=>editor(null);
  $('#edit').onclick=()=>editor(c);
  $('#sources').onclick=()=>sources(c);
  $('#customer').onchange=e=>{focus=e.target.value;refresh();};
  $('#regen').onclick=()=>{
    if(c.materials?.generation_meta?.source!=='MODEL_REVIEWED')return generate(c,tick);
    modal('重新生成材料','<p>当前材料包含已核对的 AI 建议。可重新分析原话，或仅按原始记录生成，后者可能撤销已采用的限制。原版保留在历史中。</p>'+
      '<div class="stack"><button id="repeatAI" class="btn primary">预览并用 AI 分析</button><button id="rulesOnly" class="btn">确认改用本地规则</button></div>');
    $('#repeatAI').onclick=()=>window.xfAdvisor.request(c,isChain(c)?'chain':'visit');
    $('#rulesOnly').onclick=()=>{panel.close();generate(c,tick);};
  };
  if(c.materials) display(c,tick);else generate(c,tick);
}
async function generate(c,tick) {
  $('#regen').disabled=true;$('#edit').disabled=true;$('#export').disabled=true;
  const loading=window.browserApi&&document.body.dataset.ready!=='yes';
  $('#desk').innerHTML=loading?'<div class="card" role="status"><h3>正在加载本机计算工具</h3><p class="muted">请保持联网。可以先核对上方拜访记录，加载完成后将自动生成材料。</p></div>':'<div class="card">正在生成当前客户的材料…</div>';
  $('#diff').innerHTML='';$('#actions').innerHTML='';$('#aiDock').innerHTML='';
  try {
    const result=await api('/api/generate',{payload:c.payload,previous:c.materials||latest(c)?.materials});
    if(tick!==seq) return;
    if(c.materials) {
      if(c.materials.generation_meta?.source==='MODEL_REVIEWED' || result.diff.length || JSON.stringify(c.materials.single_store_cards)!==JSON.stringify(result.materials.single_store_cards)) {
        await comparePractice(c,c.payload,result);
        if(tick!==seq)return;
        archive(c);
      }
      else result.diff=c.diff;
    }
    Object.assign(c,result,{generated:now()}); save(c); display(c,tick);
  } catch(e) {
    if(tick===seq) $('#desk').innerHTML=`<div class="card">${esc(e.message)} 可编辑记录或重新生成。</div>`;
  } finally {if(tick===seq){$('#regen').disabled=false;$('#edit').disabled=false;}}
}
async function comparePractice(c,payload,result) {
  const old=c?.coach?.attempt?.score?c.coach.attempt:c?.coach?.previous;
  if(!old?.score || payload.visit_records[0].kind!=='单店') return;
  const answer=old.messages.filter(m=>m.role==='seller').map(m=>m.text).join('\n');
  if(!answer) return;
  // Reapply rules to the identical answer locally, without copying a score into a new session.
  const score=await api('/api/score',{payload,answer,signals:result.materials.generation_meta?.signals||{}},false);
  const summary=sc=>sc.pass_count+'/'+sc.total_checkpoints+' 项达标。'+sc.checkpoints.map(x=>x.evaluation).join(' ');
  result.comparison={answer,before:old.score,after:score};
  result.diff.push({dimension:'同一回答 · 按新条件复评',before:summary(old.score),after:summary(score),reason:'原回答　'+answer});
}
function archive(c) {
  if(!c.materials) return;
  const {history,...old}=c;
  c.history=[clone(old),...history].slice(0,5);
  journal.invalidate(c);
  c.aiNotes=[];c.comparison=null;c.questions=[];c.askDraft='';c.follow={};c.pilot={};c.coach={};c.demo=null;c.guide=0;c.visitStart=null;
}
function adviceChanged(before,after){
  return ['single_store_cards','chain_packages','training_module'].some(k=>JSON.stringify(before[k])!==JSON.stringify(after[k]));
}
async function adopt(c,result,identity,after,live){
  const {note,...plan}=result;
  if(!live()||current()!==c)return;
  if(plan.materials){
    const changed=adviceChanged(c.materials,plan.materials);
    if(changed){
      await comparePractice(c,c.payload,plan);
      if(!live()||current()!==c)return;
      archive(c);
    }else plan.diff=c.diff||[];
    Object.assign(c,plan,{generated:now()});
  }
  if(after)after(note);
  c.aiNotes=[{note,...identity,at:now()},...(c.aiNotes||[])].slice(0,5);
  const saving=save(c);
  panel.close();
  if(plan.materials)refresh();
  else window.xfAdvisor.mount(c,tab);
  const latest=$('#aiDock details');
  if(latest&&!after)latest.open=true;
  const ok=await saving;
  if(current()===c)toast(ok?'已采用并记录来源。未向客户发送任何内容。':'仅此页保留，请导出快照。');
}
async function applyUpdatedPayload(c,nextPayload,notice) {
  const result=await api('/api/generate',{payload:nextPayload,previous:c.materials});
  await comparePractice(c,nextPayload,result);
  archive(c);
  Object.assign(c,result,{payload:nextPayload,generated:now()});
  save(c);
  refresh();
  window.scrollTo(0,0);
  if($('#diff details'))$('#diff details').open=true;
  toast(notice||'已按新条件更新材料并保留改前对照');
}
function display(c,tick,expand=false) {
  $('#export').disabled=false;
  $('#source').textContent=`${c.generated} · ${sourceLabel(c.materials.generation_meta?.source)}`;
  if(tab!=='coach')activity(c);
  const old=latest(c);
  if(old) {
    $('#diff').innerHTML=`<details class="changes" ${expand?'open':''}><summary>本次调整 · ${c.diff.length?c.diff.length+' 项建议有变化':'查看前后记录'}</summary>
      <div class="two"><div><small>上次记录</small><p>${esc(row(old).text)}</p></div><div><small>当前记录</small><p>${esc(row(c).text)}</p></div></div>
      ${c.diff.map(d=>`<h4>${esc(d.dimension)}</h4><div class="two"><div>${esc(d.before)}</div><div>${esc(d.after)}</div></div><small>${esc(d.reason)}</small>`).join('')}
      <div class="inline mt"><button id="restore" class="btn">恢复上次记录</button><button id="history" class="flat">查看历史材料（${c.history.length}）</button></div></details>`;
    $('#restore').onclick=()=>{
      const {history,...present}=c;
      const back=clone(old);
      back.history=[clone(present),...history.slice(1)];
      back.book=clone(journal.book(c));journal.invalidate(back);
      back.visitStart=null;
      if(back.follow?.saved){back.follow.saved='';back.follow.id=null;}
      journal.record(back,'恢复拜访记录','已恢复 '+old.generated+' 的材料，待办和试用保留当前进度并重新核实。');
      if(c.comparison)back.comparison={answer:c.comparison.answer,before:c.comparison.after,after:c.comparison.before};
      back.diff=c.diff.map(d=>({...d,before:d.after,after:d.before,reason:'恢复历史记录'}));
      people[people.indexOf(c)]=back;
      const restored=save(back);
      refresh();
      restored.then(ok=>{
        if(current()===back)toast(ok?'已恢复上次材料，现有待办请重新核对。':'本次为临时恢复，请先导出快照。');
      });
    };
    $('#history').onclick=()=>showHistory(c);
  } else $('#diff').innerHTML='';
  const root=$('#desk');
  root.replaceChildren();
  const ctx={payload:c.payload,materials:c.materials,esc,toast,online:useModel,
    api:(path,body)=>api(path,{...body,signals:c.materials.generation_meta?.signals||{}}),
    save:()=>{if(tick===seq && current()===c)return save(c);},modal,panel,sourceLabel,
    journal,activity:()=>activity(c),
    advice:(task,text,after)=>window.xfAdvisor.request(c,task,text,after),
    meetingTask:(role,task,kind)=>journal.meetingTask(c,role,task,kind),
    todo:preset=>journal.todo(c,null,preset),trial:()=>journal.trial(c),
    valid:()=>tick===seq,edit:()=>editor(c),coach:()=>changeTab('coach')};
  if(tab==='chain') window.renderPilot(root,{...ctx,state:c.pilot,pkg:c.materials.chain_packages[0]});
  else if(tab==='coach') window.renderCoach(root,{...ctx,state:c.coach,demo:()=>window.couponDemo(ctx,c,true)});
  else window.renderVisit(root,ctx,c);
  window.xfAdvisor.mount(c,tab);
  if(window.xfFinals) window.xfFinals.mount(c,tab);
}
function sourceLabel(source) {
  if(source==='MODEL_REVIEWED')return 'AI 辅助 · 销售已核对';
  if(source==='LIVE_LLM_WITH_QUALITY_GATE')return '模型辅助 · 已校验';
  if(source==='LOCAL_FALLBACK_ON_ERROR'||source==='QUALITY_GATE_SAFE_GUARDED')return '模型结果不可用 · 已切换本地';
  return '本地规则';
}
function sources(c) {
  modal('资料依据',`<small>${esc(c.payload.case_kind)} · ${esc(c.payload.case_id)}</small>${[row(c),...c.payload.product_cards,c.payload.training_prompt,c.payload.metric_rule].map(f=>`<h4>${esc(f.id)}</h4><p>${esc(f.text)}</p>`).join('')}`);
}
function showHistory(c) {
  modal('历史材料',c.history.map((p,i)=>`<details><summary>${esc(p.name)} · ${esc(p.generated)}</summary><pre>${esc(markdown(p))}</pre><button class="btn" data-old="${i}">下载此版</button></details>`).join(''));
  panel.querySelectorAll('[data-old]').forEach(b=>b.onclick=()=>download('历史材料.md',markdown(c.history[b.dataset.old]),'text/markdown'));
}
function editor(c) {
  const base=c?clone(c.payload):clone(defaults);
  const kind=c?row(c).kind:tab==='chain'?'连锁总部':'单店';
  const records=[...base.product_cards,base.training_prompt,base.metric_rule];
  modal(c?'编辑拜访记录':'新建客户',`<form id="editor">
    <div class="two"><label>客户名称<input id="cname" maxlength="64" value="${esc(c?.name)}" placeholder="可选，留空按记录命名"></label>
    <label>客户类型<select id="kind" ${c?'disabled':''}><option>单店</option><option ${kind==='连锁总部'?'selected':''}>连锁总部</option></select></label></div>
    <label>拜访记录<textarea id="note" rows="5" maxlength="10000" required placeholder="写下经营目标、收银顾虑、沟通时间和人手。连锁客户请补充试点规模与会员编号情况。">${esc(c?row(c).text:'')}</textarea></label>
    ${!c?'<label>计划拜访日期（选填）<input type="date" id="plannedDay"></label>':''}
    ${c&&kind==='单店'?'<button class="flat" type="button" id="mutate">改为高峰一人，无法手动核销</button>':''}
    <details><summary>产品资料、陪练问题与复购口径</summary>
      ${records.map((r,i)=>`<label>${esc(r.id)}<textarea rows="3" required maxlength="10000" data-card="${i}">${esc(r.text)}</textarea></label>`).join('')}</details>
    <p class="muted">${c?'更新资料后，原待办和试用会标记待复核，旧材料和练习保留最近五版。':'默认使用公开样例中的产品资料、陪练问题与复购口径，可展开调整。'}</p>
    <button class="btn primary wide" type="submit" id="commit">保存并生成材料</button></form>`);
  const recordId=c?row(c).id:'V'+Date.now();
  const draft=()=>{const k=$('#kind').value;
    base.visit_records=[{id:recordId,kind:k,audiences:c?row(c).audiences:k==='单店'?['店主']:['运营','IT'],text:$('#note').value.trim()}];
    records.forEach((r,i)=>r.text=$(`[data-card="${i}"]`).value.trim());
    return clone(base);
  };
  if($('#mutate'))$('#mutate').onclick=e=>busy(e.target,async()=>{
    const text=$('#note'),result=await api('/api/mutate',{payload:draft()});
    if(text.isConnected)text.value=result.visit_records[0].text;
  });
  $('#editor').onsubmit=e=>{
    e.preventDefault();
    const button=$('#commit'),name=$('#cname').value.trim(),payload=draft();
    busy(button,async()=>{
      const plannedDay=$('#plannedDay')?.value;
      const changed=c&&JSON.stringify(normalize(c.payload))!==JSON.stringify(normalize(payload));
      const keep=!changed&&c?.materials?.generation_meta?.source==='MODEL_REVIEWED';
      const result=keep?{materials:c.materials,markdown:c.markdown,diff:[]}:await api('/api/generate',{payload,previous:c?.materials});
      const reset=changed||c?.materials&&(result.diff.length||JSON.stringify(c.materials.single_store_cards)!==JSON.stringify(result.materials.single_store_cards));
      if(reset)await comparePractice(c,payload,result);
      else if(c)result.diff=c.diff||[];
      if(!button.isConnected||!panel.open) return;
      if($('#cname').value.trim()!==name || JSON.stringify(payload)!==JSON.stringify(draft())) throw Error('记录已继续编辑，请按最新内容重新保存。');
      const target=c||clients(payload,'自建')[0];
      if(reset) archive(target);
      const derivedName=!name||(target.derivedName&&target.name===name);
      const title=derivedName?clients(payload,target.origin)[0].name:name;
      Object.assign(target,result,{payload,name:title,derivedName,generated:now()});
      if(!c&&plannedDay&&!journal.contactStopped(target)){
        const purpose=target.materials.single_store_cards[0]?.trial_proposal.headline||'讨论试点和数据来源';
        journal.book(target).plan={purpose,date:plannedDay,done:false};
        journal.record(target,'安排拜访',plannedDay+'　'+purpose);
      }
      if(!c){people.unshift(target);filter.kind='全部';filter.query='';}
      focus=target.key;tab=isChain(target)?'chain':tab==='coach'?'coach':'store';
      panel.close();refresh();window.scrollTo(0,0);
      if(reset&&$('#diff details'))$('#diff details').open=true;
      toast(journal.contactStopped(target)?'已标记停止联系，不再列入拜访计划':'已按当前记录生成材料');
    });
  };
}
function importData() {
  modal('导入拜访记录',`<p>选择与公开样例同结构的 JSON。每条记录都将创建独立客户，原有客户会保留。</p>
    <input type="file" id="json" accept=".json,application/json" aria-label="选择 JSON 文件">
    <p class="muted">每次最多 80 条记录，文件不超过 1 MB。请勿上传密钥或真实会员身份信息。</p>
    <div class="inline"><a href="/data/public.json" download>公开样例</a>${window.browserApi?'':'<a href="/data/retest_sample_bakery.json" download>烘焙店与咖啡连锁样例</a>'}</div>
    <button class="btn primary wide mt" id="applyFile">导入并生成</button>
    <button class="btn wide mt" id="newSample">从原始公开样例新建一组客户</button>
    <p class="muted">已有客户和历史都会保留。共用设备请用无痕窗口，结束后关闭所有无痕窗口。</p>`);
  $('#newSample').onclick=e=>{const button=e.currentTarget;busy(button,async()=>{
    const batch=clients(defaults,'样例副本 · '+now()),first=batch[0];
    const res=await api('/api/generate',{payload:first.payload},false);
    if(!button.isConnected||!panel.open)return;
    Object.assign(first,res,{generated:now()});
    people.unshift(...batch);filter.query='';filter.kind='全部';filter.scope='';
    focus=first.key;tab='store';await save(batch);
    if(!button.isConnected||!panel.open)return;
    panel.close();refresh();toast('已新建茶饮店和连锁总部副本，原记录保留。');
  });};
  $('#applyFile').onclick=e=>{const b=e.currentTarget;busy(b,async()=>{
    const file=$('#json').files[0]; if(!file||file.size>1024*1024)throw Error('请选择不超过 1 MB 的 JSON 文件。');
    let raw;
    try {raw=JSON.parse((await file.text()).replace(/^\uFEFF/,''));}catch{throw Error('JSON 解析失败，请检查文件编码、引号与逗号。');}
    await api('/api/validate',{payload:raw});
    const batch=clients(normalize(raw),file.name+' · '+now());
    const first=batch[0],res=await api('/api/generate',{payload:first.payload});
    if(!b.isConnected||!panel.open)return;
    Object.assign(first,res,{generated:now()});
    people.unshift(...batch);filter.query='';filter.kind='全部';
    focus=first.key;tab=isChain(first)?'chain':'store';save(batch);
    panel.close();refresh();toast(`已导入 ${batch.length} 位客户，可在对应工作区切换`);
  });};
}
function markdown(c) {
  const header=[`# ${clientLabel(c)} · ${isChain(c)?'试点会议':'拜访纪要'}`,'材料生成　'+c.generated+' · '+sourceLabel(c.materials.generation_meta?.source)+'　纪要导出　'+now()];
  const next=journal.handoff(c);
  if(next.length)header.push('## 当前进展',...next);
  if(!isChain(c)) header.push(window.visitMarkdown(c),window.coachMarkdown(c.coach));
  else header.push(window.pilotMarkdown(c.pilot));
  header.push(window.xfAdvisor.markdown(c),journal.markdown(c),c.markdown);
  if(latest(c))header.push('## 上次记录与调整',row(latest(c)).text,...c.diff.map(d=>`### ${d.dimension}\n修改前　${d.before}\n\n修改后　${d.after}\n\n原因　${d.reason}`));
  return header.filter(Boolean).join('\n\n').replaceAll('<','&lt;').replaceAll('>','&gt;');
}
function printBrief(c) {
  const area=document.createElement('article');
  area.id='printed';
  const add=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;area.append(el);};
  add('h1',clientLabel(c)+' · '+(isChain(c)?'试点会议纪要':'门店拜访卡'));
  add('small','材料生成　'+c.generated+'　'+sourceLabel(c.materials.generation_meta?.source)+'　纪要导出　'+now());
  const next=journal.handoff(c);
  if(next.length){
    add('h2','当前进展');next.forEach(line=>add('p',line));
    add('h2','拜访记录');
  }
  add('p',row(c).text);
  if(isChain(c)){
    const pkg=c.materials.chain_packages[0], op=pkg.operations_card, it=pkg.it_card;
    add('h2','运营试点');
    [op.pilot_scope_and_cycle.closed_scope_rule,op.metric_definitions.repurchase_member_count,
     op.metric_definitions.repurchase_rate_formula,op.fde_store_selection_strategy,...op.expansion_criteria].forEach(x=>add('p',x));
    add('h2','IT 核查');
    [it.csv_import_mechanism,...it.required_csv_fields.map(x=>x.field_name+'　'+x.verification_point),it.member_matching_requirement,...it.cross_system_statistical_limits.map(x=>x.explanation)].forEach(x=>add('p',x));
    window.pilotMarkdown(c.pilot).split('\n').filter(Boolean).forEach(s=>add(s.startsWith('#')?'h2':'p',s.replace(/^#+ /,'').replace('- [x]','☑').replace('- [ ]','☐')));
  }else{
    const sc=c.materials.single_store_cards[0],t=sc.trial_proposal;
    add('h2','开场');add('p',sc.opening_question);add('h2','现场演示');
    if(!sc.demo_steps.length)add('p','请先核实产品能力，暂不演示。');
    sc.demo_steps.forEach(x=>add('p',x.step_no+'. '+x.title+'　'+x.detail));
    add('h2','店主顾虑');sc.concern_responses.forEach(x=>add('p',x.concern+'　'+x.response));
    c.questions.forEach(x=>add('p',sourceLabel(x.source)+'　'+x.question+'　'+(x.clarified?'销售确认含义为「'+x.clarified+'」　':'')+x.response+' '+x.next_action));
    const prompts=sc.extracted_facts.assessment?.prompts||[];
    if(prompts.some((_,i)=>c.follow.answers?.[i]?.trim())){
      add('h2','现场确认记录');
      prompts.forEach((q,i)=>{if(c.follow.answers?.[i]?.trim())add('p',q+'　'+c.follow.answers[i]);});
    }
    add('h2',c.book?.trial?'拜访前的试用建议':'试用建议');add('p',t.plan);add('p',t.next_action);
    const f=c.follow, extra=window.followLines(c);
    if(extra.length){add('h2','现场跟进');extra.forEach(line=>add('p',line));}
    add('h2','现场核实清单（销售手动勾选）');
    sc.verification_checklist.forEach(s=>add('p',(f.checks?.includes(s)?'☑ ':'☐ ')+s));
  }
  const internal=(c.aiNotes||[]).filter(n=>n.note.task!=='coach');
  if(internal.length)window.xfAdvisor.markdown({aiNotes:internal}).split('\n').filter(Boolean)
    .forEach(s=>add(s.startsWith('#')?'h2':'p',s.replace(/^#+ /,'')));
  // Keep one event, including its date and decision, together on the printed page.
  journal.markdown(c,false).split('\n').filter(Boolean).forEach(s=>add(s.startsWith('#')?'h2':'p',s.replace(/^#+ /,'').replace('- [x]','☑').replace('- [ ]','☐')));
  if(c.book?.events.length){
    add('h2','拜访与回访记录');
    c.book.events.forEach(x=>add('p',x.at+'　'+x.type+'\n'+x.detail));
  }
  document.body.append(area);
  window.addEventListener('afterprint',()=>area.remove(),{once:true});
  window.print();
}
function exportsFor(c) {
  if($('#desk [aria-busy="true"]')||$('#ask button:disabled')||$('#answers [data-similar]:disabled')||$('[data-coach="send"]:disabled')){
    toast('请等待本次处理完成后再导出。');return;
  }
  modal('导出当前客户',`<p>${esc(c.name)} · ${esc(row(c).id)}</p><div class="stack">
    <button class="btn primary" id="external">预览客户简版 · 对外沟通</button>
    <button class="btn" id="print">打印或另存为 PDF · 工作纪要</button>
    <button class="btn" id="md">下载工作材料 · Markdown</button>
    <button class="btn" id="input">下载当前输入 · JSON 可重新导入</button>
    <button class="btn" id="snap">下载完整快照 · JSON 含历史和操作记录</button></div>
    <p class="muted">打印纪要含跟进或会议备注，省略陪练。完整快照可能含试算文件原文和练习对话。对外分享前请复核并脱敏。</p>`);
  const fn=clientLabel(c).replace(/[\\/:*?"<>|]/g,'_');
  $('#external').onclick=()=>journal.customer(c);
  $('#print').onclick=()=>{panel.close();printBrief(c);};
  $('#md').onclick=()=>download(fn+'_工作材料.md',markdown(c),'text/markdown');
  $('#input').onclick=()=>download(fn+'_拜访记录.json',JSON.stringify(c.payload,null,2),'application/json');
  $('#snap').onclick=()=>download(fn+'_快照.json',JSON.stringify(c,null,2),'application/json');
}
async function loadPublicSample(){
  async function read(){
    const response=await fetch('/data/public.json');
    if(!response.ok) throw Error('未取得公开样例。');
    return response.json();
  }
  try{return await read();}
  catch(error){
    if(!window.browserApi) throw error;
    main.textContent='网络暂时不稳定，正在重新加载公开样例…';
    await new Promise(resolve=>setTimeout(resolve,900));
    return read();
  }
}
async function init() {
  if(location.protocol==='file:') {main.innerHTML='<div class="card"><h2>请启动本地服务</h2><p>双击同目录的「启动行访.command」或「启动行访.bat」，也可在该目录运行 python3 -B server.py --open。</p><a href="http://127.0.0.1:8765/">服务已启动，进入行访</a></div>';return;}
  if(window.browserApi&&!document.body.dataset.ready)$('#mode').textContent='设备端处理';
  const [status,primary,bakery]=await Promise.all([window.browserApi?{online:false}:fetch('/api/status').then(r=>r.json()),loadPublicSample(),window.browserApi?null:fetch('/data/retest_sample_bakery.json').then(r=>r.json())]);
  cfg=status;defaults=primary;
  try {await storage();}catch {warn('浏览器暂不支持本地存储，请在关闭前导出。');}
  if(!people.length) {
    people=[...clients(primary,'公开样例'),...(bakery?clients(bakery,'换数据样例'):[])];
    save(people);
  }
  if(!current()) {focus=people[0].key;tab='home';}
  document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>changeTab(b.dataset.tab));
  $('#upload').onclick=importData;
  $('#export').onclick=()=>exportsFor(current());
  if(window.xfFinals) window.xfFinals.init({panel,modal,esc,api,toast,cfg,save,refresh,applyUpdatedPayload});
  window.xfAdvisor.init({panel,modal,esc,api,toast,cfg,current,adopt,changed:adviceChanged,local:()=>{useModel=false;}});
  refresh();
}
init().catch(e=>{
  main.innerHTML=window.browserApi?'<div class="card" role="alert">客户资料未能加载，请检查网络后刷新。网络受限时可以使用本机版。</div>':`<div class="card">启动失败。${esc(e.message)} 请确认服务已启动后刷新。</div>`;
});
})();
