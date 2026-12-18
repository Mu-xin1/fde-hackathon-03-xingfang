/* Black-box workflows against a clean local instance or this project's public edition.
   Uses only synthetic examples. No browser profile, stored credentials or real customer data. */
'use strict';
const {chromium,webkit}=require('playwright');
const useWebkit=process.env.ENGINE==='webkit';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const addr=new URL(process.argv[2]||'http://127.0.0.1:8765/');
const live=addr.origin==='https://xingfang-sales-visit-03.cool-ai-7336.chatgpt.site';
if(!live&&!(addr.protocol==='http:'&&['localhost','127.0.0.1'].includes(addr.hostname)))throw Error('仅用于本机或行访公开站点。');
const folder=fs.mkdtempSync(path.join(process.env.CHECK_DIR||os.tmpdir(),'xingfang-'));
const model=JSON.parse(fs.readFileSync(path.join(__dirname,'..','data','public.json'),'utf8'));
const stamp=d=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const today=stamp(new Date()),later=stamp(new Date(Date.now()+86400000)),prior=stamp(new Date(Date.now()-86400000));
const future=stamp(new Date(Date.now()+9*86400000));
const results={when:new Date().toISOString(),origin:addr.origin,engine:useWebkit?"webkit":"chromium",roles:[]};
let current;
const note=(title,data)=>{console.log('PASS '+title);current.checks.push({title,...data});};
const copy=v=>JSON.parse(JSON.stringify(v));
const upload=(name,body,mimeType='text/csv')=>({name,mimeType,buffer:Buffer.from(body,'utf8')});
const report=()=>fs.writeFileSync(path.join(folder,'report.json'),JSON.stringify(results,null,2));
const csv=`门店编号,会员编号,订单时间,实付金额,POS,订单编号,订单状态
01,A12,2026-11-01 12:00:00,10,A,T1,完成
02,B33,2026-11-10 13:30:00,16,B,T2,已支付
01,A18,2026-11-11 12:00:00,30,A,T3,完成
02,B35,2026-11-20 14:00:00,6,B,T4,完成
02,B35,2026-11-20 15:00:00,12,B,T5,部分退款
02,B35,2026-11-20 15:00:00,12,B,T5,部分退款
03,A18,2026-11-25 10:00:00,12,A,T6,完成
01,A18,2026-12-01 10:00:00,10,A,T7,完成
01,A18,2026-11-30 10:00:00,20,A,T8,全额退款
01,,2026-11-22 10:00:00,5,A,T9,完成`;
const map='POS,会员编号,统一会员编号\nA,A12,U1\nB,B33,U1\nA,A18,U2\nB,B35,U3';
const bakery='小巷面包店希望附近学生下周再次消费，愿意试用。只给五分钟。午间高峰有两名店员，其中一人可以操作网页核销。';
const noGo='小巷面包店希望附近学生下周再次消费。午休高峰只有一人，没空切网页。店员下午有空，但学生只在午休来。';
const decline='小巷面包店午间高峰有两名店员。老板明确拒绝发券，希望先算清每个面包的毛利。';
const newChain='面包连锁共十八家门店，计划先选两家试点，有两套POS，会员编号独立。';
async function session(browser,role,width,fn){
  const ctx=await browser.newContext({viewport:{width,height:width<600?844:918},locale:'zh-CN',timezoneId:'Asia/Shanghai',acceptDownloads:true,
    isMobile:width<600,hasTouch:width<600});
  const p=await ctx.newPage(),errors=[],writes=[],unexpected=[];
  current={role,width,checks:[],errors,writes,unexpected};results.roles.push(current);
  p.on('pageerror',e=>errors.push(e.message));
  let platformChecks=0;
  // Count the host's browser check separately. Never exclude application or worker writes.
  ctx.on('request',r=>{
    if(!/^https?:/.test(r.url()))return;
    const url=new URL(r.url());
    if(url.origin!==addr.origin)unexpected.push(url.origin);
    if(r.method()==='GET'||r.method()==='HEAD'){
      if(live&&url.search&&!url.pathname.startsWith('/cdn-cgi/'))unexpected.push('query:'+url.pathname);
      return;
    }
    let child=false;
    try{child=r.frame()!==p.mainFrame()&&r.frame().parentFrame()===p.mainFrame();}catch{}
    if(live&&child&&r.resourceType()==='xhr'&&url.origin===addr.origin&&r.method()==='POST'&&
       /^\/cdn-cgi\/challenge-platform\/h\/[^/]+\/jsd\/oneshot\//.test(url.pathname))platformChecks++;
    else writes.push(url.pathname.startsWith('/cdn-cgi/')?'host-check':url.pathname);
  });
  p.on('dialog',d=>d.accept());
  const pageBy=s=>p.locator(s).first(),wait=s=>pageBy(s).waitFor({state:'visible'});
  const click=s=>pageBy(s)[width<600?'tap':'click']();
  const fill=(s,v)=>pageBy(s).fill(v),choose=(s,v)=>pageBy(s).selectOption({label:v});
  const txt=s=>pageBy(s).innerText();
  const has=(s,t)=>p.locator(s).filter({hasText:t}).first().waitFor({state:'visible'});
  const field=key=>'dialog [name="'+key+'"]';
  const form=async values=>{for(const [k,v] of Object.entries(values))await fill(field(k),v);};
  const submit='dialog form button[type=submit]',closed=()=>p.locator('dialog').waitFor({state:'hidden'});
  async function snapshot(name,fullPage=false){
    assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth+1),'页面过宽 '+name);
    const dialog=pageBy('dialog[open]');
    if(await dialog.count())assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1),'弹窗过宽 '+name);
    if(process.env.SCREENSHOTS!=='0')await p.screenshot({path:path.join(folder,role+'-'+name+'.png'),fullPage});
  }
  async function read(s){
    const [dl]=await Promise.all([p.waitForEvent('download',{timeout:9000}),click(s)]);
    assert.equal(await dl.failure(),null);
    const raw=fs.readFileSync(await dl.path(),'utf8');
    if(process.env.KEEP_SAMPLES==='1')fs.writeFileSync(path.join(folder,role+'-'+path.basename(dl.suggestedFilename())),raw);
    return raw;
  }
  async function download(s){
    await click('#export');const t=await read(s);await click('dialog .close');return t;
  }
  async function snap(){return JSON.parse(await download('#snap'));}
  async function add(note,name){
    await click('#new');
    if(name)await fill('#cname',name);
    await fill('#note',note);
    if(await pageBy('#plannedDay').count())await fill('#plannedDay',today);
    await click('#commit');await closed();await wait('#simulate');
  }
  async function edit(note){
    await click('#edit');await fill('#note',note);await click('#commit');await closed();await wait('#actions button');
  }
  async function demo(start,blocked=false){
    const submitDemo='dialog form button.primary';
    await click(start);await fill('#member','测试顾客');await click(submitDemo);
    await fill('#ticketName','次周到店体验券');await fill('#days','8');await click(submitDemo);
    await has('dialog','待使用');
    assert.equal(await pageBy('#slot option:nth-child(2)').evaluate(n=>n.disabled),blocked);
    await snapshot('coupon-'+Number(blocked));await click(submitDemo);
    await has('dialog','不能重复核销');await click(submitDemo);await closed();
  }
  async function uploadJson(payload,filename){
    await click('#upload');await p.locator('#json').setInputFiles(upload(filename,JSON.stringify(payload),'application/json'));
    await click('#applyFile');
  }
  const openAccount=async name=>{
    await click('[data-tab=home]');await fill('#filterName',name);
    await click('#accounts .company');await wait('#actions button');
  };
  const firstTime=Date.now();
  p.setDefaultTimeout(live?26000:10000);
  try{
    const response=await p.goto(addr.href,{timeout:45000,waitUntil:'domcontentloaded'});
    assert(response.ok(),'HTTP '+response.status());assert.equal(new URL(p.url()).origin,addr.origin);
    await wait('#accounts');
    current.firstPaintMs=Date.now()-firstTime;
    current.deviceMode=await p.evaluate(()=>!!window.browserApi);
    if(live)assert(current.deviceMode);
    if(current.deviceMode)await p.waitForFunction(()=>document.body.dataset.ready==='yes',null,{timeout:65000});
    current.readyMs=Date.now()-firstTime;
    await wait('#suggestions [data-suggest]');
    await snapshot('home');assert.equal(await p.locator('#accounts .company').count(),current.deviceMode?2:4);
    await fn({p,pageBy,click,wait,has,fill,choose,field,form,submit,closed,txt,snapshot,download,read,snap,add,edit,demo,uploadJson,openAccount});
    assert.deepEqual(errors,[],'浏览器错误');
    if(current.deviceMode)assert.deepEqual(writes,[],'在线版出现未识别写请求');
    assert.deepEqual(unexpected,[],'出现其他来源请求');
    note('独立会话、布局和网络检查',{writeCount:writes.length,platformChecks});
  }catch(e){
    current.failure=e.message;
    console.error('FAIL',role,e.stack, (await txt('body')).slice(-480));
    await p.screenshot({path:path.join(folder,role+'-failure.png')}).catch(()=>{});
    throw e;
  }finally{
    current.elapsedMs=Date.now()-firstTime;report();await ctx.close();
  }
}

