// Shared by the background worker and injected scripts (classic script, no remote code).
(() => {
  const MODES = ["overwhelmed", "cant-focus", "eyes-hurt", "sensory-overload"];
  const MAX_TEXT = 12000;
  const AI_ENABLED = true; // The public beta build replaces this with false.
  const EXCLUDED = [
    "script", "style", "noscript", "template", "nav", "aside", "footer",
    "form", "input", "textarea", "select", "button", "[contenteditable]",
    "[hidden]", "[aria-hidden='true']", "[role='navigation']", "[role='dialog']",
    "[role='banner']", "[data-unclutter-ui]", "#unclutter-ai-overlay",
    "#unclutter-eye-panel", "#unclutter-reading-bar", ".unclutter-hidden",
  ].join(",");
  const normalize = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const words = (s) => normalize(s).split(/\s+/).filter(Boolean).length;
  function visible(el) {
    if (!el || el.closest(EXCLUDED)) return false;
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" ||
          style.visibility === "collapse" || style.opacity === "0") return false;
    }
    return true;
  }
  function findMain(doc) {
    const candidates = [...doc.querySelectorAll("article, main, [role='main'], #content, .post, .article")]
      .filter(visible);
    const score = (el) => (el.innerText || "").length -
      (el.querySelectorAll("a").length * 25) +
      (el.matches("article") ? 150 : 0);
    return candidates.sort((a,b) => score(b)-score(a))[0] || doc.body;
  }
  function readableText(el) {
    const walker = el.ownerDocument.createTreeWalker(el, 4);
    let out = "", node;
    while ((node = walker.nextNode())) {
      if (visible(node.parentElement)) out += node.nodeValue + " ";
    }
    return normalize(out);
  }
  function extract(doc) {
    const main = findMain(doc);
    if (!main) return { title: "", text: "", blocks: [], truncated: false };
    const selector = "h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,dt,dd,tr,figcaption";
    const candidates = [...main.querySelectorAll(selector)].filter(el =>
      visible(el) && !el.parentElement?.closest(selector));
    const parts = (candidates.length ? candidates : [main]).map(readableText).filter(Boolean);
    const blocks = [];
    let remaining = MAX_TEXT, truncated = false;
    for (const part of parts) {
      if (remaining <= 0) { truncated = true; break; }
      const text = part.slice(0, remaining);
      if (text.length < part.length) truncated = true;
      blocks.push({ id: "s" + (blocks.length+1), text });
      remaining -= text.length + 1;
      if (blocks.length >= 150) { truncated ||= parts.length > blocks.length; break; }
    }
    return { title: normalize(doc.title).slice(0,300), blocks,
      text: blocks.map(b=>b.text).join("\n"), truncated };
  }
  // An explainable visual/text complexity proxy, not a psychological or medical score.
  function complexity(metrics) {
    const n = (key) => Math.max(0, Number(metrics[key]) || 0);
    return Math.round(Math.min(35,n("words")/40) +
      Math.min(20,n("links")/2) + Math.min(20,n("media")*4) +
      Math.min(15,n("animations")*3) + Math.min(10,n("clutter")*2));
  }
  function measure(doc, root = doc.body) {
    const els = [root, ...root.querySelectorAll("*")].filter(el => el && (root !== doc.body || !el.closest("[data-unclutter-ui]")));
    const shown = els.filter(el => {
      const style = doc.defaultView.getComputedStyle(el);
      return el.getClientRects().length && style.visibility !== "hidden" && style.opacity !== "0";
    });
    const result = {
      words: words(root.innerText),
      links: shown.filter(el=>el.matches("a[href]")).length,
      media: shown.filter(el=>el.matches("img,video,audio,iframe,canvas")).length,
      animations: shown.filter(el=>doc.defaultView.getComputedStyle(el).animationName !== "none").length,
      clutter: shown.filter(el=>el.matches("nav,aside,footer,[role='dialog'],[class*='advert'],[class*='newsletter']")).length,
    };
    return {...result, score: complexity(result)};
  }
  function layers(result) {
    return [
      { id:"essence", title:"The essential idea", items:[result.summary] },
      { id:"key-points", title:"What matters", items:result.keyPoints },
      { id:"details", title:"A closer look", items:result.details?.length ? result.details.map(x=>x.text) : [result.nextStep] },
    ];
  }
  function fallback(page, reason = "local") {
    const blocks = page.blocks || [];
    const summary = (blocks[0]?.text || page.text).slice(0,400);
    const keyPoints = blocks.slice(1,6).map(b=>b.text.slice(0,300));
    return { title: page.title || "Calm reading", summary,
      keyPoints: keyPoints.length ? keyPoints : [summary],
      details: blocks.slice(6,10).map(b=>({text:b.text.slice(0,600), sourceIds:[b.id]})),
      nextStep:"Read one point at a time, at your own pace.",
      calmingNote: reason === "local" ? "Local reading mode — no page text was sent to AI." :
        reason === "waiting" ? "Basic reading mode selected without waiting for AI. An AI request may already have been sent." :
        "AI is unavailable or took too long. A local extract is shown instead.",
      isFallback:true, source:"local", truncated: Boolean(page.truncated) };
  }
  // Bound selected text without rephrasing it. Speech segments concatenate to
  // exactly the displayed text, including paragraph breaks and punctuation.
  function selectionPassage(value) {
    if (typeof value !== "string" || !value.trim()) return null;
    let text = value.slice(0,MAX_TEXT);
    // Avoid a dangling surrogate when truncating or partitioning Unicode text.
    if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0,-1);
    if (!text.trim()) return null;
    const parts = [];
    let offset = 0;
    while (offset < text.length) {
      const remaining = text.length-offset;
      let end = Math.min(text.length,offset+360);
      if (remaining>360) {
        const chunk=text.slice(offset,end);
        const paragraph=chunk.lastIndexOf("\n");
        const whitespace=chunk.search(/\s\S*$/);
        const boundary=Math.max(paragraph,whitespace);
        if (boundary>=180) end=offset+boundary+1;
        if (/[\uD800-\uDBFF]$/.test(text.slice(offset,end))) end--;
      }
      parts.push(text.slice(offset,end));
      offset=end;
    }
    return {text,parts,truncated:text.length<value.length,wordCount:words(text)};
  }
  // A grant belongs to one live document and exact URL. Never persist it to
  // chrome.storage, and never turn a stale grant into permission on another page.
  function createPageConsent(getUrl) {
    let allowedUrl = null;
    function enabled() {
      if (allowedUrl !== getUrl()) allowedUrl = null;
      return allowedUrl !== null;
    }
    return {
      enabled,
      set(value, expectedUrl) {
        if (typeof value !== "boolean" || typeof expectedUrl !== "string" ||
            expectedUrl !== getUrl()) return false;
        if (value && !AI_ENABLED) return false;
        allowedUrl = value ? expectedUrl : null;
        return true;
      },
      revoke() { allowedUrl = null; },
    };
  }
  async function digest(value) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,"0")).join("");
  }
  globalThis.UnclutterCore = { MODES, MAX_TEXT, AI_ENABLED, words, visible, findMain, extract, complexity, measure, layers, fallback, selectionPassage, createPageConsent, digest };
})();
