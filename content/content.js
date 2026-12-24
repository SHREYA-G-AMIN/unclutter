(() => {
if (globalThis.UnclutterPage) return;
const CLUTTER_SELECTORS = "nav,aside,footer,[role='navigation'],[class*='advertisement'],[class*='newsletter'],[class*='social-share'],[class*='related-posts']";
const changed = new Map();
let originalFilter = null;
let selectedMode = null;

function addClass(el, name) {
  if (!el || el.classList.contains(name)) return;
  el.classList.add(name);
  if (!changed.has(el)) changed.set(el,new Set());
  changed.get(el).add(name);
}
function clearAll() {
  for (const [el,names] of changed) for (const name of names) el.classList.remove(name);
  changed.clear();
  selectedMode = null;
  removeEyeComfortPanel();
}
function setDyslexiaFont(enabled) {
  const root = document.documentElement, name = "unclutter-dyslexia-font";
  if (enabled) addClass(root,name);
  else if (changed.get(root)?.has(name)) {root.classList.remove(name);changed.get(root).delete(name);}
}
function applyMode(mode) {
  clearAll();
  const main = UnclutterCore.findMain(document);
  selectedMode = mode;
  addClass(document.documentElement,"unclutter-no-animation");
  // Do not hide a container that owns the article, form, or active control.
  for (const el of document.querySelectorAll(CLUTTER_SELECTORS)) {
    if (el === main || el.contains(main) ||
        el.querySelector("form,input,textarea,select,[contenteditable]") ||
        el.contains(document.activeElement) || el.closest("[data-unclutter-ui]")) continue;
    if (mode === "cant-focus") addClass(el,"unclutter-dim");
    else addClass(el,"unclutter-hidden");
  }
  if (mode === "eyes-hurt") {setDyslexiaFont(true);showEyeComfortPanel();}
  if (mode === "sensory-overload") {
    for (const el of document.querySelectorAll("video,audio")) {try {el.pause();} catch {}}
    for (const el of document.querySelectorAll("img")) addClass(el,"unclutter-dim");
  }
  if (mode === "cant-focus" || mode === "overwhelmed") addClass(main?.querySelector("h1,h2,h3"),"unclutter-highlight-next");
}
function showEyeComfortPanel() {
  removeEyeComfortPanel(); // avoid duplicates

  const panel = document.createElement("div");
  panel.id = "unclutter-eye-panel";
  panel.className = "unclutter-eye-panel";
  panel.dataset.unclutterUi = "true";
  panel.innerHTML = `
    <button class="unclutter-eye-close" aria-label="Close eye comfort" id="unclutter-eye-close">✕</button>
    <h4>Eye comfort</h4>
    <div class="unclutter-eye-row">
      <label for="unclutter-dim-slider">Dim screen <span id="unclutter-dim-value">0%</span></label>
      <input type="range" id="unclutter-dim-slider" min="0" max="70" value="0" />
    </div>
    <div class="unclutter-eye-row">
      <label for="unclutter-warmth-slider">Warmth <span id="unclutter-warmth-value">0%</span></label>
      <input type="range" id="unclutter-warmth-slider" min="0" max="60" value="0" />
    </div>
  `;
  // Appended to <html> itself, NOT <body> — so it sits outside the
  // filtered subtree below and stays crisp even at high dim/warmth levels.
  document.documentElement.appendChild(panel);

  document.getElementById("unclutter-dim-slider").addEventListener("input", (e) => {
    document.getElementById("unclutter-dim-value").textContent = e.target.value + "%";
    applyEyeFilter();
  });

  document.getElementById("unclutter-warmth-slider").addEventListener("input", (e) => {
    document.getElementById("unclutter-warmth-value").textContent = e.target.value + "%";
    applyEyeFilter();
  });

  document.getElementById("unclutter-eye-close").addEventListener("click", removeEyeComfortPanel);
}

function applyEyeFilter() {
  const dimSlider = document.getElementById("unclutter-dim-slider");
  const warmthSlider = document.getElementById("unclutter-warmth-slider");
  const dim = dimSlider ? Number(dimSlider.value) : 0;
  const warmth = warmthSlider ? Number(warmthSlider.value) : 0;

  const brightness = 1 - (dim / 100) * 0.6; // capped so the page never goes fully black
  const sepia = (warmth / 100) * 0.5;

  if (!originalFilter) originalFilter = { value: document.body.style.getPropertyValue("filter"), priority: document.body.style.getPropertyPriority("filter") };
  document.body.style.setProperty(
    "filter",
    `brightness(${brightness}) sepia(${sepia})`,
    "important"
  );
}

function removeEyeComfortPanel() {
  document.getElementById("unclutter-eye-panel")?.remove();
  if (originalFilter) {
    if (originalFilter.value) document.body.style.setProperty("filter", originalFilter.value, originalFilter.priority);
    else document.body.style.removeProperty("filter");
    originalFilter = null;
  }
}


globalThis.UnclutterPage = {applyMode,clearAll,setDyslexiaFont,
  getState:()=>({mode:selectedMode,dyslexia:document.documentElement.classList.contains("unclutter-dyslexia-font")})};
})();
