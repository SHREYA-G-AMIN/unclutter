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
  if (!UnclutterCore.AI_ENABLED || sender.id !== chrome.runtime.id || !sender.tab?.id || message.consent !== true) {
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

// Focus Selection: a native selection-only entry point. This path never calls
// simplifyContent, stores the passage, or reads the surrounding article.
const FOCUS_MENU_ID = "unclutter-focus-selection";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    if (chrome.runtime.lastError) return;
    chrome.contextMenus.create({
      id: FOCUS_MENU_ID,
      title: "Unclutter — Focus on selected text",
      contexts: ["selection"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    }, () => { void chrome.runtime.lastError; });
  });
});

async function selectionBadge(tabId, failed = false) {
  if (!Number.isInteger(tabId)) return;
  try {
    await chrome.action.setBadgeText({tabId,text:failed?"!":""});
    await chrome.action.setTitle({tabId,title:failed
      ?"Unclutter: select non-editable text on a regular webpage, then try again."
      :"UNCLUTTER - The Calm Mode"});
    if (failed) await chrome.action.setBadgeBackgroundColor({tabId,color:"#805634"});
  } catch { /* Tab may have closed. */ }
}

async function focusSelection(tab, menuInfo = null) {
  if (!Number.isInteger(tab?.id)) return false;
  try {
    // Do not open a selection from an editable field or a child frame in an
    // unrelated top-level document. No permission to all sites is required.
    if (!/^https?:\/\//i.test(tab.url || "") ||
        menuInfo?.editable || (menuInfo?.frameId ?? 0) !== 0) throw Error("Unsupported selection");

    const [capture] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      func:() => {
        const selection=window.getSelection();
        if(!selection || selection.isCollapsed) return null;
        const element = n => n?.nodeType===1?n:n?.parentElement;
        const blocked="input,textarea,select,[contenteditable]:not([contenteditable='false'])";
        if ([element(selection.anchorNode),element(selection.focusNode),document.activeElement]
          .some(el=>el?.closest(blocked))) return null;
        let text=selection.toString();
        const truncated=text.length>12000;
        text=text.slice(0,12000);
        return {text,truncated};
      },
    });
    if (!capture?.documentId || !capture.result?.text?.trim()) throw Error("Select text first");
    const source = capture.result;
    // Refuse a changed context-menu selection rather than reading different text.
    if (menuInfo && typeof menuInfo.selectionText === "string") {
      const reported=menuInfo.selectionText.replace(/\s+/g," ").trim();
      const actual=source.text.replace(/\s+/g," ").trim();
      const truncatedMatch=source.truncated && reported.startsWith(actual);
      if (reported !== actual && !truncatedMatch) throw Error("Selection changed");
    }
    const target={tabId:tab.id,documentIds:[capture.documentId]};
    const options={documentId:capture.documentId};
    let existing;
    try {existing=await chrome.tabs.sendMessage(tab.id,{type:"GET_PAGE_STATE"},options);}
    catch { /* Script has not been injected into this document. */ }
    if(!existing?.ok) {
      await chrome.scripting.insertCSS({target,files:["content/content.css","content/ai.css"]});
      await chrome.scripting.executeScript({target,files:["shared/core.js","content/content.js","content/ai.js"]});
    }
    const response=await chrome.tabs.sendMessage(tab.id,{
      type:"FOCUS_SELECTION",text:source.text,truncated:source.truncated,
    },options);
    if(!response?.ok) throw Error("Reader unavailable");
    await selectionBadge(tab.id);
    return true;
  } catch {
    await selectionBadge(tab.id,true);
    return false;
  }
}

chrome.contextMenus.onClicked.addListener((info,tab) => {
  if(info.menuItemId===FOCUS_MENU_ID) return focusSelection(tab,info);
});

chrome.commands.onCommand.addListener(async (command,tab) => {
  if(command!=="focus-selection") return;
  const active=tab || (await chrome.tabs.query({active:true,currentWindow:true}))[0];
  return focusSelection(active);
});

chrome.tabs.onUpdated.addListener((tabId,change) => {
  if(change.status==="loading") void selectionBadge(tabId);
});
