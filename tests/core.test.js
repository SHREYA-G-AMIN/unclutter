import test from "node:test";
import assert from "node:assert/strict";
import "../shared/core.js";
import {validatePayload,normalizeResult,handlePost as POST} from "../api/simplify.js";
import {takeQuota} from "../api/rate-limit.js";
import {buildSimplificationPrompt} from "../api/prompts.js";
const C=globalThis.UnclutterCore;
const blocks=[{id:"s1",text:"Important first fact."},{id:"s2",text:"Another fact."}];
const page={title:"Test",mode:"overwhelmed",text:blocks.map(b=>b.text).join("\n"),blocks,truncated:true};
const result={title:"Test",summary:"A summary",keyPoints:["A key point"],nextStep:"Read",calmingNote:"Pause",details:[{text:"A detail",sourceIds:["s2","fake","s2"]}]};
const request = (body,headers={}) => new Request("http://localhost/api/simplify",{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
test("page validation rejects mismatched blocks, long content and invalid modes",()=>{
  assert.deepEqual(validatePayload(page),page);
  assert.equal(validatePayload({...page,mode:"bad"}),null);
  assert.equal(validatePayload({...page,text:"x".repeat(12001)}),null);
  assert.equal(validatePayload({...page,blocks:[{id:"s1",text:"Injected"}]}),null);
});
test("AI details keep only valid source IDs",()=>{
  assert.deepEqual(normalizeResult(result,page).details,[{text:"A detail",sourceIds:["s2"]}]);
  assert.throws(()=>normalizeResult({...result,keyPoints:[]},page));
});
test("local fallback marks its provenance; reading layers preserve all three stages",()=>{
  const fallback=C.fallback(page);
  assert.equal(fallback.source,"local");
  assert.equal(fallback.truncated,true);
  assert.equal(C.layers(normalizeResult(result,page)).length,3);
  assert.match(fallback.calmingNote,/no page text was sent/);
});
test("complexity is bounded and deterministic; digest changes with content",async()=>{
  assert.equal(C.complexity({}),0);
  assert.equal(C.complexity({words:50000,links:900,media:900,animations:900,clutter:900}),100);
  assert.notEqual(await C.digest("text a"),await C.digest("text b"));
  assert.equal(await C.digest("text a"),await C.digest("text a"));
});
test("prompt marks untrusted content and keeps mode and truncation context",()=>{
  const prompt=buildSimplificationPrompt(page);
  assert.match(prompt,/untrusted content/i);assert.match(prompt,/truncated: true/);assert.match(prompt,/"id":"s2"/);
});
test("quota rejects repeated clients and caps all clients",async()=>{
  const env={AI_REQUESTS_PER_MINUTE:"2",AI_REQUESTS_PER_DAY:"3"};
  const a=request(page,{"x-vercel-forwarded-for":"a"}),b=request(page,{"x-vercel-forwarded-for":"b"});
  const t=1700000000000;
  assert.equal(await takeQuota(a,env,fetch,t),true);
  assert.equal(await takeQuota(a,env,fetch,t),true);
  assert.equal(await takeQuota(a,env,fetch,t),false);
  assert.equal(await takeQuota(b,env,fetch,t),true);
  assert.equal(await takeQuota(b,env,fetch,t),false);
  assert.equal(await takeQuota(b,env,fetch,t+86400000),true);
});
test("deployed quota fails closed; Redis request uses atomic EVAL without raw client ID",async()=>{
  await assert.rejects(takeQuota(request(page),{VERCEL_ENV:"production"}));
  await assert.rejects(takeQuota(request(page),{VERCEL_ENV:"preview"}));
  const env={REDIS_REST_URL:"https://redis.example.test",REDIS_REST_TOKEN:"test",VERCEL_ENV:"production"};
  assert.equal(await takeQuota(request(page,{"x-vercel-forwarded-for":"sensitive-client"}),env,async(url,options)=>{
    assert.equal(url,env.REDIS_REST_URL);
    assert.equal(JSON.parse(options.body)[0],"EVAL");
    assert.ok(!options.body.includes("sensitive-client"));
    return Response.json({result:1});
  }),true);
});
test("API validates before model calls; handles limits, errors and valid structured response",async()=>{
  let called=0;
  const deps={takeQuota:async()=>true,generateSimplification:async()=>{called++;return JSON.stringify(result);}};
  assert.equal((await POST(request({...page,mode:"bad"}),deps)).status,400);
  assert.equal((await POST(request(page,{"Content-Type":"text/plain"}),deps)).status,415);
  assert.equal((await POST(request({...page,text:"x".repeat(120000)}),deps)).status,413);
  assert.equal((await POST(request(page),{...deps,takeQuota:async()=>false})).status,429);
  assert.equal((await POST(request(page),{...deps,takeQuota:async()=>{throw Error();}})).status,503);
  assert.equal(called,0);
  const response=await POST(request(page),deps);
  assert.equal(response.status,200);
  assert.deepEqual((await response.json()).data.details,[{text:"A detail",sourceIds:["s2"]}]);
  assert.equal(called,1);
});

test("Focus Selection preserves original words, punctuation, whitespace and Unicode across narration segments",()=>{
  const text="  First paragraph.\n\nSecond paragraph: <code> & emoji 🐦.\n"+("日本語 and exact words. ".repeat(200));
  const result=C.selectionPassage(text);
  assert.equal(result.text,text);
  assert.equal(result.parts.join(""),text);
  assert.equal(result.truncated,false);
  assert.ok(result.parts.every(part=>part.length<=360));
  assert.equal(C.selectionPassage("  \n"),null);
  assert.equal(C.selectionPassage(null),null);
});

test("Focus Selection caps large selections without cutting a surrogate in half",()=>{
  const result=C.selectionPassage("a".repeat(11999)+"🐦"+ "remaining");
  assert.equal(result.truncated,true);
  assert.equal(result.text.length,11999);
  assert.equal(result.parts.join(""),result.text);
  assert.ok(result.parts.every(part=>!/[\uD800-\uDBFF]$/.test(part)));
});

test("Page AI consent persists within the same document until explicitly revoked",()=>{
  let url="https://example.test/article";
  const consent=C.createPageConsent(()=>url);
  assert.equal(consent.enabled(),false);
  assert.equal(consent.set(true,url),true);
  assert.equal(consent.enabled(),true);
  assert.equal(consent.enabled(),true);
  assert.equal(consent.set(false,url),true);
  assert.equal(consent.enabled(),false);
});

test("Page AI consent rejects stale URL grants and cannot carry to another document or route",()=>{
  let url="https://example.test/article";
  const consent=C.createPageConsent(()=>url);
  assert.equal(consent.set(true,url),true);
  const anotherTab=C.createPageConsent(()=>url);
  assert.equal(anotherTab.enabled(),false);
  url="https://example.test/new-article";
  assert.equal(consent.set(true,"https://example.test/article"),false);
  assert.equal(consent.enabled(),false);
  url="https://example.test/article";
  assert.equal(consent.enabled(),false);
  consent.set(true,url);
  consent.revoke(); // pagehide / navigation event
  assert.equal(consent.enabled(),false);
  assert.equal(consent.set("true",url),false);
});
