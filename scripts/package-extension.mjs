import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
const version = JSON.parse(readFileSync("manifest.json","utf8")).version;
mkdirSync("dist",{recursive:true});
const file="dist/unclutter-"+version+".zip";
rmSync(file,{force:true});
// Explicit allowlist excludes API code, .env, tests, and Git metadata.
execFileSync("zip",["-q","-r",file,"manifest.json","background","content","popup","icons","shared","dashboard"],{stdio:"inherit"});
console.log(file);
