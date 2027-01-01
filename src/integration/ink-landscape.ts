// Original low-poly landscape atelier. All dimensions are metres, Babylon +Y up, +Z away
// from the yard. Opaque vertex pigments, no maps, downloads, opacity sorting or per-frame meshes.
// Artwork only: rooted batches are non-pickable and never registered with gameplay or camera blockers.
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";

type V = [number,number,number];
type Color = number;
const TAU=Math.PI*2;
const v=(x:number,y:number,z:number):V=>[x,y,z];
const add=(a:V,b:V):V=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const sub=(a:V,b:V):V=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const size=(a:V,s:number):V=>[a[0]*s,a[1]*s,a[2]*s];
const cross=(a:V,b:V):V=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=(a:V):V=>size(a,1/(Math.hypot(...a)||1));
const shade=(c:Color,k:number)=>((Math.min(255,Math.round((c>>16)*k))<<16)|(Math.min(255,Math.round(((c>>8)&255)*k))<<8)|Math.min(255,Math.round((c&255)*k)));
function noise(seed:number) {let a=(seed|0)>>>0; return ()=>{ a=(Math.imul(a,1664525)+1013904223)>>>0;return a/4294967296; };}

export function inkPigment(scene:Scene,name:string) {
  const m=new StandardMaterial(name,scene);m.disableLighting=true;m.emissiveColor=Color3.White();
  m.specularColor=Color3.Black();m.backFaceCulling=false;return m;
}
export class InkBatch {
  private p:number[]=[];private colors:number[]=[];private normals:number[]=[];private indices:number[]=[];
  get triangles(){return this.indices.length/3;}
  face(a:V[],c:Color,vertexColors?:Color[]) {
    const n=unit(cross(sub(a[1],a[0]),sub(a[2],a[0]))), off=this.p.length/3;
    const r=(c>>16)/255,g=((c>>8)&255)/255,b=(c&255)/255;
    for(let i=0;i<a.length;i++){
      this.p.push(...a[i]);this.normals.push(...n);
      if(vertexColors){const u=vertexColors[i];this.colors.push((u>>16)/255,((u>>8)&255)/255,(u&255)/255,1);}
      else this.colors.push(r,g,b,1);
    }
    for(let i=1;i<a.length-1;i++)this.indices.push(off,off+i,off+i+1);
  }
  box(a:V,b:V,c:Color) {
    const [x,y,z]=a,[X,Y,Z]=b;
    const p:V[]=[[x,y,z],[X,y,z],[X,y,Z],[x,y,Z],[x,Y,z],[X,Y,z],[X,Y,Z],[x,Y,Z]];
    const faces=[[4,7,6,5],[0,4,5,1],[1,5,6,2],[2,6,7,3],[3,7,4,0],[0,1,2,3]];
    faces.forEach((idx,k)=>this.face(idx.map(i=>p[i]),shade(c,[1.035,.96,.88,.91,1.,.87][k])));
  }
  stem(a:V,b:V,r0:number,r1:number,c:Color,n=5) {
    const axis=unit(sub(b,a)),e1=unit(cross(axis,Math.abs(axis[1])<.9?[0,1,0]:[0,0,1])),e2=cross(axis,e1);
    const ring=(o:V,r:number):V[]=>Array.from({length:n},(_,i)=>add(o,add(size(e1,r*Math.cos(i*TAU/n)),size(e2,r*Math.sin(i*TAU/n)))));
    const low=ring(a,r0),high=ring(b,r1);
    for(let i=0;i<n;i++){const j=(i+1)%n;this.face([low[i],low[j],high[j],high[i]],shade(c,.94+.10*(.5+.5*Math.cos(i*TAU/n))));}
    this.face(high,c);
  }
  finish(scene:Scene,root:TransformNode,mat:StandardMaterial,name:string) {
    const mesh=new Mesh(name,scene),d=new VertexData();d.positions=this.p;d.indices=this.indices;d.normals=this.normals;d.colors=this.colors;d.applyToMesh(mesh);
    mesh.parent=root;mesh.material=mat;mesh.isPickable=false;mesh.checkCollisions=false;mesh.hasVertexAlpha=false;return mesh;
  }
}

