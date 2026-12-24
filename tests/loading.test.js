import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import "../shared/core.js";

const code = readFileSync("content/ai.js", "utf8");
const page = { title: "Article", text: "Useful text", blocks: [{id:"s1",text:"Useful text"}] };
const ai = { title: "AI title", summary: "Summary", keyPoints: ["Point"], nextStep: "Read", calmingNote: "Done" };

function setup() {
  const requests = [], intervals = new Map(), deadlines = new Map();
  let overlay = null, onMessage, now = 0, nextTimer = 0, mode = null;
  function element() {
    const children = new Map();
    return {
      attributes: {}, dataset: {}, events: {}, classList: {remove(){}},
      textContent: "", innerHTML: "",
      setAttribute(k,v){this.attributes[k]=v;},
      removeAttribute(k){delete this.attributes[k];},
      addEventListener(k,fn){this.events[k]=fn;},
      querySelector(k){
        if(!children.has(k)) children.set(k,element());
        return children.get(k);
      },
      focus(){},
      remove(){overlay=null;},
    };
  }
  const document = {
    getElementById:id => id === "unclutter-ai-overlay" ? overlay : null,
    body:{appendChild(el){overlay=el;}}, createElement:element,
    addEventListener(){}, querySelectorAll:()=>[],
  };
  const url = "https://example.test/article";
  const context = vm.createContext({
    UnclutterCore: {...UnclutterCore,extract:()=>page,measure:()=>({score:1})},
    UnclutterPage: {clearAll(){mode=null;}, applyMode(value){mode=value;},getState:()=>({mode})},
    document, window:{location:{href:url},addEventListener(){}},
    chrome:{runtime:{id:"test",onMessage:{addListener(fn){onMessage=fn;}},
      sendMessage(message,callback){requests.push({message,callback});}},
      storage:{local:{get:(k,cb)=>cb({theme:"dark"})},onChanged:{addListener(){}}}},
    performance:{now:()=>now},
    setInterval:(fn,ms)=>{intervals.set(++nextTimer,{fn,ms});return nextTimer;},
    clearInterval:id=>intervals.delete(id),
    setTimeout:(fn,ms)=>{deadlines.set(++nextTimer,{fn,ms});return nextTimer;},
    clearTimeout:id=>deadlines.delete(id),
  });
  vm.runInContext(code,context);
  function dispatch(message) {
    let response; onMessage(message,{id:"test"},value=>{response=value;}); return response;
  }
  function start() {
    dispatch({type:"SET_AI_CONSENT",enabled:true,url});
    return dispatch({type:"ACTIVATE_MODE",mode:"overwhelmed"});
  }
  function advance(ms) {
    now+=ms;
    for(const {fn} of intervals.values()) fn();
    for(const [id,timer] of deadlines) if(now>=timer.ms) {deadlines.delete(id);timer.fn();}
  }
  return {start,dispatch,advance,requests,intervals,deadlines,
    overlay:()=>overlay,state:()=>dispatch({type:"GET_PAGE_STATE"})};
}

test("AI loading reports elapsed time, slow feedback and clears timers on success",()=>{
  const b=setup();
  assert.equal(b.start().loading,true);
  assert.equal(b.overlay().attributes["aria-busy"],"true");
  assert.match(b.overlay().querySelector("#unclutter-loading-stage").textContent,/Page text ready/);
  b.advance(8000);
  assert.equal(b.overlay().querySelector("#unclutter-loading-elapsed").textContent,"8s");
  assert.match(b.overlay().querySelector("#unclutter-loading-hint").textContent,/Still working/);
  b.requests[0].callback({ok:true,data:ai});
  assert.equal(b.state().loading,false);
  assert.equal(b.state().resultSource,"ai");
  assert.equal(b.overlay().attributes["aria-busy"],undefined);
  assert.equal(b.intervals.size+b.deadlines.size,0);
});

test("choosing the basic view invalidates a pending AI result",()=>{
  const b=setup();
  b.start();
  b.overlay().querySelector("#unclutter-use-local").events.click();
  assert.equal(b.state().resultSource,"local");
  assert.equal(b.state().loading,false);
  assert.match(b.overlay().querySelector(".unclutter-ai-content").innerHTML,/may already have been sent/);
  b.requests[0].callback({ok:true,data:ai});
  assert.equal(b.state().resultSource,"local");
  assert.equal(b.intervals.size+b.deadlines.size,0);
});

test("a missing response times out to the basic reader instead of spinning forever",()=>{
  const b=setup();
  b.start();
  b.advance(30000);
  assert.equal(b.state().resultSource,"local");
  assert.equal(b.state().loading,false);
  b.requests[0].callback({ok:true,data:ai});
  assert.equal(b.state().resultSource,"local");
  assert.equal(b.intervals.size+b.deadlines.size,0);
});

test("closing or revoking consent clears loading timers and ignores late responses",()=>{
  for (const action of [{type:"RESET"},{type:"SET_AI_CONSENT",enabled:false,url:"https://example.test/article"}]) {
    const b=setup();
    b.start();
    b.dispatch(action);
    assert.equal(b.overlay(),null);
    assert.equal(b.state().loading,false);
    assert.equal(b.intervals.size+b.deadlines.size,0);
    b.requests[0].callback({ok:true,data:ai});
    assert.equal(b.overlay(),null);
  }
});

test("local-only reading never starts the loader or sends an AI request",()=>{
  const b=setup();
  b.dispatch({type:"ACTIVATE_MODE",mode:"cant-focus"});
  assert.equal(b.state().resultSource,"local");
  assert.equal(b.state().loading,false);
  assert.equal(b.intervals.size+b.deadlines.size+b.requests.length,0);
});
