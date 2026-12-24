// Atomic fixed-window quotas across serverless instances via a Redis REST endpoint.
// No reusable secret is embedded in the extension. Production fails closed if
// the quota store is missing or down. Local development uses an in-memory window.
import { createHash } from "node:crypto";
const local = new Map();
const WINDOW = 60;
const DAY = 86400;
const SCRIPT = `
local a = tonumber(redis.call('GET', KEYS[1]) or '0')
local b = tonumber(redis.call('GET', KEYS[2]) or '0')
if a >= tonumber(ARGV[1]) or b >= tonumber(ARGV[2]) then return 0 end
if redis.call('INCR', KEYS[1]) == 1 then redis.call('EXPIRE', KEYS[1], ARGV[3]) end
if redis.call('INCR', KEYS[2]) == 1 then redis.call('EXPIRE', KEYS[2], ARGV[4]) end
return 1`;

function limit(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export async function takeQuota(request, env = process.env, fetcher = fetch, now = Date.now()) {
  const production = env.VERCEL_ENV === "production" || env.NODE_ENV === "production";
  const perMinute = limit(env.AI_REQUESTS_PER_MINUTE, 5);
  const perDay = limit(env.AI_REQUESTS_PER_DAY, 150);
  // On Vercel this platform-provided header is used for fairness, not authentication.
  // Global quota is enforced independently even if callers vary identifiers.
  const client = request.headers.get("x-vercel-forwarded-for") || "unknown";
  const scope = createHash("sha256").update(client).digest("hex").slice(0,24);
  const seconds = Math.floor(now/1000);
  const keys = ["unclutter:minute:"+Math.floor(seconds/WINDOW)+":"+scope,
    "unclutter:day:"+Math.floor(seconds/DAY)];
  const ttl = [WINDOW - seconds%WINDOW, DAY - seconds%DAY];
  if (env.REDIS_REST_URL && env.REDIS_REST_TOKEN) {
    const response = await fetcher(env.REDIS_REST_URL, {
      method:"POST",
      headers:{"Authorization":"Bearer "+env.REDIS_REST_TOKEN,"Content-Type":"application/json"},
      body:JSON.stringify(["EVAL", SCRIPT, 2, ...keys, perMinute, perDay, ...ttl]),
      signal:AbortSignal.timeout(2500),
    });
    if (!response.ok) throw Error("Quota service unavailable");
    const data = await response.json();
    if (data.result !== 0 && data.result !== 1) throw Error("Invalid quota response");
    return data.result === 1;
  }
  if (production || env.VERCEL_ENV === "preview") throw Error("Quota service not configured");
  for (const [k,v] of local) if(v.expires <= seconds) local.delete(k);
  const a = local.get(keys[0])?.count || 0, b = local.get(keys[1])?.count || 0;
  if (a >= perMinute || b >= perDay) return false;
  local.set(keys[0],{count:a+1,expires:seconds+ttl[0]});
  local.set(keys[1],{count:b+1,expires:seconds+ttl[1]});
  return true;
}
