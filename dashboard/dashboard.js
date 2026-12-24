const $=id=>document.getElementById(id);let reads=[],active=null;
async function load(){({savedReads:reads=[]}=await chrome.storage.local.get('savedReads'));render();}
function render(){const list=$('articles');list.replaceChildren();for(const a of reads.filter(x=>x.title.toLowerCase().includes($('search').value.toLowerCase()))){const card=document.createElement('article'),h=document.createElement('h2'),p=document.createElement('p'),open=document.createElement('button'),del=document.createElement('button');h.textContent=a.title;p.textContent=`Stage ${a.stage+1} of ${a.layers.length}`;open.textContent='Continue reading';open.onclick=()=>{active=a;$('reader').hidden=false;show();$('reader').scrollIntoView();};del.textContent='Delete';del.onclick=async()=>{reads=reads.filter(x=>x.id!==a.id);if(active?.id===a.id)close();await persist();};card.append(h,p,open,del);list.append(card);}if(!list.children.length)list.textContent='No matching saved articles.';}
async function persist(){try{await chrome.storage.local.set({savedReads:reads});render();$('status').textContent='Library updated.';}catch{$('status').textContent='Unable to save changes.';}}
function show(){if(!active)return;const l=active.layers[active.stage];$('title').textContent=active.title;$('stage').textContent=`${l.title} — ${active.stage+1} of ${active.layers.length}`;$('body').replaceChildren();for(const t of l.items){const p=document.createElement('p');p.textContent=t;$('body').append(p);}$('prev').disabled=active.stage===0;$('next').disabled=active.stage===active.layers.length-1;}
function close(){active=null;$('reader').hidden=true;}$('prev').onclick=async()=>{active.stage--;show();await persist();};$('next').onclick=async()=>{active.stage++;show();await persist();};$('close').onclick=close;$('search').oninput=render;$('clear').onclick=async()=>{if(confirm('Delete all saved articles?')){reads=[];close();await persist();}};load().catch(()=>{$('status').textContent='Unable to load library.';});
// Apply the extension's selected theme.
function applyTheme(theme) {
  document.body.classList.toggle(
    "light-theme",
    theme === "light"
  );
}

// Listen for theme changes in real time.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.theme) {
    applyTheme(changes.theme.newValue);
  }
});

// Retrieve the saved theme when Calm Space opens.
chrome.storage.local.get("theme", ({ theme }) => {
  applyTheme(theme);
});