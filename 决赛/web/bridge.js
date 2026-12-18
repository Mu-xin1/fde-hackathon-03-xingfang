'use strict';
(()=>{
  // Keep draft requests on this page until the on-device tools are ready.
  // A failed download can be retried safely. Never re-send a running request.
  const queue=new Map(), mode=document.getElementById('mode'), warn=document.getElementById('warn');
  const unavailable='加载未完成。请检查网络后重新操作，已经填写的内容可以保留。';
  let n=0, worker, ready=false, failed=false, bootTimer;
  function status(state,label){
    document.body.dataset.ready=state;
    mode.dataset.engine=label;
    if(!mode.classList.contains('connected'))mode.textContent='AI 设置';
  }
  function send(id,request){
    const timer=setTimeout(()=>{
      queue.delete(id);request.reject(Error('请求超时，请重试。'));
    },60000);
    request.timer=timer;
    worker.postMessage(request.message);
    request.message=null;
  }
  function start(retry=true){
    ready=false;failed=false;
    status('loading',retry?'加载中':'正在重试');
    if(warn.textContent===unavailable)warn.hidden=true;
    const fail=(allowRetry)=>{
      clearTimeout(bootTimer);
      worker?.terminate();
      worker=null;
      if(allowRetry&&retry&&!ready){
        status('loading','正在重试');
        bootTimer=setTimeout(()=>start(false),900);
        return;
      }
      ready=false;failed=true;
      status('failed','加载失败');
      for(const q of queue.values()){
        clearTimeout(q.timer);q.reject(Error('计算工具未能加载，请联网后重试。'));
      }
      queue.clear();
      if(warn.hidden||warn.textContent===unavailable){
        warn.hidden=false;warn.textContent=unavailable;
      }
    };
    try{
      const current=new Worker('/worker.js');
      worker=current;
      bootTimer=setTimeout(()=>fail(false),100000);
      current.onerror=event=>{
        event.preventDefault();
        if(current===worker)fail(true);
      };
      current.onmessage=({data})=>{
        if(current!==worker)return;
        if(data.failed)return fail(true);
        if(data.ready){
          clearTimeout(bootTimer);
          ready=true;status('yes','设备端处理');
          for(const [id,q] of queue)send(id,q);
          return;
        }
        const q=queue.get(data.id);
        if(!q)return;
        clearTimeout(q.timer);queue.delete(data.id);
        if(data.error)q.reject(Error(data.error));else q.resolve(data.result);
      };
    }catch{fail(false);}
  }
  window.browserApi=(path,body)=>new Promise((resolve,reject)=>{
    const id=++n;
    const request={resolve,reject,message:{id,path,body:ready?body:JSON.parse(JSON.stringify(body))}};
    queue.set(id,request);
    if(failed)start();
    else if(ready)send(id,request);
  });
  start();
})();
