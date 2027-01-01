// QA-only stage: same loader, skinned instances, recolouring and mixer as the game.
// /art/character-proof.html?view=back&role=hero&clip=step&phase=.25
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { loadArtwork, mountFigure } from "../src/integration/artwork.ts";

const canvas=document.querySelector("canvas");
const engine=new Engine(canvas,true,{ preserveDrawingBuffer:true, stencil:true });
engine.setHardwareScalingLevel(1);
const scene=new Scene(engine);
scene.clearColor=new Color4(.91,.90,.86,1);
const camera=new ArcRotateCamera("inspection",Math.PI/2,1.52,3.0,new Vector3(0,.86,0),scene);
camera.fov=.66; camera.minZ=.04; camera.lowerRadiusLimit=1; camera.upperRadiusLimit=4; camera.attachControl(canvas,true);
const fill=new HemisphericLight("paper bounce",new Vector3(0,1,.28),scene);
fill.intensity=.95; fill.groundColor=new Color3(.53,.50,.46);
const key=new DirectionalLight("window",new Vector3(-.56,-.91,-.31),scene); key.intensity=.92;
const assets=await loadArtwork(scene);
assets.station.removeAllFromScene();
const humans={};
for(const [id,tint] of [["hero",null],["rival",Color3.FromHexString("#A34F38")]]){
  const root=new TransformNode(id,scene);
  const model=mountFigure(assets.figures,id,root,tint);
  const mesh=model.meshes.find(m=>m.skeleton);
  const skel=mesh.skeleton;
  humans[id]={root,model,skel};
}
const cameraViews={front:[Math.PI*.47,1.52,0,.88,2.86],back:[-Math.PI*.56,1.44,0,.88,2.86],
  profile:[-.24,1.44,0,.86,2.92],motion:[Math.PI*.24,1.50,0,.87,2.96],
  detail:[Math.PI*.43,1.49,0,1.386,.99],headback:[-Math.PI*.55,1.41,0,1.415,.94],pair:[-Math.PI*.52,1.46,0,.87,3.24]};
function pose({role="hero",view="front",clip="idle",phase=0,gait=0}={}){
  if(canvas.width!==canvas.clientWidth || canvas.height!==canvas.clientHeight) engine.resize();
  const v=cameraViews[view]; if(!v) throw Error("Unknown view: "+view);
  if(!humans[role]) throw Error("Unknown role: "+role);
  camera.alpha=v[0];camera.beta=v[1];camera.radius=v[4];camera.target.set(v[2],v[3],0);
  for(const [id,h] of Object.entries(humans)){
    h.root.setEnabled(view==="pair"||id===role);
    h.root.position.x=view==="pair"?(id==="hero"?-.44:.44):0;
    const n=clip==="step"?"idle":clip;
    h.model.animate(n,clip==="step"?0.25:phase,clip==="step"?phase:gait);
  }
  scene.render();
  const { model,skel }=humans[role];
  function p(node){return node.getAbsolutePosition().asArray();}
  function bone(name){return skel.bones.find(b=>b.name===name).getTransformNode();}
  function gap(s){return Vector3.Distance(s==="L"?model.socketL.getAbsolutePosition():model.socket.getAbsolutePosition(),bone("hand."+s).getAbsolutePosition());}
  // Read a real CPU-skinned mesh position from cheek/hair, torso and shoes. This
  // is stronger than counting animated nodes in the file (no physics implied).
  function sample(tag){
    const m=model.meshes.find(m=>m.material?.name.includes(tag) && m.isEnabled());
    if(!m) return null;
    const positions=m.getPositionData(true);
    const imax=Math.floor(positions.length/3);
    // Aggregate a handful of stable vertices to detect pose motion without large dumps.
    return [1,Math.floor(imax*.37),Math.floor(imax*.72)].map(i=>Array.from(positions.slice(3*i,3*i+3)));
  }
  const visible=model.meshes.filter(m=>m.isEnabled()).map(m=>m.material?.name||"");
  return {bones:skel.bones.length,root:p(bone("root")),r:p(model.socket),l:p(model.socketL),
    head:p(bone("head")),leg:p(bone("shin.R")),gapR:gap("R"),gapL:gap("L"),
    visible,skinSamples:{hair:sample("brush-black-hair"),robe:sample("dyed-indigo"),shoes:sample("hemp-sole")}};
}
window.addEventListener("resize",()=>{engine.resize();scene.render();});
window.characterPose=pose;
const q=new URLSearchParams(location.search);
pose({role:q.get("role")||"hero",view:q.get("view")||"front",clip:q.get("clip")||"idle",phase:Number(q.get("phase")||0)});
await scene.whenReadyAsync();scene.render();
if (!q.has("audit")) engine.runRenderLoop(()=>scene.render());
document.body.dataset.ready="true";
