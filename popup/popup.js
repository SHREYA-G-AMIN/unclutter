// Core interaction wiring; keep the existing popup markup and styling.
const statusEl = document.getElementById("status");
const readerPlayPause = document.getElementById("readerPlayPause");
const readerStop = document.getElementById("readerStop");
const readerSpeed = document.getElementById("readerSpeed");
const readerStatus = document.getElementById("readerStatus");
const themeToggleBtn = document.getElementById("themeToggle");
const themeIconEl = document.getElementById("themeIcon");
const modeButtons = [...document.querySelectorAll(".state-btn")];
const dyslexiaFont = document.getElementById("dyslexiaFont");
let activating = false;

// Consent is deliberately per popup session, not persisted. Istha can replace
// this minimal control with the designed consent interface using the same ID.
let consentBox = document.getElementById("aiConsent");
if (!consentBox) {
  const label = document.createElement("label");
  label.className = "option-card";
  label.style.display = "block";
  label.style.marginBottom = "12px";
  consentBox = document.createElement("input");
  consentBox.type = "checkbox";
  consentBox.id = "aiConsent";
  label.append(consentBox, document.createTextNode(" Use AI for this page (sends extracted text and title to Gemini via Unclutter). Unchecked: local-only."));
  document.querySelector(".state-grid").before(label);
}
consentBox.checked = false;
statusEl.setAttribute("aria-live","polite");
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active:true,currentWindow:true });
  return tab;
}
async function queryState(tabId) {
  try {return await chrome.tabs.sendMessage(tabId,{type:"GET_PAGE_STATE"});}
  catch {return null;}
}
async function ensureInjected(tab) {
  if (!tab?.id || !/^https?:\/\//i.test(tab.url || "")) throw Error("Unsupported page");
  if (await queryState(tab.id)) return;
  await chrome.scripting.insertCSS({target:{tabId:tab.id},files:["content/content.css","content/ai.css"]});
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:["shared/core.js","content/content.js","content/ai.js"]});
}
async function sendToContent(message,{inject=false}={}) {
  const tab = await getActiveTab();
  if(!tab?.id) return null;
  try {
    if(inject) await ensureInjected(tab);
    const response=await chrome.tabs.sendMessage(tab.id,message);
    if(!response?.ok) throw Error("No response");
    return response;
  } catch {
    statusEl.textContent="Unclutter can't run on this page. Try a normal website.";
    return null;
  }
}
function updateReaderControls(state = {}, source = null) {
  const available = Boolean(state.available);
  const mode = state.status || "idle";
  readerPlayPause.disabled = !available;
  readerStop.disabled = !available || mode === "idle";
  readerSpeed.disabled = !available;
  readerSpeed.value = String(Number(state.rate)||1);
  readerPlayPause.textContent = mode==="speaking"?"Pause":mode==="paused"?"Resume":"Play";
  readerStatus.textContent = !available?(source==="selection"?"No on-device voice available.":"Simplify a page to enable controls."):mode==="speaking"?"Reading content…":mode==="paused"?"Reading paused.":"Ready to read.";
}
async function refreshState() {
  const tab = await getActiveTab();
  if(!tab?.id || activating) return;
  const state=await queryState(tab.id);
  if(activating || (await getActiveTab())?.id !== tab.id) return;
  updateReaderControls(state?.reader,state?.resultSource);
  modeButtons.forEach(button=>button.classList.toggle("active",button.dataset.state===state?.mode));
  dyslexiaFont.checked = Boolean(state?.dyslexia);
  if(state?.loading) statusEl.textContent="Creating AI reading mode…";
  else if(state?.error) statusEl.textContent=state.error;
  else if(state?.resultSource) statusEl.textContent=state.resultSource==="selection"?"Focus Selection is open.":state.resultSource==="ai"?"AI reading mode ready.":"Local reading mode ready.";
}
modeButtons.forEach(btn=>btn.addEventListener("click",async ()=>{
  if(activating) return;
  activating=true;
  modeButtons.forEach(b=>b.disabled=true);
  statusEl.textContent="Preparing reading mode…";
  const consent = consentBox.checked;
  // Each explicit activation consumes consent; it never silently carries over.
  consentBox.checked=false;
  try {
    const result=await sendToContent({type:"ACTIVATE_MODE",mode:btn.dataset.state,consent},{inject:true});
    if(result) statusEl.textContent=consent?"Creating AI reading mode…":"Local reading mode ready.";
  } finally {
    activating=false;
    modeButtons.forEach(b=>b.disabled=false);
    await refreshState();
  }
}));
dyslexiaFont.addEventListener("change",async event=>{
  await sendToContent({type:"TOGGLE_DYSLEXIA_FONT",enabled:event.target.checked},{inject:true});
  await refreshState();
});
readerPlayPause.addEventListener("click",async()=>{await sendToContent({type:"AI_READER_TOGGLE",rate:Number(readerSpeed.value)});await refreshState();});
readerStop.addEventListener("click",async()=>{await sendToContent({type:"AI_READER_STOP"});await refreshState();});
readerSpeed.addEventListener("change",async()=>{await sendToContent({type:"AI_READER_SET_SPEED",rate:Number(readerSpeed.value)});await refreshState();});
document.getElementById("resetBtn").addEventListener("click",async()=>{
  const result=await sendToContent({type:"RESET"});
  if(result) statusEl.textContent="Page restored ✓";
  await refreshState();
});
function applyTheme(theme) {
  const isLight=theme==="light";
  document.body.classList.toggle("light-theme",isLight);
  themeIconEl.textContent=isLight?"dark_mode":"light_mode";
}
chrome.storage.local.get("theme",({theme})=>applyTheme(theme));
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==="local" && changes.theme) applyTheme(changes.theme.newValue);
});
themeToggleBtn.addEventListener("click",async()=>{
  const next=document.body.classList.contains("light-theme")?"dark":"light";
  applyTheme(next);
  await chrome.storage.local.set({theme:next});
});
refreshState();
setInterval(refreshState,750);

// Reading preferences are local; AI consent is never stored.
const profileFields = {size:document.getElementById("profileSize"),spacing:document.getElementById("profileDensity"),font:document.getElementById("profileFont"),width:document.getElementById("profileWidth")};
function displayProfile(p={}) {for(const [k,v] of Object.entries({size:18,spacing:1.7,font:"sans",width:760,...p})) if(profileFields[k]) profileFields[k].value=String(v);document.getElementById("profileValue").textContent=profileFields.size.value+" px";}
chrome.storage.local.get("readingProfile",({readingProfile})=>displayProfile(readingProfile));
for(const el of Object.values(profileFields)) el.addEventListener("change",()=>{const p={size:Number(profileFields.size.value),spacing:Number(profileFields.spacing.value),font:profileFields.font.value,width:Number(profileFields.width.value)};displayProfile(p);chrome.storage.local.set({readingProfile:p});});
profileFields.size.addEventListener("input",()=>document.getElementById("profileValue").textContent=profileFields.size.value+" px");
document.getElementById("openCalmSpace").addEventListener("click",()=>chrome.tabs.create({url:chrome.runtime.getURL("dashboard/index.html")}));
