import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import "../shared/core.js";

const popupCode=readFileSync("popup/popup.js","utf8");

function mockElement() {
  return {checked:false,disabled:false,value:"1",textContent:"",dataset:{},
    classList:{toggle(){},contains(){return false;}},
    setAttribute(){},
    events:{},
    addEventListener(type,listener){this.events[type]=listener;},
  };
}

function browser() {
  const pages = new Map();
  const calls=[];
  let current;
  function open(id,url,documentId) {
    const page={id,url,documentId,injected:false};
    page.consent=UnclutterCore.createPageConsent(()=>page.url);
    pages.set(documentId,page);current=page;return page;
  }
  const first=open(1,"https://example.test/article","doc-1");
  const chrome={
    tabs:{
      query:async()=>[{id:current.id,url:current.url}],
      sendMessage:async(tabId,msg,options)=>{
        const page=options?.documentId?pages.get(options.documentId):current;
        calls.push({tabId,msg,options});
        if(!page?.injected || page.id!==tabId || page!==current)throw Error("No receiver");
        if(msg.type==="GET_PAGE_STATE")return {ok:true,aiConsent:page.consent.enabled(),reader:{}};
        if(msg.type==="SET_AI_CONSENT")return {ok:page.consent.set(msg.enabled,msg.url),aiConsent:page.consent.enabled()};
        if(msg.type==="ACTIVATE_MODE")return {ok:true,aiConsent:page.consent.enabled(),loading:page.consent.enabled()};
        return {ok:true};
      },
    },
    scripting:{
      executeScript:async opts=>{
        if(opts.func)return [{documentId:current.documentId,result:current.url}];
        const page=pages.get(opts.target.documentIds[0]);
        if(page!==current)throw Error("Stale document");
        page.injected=true;return [];
      },
      insertCSS:async()=>{},
    },
    storage:{local:{get:(key,cb)=>cb({theme:"dark"}),set:async()=>{}},onChanged:{addListener(){}}},
  };
  async function popup() {
    const elements=new Map();
    const ids=["status","readerPlayPause","readerStop","readerSpeed","readerStatus","themeToggle","themeIcon","dyslexiaFont","aiConsent","resetBtn","profileSize","profileDensity","profileFont","profileWidth","profileValue","openCalmSpace"];
    ids.forEach(id=>elements.set(id,mockElement()));
    const mode=mockElement();mode.dataset.state="overwhelmed";
    const document={getElementById:id=>elements.get(id),querySelectorAll:()=>[mode],body:mockElement()};
    const context=vm.createContext({document,chrome,console,setInterval(){}});
    vm.runInContext(popupCode,context);
    await vm.runInContext("refreshState()",context);
    return {checkbox:elements.get("aiConsent"),mode,status:elements.get("status"),refresh:()=>vm.runInContext("refreshState()",context)};
  }
  return {first,open,popup,calls};
}

test("Checking AI stays checked across mode activations and popup reopening",async()=>{
  const b=browser();
  const p=await b.popup();
  assert.equal(p.checkbox.checked,false);
  p.checkbox.checked=true;
  await p.checkbox.events.change();
  assert.equal(p.checkbox.checked,true);
  assert.equal(b.first.consent.enabled(),true);
  assert.ok(!b.calls.some(c=>c.msg.type==="ACTIVATE_MODE"));
  const grant=b.calls.find(c=>c.msg.type==="SET_AI_CONSENT");
  assert.equal(grant.msg.url,b.first.url);
  assert.equal(grant.options.documentId,b.first.documentId);
  await p.mode.events.click();
  assert.equal(p.checkbox.checked,true);
  const activation=b.calls.find(c=>c.msg.type==="ACTIVATE_MODE");
  assert.equal(Object.hasOwn(activation.msg,"consent"),false);
  const reopened=await b.popup();
  assert.equal(reopened.checkbox.checked,true);
  reopened.checkbox.checked=false;
  await reopened.checkbox.events.change();
  assert.equal(b.first.consent.enabled(),false);
  assert.equal(reopened.checkbox.checked,false);
});

test("Popup grants do not cross a new document, refreshed page, or another tab",async()=>{
  const b=browser();
  const p=await b.popup();
  p.checkbox.checked=true;await p.checkbox.events.change();
  const next=b.open(1,b.first.url,"doc-2");
  const refreshed=await b.popup();
  assert.equal(refreshed.checkbox.checked,false);
  assert.equal(next.consent.enabled(),false);
  const other=b.open(2,"https://example.test/other","doc-3");
  refreshed.checkbox.checked=true;
  await refreshed.checkbox.events.change(); // stale popup from doc-2
  assert.equal(refreshed.checkbox.checked,false);
  assert.equal(other.consent.enabled(),false);
  assert.equal(b.first.consent.enabled(),true);
});
