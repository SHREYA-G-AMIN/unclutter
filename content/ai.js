(() => {
  if (globalThis.UnclutterReaderReady) return;
  globalThis.UnclutterReaderReady = true;
  const OVERLAY_ID = "unclutter-ai-overlay";
  const THEME_KEY = "theme";

  const SUN_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4.5"></circle><line x1="12" y1="2.5" x2="12" y2="4.5"></line><line x1="12" y1="19.5" x2="12" y2="21.5"></line><line x1="4.2" y1="4.2" x2="5.6" y2="5.6"></line><line x1="18.4" y1="18.4" x2="19.8" y2="19.8"></line><line x1="2.5" y1="12" x2="4.5" y2="12"></line><line x1="19.5" y1="12" x2="21.5" y2="12"></line><line x1="4.2" y1="19.8" x2="5.6" y2="18.4"></line><line x1="18.4" y1="5.6" x2="19.8" y2="4.2"></line></svg>`;
  const MOON_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.7 6.7 0 0 0 10.7 10.7z"></path></svg>`;

  let currentTheme = "dark";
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

  function prepareReaderSegments(result) {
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
      behavior: "smooth",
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
    if (!readerState.available) return "Simplify the page to enable reading.";
    if (readerState.status === "speaking") return "Reading simplified content…";
    if (readerState.status === "paused") return "Reading paused.";
    return "Ready to read the simplified content.";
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
      available: Boolean(currentResult),
      status: "idle",
    });
  }

  function toggleReader(rate = readerState.rate) {
    if (!currentResult || !readerSegments.length) return;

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

    speakCurrentSegment(nextRate);
    setReaderState({
      available: true,
      status: "speaking",
      rate: nextRate,
    });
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
    simplificationInProgress = false;
    document.getElementById(OVERLAY_ID)?.remove();
    stopReader({clearResult:true});
    UnclutterPage.clearAll();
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
    overlay.setAttribute("aria-label","Calm reading mode");
    overlay.innerHTML = `
      <div class="unclutter-ai-panel">
        <button class="unclutter-ai-theme-toggle" type="button" aria-label="Switch to light theme">${SUN_ICON}</button>
        <button class="unclutter-ai-close" aria-label="Close reader mode">
          &times;
        </button>
        <div class="unclutter-ai-content">
          <div class="unclutter-ai-loader"></div>
          <p>Creating a calmer version of this page…</p>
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

  function showResult(result) {
    const overlay =
      document.getElementById(OVERLAY_ID) || createOverlay();

    currentResult = result;
    // Score the actual rendered reader panel rather than the underlying page.
    readerError = null;
    prepareReaderSegments(result);
    readerState = {
      available: true,
      status: "idle",
      rate: readerState.rate,
    };

    const keyPoints = result.keyPoints
      .map((point, index) => `<li>${readerText(point, index + 2)}</li>`)
      .join("");

    const content = overlay.querySelector(".unclutter-ai-content");
    overlay.removeAttribute("aria-busy");

    content.innerHTML = `
      <span class="unclutter-ai-label">${result.isFallback ? "Basic calm mode" : "Calm reading mode"}</span>
      <h1>${readerText(result.title, 0)}</h1>
      ${result.truncated ? '<p>Based on a limited excerpt of this page.</p>' : ""}
      <p class="unclutter-ai-summary">${readerText(result.summary, 1)}</p>

      <section>
        <h2>What matters</h2>
        <ul>${keyPoints}</ul>
      </section>

      <section class="unclutter-ai-next">
        <h2>Your next step</h2>
        <p>${readerText(result.nextStep, result.keyPoints.length + 2)}</p>
      </section>

      <p class="unclutter-ai-note">${readerText(
        result.calmingNote,
        result.keyPoints.length + 3,
      )}</p>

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

      <div class="unclutter-ai-actions">
        <button id="unclutter-restore-page">Restore original page</button>
      </div>
    `;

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

    publishReaderState();
    const panel = overlay.querySelector(".unclutter-ai-content");
    afterMetrics = UnclutterCore.measure(document,panel);
  }

  function showError(message) {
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

  function getPageState() {
    const state = UnclutterPage.getState();
    return {...state, reader:{...readerState}, loading:simplificationInProgress,
      resultSource:currentResult?.source || (currentResult?.isFallback?"local":currentResult?"ai":null),
      error:readerError, metrics:{before:beforeMetrics,after:afterMetrics}};
  }
  function activate(mode, consent) {
    if (!UnclutterCore.MODES.includes(mode)) return false;
    closeOverlay(); // restore source before extraction; also invalidates any older request
    const requestId = ++activeRequestId;
    const page = UnclutterCore.extract(document);
    pageSnapshot = page;
    beforeMetrics = UnclutterCore.measure(document);
    UnclutterPage.applyMode(mode);
    createOverlay();
    if (!page.text) {showError("No readable page content was found.");return true;}
    if (consent !== true) {showResult(UnclutterCore.fallback(page));return true;}
    simplificationInProgress = true;
    chrome.runtime.sendMessage({type:"SIMPLIFY_CONTENT", consent:true, payload:{...page,mode}}, response => {
      const failed = Boolean(chrome.runtime.lastError);
      if (requestId !== activeRequestId) return;
      simplificationInProgress = false;
      if (failed || !response?.ok || !response.data) {
        showResult(UnclutterCore.fallback(page,"unavailable"));
      } else showResult({...response.data,source:"ai",truncated:page.truncated});
    });
    return true;
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    switch(message.type) {
      case "GET_PAGE_STATE": sendResponse({ok:true,...getPageState()}); break;
      case "GET_READING_LAYERS":
        sendResponse({ok:true,layers:currentResult?UnclutterCore.layers(currentResult):[],
          details:currentResult?.details || [],sources:pageSnapshot?.blocks || [],
          truncated:Boolean(pageSnapshot?.truncated)}); break;
      case "ACTIVATE_MODE": sendResponse({ok:activate(message.mode,message.consent)}); break;
      case "RESET": closeOverlay();sendResponse({ok:true});break;
      case "TOGGLE_DYSLEXIA_FONT": UnclutterPage.setDyslexiaFont(message.enabled);sendResponse({ok:true});break;
      case "AI_READER_TOGGLE": toggleReader(message.rate);sendResponse({ok:true});break;
      case "AI_READER_STOP": stopReader();sendResponse({ok:true});break;
      case "AI_READER_SET_SPEED": setReaderRate(message.rate);sendResponse({ok:true});break;
      default:return false;
    }
    return false;
  });
  document.addEventListener("keydown", event => {
    if(event.key === "Escape" && document.getElementById(OVERLAY_ID)) closeOverlay();
  });
  publishReaderState();
})();