// Sloping cleavage and crown give each outcrop a directional silhouette; no faceted balls or repeated cubes.
export function crag(b:InkBatch, x:number,y:number,z:number,w:number,h:number,d:number,c:Color,seed:number,snow=false){
  const rand=noise(seed),n=6+(seed&1),turn=rand()*1.9;
  const low:V[]=[],mid:V[]=[],top:V[]=[];
  for(let i=0;i<n;i++){
    const a=turn+i*TAU/n,rx=Math.cos(a)*w,rz=Math.sin(a)*d;
    low.push([x+rx*(.78+rand()*.19),y-.05,z+rz*(.8+rand()*.16)]);
    mid.push([x+rx*(.92+rand()*.18),y+h*(.28+rand()*.19),z+rz*(.91+rand()*.18)]);
    top.push([x+rx*(.57+rand()*.17)+w*.11,y+h*(.68+.20*Math.cos(a+.2)+rand()*.09),z+rz*(.6+rand()*.16)-d*.08]);
  }
  for(let i=0;i<n;i++){const j=(i+1)%n, k=.85+.14*(.5+.5*Math.cos(turn+i*TAU/n));
    b.face([low[i],low[j],mid[j],mid[i]],shade(c,k*.91));b.face([mid[i],mid[j],top[j],top[i]],shade(c,k));
    b.face([top[i],top[j],[x+w*.04,y+h,z-d*.14]],snow?shade(0xd5dfd9,1-.035*rand()):shade(c,1.07+.035*rand()));
  }
}

function bough(b:InkBatch, center:V, radii:V, angle:number,c:Color,seed:number) {
  const rand=noise(seed),n=7, [x,y,z]=center,[w,h,d]=radii;
  const edge:V[]=[], ridge:V[]=[], ct=Math.cos(angle),st=Math.sin(angle);
  for(let i=0;i<n;i++){const a=i*TAU/n;const u=w*Math.cos(a)*(.75+rand()*.25),v=d*Math.sin(a)*(.82+rand()*.23);
    const dx=u*ct-v*st,dz=u*st+v*ct;
    edge.push([x+dx,y+h*(.03+.15*rand()),z+dz]);ridge.push([x+dx*.52,y+h*(.64+.24*rand()),z+dz*.52]);}
  for(let i=0;i<n;i++){const j=(i+1)%n;
    b.face([edge[i],edge[j],ridge[j],ridge[i]],shade(c,.86+.08*Math.cos(i*TAU/n)));
    b.face([ridge[i],ridge[j],[x+w*.10,y+h,z]],shade(c,1.0+.045*Math.sin(i+seed)));
    b.face([edge[i],[x,y-.18*h,z],edge[j]],shade(c,.80));
  }
}

