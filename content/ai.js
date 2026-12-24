(() => {
  if (globalThis.UnclutterReaderReady) return;
  globalThis.UnclutterReaderReady = true;
  const OVERLAY_ID = "unclutter-ai-overlay";
  const THEME_KEY = "theme";

  const SUN_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4.5"></circle><line x1="12" y1="2.5" x2="12" y2="4.5"></line><line x1="12" y1="19.5" x2="12" y2="21.5"></line><line x1="4.2" y1="4.2" x2="5.6" y2="5.6"></line><line x1="18.4" y1="18.4" x2="19.8" y2="19.8"></line><line x1="2.5" y1="12" x2="4.5" y2="12"></line><line x1="19.5" y1="12" x2="21.5" y2="12"></line><line x1="4.2" y1="19.8" x2="5.6" y2="18.4"></line><line x1="18.4" y1="5.6" x2="19.8" y2="4.2"></line></svg>`;
  const MOON_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.7 6.7 0 0 0 10.7 10.7z"></path></svg>`;

  const pageConsent = UnclutterCore.createPageConsent(() => window.location.href);
  let lastPageUrl = window.location.href;
  let currentTheme = "dark";
  let previousFocus = null;
  let pageSnapshot = null;
  let beforeMetrics = null;
  let afterMetrics = null;
  let readerError = null;
  let currentResult = null;
  let currentUtterance = null;
  let readerSegments = [];
  let currentSegmentIndex = 0;
  let simplificationInProgress = false;
  let activeRequestId = 0;
  let loadingInterval = null;
  let loadingDeadline = null;
  let readerState = {
    available: false,
    status: "idle",
    rate: 1,
  };

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function requiresLocalVoice() {
    return !UnclutterCore.AI_ENABLED || currentResult?.source === "selection";
  }

  function selectionVoice() {
    const voices = window.speechSynthesis?.getVoices().filter(v => v.localService) || [];
    const language = document.documentElement.lang?.toLowerCase().split("-")[0];
    return voices.find(v => language && v.lang.toLowerCase().split("-")[0] === language) ||
      voices.find(v => v.default) || voices[0] || null;
  }

  function prepareReaderSegments(result) {
    if (result.source === "selection") {
      readerSegments = result.parts.map((text,index)=>({index,text}));
      currentSegmentIndex = 0;
      return;
    }
    readerSegments = [
      result.title,
      result.summary,
      ...result.keyPoints,
      result.nextStep,
      result.calmingNote,
    ]
      .filter(Boolean)
      .map((text, index) => ({ index, text: String(text) }));

    currentSegmentIndex = 0;
  }

  function readerText(text, index) {
    return `<span class="unclutter-reader-segment" data-reader-index="${index}">${escapeHtml(text)}</span>`;
  }

  function clearReaderHighlight() {
    document
      .querySelectorAll(".unclutter-reader-segment-active")
      .forEach((element) =>
        element.classList.remove("unclutter-reader-segment-active"),
      );
  }

  function highlightReaderSegment(index) {
    clearReaderHighlight();

    const element = document.querySelector(
      `[data-reader-index="${index}"]`,
    );

    if (!element) return;

    element.classList.add("unclutter-reader-segment-active");
    element.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "center",
      inline: "nearest",
    });
  }

  function speakCurrentSegment(rate = readerState.rate) {
    if (currentSegmentIndex >= readerSegments.length) {
      currentUtterance = null;
      currentSegmentIndex = 0;
      clearReaderHighlight();
      setReaderState({ status: "idle" });
      return;
    }

    const segment = readerSegments[currentSegmentIndex];
    const utterance = new SpeechSynthesisUtterance(segment.text);
    if (requiresLocalVoice()) {
      const voice = selectionVoice();
      if (!voice) {setReaderState({available:false,status:"idle"});return;}
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    utterance.rate = rate;
    currentUtterance = utterance;

    highlightReaderSegment(segment.index);

    utterance.onend = () => {
      if (currentUtterance !== utterance) return;

      currentUtterance = null;
      currentSegmentIndex += 1;
      speakCurrentSegment(rate);
    };

    utterance.onerror = (event) => {
      if (currentUtterance !== utterance || event.error === "canceled") return;

      currentUtterance = null;
      clearReaderHighlight();
      setReaderState({ status: "idle" });
    };

    window.speechSynthesis.speak(utterance);
  }

  function publishReaderState() {
    updateOverlayReaderControls();
  }

  function setReaderState(changes) {
    readerState = { ...readerState, ...changes };
    publishReaderState();
  }

  function getReaderButtonLabel() {
    if (readerState.status === "speaking") return "Pause";
    if (readerState.status === "paused") return "Resume";
    return "Play";
  }

  function getReaderStatusLabel() {
    if (currentResult && requiresLocalVoice() && !readerState.available) return "No on-device voice is available. You can still read the passage.";
    if (!readerState.available) return "Simplify the page to enable reading.";
    if (readerState.status === "speaking") return "Reading content…";
    if (readerState.status === "paused") return "Reading paused.";
    return "Ready to read.";
  }

  function updateOverlayReaderControls() {
    const playButton = document.getElementById("unclutter-reader-play");
    const stopButton = document.getElementById("unclutter-reader-stop");
    const speedSelect = document.getElementById("unclutter-reader-speed");
    const status = document.getElementById("unclutter-reader-status");

    if (!playButton) return;

    playButton.textContent = getReaderButtonLabel();
    playButton.disabled = !readerState.available;
    stopButton.disabled =
      !readerState.available || readerState.status === "idle";
    speedSelect.disabled = !readerState.available;
    speedSelect.value = String(readerState.rate);
    status.textContent = getReaderStatusLabel();
  }

  function stopReader({ clearResult = false } = {}) {
    const ownUtterance = currentUtterance;
    currentUtterance = null;
    if (ownUtterance) window.speechSynthesis.cancel();
    currentSegmentIndex = 0;
    clearReaderHighlight();

    if (clearResult) {
      currentResult = null;
      readerSegments = [];
    }

    setReaderState({
      available: Boolean(currentResult) && (!requiresLocalVoice() || Boolean(selectionVoice())),
      status: "idle",
    });
  }

  function toggleReader(rate = readerState.rate) {
    if (!currentResult || !readerSegments.length || !readerState.available) return;

    const nextRate = Number(rate) || 1;

    if (readerState.status === "speaking") {
      window.speechSynthesis.pause();
      setReaderState({ status: "paused" });
      return;
    }

    if (
      readerState.status === "paused" &&
      nextRate === readerState.rate
    ) {
      window.speechSynthesis.resume();
      setReaderState({ status: "speaking" });
      return;
    }

    const ownUtterance = currentUtterance;
    currentUtterance = null;
    if (ownUtterance) window.speechSynthesis.cancel();

    if (currentSegmentIndex >= readerSegments.length) {
      currentSegmentIndex = 0;
    }

    setReaderState({
      available: true,
      status: "speaking",
      rate: nextRate,
    });
    speakCurrentSegment(nextRate);
  }

  function setReaderRate(rate) {
    const nextRate = [0.75, 1, 1.25].includes(Number(rate))
      ? Number(rate)
      : 1;
    const wasActive = readerState.status === "speaking";

    const ownUtterance = currentUtterance;
    currentUtterance = null;
    if (ownUtterance) window.speechSynthesis.cancel();
    setReaderState({ status: "idle", rate: nextRate });

    if (wasActive) {
      toggleReader(nextRate);
    }
  }

  function applyTheme(theme) {
    currentTheme = theme === "light" ? "light" : "dark";
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) return;

    overlay.dataset.theme = currentTheme;

    const toggleButton = overlay.querySelector(".unclutter-ai-theme-toggle");
    if (toggleButton) {
      toggleButton.innerHTML = currentTheme === "light" ? MOON_ICON : SUN_ICON;
      toggleButton.setAttribute(
        "aria-label",
        currentTheme === "light"
          ? "Switch to dark theme"
          : "Switch to light theme",
      );
    }
  }

  function toggleTheme() {
    const nextTheme = currentTheme === "light" ? "dark" : "light";
    applyTheme(nextTheme);
    chrome.storage.local.set({ [THEME_KEY]: nextTheme });
  }

  function closeOverlay() {
    activeRequestId += 1;
    stopLoadingFeedback();
    const overlay = document.getElementById(OVERLAY_ID);
    overlay?.remove();
    stopReader({clearResult:true});
    UnclutterPage.clearAll();
    if (overlay && previousFocus?.isConnected) previousFocus.focus({preventScroll:true});
    previousFocus = null;
    pageSnapshot = null;
    beforeMetrics = null;
    afterMetrics = null;
    readerError = null;
  }

  function createOverlay() {
    const existingOverlay = document.getElementById(OVERLAY_ID);

    if (existingOverlay) {
      stopReader();
      existingOverlay.classList.remove("unclutter-dim", "unclutter-hidden");
      existingOverlay.setAttribute("aria-busy", "true");

      const status = existingOverlay.querySelector(
        "#unclutter-reader-status",
      );
      if (status) {
        status.textContent = "Updating for the selected mode…";
      }

      chrome.storage.local.get(THEME_KEY, (stored) =>
        applyTheme(stored[THEME_KEY]),
      );
      return existingOverlay;
    }

    stopReader({ clearResult: true });

    const overlay = document.createElement("div");
    overlay.id = OVERLAY_ID;
    overlay.dataset.unclutterUi = "true";
    overlay.setAttribute("role","dialog");
    overlay.setAttribute("aria-modal","true");
    chrome.storage.local.get("readingProfile",({readingProfile})=>applyReadingProfile(overlay,readingProfile));
    previousFocus = document.activeElement;
    overlay.setAttribute("aria-label","Calm reading mode");
    overlay.innerHTML = `
      <div class="unclutter-ai-panel">
        <button class="unclutter-ai-theme-toggle" type="button" aria-label="Switch to light theme">${SUN_ICON}</button>
        <button class="unclutter-ai-close" aria-label="Close reader mode">
          &times;
        </button>
        <div class="unclutter-ai-content">
          <div class="unclutter-loading">
            <div class="unclutter-loading-dots" aria-hidden="true"><span></span><span></span><span></span></div>
            <h1>Preparing your reading view</h1>
            <div class="unclutter-loading-track" role="progressbar" aria-label="Preparing AI reading view"><span></span></div>
            <div class="unclutter-loading-meta">
              <span id="unclutter-loading-stage">Reading webpage…</span>
              <span id="unclutter-loading-elapsed" aria-hidden="true">0s</span>
            </div>
            <p class="unclutter-loading-hint" id="unclutter-loading-hint" role="status">One moment while we prepare your content.</p>
            <button id="unclutter-use-local" type="button">Read basic version now</button>
          </div>
        </div>
      </div>
    `;

    overlay
      .querySelector(".unclutter-ai-close")
      .addEventListener("click", closeOverlay);

    overlay
      .querySelector(".unclutter-ai-theme-toggle")
      .addEventListener("click", toggleTheme);

    document.body.appendChild(overlay);
    overlay.querySelector(".unclutter-ai-close").focus();
    chrome.storage.local.get(THEME_KEY, (stored) =>
      applyTheme(stored[THEME_KEY]),
    );
    return overlay;
  }

  function stopLoadingFeedback() {
    simplificationInProgress = false;
    clearInterval(loadingInterval);
    clearTimeout(loadingDeadline);
    loadingInterval = null;
    loadingDeadline = null;
  }

  function startLoadingFeedback(overlay, page, requestId) {
    simplificationInProgress = true;
    overlay.setAttribute("aria-busy", "true");
    const started = performance.now();
    const stage = overlay.querySelector("#unclutter-loading-stage");
    const elapsed = overlay.querySelector("#unclutter-loading-elapsed");
    const hint = overlay.querySelector("#unclutter-loading-hint");
    stage.textContent = "Page text ready · Preparing AI view";
    hint.textContent = "Checking for a saved result or simplifying the page with AI.";

    // Keep the timer truthful; there is no model-provided percent or ETA.
    loadingInterval = setInterval(() => {
      const seconds = Math.floor((performance.now() - started) / 1000);
      elapsed.textContent = seconds + "s";
      if (seconds >= 8 && !hint.dataset.slow) {
        hint.dataset.slow = "true";
        hint.textContent = "Still working. You can switch to the basic reading view at any time.";
      }
    }, 250);

    const finishLocally = (reason) => {
      syncPageUrl();
      if (requestId !== activeRequestId || !simplificationInProgress) return;
      // An already-sent request may continue, but its response cannot replace this view.
      activeRequestId += 1;
      showResult(UnclutterCore.fallback(page, reason));
    };
    overlay.querySelector("#unclutter-use-local").addEventListener("click", () => finishLocally("waiting"));
    // The worker's network timeout is 25s; allow a little extra for messaging/cache.
    loadingDeadline = setTimeout(() => finishLocally("unavailable"), 30000);
  }

  function readerControls() {
    return `
      <div class="unclutter-ai-reader" aria-label="Read aloud controls">
        <button id="unclutter-reader-play">Play</button>
        <button id="unclutter-reader-stop">Stop</button>
        <label>
          Speed
          <select id="unclutter-reader-speed">
            <option value="0.75">0.75×</option>
            <option value="1">1×</option>
            <option value="1.25">1.25×</option>
          </select>
        </label>
        <span id="unclutter-reader-status" aria-live="polite"></span>
      </div>

    `;
  }

  function wireReaderControls(content) {
    content
      .querySelector("#unclutter-reader-play")
      .addEventListener("click", () => toggleReader());

    content
      .querySelector("#unclutter-reader-stop")
      .addEventListener("click", () => stopReader());

    content
      .querySelector("#unclutter-reader-speed")
      .addEventListener("change", (event) =>
        setReaderRate(event.target.value),
      );

    content
      .querySelector("#unclutter-restore-page")
      .addEventListener("click", closeOverlay);

  }

  function focusSelectedText(value, truncated = false) {
    const passage = UnclutterCore.selectionPassage(value);
    if (!passage) return false;
    closeOverlay(); // Cancel any pending page result before displaying the selection.
    const overlay = createOverlay();
    overlay.setAttribute("aria-label","Focus Selection");
    overlay.setAttribute("aria-modal","true");
    overlay.removeAttribute("aria-busy");
    overlay.dataset.readerMode = "selection";
    currentResult = {...passage,source:"selection",truncated:passage.truncated || truncated === true};
    pageSnapshot = {title:"Selected webpage text",text:passage.text,
      blocks:passage.parts.map((text,i)=>({id:"s"+(i+1),text})),
      truncated:currentResult.truncated};
    prepareReaderSegments(currentResult);
    readerState = {available:Boolean(selectionVoice()),status:"idle",rate:readerState.rate};

    const content = overlay.querySelector(".unclutter-ai-content");
    // Static markup only. The selected text is assigned through textContent.
    content.innerHTML = `
      <span class="unclutter-ai-label">Focus selection</span>
      <h1>Selected passage</h1>
      <p class="unclutter-selection-meta">${passage.wordCount} words · Original text · Local only</p>
      ${currentResult.truncated?'<p>This selection exceeded the 12,000-character limit; only the beginning is shown.</p>':""}
      <label class="unclutter-selection-size">
        Text size
        <input type="range" min="16" max="28" value="19" id="unclutter-selection-size" />
        <output id="unclutter-selection-size-value" for="unclutter-selection-size">19 px</output>
      </label>
      <div class="unclutter-selection-passage" aria-label="Selected text"></div>
      ${readerControls()}
      <p class="unclutter-ai-note">No AI request or saved reading history. Read-aloud uses an on-device voice when available.</p>
      <div class="unclutter-ai-actions"><button id="unclutter-restore-page">Return to original page</button></div>
    `;
    const passageElement = content.querySelector(".unclutter-selection-passage");
    passage.parts.forEach((text,index)=>{
      const span=document.createElement("span");
      span.className="unclutter-reader-segment";
      span.dataset.readerIndex=String(index);
      span.textContent=text;
      passageElement.appendChild(span);
    });
    const size = content.querySelector("#unclutter-selection-size");
    const valueLabel = content.querySelector("#unclutter-selection-size-value");
    size.addEventListener("input",()=>{
      const pixels=Math.min(28,Math.max(16,Number(size.value)||19));
      passageElement.style.setProperty("--selection-font-size",pixels+"px");
      valueLabel.value=pixels+" px";
      valueLabel.textContent=pixels+" px";
    });
    wireReaderControls(content);
    publishReaderState();
    // No full-page scan is performed for selected text.
    beforeMetrics = null;
    afterMetrics = UnclutterCore.measure(document,content);
    return true;
  }

  function showResult(result) {
    stopLoadingFeedback();
    const overlay =
      document.getElementById(OVERLAY_ID) || createOverlay();

    currentResult = result;
    // Score the actual rendered reader panel rather than the underlying page.
    readerError = null;
    prepareReaderSegments(result);
    readerState = {
      available: !requiresLocalVoice() || Boolean(selectionVoice()),
      status: "idle",
      rate: readerState.rate,
    };

    const content = overlay.querySelector(".unclutter-ai-content");
    overlay.removeAttribute("aria-busy");
    const layers = UnclutterCore.layers(result);
    let stage = 0;
    content.innerHTML = `<span class="unclutter-ai-label">${result.isFallback ? "Local reading" : "AI reading"}</span><h1>${escapeHtml(result.title)}</h1>${result.truncated ? '<p>Based on a limited excerpt.</p>' : ''}<p class="unclutter-ai-note">${escapeHtml(result.calmingNote)}</p><section class="unclutter-progressive"><p class="stage-status" aria-live="polite"></p><h2 class="stage-title"></h2><div class="stage-body"></div><div class="stage-nav"><button class="stage-prev">Previous</button><button class="stage-next">Continue</button></div></section>${readerControls()}<div class="unclutter-ai-actions"><button class="save-read">Save to Calm Space</button><button id="unclutter-restore-page">Restore original page</button></div><p class="save-status" role="status"></p><details class="complexity-view"><summary>Page complexity comparison</summary><div class="complexity-body"></div></details>`;
    const q = s => content.querySelector(s);
    function renderStage() {
      stopReader();
      const layer=layers[stage];
      q(".stage-status").textContent=`Stage ${stage+1} of ${layers.length}`;
      q(".stage-title").textContent=layer.title;
      const body=q(".stage-body");body.replaceChildren();
      readerSegments=layer.items.filter(Boolean).map((text,index)=>({text:String(text),index}));
      for(const segment of readerSegments){const p=document.createElement("p"),span=document.createElement("span");span.className="unclutter-reader-segment";span.dataset.readerIndex=String(segment.index);span.textContent=segment.text;p.append(span);body.append(p);}
      if(stage===layers.length-1) for(const detail of result.details||[]){for(const id of detail.sourceIds||[]){const source=pageSnapshot?.blocks.find(b=>b.id===id);if(!source)continue;const d=document.createElement("details"),s=document.createElement("summary"),p=document.createElement("p");s.textContent="Source excerpt";p.textContent=source.text;d.append(s,p);body.append(d);}}
      q(".stage-prev").disabled=stage===0;q(".stage-next").disabled=stage===layers.length-1;
      // Measure only the currently displayed reading content, excluding UI controls.
      afterMetrics=UnclutterCore.measure(document,body);
      const metrics=q(".complexity-body");metrics.replaceChildren();
      if(beforeMetrics){for(const key of ["score","words","links","media","animations","clutter"]){const p=document.createElement("p");p.textContent=`${key}: ${beforeMetrics[key]} → ${afterMetrics[key]}`;metrics.append(p);}const p=document.createElement("p");p.textContent="Original page vs current reading stage. Heuristic, not a health measure.";metrics.append(p);}
      publishReaderState();
    }
    q(".stage-prev").onclick=()=>{if(stage>0){stage--;renderStage();}};q(".stage-next").onclick=()=>{if(stage<layers.length-1){stage++;renderStage();}};
    q(".save-read").onclick=async()=>{const button=q(".save-read");button.disabled=true;try{const {savedReads=[]}=await chrome.storage.local.get("savedReads");const url=location.origin+location.pathname;const entry={id:crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join(""),url,title:result.title,layers,stage,savedAt:Date.now()};await chrome.storage.local.set({savedReads:[entry,...savedReads.filter(x=>x.url!==url)].slice(0,50)});q(".save-status").textContent="Saved locally with current stage. URL query and fragment excluded.";}catch{q(".save-status").textContent="Unable to save article.";}finally{button.disabled=false;}};
    wireReaderControls(content);
    renderStage();
  }

  function applyReadingProfile(overlay,p={}) {
    overlay.style.setProperty("--reading-size",Math.max(14,Math.min(30,Number(p.size)||18))+"px");
    overlay.style.setProperty("--reading-spacing",[1.4,1.7,2].includes(p.spacing)?p.spacing:1.7);
    overlay.style.setProperty("--reading-width",([600,760,960].includes(p.width)?p.width:760)+"px");
    overlay.style.setProperty("--reading-font",p.font==="serif"?"Georgia, serif":"system-ui, sans-serif");
  }
  chrome.storage.onChanged.addListener((changes,area)=>{const overlay=document.getElementById(OVERLAY_ID);if(overlay&&area==="local"&&changes.readingProfile)applyReadingProfile(overlay,changes.readingProfile.newValue);});
  function showError(message) {
    stopLoadingFeedback();
    const overlay =
      document.getElementById(OVERLAY_ID) || createOverlay();

    stopReader({ clearResult: true });
    readerError = message;
    overlay.removeAttribute("aria-busy");

    overlay.querySelector(".unclutter-ai-content").innerHTML = `
      <span class="unclutter-ai-label">Unclutter</span>
      <h1>We couldn’t simplify this page</h1>
      <p>${escapeHtml(message)}</p>
      <button id="unclutter-close-error">Return to the original page</button>
    `;

    overlay
      .querySelector("#unclutter-close-error")
      .addEventListener("click", closeOverlay);
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes[THEME_KEY]) {
      applyTheme(changes[THEME_KEY].newValue);
    }
  });

  function revokePageConsent({ close = false } = {}) {
    pageConsent.revoke();
    // Already-transmitted requests cannot be recalled. Invalidate their result
    // so closing/disable/navigation never reopens an AI reading window.
    if (close || simplificationInProgress) closeOverlay();
  }

  function syncPageUrl() {
    if (lastPageUrl !== window.location.href) {
      lastPageUrl = window.location.href;
      revokePageConsent({close:true});
    }
  }

  function setPageConsent(enabled, expectedUrl) {
    syncPageUrl();
    if (!pageConsent.set(enabled,expectedUrl)) return false;
    if (!enabled) revokePageConsent();
    return true;
  }

  function getPageState() {
    syncPageUrl();
    const state = UnclutterPage.getState();
    return {...state, reader:{...readerState}, loading:simplificationInProgress,
      aiConsent:pageConsent.enabled(),
      resultSource:currentResult?.source || (currentResult?.isFallback?"local":currentResult?"ai":null),
      error:readerError, metrics:{before:beforeMetrics,after:afterMetrics}};
  }
  function activate(mode) {
    if (!UnclutterCore.MODES.includes(mode)) return false;
    syncPageUrl();
    closeOverlay(); // Restore source before extraction; also invalidates any older request.
    const requestId = ++activeRequestId;
    const page = UnclutterCore.extract(document);
    pageSnapshot = page;
    beforeMetrics = UnclutterCore.measure(document);
    UnclutterPage.applyMode(mode);
    const overlay = createOverlay();
    if (!page.text) {showError("No readable page content was found.");return true;}
    if (!pageConsent.enabled()) {showResult(UnclutterCore.fallback(page));return true;}
    startLoadingFeedback(overlay, page, requestId);
    chrome.runtime.sendMessage({type:"SIMPLIFY_CONTENT", consent:true, payload:{...page,mode}}, response => {
      const failed = Boolean(chrome.runtime.lastError);
      syncPageUrl();
      if (requestId !== activeRequestId || !pageConsent.enabled()) return;
      if (failed || !response?.ok || !response.data) {
        showResult(UnclutterCore.fallback(page,"unavailable"));
      } else showResult({...response.data,source:"ai",truncated:page.truncated});
    });
    return true;
  }

  // A new document starts without a grant. These events also revoke grants on
  // same-document navigation (SPAs) and when a page enters the back/forward cache.
  window.navigation?.addEventListener("navigate", event => {
    if (event.destination.url !== window.location.href || !event.destination.sameDocument)
      revokePageConsent();
  });
  window.navigation?.addEventListener("currententrychange",syncPageUrl);
  window.addEventListener("popstate",syncPageUrl);
  window.addEventListener("hashchange",syncPageUrl);
  window.addEventListener("pagehide",()=>revokePageConsent({close:true}));
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    switch(message.type) {
      case "GET_PAGE_STATE": sendResponse({ok:true,...getPageState()}); break;
      case "GET_READING_LAYERS":
        sendResponse({ok:true,layers:currentResult && currentResult.source!=="selection"?UnclutterCore.layers(currentResult):[],
          details:currentResult?.details || [],sources:pageSnapshot?.blocks || [],
          truncated:Boolean(pageSnapshot?.truncated)}); break;
      case "SET_AI_CONSENT": sendResponse({ok:setPageConsent(message.enabled,message.url),aiConsent:pageConsent.enabled()}); break;
      case "ACTIVATE_MODE": sendResponse({ok:activate(message.mode),aiConsent:pageConsent.enabled(),loading:simplificationInProgress}); break;
      case "FOCUS_SELECTION": sendResponse({ok:focusSelectedText(message.text,message.truncated)}); break;
      case "RESET": closeOverlay();sendResponse({ok:true});break;
      case "TOGGLE_DYSLEXIA_FONT": UnclutterPage.setDyslexiaFont(message.enabled);sendResponse({ok:true});break;
      case "AI_READER_TOGGLE": toggleReader(message.rate);sendResponse({ok:true});break;
      case "AI_READER_STOP": stopReader();sendResponse({ok:true});break;
      case "AI_READER_SET_SPEED": setReaderRate(message.rate);sendResponse({ok:true});break;
      default:return false;
    }
    return false;
  });
  // Keep keyboard focus inside the reader while it is open, and restore focus
  // when closing. This also makes selection mode navigable without a mouse.
  document.addEventListener("keydown", event => {
    const overlay = document.getElementById(OVERLAY_ID);
    if(!overlay) return;
    if(event.key === "Escape") {
      event.preventDefault();closeOverlay();return;
    }
    if(event.key !== "Tab") return;
    const focusable=[...overlay.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], summary, [tabindex='0']")]
      .filter(el=>el.getClientRects().length);
    if(!focusable.length) return;
    const first=focusable[0],last=focusable[focusable.length-1],current=document.activeElement;
    if(event.shiftKey && (current===first || !overlay.contains(current))) {
      event.preventDefault();last.focus();
    } else if(!event.shiftKey && (current===last || !overlay.contains(current))) {
      event.preventDefault();first.focus();
    }
  },true);
  window.speechSynthesis?.addEventListener("voiceschanged",()=>{
    if(currentResult && requiresLocalVoice() && readerState.status==="idle")
      setReaderState({available:Boolean(selectionVoice())});
  });
  publishReaderState();
})();
