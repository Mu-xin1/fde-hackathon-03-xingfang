'use strict';
(() => {
const paths={
  shop:'M3 10v10h18V10M2 9l2-6h16l2 6M2 9a3.3 3.3 0 0 0 6.7 0 3.3 3.3 0 0 0 6.6 0A3.3 3.3 0 0 0 22 9M9 20v-5h6v5',
  chain:'M4 21V4h11v17m0-12h5v12M2 21h20M8 8h3m-3 4h3m-3 4h3',
  date:'M4 5h16a1 1 0 0 1 1 1v14H3V6a1 1 0 0 1 1-1M7 3v4m10-4v4M3 10h18M7 14h3m4 0h3m-10 3h3',
  time:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l3 2',
  check:'M9 4H5a1 1 0 0 0-1 1v16h16V5a1 1 0 0 0-1-1h-4M9 3h6v4H9zM8 14l3 3 5-6',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6',
  edit:'m4 16 12-12 4 4-12 12H4ZM14 6l4 4M11 20h10',
  notes:'M6 3h9l4 4v14H5V3ZM9 11h6m-6 4h6',
  record:'M4 8a9 9 0 1 1 0 8M4 3v5h5m3 0v5l4 2',
  talk:'M3 4h18v13H9l-6 4ZM7 9h10M7 13h6',
  plus:'M4 12h16M12 4v16'
};
const icon=key=>`<svg viewBox="0 0 24 24" class="line-icon" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
window.workIcon=icon;
const city=`<svg class="city" aria-hidden="true" viewBox="0 0 286 120" fill="none">
<g stroke="#92d8bf" opacity=".24" stroke-width="1.5" stroke-linejoin="round">
<path d="m2 94 113-57 160 80M36 120 165 54l120 57M90 120l153-78M140 120l122-65M57 20l174 88M211 10l65 33M12 60l112 56"/>
<path d="m131 48 27-13 25 13v35l-25 12-27-13zM131 48l27 13 25-13M158 61v34m-21-40v18l14 8V63z"/>
</g>
<path d="M24 87c15-40 26-10 68-27s57 47 92 23l42-26" stroke="#d3f0b0" stroke-width="2" stroke-dasharray="4 6" stroke-linecap="round"/>
<circle cx="24" cy="87" r="5" fill="#bcebcf"/><circle cx="24" cy="87" r="10" stroke="#bcebcf" opacity=".55"/>
<g stroke="#97dabe" stroke-width="1.8" stroke-linejoin="round"><path d="M194 52v37l33 16 34-17V51" fill="#207565"/>
<path d="m194 52 33 15 34-16M227 67v38m-25-43v30l14 7V69zm34 7 17-9v17l-17 9z" fill="#115348"/>
<path d="m185 48 8-12 35-16 34 16 8 12-43 21z" fill="#61b494"/>
<path d="m193 36 34 16 35-16m-35 16v17m-13-23-3 15m-8-20-6 13m44-8 3 15m8-21 5 14"/></g>
<path d="M102 26c0 11-14 25-14 25S74 37 74 26a14 14 0 1 1 28 0" fill="#c9f49d"/><circle cx="88" cy="26" r="5" fill="#12564d"/>
</svg>`;
window.renderDashboard=(main,ctx)=>{
  const {people,clientLabel,esc,open,editor,journal,filter}=ctx;
  const today=journal.today(), date=new Date();
  const cnDate=date.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'});
  const byId=id=>people.find(p=>p.key===id);
  const all=people.map(c=>({c,...journal.book(c)}));
  const upcoming=all.filter(x=>x.plan&&!x.plan.done&&!journal.contactStopped(x.c)).sort((x,y)=>(x.plan.date+(x.plan.time||'24:00')).localeCompare(y.plan.date+(y.plan.time||'24:00')));
  const tasks=all.flatMap(({c,tasks})=>tasks.filter(t=>!t.done).map(t=>({t,c}))).sort((a,b)=>a.t.date.localeCompare(b.t.date));
  const visits=upcoming.filter(x=>x.plan.date===today);
  const due=tasks.filter(x=>x.t.date<today);
  const todayTasks=tasks.filter(x=>x.t.date===today);
  // 保留原待办和负责人，停止联系后的待办仅用于内部复核。
  const internal=({t,c})=>t.kind==='核实'||journal.contactStopped(c);
  const stats=[['today','今日拜访',visits.length,'date'],['next','待跟进',tasks.filter(x=>!internal(x)).length,'time'],['verify','待核实',tasks.filter(internal).length,'check']];
  const bucket=filter.scope;
  const schedule=bucket==='today'?visits:upcoming;
  const todo=tasks.filter(x=>bucket==='verify'?internal(x):bucket==='next'?!internal(x):bucket==='late'?x.t.date<today:true);
  const chain=c=>c.payload.visit_records[0].kind==='连锁总部';
  const short=v=>v===today?'今天':v?.slice(5).replace('-','月')+'日';
  const avatar=c=>`<div class="avatar ${chain(c)?'corporate':''}">${icon(chain(c)?'chain':'shop')}</div>`;
  const owner=c=>c.payload.visit_records[0];
  const origin=c=>c.origin?.startsWith('样例副本 · ')?'样例副本':['自建','公开样例','换数据样例'].includes(c.origin)?c.origin:'文件导入';
  const row=(c,planned=false)=>{
    const b=journal.book(c),s=c.materials?.single_store_cards?.[0],r=owner(c),a=b.plan;
    const stopped=journal.contactStopped(c);
    const active=stopped?'停止联系':b.trial?.status||s?.trial_proposal.badge;
    const context=planned?a.purpose:b.reviews[0]?.feedback||b.events.find(e=>e.type==='拜访完成')?.detail||r.text;
    return `<article class="account-line" data-client="${c.key}">
      ${planned?`<div class="date-tile ${a.date<today?'late':''}"><small>${a.date<today?'已过期':short(a.date)}</small><strong>${a.time||'待定'}</strong></div>`:avatar(c)}
      <div class="account-copy"><div class="account-title"><button class="company" data-open>${esc(clientLabel(c))}</button>
        <small>${esc(planned?(a.review?'待复核':a.contact||r.kind):origin(c))}</small>${active?`<span class="tag ${s?.extracted_facts.assessment?.reason?'caution':''}">${esc(active)}</span>`:''}</div>
        <p>${esc(context)}</p>
        ${!stopped&&!planned&&a&&!a.done?`<small>${icon('date')} ${esc(a.date)} ${esc(a.time)}${a.review?' · 待复核':''}</small>`:''}
      </div>
      <div class="account-actions">${stopped?'':`<button class="icon-control" title="安排拜访" aria-label="安排拜访" data-plan>${icon('date')}</button>`}
      <button class="btn" data-open>${stopped?'查看记录':chain(c)?'准备会议':planned?'进入拜访':'准备拜访'}</button></div></article>`;
  };

  const completed=all.flatMap(({c,tasks})=>tasks.filter(t=>t.done&&!t.withdrawn).map(t=>({t,c})));
  const taskRow=({t,c})=>`<div class="task-row" data-client="${c.key}">
    <button data-done="${t.id}" class="task-mark" aria-label="${t.done?'重开':'完成'}待办" aria-pressed="${t.done}">${t.done?'✓':''}</button>
    <div><button class="task-title" data-task-edit="${t.id}">${esc(t.task)}</button>
      <small class="who"><button class="flat" data-open>${esc(clientLabel(c))}</button> · ${esc(t.owner)}</small>
      <small class="inline"><span class="${!t.done&&t.date<today?'late':''}">${esc(t.date===today?'今天':t.date)}${!t.done&&t.date<today?' · 已过期':''}</span>${journal.contactStopped(c)?'':esc(t.kind)}${!t.done&&journal.contactStopped(c)?'<span class="tag caution">停止联系，仅内部复核</span>':!t.done&&t.review?'<span class="tag caution">条件有变，待复核</span>':''}</small>
    </div></div>`;
  const firstVisit=!bucket&&!people.some(c=>c.lastUsed||c.origin==='自建'||journal.book(c).events.length)
    &&people.find(c=>!chain(c)&&c.origin==='公开样例');
  const subline=todayTasks.length?`今天有 ${todayTasks.length} 件待办到期`:'今天暂无到期待办';
  main.innerHTML=`<div class="pair titleline"><div><h1>拜访工作台</h1><div class="subline">${esc(cnDate)}　·　${subline}</div></div>
    <button class="btn primary" id="new">${icon('plus')}新建拜访</button></div>
    <section class="statboard" aria-label="按任务筛选">${city}${stats.map(([id,label,n,shape])=>`<button data-bucket="${id}" aria-pressed="${id===bucket}"><span>${icon(shape)}${label}</span><b>${n}</b></button>`).join('')}</section>
    <div class="work-grid"><div class="stack">
      <section class="card accounts"><div class="pair"><h2>${bucket==='today'?'今日拜访':'拜访计划'} <small>${schedule.length}</small></h2>
        <button class="flat" id="planPick">＋ 安排拜访</button></div>
        ${schedule.length?schedule.map(({c})=>row(c,true)).join(''):firstVisit?`<div class="empty-line" data-client="${firstVisit.key}">先用茶饮店练一次发券与回店核销。<br><button class="flat" data-open>进入 3 分钟拜访 →</button></div>`:`<p class="empty-line">${bucket==='today'?'今天没有已安排的拜访。':'还没有安排拜访。从下方选择客户，或新建一条拜访记录。'}</p>`}
        ${bucket==='today'?'<button class="flat" data-bucket="">查看全部计划</button>':''}
      </section>
      <section class="card accounts clients-list">
        <div class="pair"><h2>客户记录 <small>${people.length}</small></h2>
          <div class="search-field">${icon('search')}<input id="filterName" type="search" aria-label="搜索客户" value="${esc(filter.query)}" placeholder="搜索客户或拜访原话"></div></div>
        <div class="filter-line">${['全部','单店','连锁总部'].map(n=>`<button data-kind="${n}" aria-pressed="${n===filter.kind}">${n}</button>`).join('')}</div>
        <div id="accounts"></div>
      </section></div>
      <section class="card agenda">
        <div class="pair"><h2>${({verify:'待核实事项',next:'待跟进事项',late:'已过期待办'})[bucket]||'待办事项'} <small>${todo.length}</small></h2>
          <button class="flat" id="addTask">＋ 新增待办</button></div>
        <div class="agenda-filters inline">${due.length&&bucket!=='late'?`<button class="late" data-bucket="late">已过期 ${due.length} 项</button>`:''}
          ${bucket&&bucket!=='today'?'<button class="flat" data-bucket="">全部待办</button>':''}</div>
        <div class="task-list">${todo.length?todo.map(taskRow).join(''):`<div ${!tasks.length?'id="suggestions"':''}><div class="empty-tasks">${icon('check')}<h3>${tasks.length?'这类事项已处理完':'暂无待办'}</h3><p>在拜访中保存跟进安排，<br>或把客户的问题记为待核实事项。</p></div></div>`}</div>
        ${completed.length?`<details><summary>已完成（${completed.length}）</summary>${completed.map(taskRow).join('')}</details>`:''}
      </section>
    </div><footer>${ctx.persistent?'业务记录仅保存在当前浏览器，请及时导出。':'本次为临时使用，关闭前请导出。'}　请使用脱敏数据，共用设备请开无痕窗口。</footer>`;
  function renderList(){
    const query=filter.query.trim().toLowerCase();
    const matches=people.filter(c=>(filter.kind==='全部'||owner(c).kind===filter.kind)&&
      [c.name,c.origin,owner(c).id,owner(c).text].join(' ').toLowerCase().includes(query));
    main.querySelector('#accounts').innerHTML=matches.length?matches.map(c=>row(c)).join(''):'<p class="empty-line">没有找到客户，请换个关键词或切换类型。</p>';
  }
  renderList();
  main.querySelector('#filterName').oninput=e=>{filter.query=e.target.value;renderList();};
  main.onclick=e=>{
    const b=e.target.closest('button');if(!b||!main.contains(b))return;
    const d=b.dataset;
    if(b.id==='new')return editor(null);
    if(b.id==='planPick')return ctx.pickPlan();
    if(b.id==='addTask')return journal.todo(null);
    if(d.kind){
      filter.kind=d.kind;
      main.querySelectorAll('[data-kind]').forEach(x=>x.setAttribute('aria-pressed',x===b));
      return renderList();
    }
    if('bucket' in d){filter.scope=bucket===d.bucket?'':d.bucket;return ctx.redraw();}
    const c=byId(b.closest('[data-client]')?.dataset.client);if(!c)return;
    if('open' in d)return open(c);
    if('plan' in d)return journal.plan(c);
    const t=journal.book(c).tasks.find(x=>x.id===(d.done||d.taskEdit));
    if(t)return d.done?journal.toggle(c,t,ctx.redraw):journal.todo(c,t);
  };
};
})();