// Wind-pruned Pinus tabuliformis: leaning segment, three spreading elbows, asymmetric, flattened pads.
export function pineInk(b:InkBatch,x:number,y:number,z:number,h:number,seed:number,distant=false){
  const rand=noise(seed), flip=rand()>.46?1:-1,bark=distant?0x626d61:0x635a47, needles=distant?0x697f70:0x4c695a;
  const o:V=[x,y,z],knee:V=[x+flip*h*.065,y+h*.42,z+h*.034],el:V=[x-flip*h*.012,y+h*.67,z+h*.047],tip:V=[x+flip*h*.12,y+h*.93,z+h*.005];
  b.stem(o,knee,h*.037,h*.029,bark);b.stem(knee,el,h*.029,h*.022,bark);b.stem(el,tip,h*.022,h*.010,bark);
  for(let i=0;i<3;i++){
    const sign=i%2?-flip:flip, angle=(rand()-.5)*1.1;
    const base=i===0?knee:i===1?el:tip, width=(.28-.052*i)*h;
    const elbow:V=[base[0]+sign*width*.63,base[1]+.02*h,base[2]+width*.19], end:V=[base[0]+sign*width,base[1]+(.085-i*.012)*h,base[2]+width*Math.sin(angle)];
    b.stem(base,elbow,h*(.018-.003*i),h*.012,bark);b.stem(elbow,end,h*.012,h*.006,bark);
    bough(b,end,[h*(.257-i*.030),h*(.094-i*.008),h*(.15-i*.013)],angle,shade(needles,1+.045*i),seed+i*59);
    if(!distant && i<2){
      const fork:V=[elbow[0]-sign*.025*h,elbow[1]+.055*h,elbow[2]+(.14-.027*i)*h];
      b.stem(elbow,fork,.012*h,.006*h,bark,4);
      bough(b,fork,[.18*h,.065*h,.14*h],-angle-.4,shade(needles,1.055),seed+i*47+33);
      bough(b,[end[0]+sign*.10*h,end[1]-.013*h,end[2]-.040*h],[.15*h,.055*h,.11*h],angle+.23,shade(needles,.96),seed+i*47+49);
    }
  }
}

