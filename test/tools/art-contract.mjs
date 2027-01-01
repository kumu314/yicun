import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { obstacles } from "../../src/engine/yard.ts";

function glb(name, maximumBytes, maxTriangles) {
  const data = readFileSync(new URL("../../public/assets/v2/" + name, import.meta.url));
  assert.equal(data.toString("ascii", 0, 4), "glTF");
  assert.equal(data.readUInt32LE(4), 2);
  assert.equal(data.readUInt32LE(8), data.length);
  assert(data.length <= maximumBytes, name+" exceeds byte budget");
  assert.equal(data.toString("ascii", 16, 20), "JSON");
  const json = JSON.parse(data.toString("utf8", 20, 20 + data.readUInt32LE(12)));
  assert.equal(json.asset.version, "2.0");
  assert(!(json.buffers||[]).some(buffer => buffer.uri), name+" depends on an external buffer");
  assert(!(json.images||[]).some(image => image.uri), name+" depends on an external image");
  let triangles=0, primitives=0;
  for (const m of json.meshes||[]) {
    for (const p of m.primitives) {
      assert.equal(p.mode ?? 4, 4, name+" primitive must be a triangle list");
      const count = json.accessors[p.indices ?? p.attributes.POSITION].count;
      assert.equal(count % 3, 0);
      triangles += count/3;
      primitives++;
    }
  }
  assert(triangles <= maxTriangles, name+" exceeds per-asset triangle budget");
  console.log(JSON.stringify({name,bytes:data.length,triangles,primitives,materials:(json.materials||[]).length}));
  return json;
}
function named(doc,name) {
  const nodes=doc.nodes.filter(n=>n.name===name);
  assert.equal(nodes.length,1,"Expected exactly one art node: "+name);
  return nodes[0];
}
const figure=glb("traveller.glb",1_200_000,30_000);
assert.equal(figure.skins.length,1);
const names=figure.skins[0].joints.map(i=>figure.nodes[i].name).sort();
assert.deepEqual(names,["root","hips","spine","head","upper.L","fore.L","hand.L","upper.R","fore.R","hand.R","thigh.L","shin.L","thigh.R","shin.R"].sort());
for (const socket of ["weapon_socket_l","weapon_socket_r"]) named(figure,socket);
assert((figure.materials||[]).some(m=>m.name.includes("indigo")), "enemy recolor material contract unavailable");
assert.deepEqual(figure.animations.map(a=>a.name).sort(),["idle","step","sword_cut","spear_thrust","whip_cast","bow_draw","sword_parry","hit"].sort());
assert.equal((figure.images||[]).length,0,"mobile character must not introduce texture downloads");
const station=glb("station.glb",2_000_000,50_000);
for(const node of ["courtyard",...obstacles.map(o=>o.id)]) named(station,node);
const arms=glb("arms.glb",500_000,15_000);
for(const node of ["sword","spear","whip","bow"]) named(arms,node);
console.log("GLB structural contracts and byte/triangle limits PASS; actual mounted bounds checked by game boot.");
