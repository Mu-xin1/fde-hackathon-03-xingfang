/* Test a meeting after a clean online load, then loss of connectivity. */
'use strict';
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict');
const url=process.argv[2]||'https://xingfang-sales-visit-03.cool-ai-7336.chatgpt.site/';
if(!['xingfang-sales-visit-03.cool-ai-7336.chatgpt.site','localhost','127.0.0.1'].includes(new URL(url).hostname))throw Error('请使用行访的网页版本。');
(async()=>{
  const browser=process.env.ENGINE==='webkit'?await webkit.launch({headless:true}):
    await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined});
  const ctx=await browser.newContext({viewport:{width:768,height:1024},locale:'zh-CN',timezoneId:'Asia/Shanghai',
    isMobile:true,hasTouch:true,acceptDownloads:true});
  const p=await ctx.newPage(),errors=[],hits=[];
  const click=q=>p.locator(q).first().tap();
  const fill=(q,value)=>p.locator(q).first().fill(value);
  const has=(q,t)=>p.locator(q).filter({hasText:t}).first().waitFor({state:'visible',timeout:8000});
  p.on('pageerror',e=>errors.push(e.message));
  try{
    p.setDefaultTimeout(16000);
    await p.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
    await p.waitForFunction(()=>document.body.dataset.ready==='yes',null,{timeout:75000});
    await p.waitForSelector('#suggestions [data-suggest]');
    await ctx.setOffline(true);
    ctx.on('request',r=>{
      const u=new URL(r.url());
      if(/^https?:/.test(u.protocol)&&!u.pathname.startsWith('/cdn-cgi/'))hits.push(u.pathname);
    });
    await click('[data-tab=store]');await has('#clock','03:00');
    await click('#edit');await fill('#note','糕点店希望下班的老客下周还能回来。老板只给90秒。高峰只有一个人，无法手动核销。');
    await click('#commit');await has('#clock','01:30');await has('#guidance','避开高峰');
    await click('#simulate');await fill('#member','访客甲');await click('dialog form button');
    await fill('#ticketName','无网时演示券');await click('dialog form button');
    assert.equal(await p.locator('#slot option').nth(1).evaluate(opt=>opt.disabled),true);
    await click('dialog form button');await has('dialog','已核销');await click('dialog form button');
    await fill('#ask input','收银会自动抵扣吗？');await click('#ask button');await has('#answers','接口权限');
    await click('[data-tab=coach]');await fill('.coach-shell textarea','高峰照常手动核销，收银机一定能自动减钱，后天保证上线。');
    await click('[data-coach=finish]');await has('.coach-result','高峰');await has('.coach-review','自动减钱');
    await click('[data-tab=chain]');await has('.pilot-metrics','33.3%');await click('[data-do=map]');await has('.pilot-metrics','60.0%');
    await click('#export');
    const [download]=await Promise.all([p.waitForEvent('download'),click('#md')]);
    const data=require('fs').readFileSync(await download.path(),'utf8');
    assert(data.includes('60.0%')&&data.includes('模拟映射'));
    assert.deepEqual(errors,[]);assert.deepEqual(hits,[]);
    console.log('PASS 768px 页面已就绪后断网，改为 90 秒及单人、发券核销、追问、陪练纠错、连锁分组和模拟映射、下载核对。应用离线期间请求 '+hits.length+' 条。');
  }catch(e){
    console.error('页面状态',errors, (await p.locator('body').innerText()).slice(-460));
    throw e;
  }finally{await browser.close();}
})().catch(e=>{console.error(e.message.slice(0,480));process.exit(1)});