function bareElm(b:InkBatch,x:number,y:number,z:number,h:number,seed:number){
  const rand=noise(seed), base:V=[x,y,z],fork:V=[x+h*.04,y+h*.47,z-h*.03],top:V=[x-h*.08,y+h*.79,z+h*.04];
  b.stem(base,fork,h*.039,h*.027,0x67665b);b.stem(fork,top,h*.026,h*.015,0x66685f);
  for(let i=0;i<7;i++){const a=TAU*i/7+rand()*.32,beg=i%2?top:fork,r=h*(.18+rand()*.17),end:V=[beg[0]+Math.cos(a)*r,beg[1]+h*(.12+rand()*.19),beg[2]+Math.sin(a)*r];
    b.stem(beg,end,.020*h,.007*h,0x66685d,4);const twig:V=[end[0]+Math.cos(a+.45)*.13*h,end[1]+(.10+rand()*.11)*h,end[2]+Math.sin(a+.45)*.13*h];
    b.stem(end,twig,.007*h,.0016*h,0x656861,4);
    if(i%2===0)b.stem(end,[end[0]-.046*h,end[1]+.13*h,end[2]+.02*h],.006*h,.0015*h,0x62665d,4);
  }
}
function lodge(b:InkBatch,x:number,z:number,w:number,d:number,h:number,seed:number){
  const rand=noise(seed),base=.20,wall=h*.66,door=w*.17,timber=0x756250;
  const front=z-d/2,back=z+d/2,west=x-w/2,east=x+w/2;
  b.box([west-.14,-.09,front-.14],[east+.14,base,back+.14],0x939687);
  b.box([west,base,front],[east,wall,back],0xc2bda6);
  b.box([west,base,front-.013],[east,base+.28,front+.008],0x959681);
  const doorX=x+w*.045,brk=.052; b.box([doorX-door,base,front-.023],[doorX+door,wall-.12,front+.008],0x655c4f);
  b.box([doorX-.018,base+.015,front-.035],[doorX+.022,wall-.12,front-.016],0x9a8667);
  for(const xx of [doorX-door, doorX+door, west+.05,east-.05])
    b.box([xx-.06,base,front-.084],[xx+.06,wall+.015,front+.05],timber);
  for(const xx of [x-w*.31,x+w*.345]){
    const ww=w*.18, hh=h*.24,yy=base+.57; b.box([xx-ww/2,yy,front-.05],[xx+ww/2,yy+hh,front+.01],0x8f9989);
    for(let i=0;i<=3;i++){const sx=xx-ww/2+i*ww/3;b.box([sx-brk/2,yy-.04,front-.071],[sx+brk/2,yy+hh+.027,front-.045],timber);}
    for(const sy of [yy,yy+hh*.57,yy+hh])b.box([xx-ww/2-.035,sy-.023,front-.075],[xx+ww/2+.035,sy+.027,front-.045],timber);
  }
  // Cross braces and sliding-door boards: shallow contractions, not dark lines drawn over blank walls.
  for(const xx of [x-w*.31,x+w*.345]){
    const q=w*.18/3, yy=base+.57+h*.24*.21;
    for(let k=0;k<3;k++){const l=xx-w*.09+k*q;
      b.stem([l+.012,yy,front-.081],[l+q-.012,yy+h*.24*.29,front-.081],.016,.016,0x7c7059,4);
      b.stem([l+.012,yy+h*.24*.29,front-.080],[l+q-.012,yy,front-.080],.015,.015,0x7c7059,4);}
  }
  for(let k=1;k<6;k++){const xx=doorX-door+door*2*k/6;
    b.box([xx-.011,base+.12,front-.030],[xx+.011,wall-.17,front-.018],0x796e59);}
  b.box([doorX-door+.018,base+.40,front-.043],[doorX+door-.018,base+.45,front-.023],0x827659);
  for(const xx of [doorX-.11,doorX+.11])b.stem([xx,base+h*.27,front-.070],[xx,base+h*.27+.10,front-.070],.021,.021,0xa39b75,5);
  // Pitched roof with four hipped ends; ridge is narrow, eaves rise at their tips.
  function tilePoint(s:number,t:number,side:number):V{
    const width=w*.5*(.69+.48*t),shift=Math.pow(Math.abs(s),3);
    return [x+s*width,h+.10-wall*.043-(h*.31+.07)*t+.13*t*t+.15*t*shift,z+side*(.08+t*(d*.64))];
  }
  const n=Math.max(8,Math.round(w*2.1));
  for(const side of [-1,1]){
    for(let i=0;i<n;i++){const a=-1+2*i/n,c=-1+2*(i+1)/n;
      for(let j=0;j<3;j++){const f=j/3,to=(j+1)/3;
        b.face([tilePoint(a,f,side),tilePoint(c,f,side),tilePoint(c,to,side),tilePoint(a,to,side)],shade(0x586a60,.94+.055*rand()));
      }
      if(i%2===0){const u=a+.04;for(let k=0;k<2;k++){
        const A=tilePoint(u,k/2,side),B=tilePoint(u,(k+1)/2,side);
        b.stem(add(A,[0,.018,0]),add(B,[0,.018,0]),.025,.030,0x738176,4);
      }}
      const e0=tilePoint(a,1,side),e1=tilePoint(c,1,side);
      b.face([e0,e1,add(e1,[0,-.09,0]),add(e0,[0,-.09,0])],0x514f42);
    }
  }
  for(const side of [-1,1])b.face([tilePoint(side,1,-1),tilePoint(side,1,1),tilePoint(side,0,1),tilePoint(side,0,-1)],0x536459);
  b.stem([x-w*.36,h+.035,z],[x+w*.36,h+.035,z],.10,.10,0x485b51,6);
  for(let i=0;i<3;i++)b.box([doorX-door-.3,0,front-.58+i*.17],[doorX+door+.30,.062+i*.045,front-.41+i*.17],shade(0x9e9b86,.94+i*.027));
  b.box([west,wall-.09,front-.07],[east,wall+.05,front+.06],timber);
}
function courtyard(b:InkBatch){
  lodge(b,-6.55,10.35,6.35,3.15,3.23,10); lodge(b,9.6,13.2,4.8,2.55,2.62,37);
  // Worn lime walls enclose the margins, not the actual arena; low walls stop on each side of the public gate.
  for(const [a,end,z] of [[-13,-8.4,7.9],[-4.15,-3.2,8.7],[3.25,7.9,9.0],[11.25,14,10.3]]){
    b.box([a,-.08,z],[end,1.12,z+.27],0xb6b5a0);b.box([a-.025,1.12,z-.04],[end+.025,1.21,z+.31],0x687368);
    for(let x=a+.20;x<end;x+=1.7)b.box([x-.08,-.08,z-.09],[x+.08,1.24,z+.33],0x9a9c87);
  }
  // Slender waystation pennant: old ochre cloth on a bent yardarm. Keep all suspended objects outside the arena.
  const pole:V=[-4.02,-.09,7.62];b.stem(pole,[-4.00,2.68,7.64],.06,.044,0x79684f,6);
  b.stem([-4.21,2.54,7.62],[-3.33,2.57,7.68],.032,.027,0x6d634d,5);
  b.face([[-3.84,2.51,7.62],[-3.34,2.54,7.68],[-3.36,1.62,7.64],[-3.54,1.74,7.61],[-3.78,1.60,7.59]],0xb09b76);
  b.face([[-3.79,2.43,7.61],[-3.40,2.46,7.65],[-3.40,2.42,7.65],[-3.78,2.39,7.60]],0x75674f);
  for(const [x,z] of [[-4.8,8.5],[-8.8,7.8],[4.9,8.22],[6.1,9.11],[11.6,9.6]])grassClump(b,x,-.10,z,1.2,Math.round(z*130));
  pineInk(b,-9.9,-.082,11.4,4.1,27);pineInk(b,5.1,-.082,14.9,3.8,108,true);
  pineInk(b,14.7,-.082,6.4,3.2,56,true);
  for(const [x,z,w] of [[-8.9,8.6,.77],[-10.8,8.7,.96],[5.5,8.3,.55],[6.3,8.1,.36]])crag(b,x,-.16,z,w,.47,w*.60,0x777e6e,Math.floor(Math.abs(x)*73));
}
function river(b:InkBatch){
  // The arch is genuinely hollow, constructed as wedge-shaped voussoirs with both end faces.
  const x=6.75,z=9.10,L=3.85,depth=1.77,rand=noise(311);const n=19;
  const deck=(t:number)=>.45+1.32*(1-t*t), ring=(t:number)=>deck(t)-.35-.31*t*t;
  function profile(t:number,front:boolean,base:boolean):V{return [x+t*L,base?ring(t):deck(t),z+(front?-1:1)*depth/2];}
  for(let i=0;i<n;i++){
    // A visible break on the right spring. Gap stays open rather than bridged by rails.
    if(i>=13&&i<=15)continue;
    const a=i*2/n-1+.002,bx=(i+1)*2/n-1-.002,c=shade(0x8f9b94,.91+rand()*.10);
    const f0=profile(a,true,false),f1=profile(bx,true,false),d0=profile(a,true,true),d1=profile(bx,true,true);
    const k0=profile(a,false,false),k1=profile(bx,false,false),g0=profile(a,false,true),g1=profile(bx,false,true);
    b.face([f0,f1,d1,d0],c);b.face([k1,k0,g0,g1],shade(c,.93));b.face([d0,d1,g1,g0],shade(c,.75));
    b.face([f0,d0,g0,k0],shade(c,.76));b.face([f1,k1,g1,d1],shade(c,.89));b.face([f0,k0,k1,f1],0xc2ccc4);
    for(const zz of [z-depth*.43,z+depth*.43]){
      const xx=x+(a+bx)*L/2, y=deck((a+bx)/2);
      if(i%2===0){
        b.box([xx-.080,y-.023,zz-.080],[xx+.080,y+.44,zz+.080],shade(0x84908a,1+rand()*.06));
        b.box([xx-.104,y+.425,zz-.103],[xx+.104,y+.48,zz+.103],0xd2dbd5);
      }
      if(i===12||i===16)continue;
      const A:V=[x+a*L,deck(a)+.32,zz],B:V=[x+bx*L,deck(bx)+.32,zz];
      b.stem(A,B,.07,.07,0x9aa69f,4);
    }
  }
  for(const side of [-1,1]){
    const xx=x+side*(L-.06);
    b.box([xx-.58,-.15,z-depth*.64],[xx+.58,.56,z+depth*.64],0x88928c);
    crag(b,x+side*(L+.9),-.12,z,1.55,.71,1.17,0x98a49a,side+24,true);
  }
  // A meander has off-centre ice floes and open water, not a blue rectangle or a collision surface.
  const drifts: [number,number,number,number][]=[[-6.6,8.12,4.64,1.45],[-9.2,9.9,3.25,2.55],[2.25,9.13,1.8,1.6],[9.95,10.65,3.18,2.6],[11.7,12.9,3.45,2.83],[3.8,15.5,1.73,2.9]];
  for(const [xx,zz,w,d] of drifts){const rim:V[]=[];for(let i=0;i<12;i++){
    const a=TAU*i/12;rim.push([xx+Math.cos(a)*w*(.9+.10*rand()),-.080,zz+Math.sin(a)*d*(.89+.1*rand())]);}
    for(let i=0;i<12;i++)b.face([rim[i],rim[(i+1)%12],[xx+.11*w,-.045,zz-.13*d]],shade(0xc1cfc9,.982+rand()*.023));}
  const spans:V[]=[[5.9,-.069,6.36],[6.3,-.069,7.6],[6.75,-.07,10.6],[6.9,-.07,13.2],[5.6,-.07,17.4],[3.7,-.07,22],[3.2,-.07,26]];
  for(let i=0;i<spans.length-1;i++){const a=spans[i],s=spans[i+1],wa=1.58+.24*Math.sin(i),wb=1.58+.24*Math.sin(i+1);
    b.face([add(a,[-wa,0,0]),add(a,[wa,0,0]),add(s,[wb,0,0]),add(s,[-wb,0,0])],shade(0x93aaa8,1+.02*Math.sin(i)));
    if(i%2===0)b.face([add(a,[wa*.2,.001,.10]),add(a,[wa*.93,.001,.15]),add(s,[wb*.86,.001,-.3]),add(s,[wb*.42,.001,-.6])],0xb6c8c3);
  }
  for(const [xx,zz,w,h] of [[-6.9,8.1,2.23,.75],[-8.7,8.7,1.63,.91],[-4.55,9.55,1.32,.55],[-11.1,10.3,1.6,1.12],[3.72,9.9,.65,.41],[10.3,8.0,.76,.54],[11.0,8.04,.91,.76]])
    crag(b,xx,-.12,zz,w,h,w*.6,0x8e9b96,Math.floor(Math.abs(xx)*170),true);
  bareElm(b,-6.25,-.06,9.46,3.72,149);bareElm(b,-10.65,-.06,12.05,2.65,52);bareElm(b,11.85,-.06,11.46,2.9,95);
  // Snow remnants, shallow washes only, in the court's periphery. Keep warning colour and combat centre clean.
  for(const [xx,zz,w,d] of [[-7.82,4.65,.80,.30],[-7.15,4.8,.39,.18],[7.59,4.49,.7,.21],[4.98,5.51,.7,.23]]){
    const poly:V[]=[];for(let i=0;i<9;i++){const a=i*TAU/9;poly.push([xx+w*Math.cos(a)*(.8+rand()*.25),.004,zz+d*Math.sin(a)*(.82+rand()*.17)]);}b.face(poly,0xd5dbce);
  }
}
function hills(b:InkBatch){
  // A receding strip of exposed clay and shoulders leads out of the gate into forked cliffs.
  const p:V[]=Array.from({length:13},(_,i)=>{const t=i/12;return [Math.sin(t*TAU*1.12)*1.16*t-.6*t,-.068,6.26+t*18.2];});
  for(let i=0;i<p.length-1;i++){
    const a=p[i],c=p[i+1],w=1.55-i*.057,next=w-.057;
    b.face([add(a,[-w,0,0]),add(a,[w,0,0]),add(c,[next,0,0]),add(c,[-next,0,0])],shade(0xa39b82,1-i*.006));
  }
  for(const [x,z,w,h,d] of [[-7.5,10,2.0,1.79,1.30],[-9,10.6,2.65,2.57,1.72],[-5.6,10.6,1.56,1.13,1.12],[-10.8,11.4,2.27,2.55,1.82],
      [6.8,10.8,1.79,1.27,1.15],[8.36,11.1,2.37,2.15,1.64],[10.9,12,2.79,3.16,1.77],[11.87,8.1,1.6,.96,1.17],
      [-3.4,16.9,1.22,1.27,.9],[3.8,17,1.1,.8,.8],[4.4,19,1.51,.9,.97],[-12.8,7.2,1.42,.8,.8]]){
    crag(b,x,-.15,z,w,h,d, Math.abs(x)>8?0x798776:0x889080,Math.floor(Math.abs(x*83+z*55)));
  }
  for(const [x,z] of [[-4.4,9],[-6.0,8.16],[-7.9,8.7],[5.0,9.1],[6.1,9.17],[3.17,13.5],[4.6,14.4],[-3.3,17.7],[11.2,7.06]]){
    for(let i=0;i<3;i++)grassClump(b,x+.19*i,-.088,z+.15*i,1.2+i*.18,Math.round(z*31+i));
  }
  for(const [x,z,h,seed] of [[-8.7,10.75,3.9,92],[-6.0,12.3,2.7,91],[7.4,12.6,3.3,129],[10,13.7,4.35,281],
    [13.1,8.1,3.45,64],[-14,5.9,2.9,74],[-4.5,16.5,2.7,65],[5.1,17.2,3.2,57],[-9.0,19.8,2.5,87],[9.4,20.2,3,102]]){
    const rootY=x===-8.7?1.52:x===10?1.20:-.08;pineInk(b,x,rootY,z,h,seed,z>15);
  }
}
export function buildInkBackdrop(scene:Scene,root:TransformNode,id:'station'|'bridge-snow'|'mountain-road'){
  const ink=inkPigment(scene,'landscape-pigment-'+id),b=new InkBatch();
  if(id==='station')courtyard(b);else if(id==='bridge-snow')river(b);else hills(b);
  const mesh=b.finish(scene,root,ink,'render-only-'+id);
  return ()=>{mesh.dispose();ink.dispose();};
}

