importScripts("../shared/core.js");

const API_BASE_URL = "https://unclutter-lyart.vercel.app";
const CACHE_PREFIX = "unclutter:cache:v2:";
const CACHE_TTL = 24 * 60 * 60 * 1000;
const CACHE_LIMIT = 40;
const inFlight = new Map();

chrome.runtime.onInstalled.addListener(async () => {
  // Older versions collected hostnames and stored full URL cache keys.
  const stored = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(["overloadLog", "aiReaderState",
    ...Object.keys(stored).filter(k => k.startsWith("simplification:"))]);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== "SIMPLIFY_CONTENT") return false;
  if (sender.id !== chrome.runtime.id || !sender.tab?.id || message.consent !== true) {
    sendResponse({ok:false,error:"AI requires explicit consent."});
    return false;
  }
  simplifyContent(message.payload).then(data => sendResponse({ok:true,data}))
    .catch(() => sendResponse({ok:false,error:"AI simplification is temporarily unavailable."}));
  return true;
});

async function simplifyContent(payload) {
  const { text, mode, title, blocks, truncated } = payload || {};
  if (typeof text !== "string" || !text.trim() || text.length > UnclutterCore.MAX_TEXT ||
      !UnclutterCore.MODES.includes(mode)) throw Error("Invalid page");
  // The digest contains no readable URL or title. AI cache is memory-only so
  // a browser restart clears all summaries; persisted content is opt-in elsewhere.
  const key = CACHE_PREFIX + await UnclutterCore.digest(JSON.stringify([mode,title,text,blocks,truncated]));
  const cached = memoryCache.get(key);
  if (cached?.expiresAt > Date.now()) return cached.data;
  if (inFlight.has(key)) return inFlight.get(key);
  const pending = (async () => {
    const response = await fetch(API_BASE_URL + "/api/simplify", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({title,text,mode,blocks,truncated}), // Never sends the source URL.
      signal:AbortSignal.timeout(25000),
    });
    const result = await response.json();
    if (!response.ok || !result.ok || !result.data) throw Error("AI failed");
    memoryCache.set(key,{data:result.data,expiresAt:Date.now()+CACHE_TTL});
    for (const [k,v] of memoryCache) if (v.expiresAt <= Date.now()) memoryCache.delete(k);
    while (memoryCache.size > CACHE_LIMIT) memoryCache.delete(memoryCache.keys().next().value);
    return result.data;
  })();
  inFlight.set(key,pending);
  try { return await pending; } finally { inFlight.delete(key); }
}
const memoryCache = new Map();
