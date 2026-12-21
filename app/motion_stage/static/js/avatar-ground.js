// Sample the real skinned shoes once, then evaluate a tiny set of posed
// surface points every render. No full-mesh bounds or skinning pass per frame.
import * as T from 'three';
const V=()=>new T.Vector3();
const directions=[];
for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++)for(let z=-1;z<=1;z++)if(x||y||z)directions.push([x,y,z]);
const components=['getX','getY','getZ','getW'];
export class AvatarGround {
 constructor(root,bones){
  this.root=root;this.samples=[];this.fallback=[];
  root.updateMatrixWorld(true);
  const groups=['Left','Right'].map(s=>new Set([bones[s+'Foot'],bones[s+'ToeBase'],bones[s+'Toe_End']].filter(Boolean)));
  const bounds=new T.Box3().setFromObject(root),base=Number.isFinite(bounds.min.y)?bounds.min.y:0;
  root.traverse(mesh=>{
   if(!mesh.isSkinnedMesh||!mesh.getVertexPosition)return;
   const pos=mesh.geometry.attributes.position,idx=mesh.geometry.attributes.skinIndex,weight=mesh.geometry.attributes.skinWeight;
   if(!pos||!idx||!weight)return;
   const boneSide=mesh.skeleton.bones.map(b=>groups.findIndex(g=>g.has(b)));
   if(!boneSide.some(s=>s>=0))return;
   const best=groups.map(()=>directions.map(()=>({v:Infinity,i:-1}))),p=V();
   for(let i=0;i<pos.count;i++){
    const w=[0,0];for(const get of components){const side=boneSide[idx[get](i)];if(side>=0)w[side]+=weight[get](i);}
    const side=w[0]>=w[1]?0:1;if(w[side]<.4)continue;
    mesh.getVertexPosition(i,p);p.applyMatrix4(mesh.matrixWorld);
    if(![p.x,p.y,p.z].every(Number.isFinite))continue;
    for(let d=0;d<directions.length;d++){const a=directions[d],v=p.x*a[0]+p.y*a[1]+p.z*a[2];if(v<best[side][d].v)best[side][d]={v,i};}
   }
   for(let side=0;side<2;side++)for(const i of new Set(best[side].map(x=>x.i).filter(i=>i>=0)))this.samples.push({mesh,i,side});
  });
  // Models with non-skinned footwear or weak foot weights still get a
  // stable contact proxy based on their actual bind-pose mesh floor.
  for(let side=0;side<2;side++){
   if(this.samples.some(s=>s.side===side))continue;
   const name=side?'Right':'Left',foot=bones[name+'Foot'],toe=bones[name+'ToeBase'];if(!foot)continue;
   const ankle=foot.getWorldPosition(V()),tip=toe?.getWorldPosition(V())||ankle.clone().add(new T.Vector3(0,0,.12));
   const bottom=Number.isFinite(base)&&ankle.y-base<.22&&ankle.y>=base?base:ankle.y-.055;
   const heel=ankle.clone().lerp(tip,-.35);for(const p of [heel,ankle,tip]){p.y=bottom;this.fallback.push({bone:foot,p:foot.worldToLocal(p)});}
  }
  this.available=this.samples.length+this.fallback.length>0;
 }
 lowest(){
  if(!this.available)return null;
  this.root.updateMatrixWorld(true);
  let low=Infinity;const p=V();
  for(const s of this.samples){s.mesh.getVertexPosition(s.i,p);p.applyMatrix4(s.mesh.matrixWorld);low=Math.min(low,p.y);}
  for(const s of this.fallback){p.copy(s.p).applyMatrix4(s.bone.matrixWorld);low=Math.min(low,p.y);}
  return Number.isFinite(low)?low:null;
 }
 apply(lift=0){
  const low=this.lowest();if(low===null)return false;
  // Every actor anchor is on the common Y=0 stage. Correct vertically
  // AFTER the bones are posed, so bending the knees cannot lift the soles.
  const delta=lift-low;
  if(!Number.isFinite(delta)||Math.abs(delta)>3)return false;
  this.root.position.y+=delta;this.root.updateMatrixWorld(true);return true;
 }
}
