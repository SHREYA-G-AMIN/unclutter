import { generateSimplification } from "./gemini.js";
import { buildSimplificationPrompt } from "./prompts.js";
import { takeQuota } from "./rate-limit.js";

const MODES = new Set(["overwhelmed","cant-focus","eyes-hurt","sensory-overload"]);
const HEADERS = {"Access-Control-Allow-Origin":"*", "Access-Control-Allow-Methods":"GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":"Content-Type", "Cache-Control":"no-store"};
const json = (data,status=200,extra={}) => Response.json(data,{status,headers:{...HEADERS,...extra}});
const clean = (v,n) => typeof v === "string" ? v.trim().slice(0,n) : "";

export function validatePayload(body) {
  if (!body || !MODES.has(body.mode) || typeof body.text !== "string" ||
      !body.text.trim() || body.text.length > 12000) return null;
  const title = clean(body.title,300), text = body.text.trim();
  let blocks = [{id:"s1",text}];
  if (Array.isArray(body.blocks) && body.blocks.length && body.blocks.length <= 150) {
    const valid = body.blocks.every((b,i)=> b && b.id === "s"+(i+1) &&
      typeof b.text === "string" && b.text.trim());
    if (!valid || body.blocks.map(b=>b.text).join("\n").trim() !== text) return null;
    blocks = body.blocks.map(({id,text})=>({id,text}));
  }
  return { title,text,mode:body.mode,blocks,truncated:body.truncated === true };
}

export function normalizeResult(raw, page) {
  if (!raw || typeof raw !== "object") throw Error("Invalid AI result");
  const ids = new Set(page.blocks.map(b=>b.id));
  const details = Array.isArray(raw.details) ? raw.details.slice(0,5).flatMap(item=>{
    const text = clean(item?.text,600);
    const sourceIds = Array.isArray(item?.sourceIds)
      ? [...new Set(item.sourceIds.filter(id=>ids.has(id)))].slice(0,3) : [];
    return text && sourceIds.length ? [{text,sourceIds}] : [];
  }) : [];
  const result = {title:clean(raw.title,300)||page.title||"Simplified page",
    summary:clean(raw.summary,600),
    keyPoints:Array.isArray(raw.keyPoints)?raw.keyPoints.map(x=>clean(x,400)).filter(Boolean).slice(0,5):[],
    details,nextStep:clean(raw.nextStep,400),calmingNote:clean(raw.calmingNote,300),
    source:"ai", truncated:page.truncated};
  if(!result.summary || !result.keyPoints.length || !result.nextStep) throw Error("Missing required fields");
  return result;
}

async function readLimitedJson(request) {
  const max = 110000; // Covers 12k characters repeated in structured blocks plus JSON escaping.
  if (Number(request.headers.get("content-length")) > max) throw new RangeError("Body too large");
  const reader = request.body?.getReader();
  if(!reader) throw Error("Missing body");
  let size=0, text="";
  const decoder=new TextDecoder();
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done) break;
      size+=value.byteLength;
      if(size>max){await reader.cancel();throw new RangeError("Body too large");}
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } finally {reader.releaseLock();}
}

export function OPTIONS() { return new Response(null,{status:204,headers:HEADERS}); }
export function GET() {return json({service:"unclutter-ai",status:"reachable"});}
export async function handlePost(request, deps={takeQuota,generateSimplification}) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return json({ok:false,error:"JSON required."},415);
  let page;
  try {page=validatePayload(await readLimitedJson(request));}
  catch(e){return json({ok:false,error:"Invalid request body."},e instanceof RangeError?413:400);}
  if(!page) return json({ok:false,error:"Invalid mode or page content."},400);
  try {
    if(!await deps.takeQuota(request)) return json({ok:false,error:"AI limit reached. Try local mode."},429,{"Retry-After":"60"});
  } catch {return json({ok:false,error:"AI temporarily unavailable. Try local mode."},503);}
  try {
    // One Gemini call per quota unit; no retry beyond the request timeout.
    const raw=JSON.parse(await deps.generateSimplification(buildSimplificationPrompt(page)));
    return json({ok:true,data:normalizeResult(raw,page)});
  } catch {
    // Do not log raw provider errors or private webpage text.
    console.error("Unclutter simplification failed");
    return json({ok:false,error:"Unable to simplify this page right now."},502);
  }
}
export function POST(request) { return handlePost(request); }
export default {async fetch(request) {
  if(request.method==="POST") return POST(request);
  if(request.method==="OPTIONS") return OPTIONS();
  if(request.method==="GET") return GET();
  return json({ok:false,error:"Method not allowed."},405);
}};
