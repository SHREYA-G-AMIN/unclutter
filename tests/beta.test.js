import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// Verify the actual distribution, not just the development source.
function unpackStoredZip(zip) {
  const files = new Map();
  for (let pos=0;zip.readUInt32LE(pos)===0x04034b50;) {
    assert.equal(zip.readUInt16LE(pos+8),0);
    const size=zip.readUInt32LE(pos+18);
    const nameLength=zip.readUInt16LE(pos+26), extraLength=zip.readUInt16LE(pos+28);
    const name=zip.subarray(pos+30,pos+30+nameLength).toString();
    const start=pos+30+nameLength+extraLength;
    files.set(name,zip.subarray(start,start+size));
    pos=start+size;
  }
  return files;
}
function beta() {
  execFileSync(process.execPath,["scripts/build-beta.mjs"]);
  return unpackStoredZip(readFileSync("public/downloads/unclutter-beta.zip"));
}

test("public beta ZIP contains only extension assets and disables external network access",()=>{
  const files=beta();
  const manifest=JSON.parse(files.get("manifest.json").toString());
  assert.equal(manifest.manifest_version,3);
  assert.equal(manifest.host_permissions,undefined);
  assert.match(manifest.content_security_policy.extension_pages,/connect-src 'none'/);
  assert.deepEqual(manifest.permissions,["activeTab","scripting","storage","contextMenus"]);
  for(const name of files.keys()) assert.match(name,/^(manifest\.json|(?:background|content|popup|icons|shared|dashboard)\/[^/]+)$/);
  for(const file of ["dashboard/index.html","dashboard/dashboard.css","dashboard/dashboard.js"]) assert.ok(files.has(file),file);
  assert.match(files.get("popup/popup.html").toString(),/AI is disabled in this build/);
  assert.doesNotMatch(files.get("popup/popup.html").toString(),/Use AI for this page/);
  assert.doesNotMatch(files.get("popup/popup.html").toString(),/fonts\.googleapis\.com/);
  assert.doesNotMatch(files.get("background/background.js").toString(),/unclutter-lyart\.vercel\.app/);
  assert.doesNotMatch(files.get("popup/popup.html").toString(),/>water_drop<|>visibility_off<|>center_focus_strong<|>hearing</);
});

test("packaged public beta rejects AI consent and blocks worker requests",()=>{
  const files=beta();
  let listener, fetched=false;
  const context=vm.createContext({
    chrome:{
      runtime:{id:"test",onInstalled:{addListener(){}},onMessage:{addListener(fn){listener=fn;}}},
      tabs:{onUpdated:{addListener(){}}}, contextMenus:{onClicked:{addListener(){}}}, commands:{onCommand:{addListener(){}}},
    },
    importScripts(){},
    fetch(){fetched=true;throw Error("Network must be disabled");},
  });
  vm.runInContext(files.get("shared/core.js").toString(),context);
  const core=context.UnclutterCore;
  assert.equal(core.AI_ENABLED,false);
  const consent=core.createPageConsent(()=>"https://example.test/page");
  assert.equal(consent.set(true,"https://example.test/page"),false);
  assert.equal(consent.enabled(),false);
  vm.runInContext(files.get("background/background.js").toString(),context);
  let response;
  listener({type:"SIMPLIFY_CONTENT",consent:true,payload:{text:"Private page text",mode:"overwhelmed"}},{id:"test",tab:{id:1}},value=>response=value);
  assert.equal(response.ok,false);
  assert.equal(fetched,false);
});

test("website branding and favicon use the exported extension icon assets",()=>{
  const files=beta();
  const manifest=JSON.parse(files.get("manifest.json").toString());
  for (const size of [16,32,48,128]) {
    const icon=files.get(manifest.icons[size]);
    assert.ok(icon);
    assert.equal(icon.readUInt32BE(16),size);
    assert.equal(icon.readUInt32BE(20),size);
    assert.equal(manifest.action.default_icon[size],manifest.icons[size]);
  }
  assert.deepEqual(readFileSync("public/favicon.png"),files.get("icons/icon32.png"));
  assert.deepEqual(readFileSync("public/brand-icon.png"),files.get("icons/icon128.png"));
  const ico=readFileSync("public/favicon.ico");
  assert.equal(ico.readUInt16LE(2),1);
  assert.equal(ico.readUInt16LE(4),3);
  for (let i=0;i<3;i++) {
    const entry=6+16*i;
    const size=ico[entry], length=ico.readUInt32LE(entry+8), offset=ico.readUInt32LE(entry+12);
    assert.deepEqual(ico.subarray(offset,offset+length),files.get("icons/icon"+size+".png"));
  }
  for (const page of ["index.html","privacy.html"]) {
    const html=readFileSync("public/"+page,"utf8");
    assert.match(html,/rel="icon"[^>]+href="\/favicon\.png/);
    assert.match(html,/src="\/brand-icon\.png/);
  }
});