// Short contour strokes are rooted at the verge; unlike sky sprites they parallax with the slope.
export function grassClump(b:InkBatch,x:number,y:number,z:number,s:number,seed:number){
  const rand=noise(seed);
  for(let i=0;i<4;i++){const dx=(rand()-.5)*.30*s,dz=(rand()-.5)*.26*s,w=.025*s,ht=(.18+.24*rand())*s;
    b.face([[x+dx-w,y,z+dz],[x+dx+w,y,z+dz],[x+dx+.08*s,y+ht*.78,z+dz+.03*s],[x+dx+.15*s,y+ht,z+dz+.01*s]],shade(0x8e9272,.92+.13*rand()));
  }
}

// Feathered contact pigment clings to the exact triangulated ground. No alpha sorting and no decal texture.
export function rootWash(b:InkBatch,x:number,z:number,rx:number,rz:number,ground:(x:number,z:number)=>number,seed:number){
  const rand=noise(seed),rr:V[]=[];const cx=x-rx*.11,cz=z+rz*.10;
  for(let i=0;i<8;i++){const a=i*TAU/8,k=.87+rand()*.19;const X=cx+rx*Math.cos(a)*k,Z=cz+rz*Math.sin(a)*k;rr.push([X,ground(X,Z)+.008,Z]);}
  const center:V=[cx,ground(cx,cz)+.009,cz];
  for(let i=0;i<8;i++)b.face([center,rr[i],rr[(i+1)%8]],0x85907b,[0x727f6c,0x85907b,0x85907b]);
}
