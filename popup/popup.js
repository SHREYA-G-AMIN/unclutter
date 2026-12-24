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
let refreshVersion = 0;
let displayedPage = null;
// Public beta has no API host permission; the development build retains AI.
const installedManifest = chrome.runtime?.getManifest?.();
const aiAvailable = !installedManifest || Boolean(installedManifest.host_permissions?.length);

// Consent lives in the current document, not the popup or extension storage.
// The checkbox reflects the document grant whenever the popup is reopened.
let consentBox = document.getElementById("aiConsent");
if (!consentBox) {
  const label = document.createElement("label");
  label.className = "option-card";
  label.style.display = "block";
  label.style.marginBottom = "12px";
  consentBox = document.createElement("input");
  consentBox.type = "checkbox";
  consentBox.id = "aiConsent";
  if (!aiAvailable) consentBox.hidden = true;
  label.append(consentBox, document.createTextNode(aiAvailable
    ? " Use AI for this page (sends extracted text and title to Gemini via Unclutter). Remembered until you leave or uncheck."
    : "Local beta · Page text stays on your device."));
  document.querySelector(".state-grid").before(label);
}
consentBox.checked = false;
consentBox.disabled = true;
modeButtons.forEach(button=>button.disabled=true);
statusEl.setAttribute("aria-live","polite");
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active:true,currentWindow:true });
  return tab;
}
async function queryState(tabId, options = {frameId:0}) {
  try {return await chrome.tabs.sendMessage(tabId,{type:"GET_PAGE_STATE"}, options);}
  catch {return null;}
}
async function ensureInjected(tab) {
  if (!Number.isInteger(tab?.id) || !/^https?:\/\//i.test(tab.url || "")) throw Error("Unsupported page");
  // Capture the live document before injecting. A navigation while the popup
  // is open must not apply the previous document's consent to a new document.
  const [capture]=await chrome.scripting.executeScript({
    target:{tabId:tab.id},func:()=>window.location.href,
  });
  if(!capture?.documentId || capture.result!==tab.url) throw Error("Page changed");
  const target={tabId:tab.id,documentIds:[capture.documentId]};
  const options={documentId:capture.documentId};
  const state=await queryState(tab.id,options);
  if(!state?.ok) {
    await chrome.scripting.insertCSS({target,files:["content/content.css","content/ai.css"]});
    await chrome.scripting.executeScript({target,files:["shared/core.js","content/content.js","content/ai.js"]});
  }
  return {options,url:capture.result};
}
async function sendToContent(message,{inject=false,bindConsent=false}={}) {
  try {
    const tab=await getActiveTab();
    if(!Number.isInteger(tab?.id)) throw Error("No active page");
    let options={frameId:0};
    if(inject) {
      // The user's click belongs to the page displayed by this popup.
      if(displayedPage && (displayedPage.id!==tab.id || displayedPage.url!==tab.url))
        throw Error("Page changed");
      const document=await ensureInjected(tab);
      options=document.options;
      if(bindConsent) message={...message,url:document.url};
    }
    const response=await chrome.tabs.sendMessage(tab.id,message,options);
    if(!response?.ok) throw Error("No response");
    return response;
  } catch {
    statusEl.textContent="Page unavailable or changed. Refresh the popup and try again.";
    return null;
  }
}
function updateBusy(value) {
  activating=value;
  refreshVersion++;
  consentBox.disabled=value || !aiAvailable;
  modeButtons.forEach(button=>button.disabled=value);
  dyslexiaFont.disabled=value;
}
function updateReaderControls(state = {}, source = null) {
  const available = Boolean(state.available);
  const mode = state.status || "idle";
  readerPlayPause.disabled = !available;
  readerStop.disabled = !available || mode === "idle";
  readerSpeed.disabled = !available;
  readerSpeed.value = String(Number(state.rate)||1);
  readerPlayPause.textContent = mode==="speaking"?"Pause":mode==="paused"?"Resume":"Play";
  readerStatus.textContent = !available?(source==="selection" || (!aiAvailable && source==="local")?"No on-device voice available.":"Simplify a page to enable controls."):mode==="speaking"?"Reading content…":mode==="paused"?"Reading paused.":"Ready to read.";
}
async function refreshState() {
  if(activating) return;
  const ticket=++refreshVersion;
  try {
    const tab=await getActiveTab();
    const state=Number.isInteger(tab?.id)?await queryState(tab.id):null;
    const currentTab=await getActiveTab();
    if(activating || ticket!==refreshVersion || currentTab?.id!==tab?.id || currentTab?.url!==tab?.url) return;
    displayedPage=tab?{id:tab.id,url:tab.url}:null;
    consentBox.checked=state?.aiConsent===true;
    consentBox.disabled=!aiAvailable;
    modeButtons.forEach(button=>button.disabled=false);
    updateReaderControls(state?.reader,state?.resultSource);
    modeButtons.forEach(button=>button.classList.toggle("active",button.dataset.state===state?.mode));
    dyslexiaFont.checked=Boolean(state?.dyslexia);
    if(state?.loading) statusEl.textContent="Creating AI reading mode…";
    else if(state?.error) statusEl.textContent=state.error;
    else if(state?.resultSource) statusEl.textContent=state.resultSource==="selection"?"Focus Selection is open.":state.resultSource==="ai"?"AI reading mode ready.":"Local reading mode ready.";
  } catch {
    if(ticket!==refreshVersion || activating) return;
    displayedPage=null;
    consentBox.checked=false;
    consentBox.disabled=!aiAvailable;
    modeButtons.forEach(button=>button.disabled=false);
    statusEl.textContent="Unable to read this page. Reopen the popup and try again.";
  }
}

consentBox.addEventListener("change",async ()=>{
  if(activating || !aiAvailable) return;
  const enabled=consentBox.checked;
  updateBusy(true);
  try {
    // Enabling consent alone does not send any article text.
    const result=await sendToContent({type:"SET_AI_CONSENT",enabled},{inject:true,bindConsent:true});
    consentBox.checked=result?.aiConsent===true;
    if(result) statusEl.textContent=result.aiConsent
      ?"AI enabled for this page only. Choose a mode to start."
      :"AI disabled for this page. New requests are local-only.";
  } finally {
    updateBusy(false);
    await refreshState();
  }
});

modeButtons.forEach(btn=>btn.addEventListener("click",async ()=>{
  if(activating) return;
  updateBusy(true);
  statusEl.textContent="Preparing reading mode…";
  try {
    // The document, not the checkbox's possibly stale UI value, decides
    // whether this activation is allowed to contact AI.
    const result=await sendToContent({type:"ACTIVATE_MODE",mode:btn.dataset.state},{inject:true});
    if(result) {
      consentBox.checked=result.aiConsent===true;
      statusEl.textContent=result.loading?"Creating AI reading mode…":"Reading mode ready.";
    }
  } finally {
    updateBusy(false);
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
  themeIconEl.textContent=aiAvailable?(isLight?"dark_mode":"light_mode"):(isLight?"☾":"☀");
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
