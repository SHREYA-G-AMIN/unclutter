// Produce the static public beta without modifying the source development extension.
// A small stored-ZIP writer keeps the Vercel build dependency-free.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from "node:fs";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
const files = new Map();
function collect(relative) {
  const full = path.join(root, relative);
  for (const item of readdirSync(full,{withFileTypes:true})) {
    const name = path.posix.join(relative,item.name);
    if (item.isDirectory()) collect(name);
    else if (item.isFile()) files.set(name,readFileSync(path.join(root,name)));
  }
}
for (const dir of ["background","content","popup","icons","shared","dashboard"]) collect(dir);
const manifest = JSON.parse(readFileSync(path.join(root,"manifest.json"),"utf8"));
delete manifest.host_permissions;
manifest.name = "Unclutter — Local Beta";
manifest.description = "Adjust distracting webpages and read focused, locally processed content.";
manifest.content_security_policy = {extension_pages:"script-src 'self'; object-src 'self'; connect-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self';"};
files.set("manifest.json",Buffer.from(JSON.stringify(manifest,null,2)+"\n"));
function replace(name,from,to) {
  const source = files.get(name).toString("utf8");
  if (!(from instanceof RegExp ? from.test(source) : source.includes(from))) throw Error("Missing beta build marker: "+name+" "+from);
  if (from instanceof RegExp) from.lastIndex = 0;
  files.set(name,Buffer.from(source.replace(from,to)));
}
replace("shared/core.js","const AI_ENABLED = true;","const AI_ENABLED = false;");
replace("background/background.js",'const API_BASE_URL = "https://unclutter-lyart.vercel.app";','const API_BASE_URL = "";');
// Replace the development-only AI prompt with honest local-beta copy.
replace("popup/popup.html", /<label class="option-card consent-card">[\s\S]*?<\/label>/, '<div class="option-card consent-card"><strong>Local beta</strong><small>Page text stays on your device. AI is disabled in this build.</small><input id="aiConsent" type="checkbox" hidden disabled aria-label="AI unavailable"></div>');
// The development popup uses Google Fonts. The beta is offline by design.
replace("popup/popup.html",/\s*<link href="https:\/\/fonts\.googleapis\.com\/[^"]+" rel="stylesheet" \/>/g,"");
for (const [name,glyph] of [["light_mode","☀"],["water_drop","◌"],["visibility_off","◐"],["center_focus_strong","◎"],["hearing","≈"]]) {
  replace("popup/popup.html",">"+name+"</span>",">"+glyph+"</span>");
}
replace("popup/popup.css",'font-family: "Manrope", sans-serif;', 'font-family: system-ui, sans-serif;');
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit=0;bit<8;bit++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (crc^0xffffffff)>>>0;
}
function archive(entries) {
  const body=[],directory=[];
  let offset=0;
  for (const [name,bytes] of entries) {
    const filename=Buffer.from(name), crc=crc32(bytes);
    const local=Buffer.alloc(30), central=Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20,4);
    local.writeUInt16LE(0x0800,6); local.writeUInt16LE(33,12);
    local.writeUInt32LE(crc,14); local.writeUInt32LE(bytes.length,18);
    local.writeUInt32LE(bytes.length,22); local.writeUInt16LE(filename.length,26);
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20,4); central.writeUInt16LE(20,6);
    central.writeUInt16LE(0x0800,8); central.writeUInt16LE(33,14);
    central.writeUInt32LE(crc,16); central.writeUInt32LE(bytes.length,20);
    central.writeUInt32LE(bytes.length,24); central.writeUInt16LE(filename.length,28);
    central.writeUInt32LE(offset,42);
    body.push(local,filename,bytes); directory.push(central,filename);
    offset+=local.length+filename.length+bytes.length;
  }
  const central=Buffer.concat(directory),end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.size,8); end.writeUInt16LE(entries.size,10);
  end.writeUInt32LE(central.length,12); end.writeUInt32LE(offset,16);
  return Buffer.concat([...body,central,end]);
}
// Use the exact extension artwork for the web favicon and wordmark.
const publicDir=path.join(root,"public");
const iconSizes=[16,32,48];
const icoHeader=Buffer.alloc(6+16*iconSizes.length);
icoHeader.writeUInt16LE(1,2);
icoHeader.writeUInt16LE(iconSizes.length,4);
let icoOffset=icoHeader.length;
const icoImages=iconSizes.map((size,index)=>{
  const png=files.get("icons/icon"+size+".png");
  const entry=6+16*index;
  icoHeader[entry]=size;
  icoHeader[entry+1]=size;
  icoHeader.writeUInt16LE(1,entry+4);
  icoHeader.writeUInt16LE(32,entry+6);
  icoHeader.writeUInt32LE(png.length,entry+8);
  icoHeader.writeUInt32LE(icoOffset,entry+12);
  icoOffset+=png.length;
  return png;
});
writeFileSync(path.join(publicDir,"favicon.ico"),Buffer.concat([icoHeader,...icoImages]));
writeFileSync(path.join(publicDir,"favicon.png"),files.get("icons/icon32.png"));
writeFileSync(path.join(publicDir,"brand-icon.png"),files.get("icons/icon128.png"));
const downloads=path.join(publicDir,"downloads");
mkdirSync(downloads,{recursive:true});
writeFileSync(path.join(downloads,"unclutter-beta.zip"),archive(files));
console.log("Public local beta packaged:",files.size,"files, version",manifest.version);
