/* Optional browser acceptance suite. Use a clean, running loopback server. */
const {chromium}=require('playwright');
const fs=require("fs"),assert=require('assert/strict');
(async()=>{
 const base=process.argv[2]||'http://127.0.0.1:8765/';
 const path=require('path');
 const source = new URL(base);
 if(source.protocol!=='http:' || !['127.0.0.1','localhost'].includes(source.hostname))throw Error('仅支持本机回环地址');
 const artifacts=fs.mkdtempSync(path.join(require('os').tmpdir(),'xingfang-test-'));
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,headless:true,args:['--disable-background-networking']});
 const page=await browser.newPage({viewport:{width:1280,height:885},locale:'zh-CN'});
 const errors=[];
 page.on('pageerror',e=>{console.log('ERROR',e.stack);errors.push(e.message)});
 const find=s=>page.locator(s).first(),click=s=>find(s).click(),fill=(s,v)=>find(s).fill(v),wait=s=>find(s).waitFor({state:'visible'}),has=async(s,t)=>find(s).filter({hasText:t}).waitFor({state:'visible'}),txt=s=>find(s).innerText(),shot=async name=>{await page.screenshot({path:path.join(artifacts,name+'.png'),fullPage:false});assert(await page.evaluate(()=>document.body.scrollWidth<=window.innerWidth+1),'Overflow: '+name)};
 page.setDefaultTimeout(4500);
 try {
 await page.goto(base);await wait('#accounts');await click('[data-tab=store]');await wait('#simulate');

 const readFile=async s=>{
   const [dl]=await Promise.all([page.waitForEvent('download',{timeout:3000}),click(s)]);
   assert(!await dl.failure());return fs.readFileSync(await dl.path(),'utf8');
 };
 const readExport=async s=>{await click('#export');const data=await readFile(s);await click('.close');return data;};
 const formSubmit='dialog form button.primary';
 const simulate=async(start,blocked=false)=>{
  await click(start);await fill('#member','测试小薛');await click(formSubmit);await fill('#ticketName','返店七天券');await fill('#days','10');await click(formSubmit);
  assert.equal(await find('#slot option:nth-child(2)').evaluate(el=>el.disabled),blocked);
  await click(formSubmit);await has('dialog','已核销');await click(formSubmit);
 };
 await click('#start');await click('#next');await simulate('#simulate');
 await fill('#ask input','自动减钱和报价、几天能上线？');await click('#ask button');
 await has('#answers','品牌');await has('#answers','交付');await click('[data-add]');
 await fill('[name=owner]','李小林');await fill('[name=date]','2026-12-24');await fill('[name=notes]','周三回访');await click('[data-check]');await click('#schedule button');await has('#saved','已保存');
 await page.reload();await has('#voucher','已核销');assert.equal(await find('[name=owner]').inputValue(),'李小林');
 let md=await readExport('#md');for(const s of ['返店七天券','李小林','周三回访','接口权限']) assert(md.includes(s),s);
 const before=JSON.parse(await readExport('#snap'));assert(before.follow.saved && before.demo.redeemed && before.questions.length===1);
 console.log('PASS 单店演示/多意图问答/记录/刷新/导出');
 await page.evaluate(()=>{window.print=()=>{window.printedText=document.querySelector('#printed').innerText;}});
 await click('#export');await click('#print');await page.emulateMedia({media:'print'});
 await wait('#printed');assert((await txt('#printed')).includes('周三回访'));await page.pdf({path:path.join(artifacts,'meeting.pdf'),format:'A4'});await page.emulateMedia({media:'screen'});await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
 await click('[data-tab=coach]');
 await fill('.coach-shell textarea',before.materials.training_module.exemplar_good_answer+'高峰照常手动核销，平峰再安排发券。');await click('[data-coach=finish]');await wait('.coach-result');
 await click('[data-tab=store]');await click('#edit');await click('#mutate');await page.waitForFunction(()=>document.querySelector('#note').value.includes('无法手动核销'));await click('#commit');
 await has('#diff','新人练习');assert.equal(await find('[name=owner]').inputValue(),'');await simulate('#simulate',true);
 const after=JSON.parse(await readExport('#snap'));assert.equal(after.history[0].follow.owner,'李小林');assert(!after.follow.saved);assert.equal(after.comparison.after.checkpoints[2].status,'FAIL');assert.notEqual(after.comparison.before.checkpoints[2].status,'FAIL');console.log("PASS 纸质纪要/同一回答条件复评");
 await click('#restore');await has('#voucher','已核销');assert.equal(await find('[name=owner]').inputValue(),'李小林');
 await click('#diff summary');await click('#restore');await has('.brief','无法手动核销');
 await click('[data-tab=coach]');await simulate('[data-coach=demo]',true);
 const submitAnswer=async a=>{await fill('.coach-shell textarea',a);await click('[data-coach=send]');};
 await submitAnswer('顾客扫码登记，店员独立网页建券、设有效期、向选定会员发放，回店手动核销。');
 await has('.coach-thread','自动减钱');await submitAnswer('不用换收银机，肯定能自动减钱，三天上线。');
 await has('.coach-shell','第 3');await submitAnswer('午间高峰照常手动核销。');await wait('.coach-result');await shot('result');
 const bad=JSON.parse(await readExport('#snap'));assert.equal(bad.coach.attempt.score.overall_level,'FAIL');assert(bad.coach.attempt.demoDone);
 console.log('PASS 条件变更/恢复历史/三轮对练/承诺纠正');
 await click('[data-coach=again]');await fill('.coach-shell textarea',bad.materials.training_module.exemplar_good_answer);await click('[data-coach=finish]');
 await wait('.coach-result');md=await readExport('#md');assert(md.includes('上次练习')&&md.includes('4 / 4')&&md.includes('三天上线'));
 await click('[data-tab=chain]');await has('[data-view=result]','33.3%');await click('[data-do=map]');await has('[data-view=result]','60.0%');
 await fill('[data-field=owner]','王运营');await click('[data-role=it]');await fill('[data-field=owner]','李信息');await click('[data-task]');
 await find('[data-upload=csv]').setInputFiles({name:'bad.csv',mimeType:'text/csv',buffer:Buffer.from('门店编号\n01')});await wait('.pilot-error');await has('[data-view=result]','60.0%');
 await find('[data-upload=csv]').setInputFiles('data/pilot_orders.csv');await has('.pilot-calc','pilot_orders.csv');await has('[data-view=result]','33.3%');
 page.once('dialog',dialog=>dialog.accept());await find('[data-upload=map]').setInputFiles('data/pilot_mapping.csv');await has('[data-view=result]','60.0%');
 md=await readExport('#md');assert(md.includes('王运营')&&md.includes('李信息')&&md.includes('60.0%')&&!md.includes('三天上线'));
 await click('[data-role=ops]');await click('#edit');await fill('#note','烤肉连锁共 51 家门店，考虑选 4 家试点。两套 POS，编号独立。');await click('#commit');await has('.pilot-facts','51 家');
 console.log('PASS 重练/IT运营分开记录/错误CSV/真实导入和会员映射/连锁变更');
 await click('#upload');await find('#json').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{}')});await click('#applyFile');await wait('dialog .error');
 await find('#json').setInputFiles('data/retest_sample_bakery.json');await click('#applyFile');await has('.brief','社区烘焙店');await has('#guidance','避开高峰');
 await click('[data-tab=chain]');await has('.pilot-facts','45 家');await has('.pilot-facts','5 家');
 await click('#new');await fill('#cname','新客户');await find('#kind').selectOption({label:'单店'});await fill('#note','花店希望老客下周再来。高峰两名店员都没时间切网页，下午三点后才有空。');await click('#commit');
 await has('.brief','花店');await has('#guidance','高峰');const newInput=JSON.parse(await readExport('#input'));assert.equal(newInput.visit_records.length,1);assert(!JSON.stringify(newInput).includes('茶饮'));
 await click('#regen');await wait('#simulate');
 const original=await find('#customer').inputValue();
 await page.route('**/api/generate',async route=>{await new Promise(ok=>setTimeout(ok,600));await route.continue()},{times:1});
 await click('#regen');await find('#customer').selectOption({index:1});await page.waitForTimeout(820);
 assert.notEqual(original,await find('#customer').inputValue());assert(!JSON.stringify(JSON.parse(await readExport('#input'))).includes('花店'));
 console.log('PASS 错误JSON不覆盖/烘焙与咖啡连锁/新建客户/延迟返回不串单');

 assert.deepEqual(errors,[]);
 } catch(e){console.error('TEST FAILED',e.stack, (await page.locator('body').innerText()).slice(-520));await page.screenshot({path:path.join(artifacts,'fail.png')});process.exitCode=1;}
 finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
