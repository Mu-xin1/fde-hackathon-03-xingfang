'use strict';
// A book belongs to one customer. Generated cards can be replaced without losing the work log.
window.visitJournal = ({clientLabel,esc,uid,now,save,modal,panel,toast,download,people,open,refresh,history}) => {
  const today=()=>{
    const date=new Date();
    return [date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
  };
  const el=(s,container=panel)=>container.querySelector(s);
  function book(c){
    return c.book ||= {tasks:[],events:[],reviews:[],plan:null,trial:null,initial:c.payload.visit_records[0].text};
  }
  const isChain=c=>c.payload.visit_records[0].kind==='连锁总部';
  const card=c=>c.materials?.single_store_cards[0];
  const reasons=c=>card(c)?.extracted_facts.assessment;
  const contactStopped=c=>!!reasons(c)?.evidence?.contact_stop;
  const record=(c,type,detail)=>book(c).events.unshift({id:uid(),date:today(),at:now(),type,detail});
  const fields=f=>Object.fromEntries([...new FormData(f)].map(([k,v])=>[k,String(v).trim()]));
  const option=(name,active,label=name)=>`<option value="${esc(name)}" ${active===name?'selected':''}>${esc(label)}</option>`;
  const input=(text,name,value='',placeholder='',type='text',required=false,limit=100)=>`<label>${text}<input name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="${limit}" ${required?'required':''}></label>`;
  const error=message=>{el('.error').textContent=message;el('.error').scrollIntoView({block:'nearest'});};
  function editor(title,id,html,label,commit){
    modal(title,`<form class="entry" id="${id}">${html}<button type="submit" class="btn primary wide">${label}</button></form>`);
    const form=el('form');
    form.onsubmit=async e=>{
      e.preventDefault();
      const b=el('button[type=submit]',form);
      if(b.disabled)return;
      const values=fields(form);
      const blank=[...form.querySelectorAll('[required]')].find(n=>!n.value.trim());
      if(blank){blank.focus();return error('请补充必填内容。');}
      b.disabled=true;
      try{await commit(values,form);}catch(err){error(err.message);}
      finally{b.disabled=false;}
    };
  }
  async function finish(c,message,stay=true){
    const ok=await save(c);
    panel.close();
    if(stay)refresh();
    toast(ok?message:'本次是临时记录，关闭前请导出完整快照。');
  }
  function plan(c){
    const prior=book(c).plan;
    const v=prior?.done?{contact:prior.contact}:prior||{};
    const goal=card(c)?.trial_proposal?.headline;
    editor('安排拜访','planEditor',`<p class="muted">${esc(clientLabel(c))}　${contactStopped(c)?'店主已要求停止联系，未经同意请勿重新约访。':'仅记录双方计划，不发送通知。'}</p>
      <div class="two">${input('拜访日期','date',v.date||today(),'','date',true)}${input('时间（选填）','time',v.time,'','time')}</div>
      ${input('拜访目标','purpose',v.purpose||goal||(isChain(c)?'讨论试点和数据来源':'了解门店需求'),'本次想确认的事情','text',true,180)}
      ${input('联系人或岗位（选填）','contact',v.contact,'例如 店长、运营负责人')}`,'保存计划',async data=>{
        book(c).plan={...data,done:false};
        record(c,'安排拜访',data.date+' '+data.time+'　'+data.purpose);
        await finish(c,'已放入工作台');
      });
  }
  function upsert(c,values,id){
    const list=book(c).tasks;
    const item=id&&list.find(t=>t.id===id);
    if(item){Object.assign(item,values,{done:false,review:false,finished:''});return item.id;}
    const t={id:uid(),...values,done:false,review:false};
    list.unshift(t);return t.id;
  }
  function todo(c,existing,preset={},link){
    const v=existing?{...existing}:preset;
    const linked=existing&&c?.book?.trial?.checked&&c.book.trial.taskId===existing.id?c.book.trial:null;
    editor(existing?'修改待办':'新建待办','todoEditor',`<label>客户<select name="client" aria-describedby="taskTarget" ${c?'disabled':''}>
      ${(c?[c]:people()).map(p=>option(p.key,c?.key,clientLabel(p)+' · '+p.origin)).join('')}</select></label>
      <p class="muted" id="taskTarget" aria-live="polite" hidden></p>
      <div class="two"><label>事项类型<select name="kind">${['跟进','核实','回访'].map(t=>option(t,v.kind)).join('')}</select></label>
      ${input('截止日期','date',v.date||today(),'','date',true)}</div>
      ${linked?`<div id="changeTrialDate" hidden><label class="check-line"><input type="checkbox" id="confirmTrialDate">已与店主确认更改原回访日（${esc(linked.date)}），同步到客户简版。</label><p class="muted">只需内部提前提醒时，请另建待办，保留约定的回访日。</p></div>`:''}
      <label>要做什么<textarea name="task" rows="3" placeholder="例如 核实收银软件版本与接口开放权限" maxlength="1500" required>${esc(v.task)}</textarea></label>
      ${input('负责人','owner',v.owner||'本人','销售、商务或技术人员','text',true,50)}`,'保存待办',async data=>{
        const target=c||people().find(p=>p.key===data.client);
        delete data.client;
        const trial=book(target).trial;
        if(existing&&trial?.taskId===existing.id&&data.date<trial.start)throw Error('回访日期不能早于试用开始日期。');
        if(linked&&data.date!==linked.date){
          if(!el('#confirmTrialDate').checked)throw Error('改期会同步到客户简版，请先和店主确认新日期。');
          record(target,'确认回访改期',linked.date+' 改为 '+data.date+'　'+data.owner);
        }
        const id=upsert(target,data,existing?.id);
        if(target.follow?.id===id){
          Object.assign(target.follow,{date:data.date,task:data.task,owner:data.owner,saved:now()});
        }
        if(trial?.taskId===id){
          trial.date=data.date;trial.owner=data.owner;
        }
        if(link)link.taskId=id;
        for(const r of Object.values(target.pilot?.roles||{})){
          if(r.taskId===id){r.owner=data.owner;r.due=data.date;}
        }
        record(target,existing?'更新待办':'新增待办',data.owner+'　'+data.date+'　'+data.task);
        await finish(target,'待办已保存');
      });
    const client=el('[name=client]'), details=el('#taskTarget');
    const showTarget=()=>{
      const target=c||people().find(p=>p.key===client.value);
      if(!target){details.hidden=true;return;}
      const label=clientLabel(target),stopped=contactStopped(target);
      details.hidden=!stopped&&label===target.name&&label.length<=10;
      details.textContent=label+(stopped?'　已停止联系，待办仅供内部复核。':'');
    };
    client.onchange=showTarget;
    showTarget();
    if(linked){
      const date=el('[name=date]');
      const check=()=>{el('#changeTrialDate').hidden=date.value===linked.date;el('#confirmTrialDate').checked=false;};
      date.oninput=check;
      check();
    }
  }
  function meetingTask(c,role,task,kind){
    const prior=book(c).tasks.find(t=>t.id===role.taskId&&!t.done);
    const preset={kind,task,owner:role.owner||prior?.owner,date:role.due||prior?.date};
    todo(c,prior?{...prior,...preset}:null,preset,role);
  }
  function fromFollow(c){
    const f=c.follow;
    f.id=upsert(c,{kind:/核实|核对|确认接口|品牌/.test(f.task)?'核实':'跟进',task:f.task,date:f.date,owner:f.owner},f.id);
    record(c,'保存跟进',f.owner+'　'+f.date+'　'+f.task);
  }
  async function toggle(c,t,back){
    if(!t.done&&t.id===book(c).trial?.taskId)return review(c);
    t.done=!t.done;
    t.finished=t.done?now():'';
    record(c,t.done?'完成待办':'重开待办',t.owner+'　'+t.task);
    if(!t.done&&book(c).trial?.status==='待复核')t.review=true;
    if(!await save(c))toast('未能持久保存，请导出快照。');
    back();
  }
  function invalidate(c){
    const b=book(c);
    b.tasks.filter(t=>!t.done).forEach(t=>t.review=true);
    if(b.trial&&b.trial.status!=='暂停'){
      b.trial.status='待复核';
      b.trial.checked=false;
    }
    if(b.plan&&!b.plan.done)b.plan.review=true;
    record(c,'拜访资料变更','旧约定需重新确认。原有练习和跟进内容可在材料历史中查看。');
  }
  function finishVisit(c){
    const b=book(c);
    const stopped=contactStopped(c);
    editor('记录本次拜访','visitEnd',`<p class="muted">${esc(clientLabel(c))}　完成后可在拜访历史中查看</p>
      <label>拜访结果<select name="result">${(stopped?['暂不推进','待内部核实','已完成沟通']:['待客户确认','待内部核实','已约下次沟通','暂不推进','已完成沟通']).map(v=>option(v,stopped?'暂不推进':b.trial?.checked?'已完成沟通':'待客户确认')).join('')}</select></label>
      <label>客户反馈或会议结论<textarea name="summary" required rows="3" maxlength="1500" placeholder="记录确认了什么，哪些问题仍未解决">${esc(c.follow?.notes)}</textarea></label>
      ${stopped?'<p class="muted">店主要求停止联系。请仅记录本次结果，待店主主动同意后再更新拜访记录。</p>':`<details><summary>约下次拜访（可选）</summary>${input('下次拜访日期','date','','','date')}${input('下次目标','purpose','','希望客户确认的事项')}</details>`}`,
      '完成拜访',async data=>{
        if(data.date&&!data.purpose)throw Error('请填写下次拜访目标。');
        if(data.purpose&&!data.date)throw Error('请填写下次拜访日期。');
        if(data.date&&data.date<today())throw Error('下次拜访不能早于今天。');
        record(c,'拜访完成',data.result+'　'+data.summary);
        c.visitStart=null;
        if(b.plan)b.plan.done=true;
        if(data.date){
          b.plan={date:data.date,purpose:data.purpose,done:false};
          record(c,'约定再访',data.date+'　'+data.purpose);
        }
        await finish(c,'拜访结果已记录');
      });
  }
  function trial(c){
    const b=book(c), v=b.trial||{}, f=card(c).extracted_facts, a=f.assessment;
    const held=!!(a.hold||f.pending_questions.length);
    const allowed=held?['待确认','暂停']:['待确认','已约定','试用中','暂停'];
    const initial=allowed.includes(v.status)?v.status:'待确认';
    const pending=!f.peak_manual_feasible;
    editor('试用安排','trialEditor',`<p class="${held||pending?'notice':'success'}">${esc(card(c).trial_proposal.plan)}</p>
      <label>当前状态<select name="status">${allowed.map(s=>option(s,initial)).join('')}</select></label>
      ${held?'<p class="muted">请先通过编辑记录更新店主决定或核实结果，再确认试用。当前仅可记录待确认事项或暂停。</p>':''}
      ${input('希望验证什么','goal',v.goal||f.business_goal,'例如 让本周来过的顾客下周回店','text',true,160)}
      <div class="two">${input('目标顾客','group',v.group||a.audience,'例如 附近白领')}${input('商品与范围','scope',v.scope,'例如 一款商品、20 位会员')}</div>
      <div class="two">${input('可执行时段','slot',v.slot||a.staff_time,'例如 周三 15:00 至 17:00')}${input('开始日期','start',v.start,'','date')}</div>
      ${input('门店操作与结账方式','method',v.method,'谁核销，收银时如何处理优惠','text',false,200)}
      <div class="two">${input('门店负责人','shop',v.shop,'店长或岗位')}${input('销售负责人','owner',v.owner||'本人')}</div>
      ${input('观察指标','metrics',v.metrics||'目标顾客回店人数、排队影响、单品毛利')}
      ${input('暂停条件','stop',v.stop||'影响排队或超过优惠预算')}
      ${input('回访日期','date',v.date,'','date')}
      ${held?'':`<label class="check-line"><input type="checkbox" name="confirmed" ${v.checked?'checked':''}>店主已同意，目标顾客与店员时段匹配，核销、结账和预算均已确认${pending?'，不在高峰手动核销':''}。</label>`}
      <p class="muted">仅登记双方安排，不会向顾客发券或修改收银账单。</p>`,'保存试用安排',async data=>{
        const confirmed=['已约定','试用中'].includes(data.status);
        if(!allowed.includes(data.status))throw Error('请先重新核实门店条件。');
        if(confirmed){
          if(!data.confirmed||!['group','scope','shop','owner','slot','start','method','metrics','stop','date'].every(k=>data[k]))throw Error('请补齐试用范围、时间、分工、观察指标及回访日，并确认双方已同意。');
          if(data.status==='试用中'&&data.start>today())throw Error('开始日期还未到，先记为已约定。');
          if(data.date<data.start)throw Error('回访日期不能早于开始日期。');
          const proposed=(data.slot+' '+data.method).replace(/(?:避开|错开|非|不含|不在|不安排|排除|不占用)(?:午间|午休|午市|早|晚|午)?高峰|(?:午间|早|晚|午)?高峰(?:期|时)?(?:不操作|不开|不安排|不做|不核销|暂停|不手动核销)/g,'');
          if(pending&&/高峰|全天|全时段|忙时|排队时|任何时段|所有时段/.test(proposed))throw Error('门店没有高峰核销条件，请同时调整试用时段和操作方式。');
          const blockedLunch=pending&&/午(?:休|饭|间|市|餐)|中午|午高峰/.test(f.peak_label+' '+f.peak_evidence);
          if(blockedLunch&&/(?:午餐|午市|午休|午饭|正午|中午|中饭)(?!后)/.test(proposed))throw Error('午间人手有限。请先核对实际排班，改用双方确认的空闲时段。');
          const method=(data.method+' '+data.scope+' '+data.slot).replace(/(?:不支持|不做|不承诺|不依赖|不采用|不会|未验证|不使用)(?:收银机|POS|收银台)?自动(?:优惠|打折|抵扣|减钱|核销|扣款|减免)/gi,'');
          if(/(?:自动|自己)(?:优惠|打折|抵扣|减钱|核销|扣款|减免|减掉|扣掉|立减)|(?:pos|收银).{0,6}(?:已经?|无缝)(?:接入|对接|打通)/i.test(method))throw Error('收银端自动优惠尚无验证结果，不能把它列为已确定的操作。');
        }
        const task=b.tasks.find(t=>t.id===v.taskId);
        if(task&&!confirmed){task.done=true;task.finished=now();task.withdrawn=true;}
        const taskId=confirmed?upsert(c,{task:'回访试用结果　'+data.goal,kind:'回访',date:data.date,owner:data.owner,withdrawn:false},v.taskId):null;
        delete data.confirmed;
        b.trial={...data,taskId,checked:confirmed};
        record(c,'试用'+data.status,trialLines(b.trial).join('\n'));
        await finish(c,'试用安排已保存');
      });
    const agreement=el('[name=confirmed]');
    if(agreement){
      el('#trialEditor').addEventListener('input',e=>{
        if(e.target!==agreement&&e.target.name!=='status'&&agreement.checked){
          agreement.checked=false;
          el('.error').textContent='试用安排已更改。请和店主重新核对后勾选确认。';
        }
        if(e.target===agreement&&agreement.checked)el('.error').textContent='';
      });
    }
  }
  function trialLines(v){
    if(!v)return [];
    return ['试用状态　'+v.status,'目标　'+v.goal,'对象与范围　'+[v.group,v.scope].filter(Boolean).join(' / '),
      '计划　'+[v.start,v.slot,v.method].filter(Boolean).join('　'),'负责人　'+[v.shop,v.owner].filter(Boolean).join(' / '),
      '观察　'+v.metrics,'暂停条件　'+v.stop,'回访　'+v.date].filter(s=>!s.endsWith('　'));
  }
  function review(c){
    const b=book(c), trial=b.trial;
    const trialActive=trial?.checked;
    const pending=v=>!!trial&&v.decision==='待核实'&&(v.execution!=='已执行'||(trialActive&&v.visited<trial.date));
    editor('记录回访','reviewEditor',`<p>${esc(clientLabel(c))}　<span class="badge">${esc(trial?.status||'尚未约定试用')}</span></p>
      ${trial?`<p class="muted">${esc(trial.goal)}　${esc(trial.metrics)}</p>`:''}
      <div class="two">${input('回访日期','visited',today(),'','date',true)}
      <label>执行情况<select name="execution">${['尚未执行','已执行','暂时无法核实'].map(v=>option(v,trial?.status==='试用中'?'已执行':'尚未执行')).join('')}</select></label></div>
      <p class="muted" id="reviewNotice" hidden></p>
      <div id="observations">
        ${input('观察周期（选填）','period','','例如 本月 1 至 7 日，或首批发券后七天')}
        <div class="two">${input('可追踪目标顾客数','base','','未知留空','number')}${input('其中再次消费人数','repeat','','未知留空','number')}</div>
        <div class="two">${input('已核销券数','used','','未知留空','number')}${input('数据来源','source','','例如 店主口述、订单核对')}</div>
        ${input('店员操作负担','load','','例如 午间排队是否变长')}
        ${input('门店成本感受','cost','','例如 让利是否超过预算')}
        <p class="muted">请填同一批顾客、同一周期的去重人数。未知项目留空，核销按券的张数记录。</p>
        <p class="notice" id="observed" aria-live="polite"></p>
      </div>
      <label>店主反馈或未执行原因<textarea name="feedback" rows="3" maxlength="1500" required placeholder="记录顾客是否回来、门店反馈、后续决定的依据"></textarea></label>
      <div class="two"><label>后续决定<select name="decision">${['待核实','继续','调整','暂停'].map(v=>option(v)).join('')}</select></label>
      ${input('下次联系日（可选）','date','','','date')}</div>
      ${input('下一步','task','','与门店确认后再填写','text',false,240)}
      ${input('负责人','owner',trial?.owner||c.follow?.owner||'本人')}`,'保存回访',async data=>{
        if(data.visited>today())throw Error('回访记录不能填写未来日期。未来安排请记为待办。');
        const historical=b.reviews[0]?.visited>data.visited;
        if(historical&&(data.task||data.date))throw Error('正在补录早期回访，不会改变当前安排。请移除后续联系日和下一步，若有需要请单独添加待办。');
        if(data.date&&(!data.task||!data.owner||data.date<data.visited))throw Error('请补全下一步、负责人，且下次联系日不能早于回访日。');
        if(data.execution==='已执行'){
          if(data.repeat!==''&&data.base!==''&&Number(data.repeat)>Number(data.base))throw Error('再次消费人数不能大于可追踪目标顾客数。');
          if(['repeat','base','used'].some(k=>data[k]!=='' )&&!data.source)throw Error('请注明人数或核销数的来源，便于后续复核。');
          if(!historical&&trialActive&&trial.start>data.visited)throw Error('执行反馈早于已约定的试用开始日，请核对。');
          if(!historical&&trialActive)data.observedGroup=[trial.group,trial.scope].filter(Boolean).join(' · ');
        }
        if(historical){
          b.reviews.push({...data,historical:true,created:now()});
          record(c,'补录早期回访',reviewText(data));
          return finish(c,'已补录历史，当前试用和回访安排保持不变');
        }
        if(data.decision==='继续'&&(!trialActive||data.execution!=='已执行'))throw Error('请先确认试用约定及实际执行情况，或将决定记为待核实。');
        if(data.task&&!data.date)throw Error('已填写下一步，请补充下次联系日，以便生成待办。');
        const progress=pending(data);
        b.reviews.unshift({...data,progress,created:now()});
        if(progress){
          if(data.date)upsert(c,{task:data.task,kind:'核实',date:data.date,owner:data.owner});
          record(c,'试用期间沟通',reviewText(data));
          return finish(c,'已记录沟通，原试用和结果回访安排保持不变');
        }
        const planned=b.tasks.find(t=>t.id===trial?.taskId);
        if(planned){planned.done=true;planned.finished=now();}
        if(trial){
          if(data.decision==='暂停'||data.decision==='调整'){
            trial.status=data.decision==='暂停'?'暂停':'待调整';
            trial.checked=false;
          }else if(data.decision==='继续')trial.status='试用中';
          else if(data.execution==='已执行'&&trial.checked)trial.status='试用中';
          trial.taskId=null;
          trial.date=data.date||'';
        }
        if(data.date){
          const key=upsert(c,{task:data.task,kind:'回访',date:data.date,owner:data.owner});
          if(trial&&trial.checked)trial.taskId=key;
        }
        record(c,'二次回访',reviewText(data));
        await finish(c,'已记录店主反馈和后续决定');
      });
    el('[name=visited]').max=today();
    panel.querySelectorAll('input[type=number]').forEach(n=>{n.min='0';n.step='1';n.max='99999999';});
    const status=el('[name=execution]');
    const preview=()=>{el('#observed').textContent=outcomeNote(fields(el('#reviewEditor')));};
    el('#reviewEditor').addEventListener('input',preview);
    status.onchange=()=>{
      const hide=status.value!=='已执行';
      const note=el('#reviewNotice');
      note.hidden=!pending(fields(el('#reviewEditor')));
      note.textContent='本次先记下进展。下一步另记为内部核实，原试用和结果回访安排不变。';
      el('#observations').hidden=hide;
      el('#observations').querySelectorAll('input').forEach(n=>n.disabled=hide);
      preview();
    };
    el('[name=decision]').onchange=status.onchange;
    el('[name=visited]').oninput=status.onchange;
    status.onchange();
  }
  function outcomeNote(v){
    const missing=[['period','观察周期'],['base','可追踪人数'],['repeat','再次消费人数'],['source','数据来源'],['load','店员负担'],['cost','让利成本']]
      .filter(([key])=>!v[key]).map(([,label])=>label);
    const count=v.base&&v.repeat&&Number(v.repeat)<=Number(v.base)?`追踪 ${v.base} 人，其中 ${v.repeat} 人再次消费。`:'';
    const redeemed=v.used?`核销 ${v.used} 张券。`:'';
    return count+redeemed+(missing.length?'还可核对'+missing.join('、')+'。':'')+
      '核销张数与回店人数分开看。单次观察无法证明复购增长。';
  }
  function reviewText(v){
    const result=[v.visited,v.execution,'决定　'+v.decision,v.feedback];
    if(v.execution==='已执行'){
      if(v.observedGroup)result.push('本次试用　'+v.observedGroup);
      result.push('观察周期　'+(v.period||'未注明'));
      result.push('目标客群 '+(v.base||'未知')+'，再次消费 '+(v.repeat||'未知')+'，核销 '+(v.used||'未知')+'。数据来源　'+(v.source||'待核实'));
      if(v.load)result.push('操作负担　'+v.load);
      if(v.cost)result.push('让利与成本　'+v.cost);
      result.push(outcomeNote(v));
    }
    if(v.task)result.push([v.task,v.date,v.owner].filter(Boolean).join('　'));
    return result.join('\n');
  }
  function log(c){
    const b=book(c);
    modal('客户历史与待办',`<div class="pair"><strong>${esc(clientLabel(c))}</strong><button id="newTask" class="btn">＋ 待办</button></div>
      <div class="task-list">${b.tasks.length?b.tasks.map((t,i)=>`<div class="task-row">
        <button class="task-mark" data-done="${i}" aria-label="${t.done?'重开':'完成'}待办" aria-pressed="${t.done}" ${t.withdrawn?'disabled':''}>${t.done?'✓':''}</button>
        <div><small>${esc(t.date)}　${esc(t.owner)}　${esc(t.kind)}${t.review?' · 条件有变，待复核':''}${t.withdrawn?' · 已取消':''}</small><p>${esc(t.task)}</p></div>
        ${t.done?'':`<button class="flat" data-edit-task="${i}">编辑</button>`}</div>`).join(''):'<p class="muted">还没有待办。</p>'}</div>
      ${b.trial?`<details><summary>试用安排　${esc(b.trial.status)}</summary><pre>${esc(trialLines(b.trial).join('\n'))}</pre></details>`:''}
      <div class="pair mt"><h3>拜访历史</h3>${c.history.length?`<button class="flat" id="materialsList">查看旧版材料（${c.history.length}）</button>`:''}</div>
      <div class="events">${b.events.map(x=>`<article><small>${esc(x.at)}</small><h3>${esc(x.type)}</h3><p>${esc(x.detail)}</p></article>`).join('')}
        <article><small>${esc(new Date(c.created).toLocaleDateString('zh-CN'))}</small><h3>初次记录</h3><p>${esc(b.initial||(c.history.at(-1)||c).payload.visit_records[0].text)}</p></article></div>`);
    el('#newTask').onclick=()=>todo(c);
    if(el('#materialsList'))el('#materialsList').onclick=()=>history(c);
    panel.querySelectorAll('[data-done]').forEach(n=>n.onclick=()=>toggle(c,b.tasks[+n.dataset.done],()=>{refresh();log(c);}));
    panel.querySelectorAll('[data-edit-task]').forEach(n=>n.onclick=()=>todo(c,b.tasks[+n.dataset.editTask]));
  }
  // The customer version is allowlisted. No notes, raw quotes, filenames, training or orders.
  function customer(c){
    const b=book(c), lines=[];
    if(isChain(c)){
      const {operations_card:o,it_card:i,extracted_facts:f}=c.materials.chain_packages[0];
      lines.push('试点范围',o.pilot_scope_and_cycle.closed_scope_rule,'衡量方式',o.metric_definitions.repurchase_member_count,
        o.metric_definitions.repurchase_rate_formula,'会前请确认',i.csv_import_mechanism,
        ...(i.required_csv_fields.length?['订单字段　'+i.required_csv_fields.map(x=>x.field_name).join('、')]:[]),
        i.member_matching_requirement,
        ...i.cross_system_statistical_limits.map(x=>x.explanation));
      if(f.metric_confirmed)lines.push('请运营与技术负责人共同确认有效订单、退款和去重规则。');
    }else{
      const sc=card(c), f=sc.extracted_facts;
      const pause=b.trial&&!b.trial.checked&&['暂停','待调整','待复核','执行待核实'].includes(b.trial.status);
      if(contactStopped(c))lines.push('按您的要求，暂停发券和试用安排。未经您同意，我们不会再主动联系。');
      else if(pause&&f.assessment.reason!=='decline')lines.push('当前安排',b.trial.status+'。双方核对实际情况后，再决定是否重新安排试用。');
      if(!contactStopped(c)&&!b.trial?.checked&&(!pause||f.assessment.hold))lines.push('本次建议',sc.trial_proposal.headline,sc.trial_proposal.plan);
      if(!f.assessment.hold&&!pause){
        lines.push('操作方式');
        if(f.coupon_confirmed)lines.push('顾客扫码登记。店员在独立网页建券、设置有效期并向选定会员发放。');
        else lines.push('发券能力待核实。');
        if(f.manual_confirmed)lines.push('顾客回店后，店员可在网页手动核销，仍需按门店流程结账。');
        lines.push('收银端自动抵扣尚未验证，需核实品牌、软件版本和接口权限。');
      }
      if(b.trial?.checked&&!f.assessment.hold){
        const {status,group,scope,start,slot,method,metrics,stop,date}=b.trial;
        lines.push('已确认的试用安排',status+'　'+group+'　'+scope,start+'　'+slot,method,'观察内容　'+metrics,'暂停条件　'+stop);
        if(date)lines.push('回访日期　'+date);
      } else if(!f.assessment.hold&&!pause)lines.push('具体试用安排以双方确认为准。');
    }
    const title=(c.derivedName?'':c.name+'　')+(isChain(c)?'试点讨论稿':'门店拜访简版');
    modal('客户简版',`<p class="muted">${contactStopped(c)?'店主已要求停止联系。请勿主动发送此页或安排回访。':'分享前请核对客户名称和已确认的安排。'}</p>
      <article class="customer-view"><h2>${esc(title)}</h2>${lines.map(x=>`<p>${esc(x)}</p>`).join('')}</article>
      <div class="two mt"><button id="plain" class="btn">下载客户简版</button><button id="customerPrint" class="btn primary">打印或存 PDF</button></div>`);
    el('#plain').onclick=()=>download('行访_客户简版.txt',[title,'',...lines].join('\n'),'text/plain');
    el('#customerPrint').onclick=()=>{
      const area=el('article').cloneNode(true);
      area.id='printed';panel.close();document.body.append(area);
      window.addEventListener('afterprint',()=>area.remove(),{once:true});window.print();
    };
  }
  // Export the same current commitments to print and Markdown, ahead of the prep notes.
  function handoff(c){
    const b=book(c), t=b.trial, visit=b.plan, latest=b.reviews[0];
    const items=b.tasks.filter(x=>!x.done&&!x.withdrawn).sort((x,y)=>(x.date||'').localeCompare(y.date||''));
    const lines=[];
    if(contactStopped(c))lines.push('停止联系　未经店主同意，请勿按旧计划致电或上门。已有事项仅供内部复核。');
    if(t)lines.push(['试用状态',t.status,t.checked?t.group:'',t.checked?t.scope:''].filter(Boolean).join('　'));
    if(latest)lines.push([latest.visited,latest.progress?'沟通进展':'回访决定',latest.decision,latest.feedback].join('　'));
    if(!contactStopped(c)&&visit&&!visit.done)lines.push([visit.review?'拜访待复核':'计划拜访',visit.date,visit.time,visit.purpose].filter(Boolean).join('　'));
    if(items.length){
      const first=items.find(t=>!t.review)||items[0];
      lines.push([contactStopped(c)?'仅供内部复核':first.review?'先复核旧待办':'下一步',first.date,first.owner,first.task].join('　'));
      if(items.length>1)lines.push('另有 '+(items.length-1)+' 项，详见计划和待办。');
    }
    return lines;
  }
  function markdown(c,history=true){
    const b=c.book;if(!b)return '';
    const events=history&&b.events.length?['## 拜访与回访记录',...b.events.map(x=>x.at+'　'+x.type+'\n\n'+x.detail)]:[];
    return [b.plan||b.tasks.length||b.trial?'## 计划和待办':'',b.plan?[b.plan.done?'已完成':contactStopped(c)?'暂停拜访':'计划',b.plan.date,b.plan.time,b.plan.purpose,b.plan.contact,b.plan.review?'待复核':''].filter(Boolean).join('　'):'',
      ...b.tasks.map(t=>'- ['+(t.done?'x':' ')+'] '+[t.date,t.owner,t.kind,!t.done&&contactStopped(c)?'仅供内部复核':t.review?'待复核':'',t.withdrawn?'已取消':'',t.task].filter(Boolean).join('　')),
      ...trialLines(b.trial),...events]
      .filter(Boolean).join('\n\n');
  }
  return {today,contactStopped,outcomeNote,handoff,book,plan,todo,meetingTask,fromFollow,toggle,invalidate,review,finishVisit,trial,log,record,customer,markdown};
};
