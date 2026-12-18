/* Synthetic inputs only. The default suite intercepts provider calls with a test double.
   "local" uses a loopback service you configured for inference. "invalid" performs exactly
   one connectivity test with a deliberately invalid, generated value and no visitor data. */
'use strict';
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const base=new URL(process.argv[2]||'http://127.0.0.1:8765/');
const mode=process.argv[3]||'intercept';
const isLocal=['localhost','127.0.0.1'].includes(base.hostname);
if(!isLocal&&base.href!=='https://xingfang-visit.pages.dev/')throw Error('Use only the approved site or a loopback origin.');
if(mode==='local'&&!isLocal)throw Error('Not a local model');
if(!['local','intercept','invalid'].includes(mode))throw Error('Unknown test mode');
const folder=fs.mkdtempSync(path.join(process.env.CHECK_DIR||os.tmpdir(),'advisor-'));
const key='invalid-test-'+crypto.randomBytes(12).toString('hex');
const fakePhone='13800000000';
const first='陈记早餐铺的店主说，想把街坊拉回来。卖一套煎饼到手就剩仨钢镚，照你们这个优惠力度连燃气钱都收不回。早上两人，搭档能帮着核券。';
const chain='四十二个网点都是直营。我们不想一下子铺开，先让城南两间和城北三间跑起来。新老两拨收款软件给同一人编的号对不上。';
const prompt='用满一个季度，得从我腰包里掏走几张红票子？';
const wrong='您放心，明早就能上线，您这台收银机肯定自动减钱！';
const note='有熟客带券回来了，可一到中午柜台就排到巷口，后面好几个人看见队伍直接走了。';
const checks=[],failures=[];
const report={url:base.origin,mode,engine:process.env.ENGINE,checks,failures};
const ok=msg=>{console.log('PASS '+msg);checks.push(msg);};
const validate=(condition,reason)=>{if(!condition)failures.push(reason);};
const storage=async p=>p.evaluate(async()=>{
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('xingfang-visits-v2');req.onsuccess=()=>resolve(req.result);req.onerror=reject;
  });
  const rows=await new Promise((resolve,reject)=>{
    const req=db.transaction('visits').objectStore('visits').getAll();req.onsuccess=()=>resolve(req.result);req.onerror=reject;
  });
  db.close();return JSON.stringify([rows,localStorage,sessionStorage]);
});
(async()=>{
 console.log('Evidence',folder);
 const apple=process.env.ENGINE==='webkit';
 const browser=apple?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,headless:true});
 const context=await browser.newContext({viewport:{width:apple?390:1360,height:apple?844:915},isMobile:apple,hasTouch:apple,acceptDownloads:true,locale:'zh-CN',timezoneId:'Asia/Shanghai'});
 const p=await context.newPage();p.setDefaultTimeout(18000);
 const loc=s=>p.locator(s),click=s=>loc(s).click(),has=async(s,v)=>{await loc(s).filter({hasText:v}).first().waitFor({timeout:50000});};
 const wait=s=>loc(s).first().waitFor({timeout:50000});
 const fill=(s,x)=>loc(s).fill(x);
 const closed=()=>loc('dialog').waitFor({state:'hidden',timeout:50000});
 const clean=x=>assert(!String(x).includes(key),'Unexpected test credential outside auth header');
 const shot=async name=>{
   clean(await p.content());
   const fits=await p.evaluate(()=>[document.body,document.querySelector('dialog[open]')].filter(Boolean).every(x=>x.scrollWidth<=x.clientWidth+2));
   assert(fits,'Horizontal overflow '+name);
   await p.screenshot({path:path.join(folder,name+'.png')});
   if(name==='key' || name==='suggestion' && mode==='local' && await loc('#panel .ai-reading').getByText('收益',{exact:false}).count()){
     await loc('dialog').screenshot({path:path.join(folder,name+'-panel.png')});
   }
 };
 const dl=async s=>{
   await click('#export');const job=p.waitForEvent('download');await click(s);const f=await job;
   const text=fs.readFileSync(await f.path(),'utf8');clean(text);await f.delete();await click('dialog .close');return text;
 };
 const providers=/^https:\/\/(?:dashscope(?:-intl)?\.aliyuncs\.com|[a-z0-9-]+\.(?:cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com)\/compatible-mode\/v1\/chat\/completions$/;
 let method='ok', requests=0, secretInWrongPlace=false, status=0, sent=0, localCalls=0;
 const observed=[];
 p.on('pageerror',e=>failures.push('page error '+e.name));
 p.on('console',e=>{if(e.text().includes(key))secretInWrongPlace=true;});
 p.on('request',r=>{
   const u=r.url(), raw=r.postData()||'', remote=providers.test(u);
   if(u.includes(key)||raw.includes(key)||(!remote&&JSON.stringify(r.headers()).includes(key)))secretInWrongPlace=true;
   if(r.method()==='POST'&&!remote&&new URL(u).origin!==base.origin)failures.push('unexpected post destination');
   if(remote&&r.method()==='POST'){
     ++sent;
     if(raw.includes(fakePhone)||raw.includes('mock-inbox@example.org')||raw.includes('其他客户私有')||raw.includes('仅在本机保存'))failures.push('extra information sent');
   }
   if(u.endsWith('/api/advice')&&raw.includes('"invoke":true'))localCalls++;
 });
 p.on('response',r=>{if(providers.test(r.url()))status=r.status();});
 if(mode==='intercept')await context.route(providers,async route=>{
   const req=route.request();
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':base.origin,'access-control-allow-headers':'Authorization, Content-Type','access-control-allow-methods':'POST'}});
   ++requests;
   const headers={'access-control-allow-origin':base.origin,'content-type':'application/json'};
   const response=(code,body)=>route.fulfill({status:code,headers,body:JSON.stringify(body)}).catch(()=>{});
   const data=JSON.parse(req.postData());
   validate(req.headers().authorization==='Bearer '+key,'authorization');
   validate(!req.headers().cookie&&!req.headers().referer,'request privacy');
   validate(data.model==='qwen-plus'||data.model==='qwen-flash','model');
   validate(data.enable_thinking===false&&data.response_format.type==='json_object','format');
   const probe=data.messages.length===1;
   if(probe)validate(!data.messages[0].content.includes('客户')&&data.messages[0].content.length<60,'nonminimal probe');
   if(method==='bad')return response(401,{error:{message:'must not display '+key}});
   if(method==='locked')return response(429,{error:{message:key}});
   if(method==='slow')await new Promise(resolve=>setTimeout(resolve,900));
   const message=probe?{}:JSON.parse(data.messages[1].content);
   const evidence=message.evidence||'';
   const insight='应先核实对门店经营的影响。';
   const question='是否愿意一起核对这项记录？';
   const result={intent:'margin',quote:'连燃气钱都收不回',insight,question};
   if(!probe){
     observed.push(evidence);
     validate(Object.keys(message).every(k=>['任务','evidence','background'].includes(k)),'unnecessary field');
     if(evidence.includes('网点'))Object.assign(result,{intent:'mapping_uncertain',quote:'同一人编的号对不上',total_quote:'四十二个网点',pilot_quote:'城南两间和城北三间'});
     if(evidence.includes('红票子'))Object.assign(result,{intent:'price',quote:'几张红票子'});
     if(evidence.includes('上线'))Object.assign(result,{intent:'risk',quote:'明早就能上线',question:'你根据什么确认时间呢？'});
     if(evidence.includes('巷口'))Object.assign(result,{intent:'queue',quote:'柜台就排到巷口'});
     if(evidence.includes('一人，无法'))Object.assign(result,{intent:'busy',quote:'一人，无法手动核销'});
     if(method==='unsafe')Object.assign(result,{insight:'收银机支持自动减钱',question:'您今天付款保证三天上线？'});
     if(method==='wrong')result.quote='从未说过这句话';
   }
   const content=method==='malformed'?'non-json':JSON.stringify(probe?{ok:true}:result);
   return response(200,{choices:[{message:{content},finish_reason:'stop'}]});
 });
 const businessCopy=text=>assert.doesNotMatch(text,/qwen-|阿里云百炼|中国内地|模型辅助|AI 辅助|AI 设置|本地规则|请使用脱敏|仅保存在|查看一并发送的分析指令|模型选题|本地问法/i);
 const send=async(selector,confirm=true)=>{
   await click(selector);await wait('#aiSend');await shot('preview');
   await has('#panel','接收方');businessCopy(await loc('#panel').textContent());
   if(mode==='intercept')assert((await loc('#panel').textContent()).includes('dashscope.aliyuncs.com'));
   const counter=sent;
   if(!confirm){await click('#aiCancel');await closed();assert.equal(counter,sent);return;}
   await click('#aiSend');await wait('#aiAdopt,#aiReturn');
   if(await loc('#aiReturn').count())throw Error('failed completion '+await loc('.ai-content').innerText());
   clean(await p.content());businessCopy(await loc('#panel').textContent());await shot('suggestion');
 };
 const revise=async intent=>{
   const before=sent;
   await click('#aiCorrection>summary');await loc('#salesIntent').selectOption(intent);
   await click('#aiRecheck');await has('#panel .ai-reading','销售已修正');
   assert.equal(sent,before,'Local correction must not invoke the provider again');
 };
 const adopt=async()=>{await click('#aiAdopt');await closed();await wait('#aiDock details');};
 const enter=async()=>{
  await click('#mode');await wait('#aiKey');await shot('key');
  assert.equal(await loc('#aiKey').getAttribute('type'),'password');
  assert.equal(await loc('#aiKey').getAttribute('autocomplete'),'off');
  await fill('#aiKey',key);await click('#connectKey');
 };
 try{
   await p.goto(base.href,{waitUntil:'domcontentloaded',timeout:60000});await wait('.statboard');await shot('home');
   assert.equal(await loc('#aiHome').count(),0);
   await has('#mode','分析设置');businessCopy(await loc('body').innerText());
   assert.equal(sent,0);
   if(mode==='invalid'){
     await enter();await has('dialog .error',/输入已清除/);await shot('invalid');clean(await storage(p));
     assert.equal(sent,1);
     console.log('Provider HTTP',status,'Outcome',await loc('dialog .error').innerText());
     assert.equal(status,401);await has('dialog .error','密钥无效');
     ok('真实百炼拒绝无效测试值，测试消息无客户原话');
     return;
   }
   if(mode==='intercept'){
     await click('#mode');await wait('#aiKey');await fill('#aiKey',key);await p.keyboard.press('Escape');await closed();clean(await storage(p));assert.equal(sent,0);
     method='bad';await enter();await has('dialog .error','密钥无效');assert.equal(await loc('#aiKey').inputValue(),'');
     clean(await p.content());await click('#skipKey');await closed();
     method='ok';await click('#mode');await loc('#aiRegion').selectOption('singapore');await loc('#aiModel').selectOption('qwen-flash');
     await click('#panel details summary');await fill('#aiWorkspace','sk-'+'exampletestingvalue');
     assert.equal(await loc('#aiWorkspace').inputValue(),'');await fill('#aiWorkspace','foreign.example.org');
     await fill('#aiKey',key);await click('#connectKey');await has('dialog .error','空间 ID');assert.equal(requests,1);
     await fill('#aiWorkspace','ws-test');await has('#aiHost','ws-test.ap-southeast-1.maas.aliyuncs.com');
     await click('#connectKey');await wait('#doneConnect');await click('#doneConnect');await closed();clean(await storage(p));
     await click('#mode');await click('#disconnect');await closed();
     await enter();await click('#doneConnect');await closed();assert.equal(requests,3);
     ok('不填可用、密码框取消、错误凭证、地址限制、切换地域与模型、断开重连');
   }else{
     await click('#mode');await click('#switch');await click('#doneConnect');await closed();
   }
   await has('#mode','分析设置');
   assert.equal(await loc('#mode.connected').count(),1);
   businessCopy(await loc('body').innerText());
   const baseline=sent;
   await click('[data-tab=store]');await wait('#aiAnalyze');await click('#new');await fill('#cname','仅在本机保存');
   await fill('#note',first+(mode==='local'?'':' 联系人手机 '+fakePhone+'，邮件 mock-inbox@example.org。'));await click('#commit');await closed();await wait('#aiAnalyze');
   await shot('ready');assert.equal(sent,baseline);
   await send('#aiAnalyze',false);assert.equal(sent,baseline);
   if(mode==='intercept'){
     for(const [which,err] of [['wrong','逐字'],['malformed','逐字'],['locked','频繁']]){
       method=which;await click('#aiAnalyze');await click('#aiSend');await wait('#aiReturn');await has('dialog',err);await click('#aiReturn');
       assert.equal(await loc('.ai-saved').count(),0);
     }
     method='slow';await click('#aiAnalyze');await click('#aiSend');await click('dialog .close');await closed();
     await p.waitForTimeout(1150);assert.equal(await loc('.ai-saved').count(),0);
     method='unsafe';await send('#aiAnalyze');assert(!/支持自动减钱|三天上线/.test(await loc('.ai-reading').innerText()));
     await click('#aiDiscard');await closed();assert.equal(await loc('.ai-saved').count(),0);method='ok';
     await send('#aiAnalyze');const prior=sent;
     await click('#aiCorrection summary:first-child >> nth=0');await loc('#salesIntent').selectOption('clarify');
     await fill('#salesQuote','原话并不存在');await click('#aiRecheck');await has('dialog .error','摘录');
     await fill('#salesQuote','连燃气钱都收不回');await click('#aiRecheck');await has('#panel .ai-reading','销售已修正');
     assert.equal(prior,sent);await click('#aiDiscard');await closed();assert.equal(await loc('.ai-saved').count(),0);
     ok('引文与销售修正仅在设备端复查，不再次调用模型');
     ok('取消不发、取消结果不写入、失实原话和非 JSON 拦截、超额提示与越权承诺过滤');
   }
   await send('#aiAnalyze');await has('#panel .ai-reading','收益');await adopt();
   await has('#aiDock','已核对');await has('.visit-goal','赚多少');await shot('accepted');
   const saved=JSON.parse(await dl('#snap'));assert.equal(saved.materials.generation_meta.source,'MODEL_REVIEWED');
   assert.equal(saved.aiNotes[0].note.intent,'margin');assert(saved.history.length);
   const minutes=await dl('#md');assert(minutes.includes('已核对的建议'));businessCopy(minutes);
   assert(!('origin' in saved.aiNotes[0] || 'model' in saved.aiNotes[0]));
   businessCopy(await loc('#aiDock').textContent());
   assert(!minutes.includes('## 计划和待办\n\n## 拜访与回访记录'));
   await p.evaluate(()=>{window.print=()=>{window.printedMinutes=document.getElementById('printed').textContent;window.dispatchEvent(new Event('afterprint'));};});
   await click('#export');await click('#print');await closed();
   const paper=await p.evaluate(()=>window.printedMinutes);
   assert(paper.includes('已核对的建议'));businessCopy(paper);
   assert.equal(await loc('.ai-saved[open]').count(),0);
   await click('#customerView');assert(!/已核对的建议|只供内部|qwen-|模型判断|三天上线/.test(await loc('dialog').innerText()));await click('dialog .close');
   await click('#edit');await fill('#cname','测试早餐铺');await click('#commit');await closed();await has('#aiDock','已核对');
   await click('#diff summary');await click('#restore');await wait('#aiAnalyze');assert.equal(await loc('#aiDock .ai-saved').count(),0);await click('#diff summary');await click('#restore');await has('#aiDock','已核对');
   ok('陌生口语改变建议，采用前后版本可恢复，工作纪要与客户材料分开');
   await fill('#ask input',prompt);await send('#aiAsk');await has('#panel .ai-reading','费用');if(mode==='intercept'){await revise('schedule');await has('#panel .ai-reading','排期');await revise('price');}await adopt();
   await has('#answers','商务');await has('#answers','已核对');
   await click('#review');await fill('#reviewEditor [name=feedback]',note);await click('#reviewEditor button[type=submit]');await closed();
   await send('#aiReview');await has('#panel .ai-reading','排队');if(mode==='intercept')await revise('queue');await adopt();
   ok('含蓄问价识别与回访经营风险');
   await click('[data-tab=coach]');await fill('.coach-shell textarea',wrong);await send('#aiCoach');if(mode==='intercept')await revise('risk');await adopt();
   businessCopy(await loc('.coach-thread').innerText());await has('.coach-thread','自动减钱');
   await click('[data-coach=finish]');await wait('.coach-result');await has('.coach-result','项达标');businessCopy(await loc('.coach-result').innerText());
   ok('学员承诺遭店主追问，评分来自规则');
   await click('[data-tab=chain]');await wait('#aiAnalyze');await click('#new');await fill('#note',chain);await click('#commit');await closed();
   await send('#aiAnalyze');await has('#panel .ai-reading','42 家');await has('#panel .ai-reading','5 家');if(mode==='intercept')await revise('mapping_uncertain');await adopt();await has('.pilot-facts','5 家');
   await shot('chain');const snapshot=JSON.parse(await dl('#snap'));assert.equal(snapshot.aiNotes[0].note.intent,'mapping_uncertain');
   assert(snapshot.materials.chain_packages[0].extracted_facts.mapping_unconfirmed);
   ok('连锁分区选店、会员标识限制、快照与页面一致');
   await click('[data-tab=store]');await wait('#aiAnalyze');await click('#edit');await fill('#note','面馆想让附近的上班族下周再来。高峰时只有一人，无法手动核销。');await click('#commit');await closed();await wait('#aiAnalyze');
   assert.equal(await loc('.ai-saved').count(),0);await send('#aiAnalyze');await adopt();
   assert.equal(JSON.parse(await dl('#snap')).materials.single_store_cards[0].trial_proposal.mode,'CONSTRAINED_FALLBACK_TRIAL');
   await click('[data-tab=coach]');await wait('.coach-task');assert(/高峰|错峰/.test(await loc('.coach-task').innerText()));
   ok('改记录清除旧建议，单人约束同步到练习');
   await p.reload();await wait('#aiAnalyze');await has('#mode','分析设置');await click('#aiAnalyze');await wait('#aiKey');assert.equal(await loc('#aiKey').inputValue(),'');
   clean(await storage(p));await click('#skipKey');await closed();
   assert(!secretInWrongPlace);assert.deepEqual(failures,[]);
   if(mode==='intercept'){
     assert(observed.every(x=>!x.includes(fakePhone)));
     assert(observed.some(x=>x.includes('〔已隐藏〕')));assert.equal(localCalls,0);
   }else{assert.equal(localCalls,6);assert.equal(sent,0);}
   ok('刷新清除会话，访问日志、页面、浏览器存储、其他请求和导出未发现测试凭据');
 }catch(err){
   console.error('FAIL',String(err).replaceAll(key,'[test]').slice(0,500));await p.screenshot({path:path.join(folder,'failure.png')}).catch(()=>{});
   console.error((await loc('dialog[open]').count()?await loc('dialog').innerText():await loc('body').innerText()).replaceAll(key,'[test]').slice(-580));
   process.exitCode=1;
 }finally{
   Object.assign(report,{sent,localCalls,status,secretInWrongPlace});
   fs.writeFileSync(path.join(folder,'report.json'),JSON.stringify(report,null,2));
   await browser.close();
 }
})().catch(e=>{console.error(e.name);process.exitCode=1;});
