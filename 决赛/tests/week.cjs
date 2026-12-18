/* One simulated week, in a new browser context. No host or operating-system clock changes. */
'use strict';
const {chromium,webkit}=require('playwright');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os');
const start=new URL(process.argv[2]||'http://127.0.0.1:8765/');
if(!['127.0.0.1','localhost','xingfang-sales-visit-03.cool-ai-7336.chatgpt.site'].includes(start.hostname))throw Error('请使用本机版或行访体验版。');
const home=fs.mkdtempSync(path.join(process.env.CHECK_DIR||os.tmpdir(),'week-'));
const point=day=>new Date('2026-11-'+day+'T14:30:00+08:00');
const note='小巷面包店希望附近学生下周再次消费，愿意试用。只给五分钟。午间高峰有两名店员，其中一人可以操作网页核销。';
console.log('Evidence '+home);
(async()=>{
  const browser=process.env.ENGINE==='webkit'?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN||undefined});
  const ctx=await browser.newContext({viewport:{width:430,height:932},locale:'zh-CN',timezoneId:'Asia/Shanghai',
    deviceScaleFactor:2,isMobile:true,hasTouch:true,acceptDownloads:true});
  let p;
  const errors=[];
  async function open(day) {
    if(p)await p.close();
    p=await ctx.newPage();
    p.setDefaultTimeout(14000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.clock.install({time:point(day)});
    await p.goto(start.href,{waitUntil:'domcontentloaded',timeout:48000});
    await p.waitForSelector('#accounts .company, #actions button',{timeout:42000});
    await p.locator('[data-tab=home]').tap();
    await p.waitForSelector('#accounts .company',{timeout:42000});
    if(await p.evaluate(()=>!!window.browserApi))await p.waitForFunction(()=>document.body.dataset.ready==='yes',null,{timeout:65000});
    assert.equal(await p.evaluate(()=>new Date().getDate()),day);
  }
  const first=s=>p.locator(s).first(),tap=s=>first(s).tap(),fill=(s,v)=>first(s).fill(v),expectText=(s,v)=>p.locator(s).filter({hasText:v}).first().waitFor({state:'visible'});
  const field=k=>'dialog [name="'+k+'"]';
  const choose=(k,label)=>first(field(k)).selectOption({label});
  async function form(o){for(const [k,v] of Object.entries(o))await fill(field(k),v);}
  async function save(){await tap('dialog form button[type=submit]');await p.locator('dialog').waitFor({state:'hidden',timeout:4800});}
  async function screen(s,name){
    if(process.env.SCREENSHOTS==='0')return;
    // Allow the browser's transient touch highlight to disappear before capturing.
    await p.waitForTimeout(500);
    await first(s).screenshot({path:path.join(home,name+'.png')});
  }
  const client=async()=>{
    await tap('[data-tab=home]');await fill('#filterName','小巷面包店');await tap('#accounts .company');await first('#trial').waitFor();
  };
  async function read(selector,filename){
    const [dl]=await Promise.all([p.waitForEvent('download'),tap(selector)]);
    const text=fs.readFileSync(await dl.path(),'utf8');
    if(process.env.KEEP_SAMPLES==='1')fs.writeFileSync(path.join(home,filename),text);
    return text;
  }
  try{
    await open(16);
    await tap('#new');await fill('#cname','小巷面包店');await fill('#note',note);
    await fill('#plannedDay','2026-11-16');await tap('#commit');await first('#simulate').waitFor();
    await tap('#arrange');await form({time:'15:00',purpose:'和店长确认学生放学后能否顺利用券',contact:'店长'});await save();
    await tap('[data-tab=home]');await tap('[data-bucket=today]');
    await expectText('.accounts','15:00');await screen('.accounts','visit');
    await tap('.accounts .company');await tap('#start');
    await fill('[data-prompt="0"]','学生通常放学后来店，店长可以核销');
    await tap('#next');await tap('#openDemo');await fill('#member','演示会员');
    await tap('dialog form button.primary');await fill('#ticketName','放学后回店券');await fill('#days','8');
    await tap('dialog form button.primary');await expectText('dialog','待使用');await screen('dialog','simulated-voucher');
    await tap('dialog form button.primary');await expectText('dialog','不能重复核销');await tap('dialog form button.primary');
    await tap('#trial');await choose('status','已约定');
    await form({goal:'看学生下周是否再次消费',group:'附近学生',scope:'一款面包，12 位会员',slot:'放学后',start:'2026-11-16',
      method:'店长在网页手动核销，收银员按原流程结账。',shop:'店长',owner:'小许',date:'2026-11-23',
      metrics:'回店人数、排队情况、单品毛利',stop:'排队变长或让利超出预算'});
    await tap(field('confirmed'));await save();await expectText('#trial','已约定');
    await tap('#customerView');await screen('article.customer-view','plan');
    const plan=await read('#plain','16_试用安排.txt');
    assert(plan.includes('2026-11-23')&&plan.includes('12 位会员')&&!plan.includes('小许')&&!plan.includes('演示会员'));
    await tap('dialog .close');await tap('#endVisit');
    await form({summary:'先试一款面包，周一复查回店与排队情况'});await save();
    console.log('PASS 16 日初访、模拟操作、确认试用及客户留存版');
    await open(19);await client();await expectText('#trial','已约定');
    await tap('#review');await choose('execution','暂时无法核实');
    await form({feedback:'目前只能查到用券张数，周一再核对回店人数'});await save();
    await tap('[data-tab=home]');await expectText('.agenda .task-list','回访试用结果');
    assert.equal(await p.locator('.agenda .task-list [data-done][aria-pressed=false]').count(),1);
    console.log('PASS 19 日中途沟通不关闭 23 日回访');
    await tap('.agenda .task-title');
    await form({date:'2026-11-22'});await tap('dialog form button[type=submit]');
    await expectText('dialog .error','店主');await tap('#confirmTrialDate');
    await form({date:'2026-11-21'});assert(!await first('#confirmTrialDate').isChecked());
    await tap('dialog .close');await client();await tap('#customerView');
    assert((await first('article.customer-view').innerText()).includes('2026-11-23'));
    await tap('dialog .close');
    console.log('PASS 修改关联待办日期需要店主确认，取消后客户约定不变');
    await tap('[data-tab=home]');
    for(const day of ['2026-11-24','2026-11-23']){
      await tap('.agenda .task-title');await form({date:day});await tap('#confirmTrialDate');await save();
      await client();await tap('#customerView');
      assert((await first('article.customer-view').innerText()).includes(day));
      await tap('dialog .close');await tap('[data-tab=home]');
    }
    console.log('PASS 双方确认后，客户简版和工作台同步改期');
    await open(20);await client();await tap('#review');await choose('execution','已执行');await expectText('#reviewNotice','不变');
    await form({period:'11 月 16 日至 19 日',used:'2',source:'店长手工记录',feedback:'试用已开始，人数等周一统一核实'});
    await save();await tap('[data-tab=home]');
    await expectText('.agenda .task-list','回访试用结果');
    assert.equal(await p.locator('.agenda .task-list [data-done][aria-pressed=false]').count(),1);
    console.log('PASS 20 日初步核销数据未提前关闭结果回访');
    await open(23);await expectText('.agenda .task-list','今天');
    await screen('.agenda','due');
    await tap('.agenda .task-list [data-done]');await choose('execution','已执行');
    await form({period:'11 月 16 日至 22 日',base:'12',repeat:'3',used:'4',source:'店主核对订单与用券记录',
      load:'找券耗时，放学后队伍变长',cost:'让利后毛利接近预算底线',feedback:'顾客回来，但等候时间变长。先缩小范围。',date:'2026-11-24',
      task:'和店长核对客流和核销分工，再决定是否调整时段',owner:'小许'});
    await choose('decision','调整');await expectText('#observed','3 人再次消费');await screen('#observations','observation');await save();
    await client();await expectText('#trial','待调整');await tap('.activity-note summary');
    await expectText('.activity-note','4 张券');await screen('.activity-note','decision');
    await tap('#customerView');const held=await read('#plain','23_待调整.txt');
    assert(held.includes('待调整')&&!held.includes('已确认的试用安排')&&!held.includes('毛利接近'));
    await tap('dialog .close');await tap('#export');const md=await read('#md','23_内部交接.md');
    for(const v of ['暂时无法核实','2026-11-23','2026-11-24','4 张券','3 人再次消费','小许','待调整'])assert(md.includes(v),v);
    const intro=md.split('## 现场核实')[0];
    assert(!md.includes('尚未约定')&&!md.includes('待确认草稿'));
    assert(intro.includes('核销分工')&&intro.includes('纪要导出')&&md.includes('确认回访改期'));
    assert(intro.includes('2026-11-24')&&intro.includes('小许')&&intro.includes('待调整'));
    await tap('dialog .close');await p.evaluate(()=>{window.print=()=>{};});
    await tap('#export');await tap('#print');await p.emulateMedia({media:'print'});
    const out=await first('#printed').innerText(),lead=out.split('开场')[0];
    assert(lead.includes('待调整')&&lead.includes('核销分工')&&lead.includes('2026-11-24'));
    assert(!out.includes('负责人待定')&&!out.includes('回访日期待定'));
    if(process.env.KEEP_SAMPLES==='1'&&process.env.ENGINE!=='webkit')
      await p.pdf({path:path.join(home,'23_打印纪要.pdf'),format:'A4',margin:{top:'17mm',bottom:'17mm',right:'18mm',left:'18mm'}});
    await p.emulateMedia({media:'screen'});await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    console.log('PASS 23 日复核、调整、旧约定撤下、工作与打印纪要');
    await open(25);await expectText('.agenda .task-list','核销分工');await tap('[data-bucket=late]');
    await expectText('.agenda','核销分工');await screen('.agenda','overdue');
    assert.equal(await p.locator('.agenda .task-list [data-done]').count(),1);
    await tap('.agenda .task-list [data-done]');await expectText('.agenda','已完成');
    assert.deepEqual(errors,[]);
    console.log('PASS 25 日逾期跟进与完成状态');
  }catch(e){
    await p?.screenshot({path:path.join(home,'error.png')}).catch(()=>{});
    console.error('Error',e.stack,(await p?.locator('body').innerText())?.slice(-310));process.exitCode=1;
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

