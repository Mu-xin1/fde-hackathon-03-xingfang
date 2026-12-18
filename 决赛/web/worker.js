'use strict';
importScripts('/runtime/pyodide.js');
async function boot(){
  const [py,res] = await Promise.all([loadPyodide({indexURL:'/runtime/'}),fetch('/rules.zip',{cache:'no-cache'})]);
  if (!res.ok) throw Error('无法读取业务模块');
  py.unpackArchive(await res.arrayBuffer(), 'zip');
  return py.runPython(`
import json
from router import route
def handle_json(path, body):
    try:
        return json.dumps({"result":route(path,json.loads(body))},ensure_ascii=False,allow_nan=False)
    except ValueError as err:
        return json.dumps({"error":str(err)})
    except (TypeError, KeyError, IndexError):
        return json.dumps({"error":"字段缺失或格式有误，请先核对输入。"})
handle_json`);
}
const ready=boot();
ready.then(()=>postMessage({ready:true})).catch(e=>{console.error(e);postMessage({failed:true})});
onmessage=async ({data})=>{
  try{
    const handle=await ready;
    postMessage({id:data.id,...JSON.parse(handle(data.path,JSON.stringify(data.body)))});
  }catch(e){console.error(e);postMessage({id:data.id,error:'本页处理失败，请刷新后检查输入。'})}
};