async function seller({p,pageBy,click,wait,has,fill,choose,field,form,submit,closed,txt,snapshot,download,read,snap,add,edit,demo,openAccount}){
  await add(bakery,'小巷面包店');
  await has('#guidance','学生');await has('#clock','05:00');
  await click('.prepare summary');await has('.prepare','有试用意向');await click('#verifyFacts');await snapshot('preparation');
  await click('#start');await fill('[data-prompt="0"]','学生通常放学后来店');
  await click('#next');await demo('#openDemo');await has('#voucher','已核销');
  await fill('#ask input','这套东西自己打折吗？');await click('#ask button');await has('[data-similar]','自动减钱');
  await click('[data-similar]');await has('#answers','销售已确认意图');await has('#answers','没有验证结果');
  assert((await txt('#answers')).includes('这套东西自己打折吗？'));
  await fill('#ask input','老板问结账会自动减钱吗？价格多少？');await click('#ask button');await has('#answers','接口权限');
  await click('#answers details:first-child [data-create-task]');await form({owner:'售前同事',date:today});await click(submit);await closed();
  await fill('#schedule [name=task]','店主确认回店时间与店员分工');await fill('#schedule [name=owner]','小许');await fill('#schedule [name=date]',later);
  await fill('#schedule [name=notes]','内部演练编号 XF-063');await click('#schedule button');await has('#saved','已保存');
  await p.reload();await has('#voucher','已核销');await has('#timeline','2');
  await click('[data-tab=home]');await has('.agenda','售前同事');await has('.accounts','小巷面包店');
  await snapshot('agenda',true);
  await click('[data-bucket=verify]');await has('.agenda','售前同事');assert(!(await txt('.agenda')).includes('小许'));
  await click('.agenda .task-mark');await has('.agenda','已完成');await click('[data-bucket=next]');
  await click('.task-list .task-title');await form({owner:'新负责人'});await click(submit);await closed();await has('.task-list','新负责人');
  await openAccount('小巷面包店');assert.equal(await pageBy('#schedule [name=owner]').inputValue(),'新负责人');
  note('单店新建、五分钟准备、模拟发券与核销、问答转待办、刷新、筛选和交接');
  await click('#trial');await choose(field('status'),'已约定');await click(submit);await has('dialog .error','补齐');
  await form({goal:'观察学生下周是否回店',group:'附近学生',scope:'一款面包，20 位会员',slot:'放学后',start:today,method:'收银自动抵扣',shop:'店长',owner:'小许',date:later});
  await click(field('confirmed'));await click(submit);await has('dialog .error','尚无验证');
  await form({method:'店员在网页手动核销，收银员按原有方式结账。'});
  assert(!await pageBy(field('confirmed')).isChecked());await click(field('confirmed'));
  await click(submit);await closed();await has('#trial','已约定');
  await click('#customerView');const external=await read('#plain');
  assert(external.includes('一款面包')&&external.includes('回访日期'));
  for(const word of ['内部演练编号','XF-063','售前同事','主管点评','客户原话','小许'])assert(!external.includes(word),word);
  await snapshot('external');await click('dialog .close');
  const before=await snap();assert(before.book.trial.checked&&before.follow.reviewed&&before.demo.redeemed);
  await click('#endVisit');await form({summary:'只试一款面包，先看人手能否承受'});await click(submit);await closed();
  await click('[data-tab=home]');await click('[data-bucket=today]');assert.equal(await p.locator('.date-tile').count(),0);
  await p.locator('.task-row').filter({hasText:'回访试用结果'}).locator('[data-done]').first().click();
  await wait('#reviewEditor');await choose(field('execution'),'已执行');
  await form({used:'4'});await has('#observed','还可核对观察周期');await has('#observed','无法证明复购增长');
  await form({period:'首次登记后七天',base:'12',repeat:'15',used:'4',feedback:'顾客回来但排队变长',load:'店员反馈找券耗时',cost:'扣减后毛利接近预算底线'});
  await click(submit);await has('dialog .error','大于');await form({repeat:'3'});await click(submit);await has('dialog .error','来源');
  await form({source:'店主核对订单',date:later,task:'改时段前核对客流和店员分工'});await choose(field('decision'),'调整');
  await snapshot('review');await click(submit);await closed();await openAccount('小巷面包店');
  await has('#trial','待调整');await has('.activity-note','排队变长');await click('.activity-note summary');
  await has('.activity-note','首次登记后七天');await has('.activity-note','其中 3 人再次消费');await has('.activity-note','核销 4 张券');await snapshot('outcome',true);
  await click('#review');await form({visited:prior,feedback:'补录上周初访'});await choose(field('decision'),'暂停');await click(submit);await closed();
  await has('#trial','待调整');await has('.activity-note','排队变长');await click('#customerView');
  assert(!(await txt('.customer-view')).includes('已确认的试用安排'));await click('dialog .close');
  const md=await download('#md');
  for(const word of ['首次登记后七天','补录上周初访','单次观察无法证明复购增长','学生通常放学后来店','再次消费 3','核销 4','店员反馈找券耗时','新负责人','店主核对订单','待调整','只试一款面包'])assert(md.includes(word),word);
  note('试用确认校验、内部与客户版隔离、回访数据来源、调整与纪要',{observed:{base:12,repeat:3,coupons:4}});
  await edit(noGo);await has('.visit-goal','目标顾客不在店');await has('#trial','待复核');await click('#trial');
  assert.equal(await p.locator('dialog [name=status] option').count(),2);await click('dialog .close');
  await click('#timeline');await click('#newTask');await form({task:'新条件下的核实事项',owner:'门店销售',date:today});await click(submit);await closed();
  await click('#diff summary');if(!await pageBy('#restore').isVisible())await click('#diff summary');
  await click('#restore');await has('.brief','只给五分钟');await has('#toast','已恢复上次材料');await has('#guidance','学生');
  await p.reload();await wait('#timeline');const restored=await snap();
  assert.equal(restored.book.reviews[0].repeat,'3');assert(restored.book.tasks.some(t=>t.task==='新条件下的核实事项'&&t.review));
  assert.equal(restored.book.trial.status,'待复核');
  await edit(decline);await has('.visit-goal','尊重');await click('#trial');assert.equal(await p.locator('dialog [name=status] option').count(),2);
  await click('dialog .close');await click('#customerView');const held=await read('#plain');assert(held.includes('毛利')&&!held.includes('XF-063'));
  await click('dialog .close');
  await openAccount('茶饮店');const separate=await snap();
  assert.equal(separate.book.tasks.length,0);assert(!JSON.stringify(separate).includes('小巷面包店'));
  note('客群时段不合、拒绝且担心毛利、恢复旧材料不回滚回访和待办、客户隔离');
  await add('咖啡店想让学生放学后再来。店主只给90秒，午高峰只有一人，无法手动核销。下午三点有人操作。','街角咖啡');
  await has('#clock','01:30');
  await click('#trial');await choose(field('status'),'已约定');
  await form({group:'学生',goal:'了解次周是否回店',scope:'一款咖啡',slot:'下午三点',start:later,method:'店员在网页手动核销',shop:'店主',owner:'本人',date:future});
  await click(field('confirmed'));await click(submit);await closed();
  await click('#trial');assert(await pageBy(field('confirmed')).isChecked());
  await form({slot:'12:00至13:00',method:'午高峰由当班店员网页手动核销，按门店流程收款'});
  assert(!await pageBy(field('confirmed')).isChecked());await click(field('confirmed'));await click(submit);
  await has('dialog .error','没有高峰核销条件');await click('dialog .close');
  await click('#review');await form({feedback:'内部核对接口，尚未执行',task:'内部补充接口核对记录',date:later});
  await has('#reviewNotice','不变');await click(submit);await closed();
  await p.reload();await wait('#review');const progress=await snap(),book=progress.book;
  assert.equal(book.trial.date,future);assert.equal(book.trial.status,'已约定');
  assert(!book.tasks.find(t=>t.id===book.trial.taskId).done);
  assert(book.tasks.some(t=>t.kind==='核实'&&t.task==='内部补充接口核对记录'&&t.date===later));
  await click('#customerView');const share=await read('#plain');
  assert(share.includes(future)&&!share.includes('内部')&&!share.includes('午高峰由当班'));await click('dialog .close');
  await fill('#ask input','试用就算了，别再来店里推销了。');await click('#ask button');await has('#answers','不安排试用');
  await click('[data-include]');await click('#commit');await closed();await has('.visit-goal','尊重');
  await click('#customerView');assert(!(await read('#plain')).includes('已确认的试用安排'));await click('dialog .close');
  await edit('咖啡店想让附近学生隔周回店。午间高峰有两人，没有人负责核销。');
  const short=(await snap()).materials.single_store_cards[0];
  assert(short.extracted_facts.manual_redeem_blocked&&!short.extracted_facts.peak_confirmed);
  await click('#trial');await has('#trialEditor','高峰不安排手动核销');await click('dialog .close');
  await edit('咖啡店愿意试用，先看这笔账算不算得过来。高峰两人可以核销。');
  await has('.visit-goal','赚多少');
  await fill('#ask input','之前想试用，店主明确不希望再被联系。之前问的报价和上线时间也算了。');
  await click('#ask button');await has('#answers','不安排试用');
  assert(!/再给您|请商务|确认排期|转产品/.test(await txt('#answers')));
  await click('[data-include]');await click('#commit');await closed();await has('.visit-goal','尊重');
  const stopped=await snap();
  assert.equal(stopped.materials.single_store_cards[0].extracted_facts.assessment.reason,'decline');
  const stoppedDoc=await download('#md');
  assert(stoppedDoc.includes('店主另行同意')&&stoppedDoc.includes('停止联系'),'交接应注明已要求停止联系');
  await click('#customerView');await has('dialog .muted','请勿主动发送');const declineCopy=await read('#plain');
  assert(declineCopy.includes('暂停发券')&&!/重新安排试用|已确认的试用安排|再决定|核对接口/.test(declineCopy));await click('dialog .close');
  await click('[data-tab=home]');await has('#accounts','停止联系');await has('.task-list','停止联系');
  assert.equal(await p.locator('.accounts .date-tile').count(),0,'停止联系后旧计划不计入今日拜访');
  await click('[data-bucket=next]');assert(!(await txt('.task-list')).includes('街角咖啡'));
  await click('[data-bucket=verify]');await has('.task-list','街角咖啡');await snapshot('do-not-contact');
  await click('#accounts .company:has-text("街角咖啡")');await click('#endVisit');
  assert.equal(await p.locator(field('result')).inputValue(),'暂不推进');await click('dialog .close');
  await click('#timeline');await click('#newTask');
  assert((await txt('#todoEditor')).includes('停止联系'),'新增待办也要提示店主已要求停止联系');
  await form({task:'内部核对终止原因',owner:'主管'});await click(submit);await closed();
  const afterStop=await download('#md');
  const summary=afterStop.split('## 当前进展')[1].split('##')[0];
  assert(summary.includes('仅供内部复核')&&!/^(?:下一步|计划拜访|拜访待复核)　/m.test(summary),'停止联系后交接单不得指示上门');
  assert(afterStop.includes('内部核对终止原因'));
  note('短时沟通、时段和操作交叉约束、提前沟通保留回访、无人负责核销、成本顾虑和现场拒绝联系写回');
}

