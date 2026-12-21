// Camera-relative head orientation, independent of torso visibility and facial expressions.
// Coordinates: Three.js stage +X anatomical left, +Y up, +Z towards the viewer.
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const sub=(a,b)=>a.map((v,i)=>v-b[i]),add=(a,b)=>a.map((v,i)=>v+b[i]),mul=(a,s)=>a.map(v=>v*s);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),mag=a=>Math.hypot(...a);
const unit=a=>a&&mag(a)>1e-7?mul(a,1/mag(a)):null;
const mid=(a,b)=>a&&b?mul(add(a,b),.5):null;
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const finite=p=>p&&['x','y','z'].every(k=>Number.isFinite(p[k]));
const confidence=p=>Math.min(p?.visibility??1,p?.presence??1);
const valid=(p,threshold=.15)=>finite(p)&&confidence(p)>=threshold;
const read=(points,i,mirror,aspect=1)=>finite(points?.[i])?[points[i].x*aspect*(mirror?-1:1),-points[i].y,-points[i].z*aspect]:null;
function average(vectors){let result=[0,0,0];for(const {vector,weight} of vectors)result=add(result,mul(vector,weight));return unit(result);}
function basisAngles(side,up){
 const x=unit(side);if(!x||!up)return null;
 const y=unit(sub(up,mul(x,dot(up,x))));if(!y)return null;
 const z=unit(cross(x,y));if(!z)return null;
 // Euler YXZ, the same convention used by the avatar retargeter.
 const pitch=Math.asin(clamp(-z[1],-1,1));
 const yaw=Math.atan2(z[0],z[2]),roll=Math.atan2(x[1],y[1]);
 return {yaw,pitch,roll};
}
function faceAngles(face,mirror,aspect){
 if(face?.length<455)return null;
 const left=read(face,mirror?234:454,mirror,aspect),right=read(face,mirror?454:234,mirror,aspect);
 const brow=read(face,10,mirror,aspect),chin=read(face,152,mirror,aspect);
 if(!left||!right||!brow||!chin)return null;
 return basisAngles(sub(left,right),sub(brow,chin));
}
function poseAngles(points,image,mirror,aspect){
 if(!points?.length||!image?.length)return null;
 // Body landmarks have visibility scores. Head-specific threshold is deliberately
 // lower than limb confidence: the far ear often disappears during a profile turn.
 const threshold=.15;
 const at=i=>valid(image[i],threshold)?read(points,i,mirror,aspect):null;
 const pair=(l,r)=>{const a=at(mirror?r:l),b=at(mirror?l:r);return {a,b,side:a&&b?sub(a,b):null,center:mid(a,b)};};
 const ears=pair(7,8),eyes=pair(2,5),mouth=pair(9,10);
 const sides=[];
 for(const [p,weight] of [[ears,1.4],[eyes,1],[mouth,.65]]){const u=unit(p.side);if(u)sides.push({vector:u,weight});}
 const lateral=average(sides);if(!lateral)return null;
 const ups=[];
 for(const [eye,m] of [[eyes.a,mouth.a],[eyes.b,mouth.b],[eyes.center,mouth.center]]){const u=eye&&m?unit(sub(eye,m)):null;if(u)ups.push({vector:u,weight:1});}
 let up=average(ups);
 // When the mouth/eyes are occluded, nose/ears provide a forward vector.
 const nose=at(0);
 const fromEars=ears.center&&nose?sub(nose,ears.center):null;
 const forward=fromEars?unit(sub(fromEars,mul(lateral,dot(fromEars,lateral)))):null;
 if(!up&&forward&&forward[2]>-.15)up=unit(cross(forward,lateral));
 let pitchReliable=!!up;
 if(!up)up=[0,1,0]; // still allow yaw/roll, retain last valid pitch in the motion engine
 const angles=basisAngles(lateral,up);if(!angles)return null;
 // Use the nose's shift across the ears as extra yaw evidence if the depth
 // estimate is flattened (common for pose-only webcam frames).
 let imageYaw=null;
 if(fromEars&&ears.side){
  const flat=[lateral[0],lateral[1],0],flatLength=mag(flat);
  if(flatLength>.15){
   const offset=dot(fromEars,mul(flat,1/flatLength));
   imageYaw=Math.atan2(offset,Math.max(Math.hypot(ears.side[0],ears.side[1])*.42,1e-7));
  }
 }
 return {...angles,pitchReliable,imageYaw};
}
export function solveHead(frame,mirror=false){
 if(!frame)return null;
 const aspect=clamp(Number(frame.aspect)||1,.25,4);
 const face=faceAngles(frame.face,mirror,aspect);
 if(face)return {...face,source:'face',pitchReliable:true};
 const image=poseAngles(frame.pose,frame.pose,mirror,aspect);
 const world=poseAngles(frame.world,frame.pose,mirror,1);
 const pose=world||image;if(!pose)return null;
 let {yaw,pitch,roll,pitchReliable}=pose;
 if(!pitchReliable&&image?.pitchReliable){pitch=image.pitch;pitchReliable=true;}
 // Prefer 3D world geometry, but use image evidence for a collapsed world-depth axis.
 const alternate=image?.imageYaw;
 if(Number.isFinite(alternate)&&Math.abs(yaw)<.45&&Math.abs(alternate)>Math.abs(yaw)+.22&&(Math.abs(yaw)<.12||Math.sign(yaw)===Math.sign(alternate))){
  yaw=yaw*.25+alternate*.75;
 }
 return {yaw,pitch,roll,pitchReliable,source:world?'pose 3D':'pose image'};
}
export class HeadTracker{
 constructor(){this.reset();}
 reset(){this.last=null;this.key=null;this.sample=null;this.frame=null;}
 update(frame,mirror,t){
  const key=String(mirror);
  if(this.key!==key){this.reset();this.key=key;}
  if(frame!==this.frame){this.frame=frame;this.sample=solveHead(frame,mirror);}
  const measured=this.sample;
  if(measured&&frame){
   const pitch=measured.pitchReliable?measured.pitch:this.last?.pitch??0;
   this.last={...measured,pitch,t:frame.t};
   return this.last;
  }
  const time=frame?.t??t;
  if(this.last&&time-this.last.t>=0&&time-this.last.t<500)return {...this.last,source:'hold'};
  return null;
 }
}
