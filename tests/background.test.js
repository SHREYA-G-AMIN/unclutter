import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {webcrypto} from "node:crypto";

function worker({selected="Selected original passage.",existing=false,fail=false}={}) {
  let listener, menu, command, updated, installs=[], calls=[];
  const context=vm.createContext({
    crypto:webcrypto,TextEncoder,AbortSignal,Date,console,
    chrome:{runtime:{id:"ext",onInstalled:{addListener:f=>installs.push(f)},onMessage:{addListener:f=>listener=f}},
      storage:{local:{get:async()=>({"simplification:legacy":{},overloadLog:[{}],theme:"dark"}),remove:async(keys)=>calls.push({removed:keys})}},
      contextMenus:{removeAll:cb=>cb(),create:(entry,cb)=>{calls.push({menu:entry});cb?.();},onClicked:{addListener:f=>menu=f}},
      commands:{onCommand:{addListener:f=>command=f}},
      action:{setBadgeText:async x=>calls.push({badge:x}),setTitle:async()=>{},setBadgeBackgroundColor:async()=>{}},
      scripting:{insertCSS:async x=>calls.push({css:x}),executeScript:async x=>{
        if(x.func){calls.push({capture:x.target});if(fail)throw Error("blocked");return [{documentId:"doc-1",result:{text:selected,truncated:false}}];}
        calls.push({inject:x});return [];
      }},
      tabs:{sendMessage:async(id,message,options)=>{
        calls.push({message,options,id});
        if(message.type==="GET_PAGE_STATE"&&!existing) throw Error("not injected");
        return {ok:true};
      },query:async()=>[{id:7,url:"https://example.test"}],onUpdated:{addListener:f=>updated=f}},
    },
    fetch:async(url,opts)=>{
      calls.push({url,payload:JSON.parse(opts.body)});
      await new Promise(r=>setTimeout(r,10));
      return {ok:true,json:async()=>({ok:true,data:{summary:"success"}})};
    },
  });
  context.importScripts=()=>vm.runInContext(readFileSync("shared/core.js","utf8"),context);
  vm.runInContext(readFileSync("background/background.js","utf8"),context);
  const send=(message,sender={id:"ext",tab:{id:1}})=>new Promise(resolve=>listener(message,sender,resolve));
  return {send,install:async()=>{for(const f of installs) await f();},menu:(info,tab)=>menu(info,tab),command:(name,tab)=>command(name,tab),updated:(id,change)=>updated(id,change),calls};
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

test("Focus Selection registers a selection-only menu and captures the exact document without backend calls",async()=>{
  const w=worker();
  await w.install();
  const menu=w.calls.find(x=>x.menu).menu;
  assert.equal(menu.id,"unclutter-focus-selection");
  assert.deepEqual(Array.from(menu.contexts),["selection"]);
  w.calls.length=0;
  assert.equal(await w.menu({menuItemId:menu.id,selectionText:"Selected original passage.",editable:false,frameId:0},{id:7,url:"https://example.test"}),true);
  const activation=w.calls.find(x=>x.message?.type==="FOCUS_SELECTION");
  assert.equal(activation.message.text,"Selected original passage.");
  assert.equal(activation.options.documentId,"doc-1");
  assert.deepEqual(Array.from(w.calls.find(x=>x.inject).inject.target.documentIds),["doc-1"]);
  assert.ok(!w.calls.some(x=>x.url));
  assert.ok(!w.calls.some(x=>x.removed));
});
test("Focus Selection keyboard command reuses already-injected reader",async()=>{
  const w=worker({existing:true});
  await w.command("focus-selection",{id:7,url:"https://example.test"});
  assert.ok(w.calls.some(x=>x.message?.type==="FOCUS_SELECTION"));
  assert.ok(!w.calls.some(x=>x.inject || x.css || x.url));
});
test("Focus Selection rejects empty, edited, changed and restricted page selections",async()=>{
  const tab={id:7,url:"https://example.test"};
  let w=worker({selected:" "});
  assert.equal(await w.command("focus-selection",tab),false);
  assert.equal(w.calls.at(-1).badge.text,"!");
  for (const info of [
    {editable:true,selectionText:"Selected original passage."},
    {frameId:2,selectionText:"Selected original passage."},
    {selectionText:"Different selection"}
  ]) {
    w=worker();
    assert.equal(await w.menu({menuItemId:"unclutter-focus-selection",...info},tab),false);
    assert.ok(!w.calls.some(x=>x.message?.type==="FOCUS_SELECTION" || x.url));
  }
  w=worker({fail:true});
  assert.equal(await w.command("focus-selection",tab),false);
  assert.ok(!w.calls.some(x=>x.message?.type==="FOCUS_SELECTION"));
});
