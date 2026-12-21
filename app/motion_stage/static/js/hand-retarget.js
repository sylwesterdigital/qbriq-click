// Hand-specific geometry. No renderer dependencies: tests exercise actual basis,
// mirror, flexion and quaternion calculations used by the avatar rig.
export const digits=['Thumb','Index','Middle','Ring','Pinky'];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export const add=(a,b)=>a.map((v,i)=>v+b[i]),sub=(a,b)=>a.map((v,i)=>v-b[i]),scale=(a,s)=>a.map(v=>v*s);
export const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
export const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const length=a=>Math.hypot(...a);
const finite=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
export const unit=a=>finite(a)&&length(a)>1e-8?scale(a,1/length(a)):null;
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
export function basis(side,forward){
 const y=unit(forward);if(!y||!finite(side))return null;
 const x=unit(sub(side,scale(y,dot(side,y))));if(!x)return null;
 const z=unit(cross(x,y));return z?{x,y,z}:null;
}
export function palmBasis(wrist,index,middle,pinky,ring=null){
 if(![wrist,index,middle,pinky].every(finite))return null;
 // Wrist to knuckle centroid is stable when fingers curl; tips are not used.
 const knuckles=ring&&finite(ring)?[index,middle,ring,pinky]:[index,middle,pinky];
 const center=scale(knuckles.reduce(add,[0,0,0]),1/knuckles.length);
 return basis(sub(index,pinky),sub(center,wrist));
}
export const toLocal=(frame,v)=>[dot(v,frame.x),dot(v,frame.y),dot(v,frame.z)];
export const fromLocal=(frame,v)=>add(add(scale(frame.x,v[0]),scale(frame.y,v[1])),scale(frame.z,v[2]));
// Quaternion from orthonormal matrix columns x/y/z; [x,y,z,w].
export function basisQuaternion({x,y,z}){
 const a=x[0],b=y[0],c=z[0],d=x[1],e=y[1],f=z[1],g=x[2],h=y[2],i=z[2],trace=a+e+i;
 let q,s;
 if(trace>0){s=2*Math.sqrt(trace+1);q=[(h-f)/s,(c-g)/s,(d-b)/s,s/4];}
 else if(a>e&&a>i){s=2*Math.sqrt(1+a-e-i);q=[s/4,(b+d)/s,(c+g)/s,(h-f)/s];}
 else if(e>i){s=2*Math.sqrt(1+e-a-i);q=[(b+d)/s,s/4,(f+h)/s,(c-g)/s];}
 else{s=2*Math.sqrt(1+i-a-e);q=[(c+g)/s,(f+h)/s,s/4,(d-b)/s];}
 return scale(q,1/length(q));
}
export function segmentBasis(direction,sideRef=[1,0,0]){
 return basis(sideRef,direction)||basis([0,0,1],direction)||basis([0,1,0],direction);
}
export function twistAngle(q,axis){
 // Swing/twist decomposition about the forearm axis. q and -q describe the same rotation.
 const n=unit(axis);if(!n||!q||q.length!==4)return 0;
 const p=dot(q.slice(0,3),n);if(Math.hypot(p,q[3])<1e-7)return 0;
 return wrap(2*Math.atan2(p,q[3]));
}
const validLandmarks=p=>p?.length===21&&p.every(v=>v&&Number.isFinite(v.x)&&Number.isFinite(v.y)&&Number.isFinite(v.z??0));
function points(p,mirror,aspect){
 return p.map(v=>[v.x*(mirror?-1:1)*aspect,-v.y,-(v.z??0)*aspect]);
}
function handGeometry(points){
 const frame=palmBasis(points[0],points[5],points[9],points[17],points[13]);
 if(!frame)return null;
 const fingerSegments=[];
 for(let f=0;f<5;f++){
  const start=1+f*4,segments=[];
  let total=0;
  for(let j=0;j<3;j++){
   const diff=sub(points[start+j+1],points[start+j]),dir=unit(diff);
   if(!dir){segments.push(null);continue;}
   total+=length(diff);segments.push(toLocal(frame,dir));
  }
  const ratio=total>1e-8?length(sub(points[start+3],points[start]))/total:1;
  fingerSegments.push({name:digits[f],segments,ratio});
 }
 return {frame,fingerSegments};
}
function curledFinger(f,palmSign){
 const [a,b,c]=f.segments;
 if(!a||!b||!c)return null;
 // MCP abduction is measured in the palm plane. At a very deep curl the
 // projection is tiny; do not let noise turn a folded digit sideways.
 const spread=clamp(Math.atan2(a[0],Math.max(.2,a[1])),-.58,.58);
 const sin=Math.sin(spread),cos=Math.cos(spread);
 const angle=v=>Math.atan2(v[2]*palmSign,v[0]*sin+v[1]*cos);
 const raw=[angle(a),angle(b),angle(c)];
 const curl=[clamp(raw[0],-.30,1.72),clamp(wrap(raw[1]-raw[0]),-.12,2.02),clamp(wrap(raw[2]-raw[1]),-.15,1.65)];
 // Closed hands can have noisy signed depth, particularly when their backs
 // face the camera. Strong tip compactness plus actual inter-segment bending
 // provides a second, unsigned flexion cue; orient it toward the palm.
 const compact=clamp((.88-f.ratio)/.42,0,1);
 const pip=Math.acos(clamp(dot(a,b),-1,1)),dip=Math.acos(clamp(dot(b,c),-1,1));
 if(compact>.4&&pip+dip>1.2){
  curl[0]=Math.max(curl[0],clamp(Math.abs(raw[0])*compact*.85,0,1.72));
  curl[1]=Math.max(curl[1],clamp(pip*compact*.9,0,2.02));
  curl[2]=Math.max(curl[2],clamp(dip*compact*.9,0,1.65));
 }
 // Short tip-to-base distance alone could be bad tracking; require positive
 // measured inward flexion too. This distinguishes a fist from splayed fingers.
 const closure=clamp((.83-f.ratio)/.45,0,1)*clamp((curl[0]+curl[1]+curl[2]-.90)/1.6,0,1);
 return {name:f.name,spread,curl,closure};
}
function curlSegments(f,palmSign,fist){
 const side=[Math.cos(f.spread),-Math.sin(f.spread),0];
 // If all four fingers really curl, gently reinforce the compact shape rather
 // than interpreting occluded tip jitter as hyperextension. Independent gestures
 // never receive this shared fist correction.
 const minimum=[1.00,1.38,.90];let sum=0;
 const curl=f.curl.map((v,i)=>v+Math.max(0,minimum[i]-v)*fist);
 const segments=curl.map(v=>{sum+=v;const direction=[Math.sin(f.spread)*Math.cos(sum),Math.cos(f.spread)*Math.cos(sum),palmSign*Math.sin(sum)];return {direction,side};});
 return {...f,curl,segments};
}
export function solveHand(hand,side,mirror=false,aspect=1){
 if(!hand)return null;
 let geometry=validLandmarks(hand.world)?handGeometry(points(hand.world,mirror,1)):null;
 const source=geometry?'world':'image';
 if(!geometry&&validLandmarks(hand.landmarks))geometry=handGeometry(points(hand.landmarks,mirror,aspect||1));
 if(!geometry)return null;
 const {frame,fingerSegments}=geometry,palmSign=side==='Left'?-1:1;
 const curled=fingerSegments.slice(1).map(f=>curledFinger(f,palmSign));
 const fist=curled.every(Boolean)?clamp((Math.min(...curled.map(f=>f.closure))-.4)/.4,0,1):0;
 const thumb=fingerSegments[0];
 // The thumb can oppose or pinch across the palm, so retain its measured
 // multi-axis segments rather than treating it as a little extra finger.
 const fingers=[{name:'Thumb',segments:thumb.segments.map(direction=>direction?{direction,side:[0,0,1]}:null)},...curled.map((f,i)=>f?curlSegments(f,palmSign,fist):{name:digits[i+1],segments:fingerSegments[i+1].segments.map(direction=>direction?{direction,side:[1,0,0]}:null)})];
 return {frame,palmQ:basisQuaternion(frame),forward:frame.y,source,fist,fingers};
}
export class HandTracker{
 constructor(){this.reset();}
 reset(){this.cache={};this.key=null;}
 update(frame,side,mirror,t){
  const key=String(mirror);if(this.key!==key){this.reset();this.key=key;}
  if(frame?.handTracking===false){delete this.cache[side];return null;}
  const input=mirror?(side==='Left'?'Right':'Left'):side;
  const old=this.cache[side],sample=frame?.hands?.[input];
  if(sample&&old?.sample===sample&&old.frame===frame)return old.pose;
  const pose=solveHand(sample,side,mirror,frame?.aspect||1);
  if(pose&&frame){this.cache[side]={sample,frame,pose,t:frame.t};return pose;}
  const timestamp=frame?.t??t;
  if(old&&timestamp-old.t>=0&&timestamp-old.t<320)return old.pose;
  delete this.cache[side];return null;
 }
}