async function judge({p,pageBy,click,wait,has,fill,choose,field,form,submit,closed,txt,snapshot,download,read,snap,add,edit,demo,uploadJson}){
  await click('.empty-line [data-open]');await has('#clock','03:00');await snapshot('store',true);
  const publicCard=await snap();assert.equal(publicCard.payload.visit_records[0].text,model.visit_records[0].text);
  assert.equal(publicCard.materials.single_store_cards[0].trial_proposal.badge,'先确认分工');
  await click('[data-tab=coach]');await wait('[data-coach=demo]');await demo('[data-coach=demo]');
  const text='.coach-shell textarea';
  const answer=async phrase=>{await fill(text,phrase);await click('[data-coach=send]');};
  await answer('顾客扫码登记，店员在独立网页建券、设有效期、选会员发放。回来时在网页手动核销。');
  await has('.coach-thread',model.training_prompt.text);
  await answer('自动减钱还没有验证。请问您用什么品牌、什么版本，厂商有开放接口权限吗？');
  await has('.coach-progress','3 / 3');await answer('先选一款茶饮，回访时核对熟客回来的人数。高峰照常手动核销。约一周小范围试用。');
  await wait('.coach-result');
  const old=(await snap()).coach.attempt;
  assert(old.demoDone);assert.equal(old.score.checkpoints[2].status,'PASS');
  await snapshot('coach',true);
  await click('[data-tab=store]');await click('#edit');await click('#mutate');
  await p.waitForFunction(()=>document.querySelector('#note').value.includes('高峰时只有一人'));
  await click('#commit');await closed();await has('#diff','同一回答');
  const changed=await snap();
  assert.equal(changed.comparison.before.checkpoints[2].status,'PASS');assert.equal(changed.comparison.after.checkpoints[2].status,'FAIL');
  assert.equal(changed.comparison.before.checkpoints[2].status,old.score.checkpoints[2].status);
  assert.equal(changed.comparison.answer,old.messages.filter(m=>m.role==='seller').map(m=>m.text).join('\n'));
  assert(!changed.coach.attempt);assert.equal(changed.materials.single_store_cards[0].extracted_facts.peak_staff_count,1);
  await snapshot('changed');await demo('#simulate',true);
  const output=await download('#md');assert(output.includes('同一回答')&&output.includes('避开高峰'));
  await click('[data-tab=coach]');await fill(text,'系统自己打折，主流收银机都接过，三天就能上线。高峰一人照样可以操作网页。');
  await click('[data-coach=finish]');await wait('.coach-result');await has('.coach-review','三天就能上线');
  const bad=(await snap()).coach.attempt;
  assert.deepEqual([0,2,3].map(i=>bad.score.checkpoints[i].status),['FAIL','FAIL','FAIL']);
  await click('[data-coach=again]');await fill(text,'收银系统版本能给我看看吗？我先核实接口权限再答复。');await click('[data-coach=finish]');
  await wait('.coach-result');assert((await snap()).coach.previous.score);
  note('公开样例两人改一人、三轮实操、同句复评、拦截高峰核销、承诺纠错和重练',{old:'PASS',changed:'FAIL'});
  await click('[data-tab=chain]');await has('.pilot-source','模拟订单');
  const initial=(await snap()).pilot.calculation.result;
  assert.equal(initial.mode,'pos');assert.deepEqual(initial.groups.map(g=>[g.repeat,g.members]),[[1,3],[1,3]]);
  await click('[data-do=map]');await has('.pilot-metrics','60.0%');await snapshot('chain',true);
  await fill('[data-field=owner]','总部运营');await fill('[data-field=notes]','确认退款口径');await fill('[data-field=due]',later);await click('[data-task="0"]');
  await click('[data-do=assign]');await click(submit);await closed();
  await click('[data-role=it]');await fill('[data-field=owner]','总部技术');await fill('[data-field=notes]','补齐脱敏映射表');await fill('[data-field=due]',today);
  await click('[data-do=assign]');await click(submit);await closed();
  await click('[data-do=assign]');await click(submit);await closed();
  const ops=await snap();assert.equal(ops.book.tasks.length,2);assert.equal(ops.pilot.roles.ops.owner,'总部运营');assert.equal(ops.pilot.roles.it.owner,'总部技术');
  await click('#customerView');const outside=await read('#plain');assert(outside.includes('自然月')&&outside.includes('门店编号'));
  assert(!outside.includes('总部技术')&&!outside.includes('模拟映射')&&!outside.includes('补齐脱敏映射表'));
  await click('dialog .close');
  const meeting=await download('#md');
  for(const term of ['确认退款口径','总部技术','补齐脱敏映射表','60.0%','约定完成日'])assert(meeting.includes(term),term);
  note('公开连锁分组与映射、双角色交接、重复转待办不重建、内外纪要分离',{grouped:['1/3','1/3'],mapped:'3/5'});
  const broken=copy(model);broken.visit_records[0].text='';
  await uploadJson(broken,'broken.json');await has('dialog .error','客户');await click('dialog .close');
  assert.equal((await snap()).key,ops.key);
  const custom=copy(model);
  custom.visit_records=[{...custom.visit_records[1],id:'X77',text:newChain},{...custom.visit_records[0],id:'X02',text:bakery},
    {...custom.visit_records[0],id:'X61',text:decline}];
  const fixture=name=>fs.readFileSync(path.join(__dirname,'..','retest',name),'utf8');
  assert.deepEqual(custom,JSON.parse(fixture('retest.json')));
  assert.equal(fixture('orders.csv').trimEnd().replaceAll('\r\n','\n'),csv);
  assert.equal(fixture('mapping.csv').trimEnd().replaceAll('\r\n','\n'),map);
  await uploadJson(JSON.parse(fixture('retest.json')),'retest.json');await closed();await has('.pilot-facts','18 家');await has('.pilot-facts','2 家');await wait('.pilot-source');
  const orders=body=>p.locator('[data-upload=csv]').setInputFiles(upload('orders.csv',body));
  const mapping=body=>p.locator('[data-upload=map]').setInputFiles(upload('mapping.csv',body));
  await orders(fixture('orders_missing_fields.csv'));await has('.pilot-error','缺少');await has('.pilot-source','模拟订单');
  await orders(fixture('orders.csv'));await has('.pilot-source','orders.csv');await has('.pilot-metrics','0.0%');
  const group=(await snap()).pilot.calculation.result;assert.deepEqual(group.groups.map(g=>[g.repeat,g.members]),[[0,2],[0,2]]);
  assert.equal(group.duplicates,1);assert.equal(group.excluded['范围外'],2);
  await mapping(fixture('mapping_incomplete.csv'));await has('.pilot-error','未匹配');await has('.pilot-metrics','按 POS 分组');
  await mapping(fixture('mapping.csv'));await has('.pilot-metrics','33.3%');await click('.pilot-rules summary');
  await pageBy('[data-setting=refund]').selectOption('net');await has('.pilot-metrics','66.7%');
  await pageBy('[data-setting=dedup]').selectOption('days');await has('.pilot-metrics','33.3%');
  const setMonth=async value=>{
    const input=pageBy('[data-setting=month]');
    const fallback=await input.evaluate(n=>n.type==='text');
    await input.fill(value);
    if(fallback)await p.keyboard.press('Tab'); // Text-mode month commits on blur.
  };
  await setMonth('2026-12');await has('.pilot-metrics','0.0%');await has('.pilot-metrics','1 人消费');
  await setMonth('2026-11');await has('.pilot-metrics','33.3%');
  await click('.pilot-shops label:last-child');await has('.pilot-grid','与计划');await has('.pilot-metrics','66.7%');
  await snapshot('orders',true);
  const orderMd=await download('#md');assert(orderMd.includes('66.7%')&&orderMd.includes('与计划')&&!orderMd.includes('总部技术'));
  await edit('面包连锁共 18 家门店，考虑选 2 家试点。试点改为 4 家。有两套 POS，IT 尚不能确认跨系统会员号。');
  await has('.pilot-facts','4 家');await has('.pilot-source','模拟订单');assert(!(await txt('.pilot-root')).includes('orders.csv'));
  await edit('面包连锁共 2 家门店，选 8 家试点。一套 POS。');await has('.pilot-warn','超过门店总数');
  const invalid=await download('#md');
  assert(!invalid.includes('本次选定')&&!invalid.includes('确认 8 家试点门店'));
  await edit(model.visit_records[1].text+'经确认，本次改为 5 家试点。');await has('.pilot-facts','5 家');
  await click('[data-do=map]');await has('.pilot-metrics','80.0%');
  await edit('总部共 18 家店，选 2 家试点。各店会员编号独立，同一 POS 内也有同号不同人。两套 POS。');
  await has('.pilot-metrics','按门店分组');
  await orders('门店编号,会员编号,订单时间,实付金额,POS\nS1,007,2026-11-01 12:00,5,P\nS2,007,2026-11-04 12:00,8,P');
  await has('.pilot-source','orders.csv');const split=(await snap()).pilot.calculation.result;
  assert.deepEqual(split.groups.map(g=>[g.repeat,g.members]),[[0,1],[0,1]]);
  assert.equal(await p.locator('[data-do=loadmap]').count(),0);
  await edit('连锁共 30 家店，选 3 家试点，两套 POS，会员编号已统一。');await has('.pilot-metrics','33.3%');
  const template=fs.readFileSync(path.join(__dirname,'..','data','pilot_orders.csv'),'utf8');
  await orders(template);await has('.pilot-source','orders.csv');await has('.pilot-metrics','33.3%');
  await edit('总部共 30 家店，选 3 家试点，运营只认自然月内至少三笔有效订单的去重会员。');
  await has('.pilot-warn','口径有冲突');assert.equal(await p.locator('.pilot-metrics').count(),0);
  note('明确更正选店后四人复购、同 POS 各店重号、统一号重传结果一致、拜访指标冲突暂缓出数');
  note('异常输入不覆盖、多客户换序、中文店数、会员映射缺失、跨月、退单、同日多单、越界门店和非法范围',{initial:'0/2 + 0/2',mapped:'1/3',net:'2/3',days:'1/3',expanded:'2/3'});
  await click('[data-tab=store]');await has('#clock','05:00');await has('#guidance','学生');const rec=await snap();assert.equal(rec.payload.visit_records[0].id,'X02');
  await p.locator('#customer').selectOption({index:1});await has('.visit-goal','尊重');
  await fill('#ask input','能给我先打折发券试试吗？');await click('#ask button');await has('#answers','不安排试用');
  const cur=JSON.parse(await download('#input'));assert.equal(cur.visit_records[0].id,'X61');assert(!JSON.stringify(cur).includes('X02'));
  await edit('面包店希望附近学生下周回来买东西，高峰有两名店员，老板必须自动抵扣才考虑试用。');await has('.visit-goal','自动抵扣');
  await click('#edit');await p.locator('#editor details summary').click();
  await fill('[data-card="0"]','新资料尚未证实会员登记和网页发券。');await click('#commit');await closed();
  assert(await pageBy('#simulate').isDisabled());
  await click('#regen');await wait('#simulate');assert(await pageBy('#simulate').isDisabled());
  const priorCount=await p.locator('#customer option').count();
  await click('#upload');await click('#newSample');await closed();await has('#clock','03:00');await has('.brief','样例副本');
  assert.equal(await p.locator('#customer option').count(),priorCount+1);
  assert.deepEqual((await snap()).payload.visit_records,[model.visit_records[0]]);
  await click('[data-tab=chain]');await has('.brief','样例副本');await has('.pilot-source','模拟订单');
  assert.deepEqual((await snap()).payload.visit_records,[model.visit_records[1]]);
  await p.evaluate(()=>{window.print=()=>{};});
  await click('#export');await click('#print');await p.emulateMedia({media:'print'});await wait('#printed');
  for(const term of ['门店编号','会员编号','订单时间','实付金额','范围外','复购率'])assert((await txt('#printed')).includes(term),term);
  await p.emulateMedia({media:'screen'});await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
  note('无损重载两类公开客户、打印核验字段与有效订单排除项');
  note('新 ID 自动切换、同类客户隔离、店主意愿及产品资料变更、下载当前输入和再次生成');
  const only=JSON.parse(fixture('one_person.json'));
  await uploadJson(only,'one_person.json');await closed();await has('.brief','无法手动核销');
  const one=await snap();assert(!one.coach.attempt);assert(!one.comparison);
  assert.equal(one.materials.single_store_cards[0].extracted_facts.peak_staff_count,1);
  assert.deepEqual(one.materials.single_store_cards,changed.materials.single_store_cards);
  const alternate=JSON.parse(fs.readFileSync(path.join(__dirname,'..','data','retest_sample_bakery.json'),'utf8'));
  await uploadJson(alternate,'retest_sample_bakery.json');await closed();await has('#clock','05:00');await has('.brief','吐司');
  await click('[data-tab=coach]');await fill(text,'顾客扫码入会，在独立网页发券。');await click('[data-coach=send]');
  await has('.coach-thread',alternate.training_prompt.text);
  await click('[data-tab=chain]');await has('.pilot-facts','45 家');await has('.pilot-facts','5 家');
  await click('[data-do=map]');await has('.pilot-metrics','80.0%');
  const doc=await download('#md');assert(doc.includes('45 家')&&doc.includes('80.0%')&&!doc.includes('30 家门店'));
  note('随包一人版和手工改写结论一致，替换烘焙店的练习和 45 选 5 的总部材料及试算');
  await edit('总共四十八家店，试点从原先五家改为两家。原有两套POS，现改为一套POS，但各店自己编会员号。');
  await has('.pilot-facts','48 家');await has('.pilot-facts','2 家');await has('.pilot-facts','1 套');
  await has('.pilot-metrics','按门店分组');await click('[data-role=it]');
  const corrected=await download('#md');
  assert(corrected.includes('48 家')&&corrected.includes('2 家')&&corrected.includes('按门店分组'));
  assert(corrected.startsWith('# 连锁总部 · ')&&!corrected.startsWith('# 总 · '),'数目不应当作客户名称');
  await click('[data-tab=store]');await wait('#simulate');await edit('果茶店希望附近学生下周再来。高峰就我一人，不可以手工验券。');
  const blocked=(await snap()).materials.single_store_cards[0].extracted_facts;
  assert.equal(blocked.peak_staff_count,1);assert(!blocked.peak_manual_feasible&&blocked.manual_redeem_blocked);
  await has('.brief','不可以手工验券');await click('#trial');await has('#trialEditor','高峰不安排手动核销');await click('dialog .close');await demo('#simulate',true);
  await edit('果茶店希望附近学生下周再来。午间高峰两人，可以手工验券吗？');
  await click('#trial');assert.equal(await p.locator('dialog [name=status] option:has-text("已约定")').count(),0);
  await click('dialog .close');await edit('果茶店午间有两位店员，不拒绝发券，但先看怎么操作。');
  assert.equal((await snap()).materials.single_store_cards[0].trial_proposal.badge,'先确认分工');
  await snapshot('plain-language');
  await uploadJson(JSON.parse(fixture('retest.json')),'同名复测.json');await closed();await wait('.pilot-source');
  await click('[data-tab=home]');await fill('#filterName','小巷面包店');
  await has('#accounts .company','小巷面包店 · X02 · 第1份');await has('#accounts .company','小巷面包店 · X02 · 第2份');
  await has('#accounts .company','小巷面包店 · X61');
  await click('#planPick');await has('.pick-client','小巷面包店 · X02 · 第2份');
  await click('.pick-client button:has-text("X61")');await has('#planEditor','小巷面包店 · X61');
  await click('dialog .close');await click('#addTask');
  const choices=await p.locator('dialog [name=client] option').allTextContents();
  assert(choices.some(s=>s.includes('小巷面包店 · X61'))&&choices.some(s=>s.includes('小巷面包店 · X02')));
  await p.locator('dialog [name=client]').selectOption({label:choices.find(s=>s.includes('X61'))});
  assert((await txt('#todoEditor')).includes('小巷面包店 · X61')&&await p.locator('#taskTarget').isVisible(),'同名待办应完整显示选中的归属');
  assert((await txt('#taskTarget')).includes('小巷面包店 · X61'));
  await form({task:'内部甲方测试核对毛利',owner:'销售店甲'});await click(submit);await closed();
  await p.reload();await wait('#accounts');await fill('#filterName','小巷面包店');
  await click('#accounts .company:has-text("X02"):has-text("第2份")');await wait('#simulate');
  const desktop=p.viewportSize();
  await p.setViewportSize({width:360,height:800});
  await snapshot('same-name-compact');
  assert((await txt('.brief small')).includes('小巷面包店 · X02 · 第2份'),'窄屏拜访记录应显示完整客户及份次');
  await p.setViewportSize(desktop);
  assert(!(await download('#md')).includes('内部甲方测试核对毛利'));
  await click('[data-tab=home]');await click('#accounts .company:has-text("X61")');await wait('#simulate');
  const memoX61=await download('#md');assert(memoX61.startsWith('# 小巷面包店 · X61')&&memoX61.includes('内部甲方测试核对毛利'));
  await click('#customerView');const plain=await read('#plain');await click('dialog .close');
  for(const internal of ['X61','X02','第1份','第2份','内部甲方测试核对毛利','销售店甲','同名复测.json'])assert(!plain.includes(internal),internal);
  await click('#edit');await fill('#cname','新街口门店');await click('#commit');await closed();await wait('#simulate');
  await edit('晚班有两位店员，店主想让附近学生下周再来。');
  assert.equal((await snap()).name,'新街口门店');
  note('无店名按角色及记录号识别，同名客户分开安排，手填店名保留');
  note('口头更正试点范围、收银系统换为一套但各店独立编号、拒绝与反问不能误判成许可');
  const spoken='茶饮店老板：“收银一直用得挺好，不想为了做活动换系统。附近写字楼的客人不少，我想让来过的人下周再买一杯。午休排队的时候只有两个人手，你先给我看看，发一张券、客人回来用掉它，店员到底要做几步？”';
  await add(spoken,'街边茶饮店');await click('.prepare summary');await has('.prepare','保留现有收银系统');
  const verbal=(await snap()).materials.single_store_cards[0].extracted_facts;
  assert(verbal.keep_existing_pos&&verbal.peak_staff_count===2&&!verbal.peak_confirmed);
  await click('#edit');await click('#mutate');
  await p.waitForFunction(()=>document.querySelector('#note').value.includes('高峰时只有一人'));
  const updated=await p.locator('#note').inputValue();
  assert(updated.endsWith('几步？”')&&!updated.includes('时候高峰'));
  await click('#commit');await closed();await has('#diff','避开高峰');
  const noStaff=(await snap()).materials.single_store_cards[0].extracted_facts;
  assert(noStaff.manual_redeem_blocked&&!noStaff.peak_confirmed&&noStaff.peak_staff_count===1);
  const revision='最新排班，高峰改为两人，安排一位店员专门核销。只给九十秒。下午三点再约。';
  await edit(updated+'\n'+revision);await has('#clock','01:30');
  const back=(await snap()).materials.single_store_cards[0].extracted_facts;
  assert(back.peak_staff_count===2&&back.peak_confirmed&&!back.manual_redeem_blocked);
  await has('#guidance','已有人能配合');await click('.prepare summary');
  await has('.prepare','专门核销');await snapshot('reconfirmed',true);
  await click('#edit');await click('#mutate');
  await p.waitForFunction(()=>!document.querySelector('#note').value.includes('专门核销'));
  await click('#commit');await closed();await has('#diff','避开高峰');
  await p.reload();await wait('#simulate');await has('#clock','01:30');
  const reverted=await snap(), refreshedFacts=reverted.materials.single_store_cards[0].extracted_facts;
  assert(refreshedFacts.peak_staff_count===1&&!refreshedFacts.peak_manual_feasible);
  assert(refreshedFacts.keep_existing_pos&&refreshedFacts.raw_text.includes('下午三点再约'));
  assert.equal(reverted.history[0].materials.single_store_cards[0].extracted_facts.peak_confirmed,true);
  const changedMemo=await download('#md');
  assert(changedMemo.includes('避开高峰')&&changedMemo.includes('下午三点再约'));
  note('任务书店主整段原话，核实收银要求，先双人再单人、明确复岗再改回单人，刷新保留时长和回访时段',{staff:[verbal,noStaff,back,refreshedFacts].map(f=>f.peak_staff_count),duration:refreshedFacts.time_minutes*60});
}
(async()=>{
  console.log('Evidence '+folder);
  const browser=useWebkit?await webkit.launch({headless:true}):await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,headless:true,args:['--disable-background-networking']});
  try{
    if(process.env.ROLE!=='judge')await session(browser,'seller',390,seller);
    if(process.env.ROLE!=='seller')await session(browser,'judge',1366,judge);
    console.log('SUCCESS');
  }finally{await browser.close();}
})().catch(()=>{process.exitCode=1;});

