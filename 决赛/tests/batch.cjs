/* Verification only. Fresh profiles, anonymous synthetic records and local comparisons. */
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const os=require('node:os');
const url=new URL(process.argv[2]||'http://127.0.0.1:8765/'),engine=process.env.ENGINE||'chrome';
const local=url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname);
if(!local&&url.href!=='https://xingfang-sales-visit-03.cool-ai-7336.chatgpt.site/')throw Error('请用行访本机或公开体验版。');
const input=JSON.parse(fs.readFileSync(path.join(__dirname,'..','data','public.json')));
const members=Array.from({length:80},(_,i)=>{
  const id='YS'+('000'+(i+1)).slice(-3), chain=!(i%2);
  const text=chain?
   '临江面包连锁共 '+(i+17)+' 家门店，计划选 '+(2+i%4)+' 家试点。运营想知道本月第二次消费的会员人数。两套 POS 会员编号独立，IT 未确认映射。':
   '临江面包店希望附近居民下周再来买早餐。店主只给'+((i%5)+1)+'分钟。午间高峰'+(i%4===1?'只有一人，无法手动核销。':'两人，另一人可以手动核销。');
  return {...input.visit_records[chain?1:0],id,text};
});
const full={...input,visit_records:members};
const id=(local?'local-':'live-')+engine, report={origin:url.origin,engine,when:new Date().toISOString(),rejected:[],items:[],errors:[],writes:[],other:[]};
const out=path.join(fs.mkdtempSync(path.join(process.env.CHECK_DIR||os.tmpdir(),'batch-')),'report.json');
console.log('Evidence',out);
const write=()=>fs.writeFileSync(out,JSON.stringify(report,null,2));
(async()=>{
 const browser=engine==='webkit'?await webkit.launch():await chromium.launch({executablePath:process.env.CHROME_BIN});
 const ctx=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:engine==='webkit'?{width:390,height:844}:{width:1280,height:800},acceptDownloads:true,isMobile:engine==='webkit',hasTouch:engine==='webkit'});
 const p=await ctx.newPage();p.setDefaultTimeout(25000);
 const el=q=>p.locator(q).first(), click=q=>el(q)[engine==='webkit'?'tap':'click'](), fill=(q,x)=>el(q).fill(x);
 ctx.on('request',r=>{
  if(!/^https?:/.test(r.url()))return;
  const addr=new URL(r.url());if(addr.origin!==url.origin)report.other.push(addr.origin);
  if(!local&&!['GET','HEAD'].includes(r.method())&&!addr.pathname.startsWith('/cdn-cgi/challenge-platform/'))report.writes.push(addr.pathname);
 });
 p.on('pageerror',e=>report.errors.push(e.message));
 async function importNow(notes){
   const raw=typeof notes==='string'?notes:JSON.stringify(notes);
   if(!await el('#json').isVisible())await click('#upload');
   await el('#json').setInputFiles({name:'客情转交.json',mimeType:'application/json',buffer:Buffer.from('\uFEFF'+raw)});
   await click('#applyFile');
 }
 async function reject(notes,pattern){
   await importNow(notes);
   await p.locator('dialog .error').filter({hasText:pattern}).waitFor({state:'visible'});
   const msg=await el('dialog .error').innerText();
   report.rejected.push(msg);
   await click('dialog .close');
 }
 async function getDoc(what){
   const [dl]=await Promise.all([p.waitForEvent('download'),click(what)]);
   const value=fs.readFileSync(await dl.path(),'utf8');
   await dl.delete();
   return value;
 }
 async function clients(expected){
   await click('[data-tab=home]');await el('#accounts').waitFor();await fill('#filterName','');
   assert.equal(await p.locator('#accounts .company').count(),expected);
 }
 try{
   await p.goto(url.href,{waitUntil:'domcontentloaded',timeout:55000});
   await el('#accounts').waitFor({state:'visible',timeout:40000});
   const orig=await p.locator('#accounts .company').count();
   assert.equal(orig,await p.evaluate(()=>window.browserApi?2:4));
   const t=Date.now();
   await importNow(full);
   await p.locator('#panel').waitFor({state:'hidden',timeout:100000});
   await el('.pilot-source').waitFor();
   report.importMs=Date.now()-t;
   await clients(orig+80);
   const unique=new Set(await p.locator('#accounts .company').allInnerTexts());
   assert.equal(unique.size,orig+80);
   await reject({...full,visit_records:members.concat({...members[0],id:'YS081'})},/80/);
   await reject({...full,visit_records:[members[2],members[2]]},/重复/);
   await reject({...full,visit_records:[{...members[0],text:'茶'.repeat(10001)}]},/一万/);
   await reject({...full,visit_records:[{...members[0],kind:'单店'}]},/单店/);
   await reject(' '.repeat(1024*1024)+JSON.stringify(full),/1 MB/);
   await reject('{"visit_records": [}',/解析/);
   await clients(orig+80);
   await p.reload({waitUntil:'domcontentloaded'});await el('#accounts').waitFor({timeout:45000});await clients(orig+80);
   console.log('导入用时',report.importMs,'ms，已拒绝',report.rejected.length,'份异常输入');
   // 步长与 80 互素。交错打开不同角色，逐条比较客户、原话和导出材料。
   for(let n=0;n<80;n++){
     const i=(37*n+79)%80, expected=members[i];
     await fill('#filterName',expected.id.toLowerCase());
     assert.equal(await p.locator('#accounts .company').count(),1);
     await click('#accounts .company');
     await el('#export:enabled').waitFor({state:'visible',timeout:90000});
     if(i%2===0)await el('.pilot-source').waitFor();
     else await el('#simulate').waitFor();
     const client=await el('.brief').innerText();
     assert(client.includes(expected.id),expected.id);
     assert((await el('.brief small').innerText()).includes(expected.id));
     assert(await p.evaluate(()=>document.body.scrollWidth<=window.innerWidth+1));
     await click('#export');
     const snapshot=JSON.parse(await getDoc('#snap'));
     assert.deepEqual(snapshot.payload.visit_records,[expected]);
     const {single_store_cards:ss,chain_packages:cc}=snapshot.materials;
     assert.equal(cc.length+ss.length,1);
     const card=ss[0]||cc[0],facts=card.extracted_facts;
     assert.equal(card.source_record_id,expected.id);
     if(i%2===0){
       assert.equal(facts.total_stores,i+17);assert.equal(facts.pilot_stores,2+i%4);
       assert.equal(facts.pos_count,2);assert.equal(facts.member_id_independent,true);
     }else{
       assert.equal(facts.time_minutes,i%5+1);assert.equal(facts.peak_staff_count,i%4===1?1:2);
       assert.equal(facts.peak_confirmed,i%4===3);
       assert.equal(facts.manual_redeem_blocked,i%4===1);
     }
     const sample={id:expected.id,kind:expected.kind};
     if(n%13===0||n===79){
       const md=await getDoc('#md');
       assert(md.startsWith('# ')&&md.split('\n')[0].includes(expected.id));
       assert(!members.some(other=>other.id!==expected.id&&md.includes(other.id)));
       sample.mdChecked=true;
     }
     await click('dialog .close');await click('[data-tab=home]');await el('#accounts').waitFor();
     report.items.push(sample);
     if(n%10===9){console.log('已验证',report.items.length,'条记录。');write();}
   }
   await clients(orig+80);
   assert.deepEqual(report.errors,[]);assert.deepEqual(report.other,[]);assert.deepEqual(report.writes,[]);
   assert.equal(new Set(report.items.map(x=>x.id)).size,80);
   assert.equal(report.items.filter(x=>x.mdChecked).length,8);
   assert.equal(report.rejected.length,6);
   console.log('PASS',id,'80 条逐一导出核对，抽查 8 份纪要，拒绝 6 份错误输入。');
 }catch(e){console.log((await p.locator('body').innerText()).slice(-358));report.failure=e.message;throw e}
 finally{write();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1;});
