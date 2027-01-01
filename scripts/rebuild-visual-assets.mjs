// Rebuild all shipped visual assets using their independent source generators.
// No Blender, no network, no checkout history; staged first so a failed builder
// cannot replace a good asset with a half-written file.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, copyFileSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const root=fileURLToPath(new URL("../",import.meta.url));
const src=resolve(root,"public/assets/v2");
const staging=mkdtempSync(join(tmpdir(),"yicun-visuals-"));
const check=process.argv.includes("--check");
const py=process.env.PYTHON || (process.platform==="win32"?"python":"python3");
function run(command,args) {
  const p=spawnSync(command,args,{cwd:root,stdio:"inherit"});
  if(p.error) throw p.error;
  if(p.signal || p.status!==0) throw Error(`visual rebuild failed: ${command} ${p.signal??p.status}`);
}
try {
  run(py, ["scripts/build-traveller-offline.py","--base","public/assets/v2/traveller-base.glb",
    "--script","art/traveller_model.py","--output", join(staging,"traveller.glb")]);
  run(process.execPath, ["art/build-station.mjs", join(staging,"station.glb")]);
  run(py, ["art/ink_props.py","--output", join(staging,"arms.glb")]);
  for(const name of ["traveller.glb","station.glb","arms.glb"]){
    const out=readFileSync(join(staging,name));
    assert.equal(out.toString("ascii",0,4),"glTF");
    assert.equal(out.readUInt32LE(8),out.length);
    const digest=createHash("sha256").update(out).digest("hex");
    console.log(name, out.length, digest);
    if(check) assert(out.equals(readFileSync(join(src,name))),name+" differs from generated source");
  }
  if(!check) for(const name of ["traveller.glb","station.glb","arms.glb"]){
    copyFileSync(join(staging,name),join(src,name));
  }
  console.log(check?"Rebuild verification passed":"Visual assets rebuilt");
} finally { rmSync(staging,{recursive:true,force:true}); }
