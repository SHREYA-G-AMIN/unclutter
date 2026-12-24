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
for (const dir of ["background","content","popup","icons","shared"]) collect(dir);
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
const downloads=path.join(root,"public","downloads");
mkdirSync(downloads,{recursive:true});
writeFileSync(path.join(downloads,"unclutter-beta.zip"),archive(files));
console.log("Public local beta packaged:",files.size,"files, version",manifest.version);
