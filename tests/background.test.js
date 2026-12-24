import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {webcrypto} from "node:crypto";

function worker() {
  let listener, install, calls=[];
  const context=vm.createContext({
    crypto:webcrypto,TextEncoder,AbortSignal,Date,console,
    chrome:{runtime:{id:"ext",onInstalled:{addListener:f=>install=f},onMessage:{addListener:f=>listener=f}},
      storage:{local:{get:async()=>({"simplification:legacy":{},overloadLog:[{}],theme:"dark"}),remove:async(keys)=>calls.push({removed:keys})}}},
    fetch:async(url,opts)=>{
      calls.push({url,payload:JSON.parse(opts.body)});
      await new Promise(r=>setTimeout(r,10));
      return {ok:true,json:async()=>({ok:true,data:{summary:"success"}})};
    },
  });
  context.importScripts=()=>vm.runInContext(readFileSync("shared/core.js","utf8"),context);
  vm.runInContext(readFileSync("background/background.js","utf8"),context);
  const send=(message,sender={id:"ext",tab:{id:1}})=>new Promise(resolve=>listener(message,sender,resolve));
  return {send,install:()=>install(),calls};
}
test("worker rejects unconsented requests, strips URLs and coalesces concurrent identical content",async()=>{
  const w=worker();
  const payload={text:"A readable article",title:"Test",url:"https://private.test/token",mode:"overwhelmed"};
  const msg={type:"SIMPLIFY_CONTENT",consent:true,payload};
  assert.equal((await w.send({...msg,consent:false})).ok,false);
  assert.equal((await w.send(msg,{id:"other",tab:{id:1}})).ok,false);
  assert.equal(w.calls.length,0);
  const [a,b]=await Promise.all([w.send(msg),w.send(msg)]);
  assert.equal(a.ok,true);assert.equal(b.ok,true);
  assert.equal(w.calls.length,1);
  assert.ok(!("url" in w.calls[0].payload));
  await w.send(msg);assert.equal(w.calls.length,1);
  await w.send({...msg,payload:{...payload,text:"Changed article"}});assert.equal(w.calls.length,2);
  await w.send({...msg,payload:{...payload,mode:"cant-focus"}});assert.equal(w.calls.length,3);
});
test("upgrade clears old persistent history and URL-based cache, not preferences",async()=>{
  const w=worker();await w.install();
  assert.ok(w.calls[0].removed.includes("overloadLog"));
  assert.ok(w.calls[0].removed.includes("simplification:legacy"));
  assert.ok(!w.calls[0].removed.includes("theme"));
});
