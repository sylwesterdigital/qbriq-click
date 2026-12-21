// Estimate camera-relative stage motion from monocular pose landmarks.
// World landmarks are hip-centred: use image landmarks for translation, not world hip position.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const valid=(a,i,c)=>a?.[i]&&['x','y','z'].every(k=>Number.isFinite(a[i][k]))&&(a[i].visibility??1)>=c&&(a[i].presence??1)>=c;
const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:(a.z+b.z)/2});
export const wrapAngle=x=>Math.atan2(Math.sin(x),Math.cos(x));
// Orientation is independent of translation and lower-body visibility.
// Pose z is camera-relative and uses the same scale as x for image landmarks.
const finite=p=>p&&['x','y','z'].every(k=>Number.isFinite(p[k]));
const score=p=>Math.min(p?.visibility??1,p?.presence??1);
const inFrame=p=>finite(p)&&p.x>=-.08&&p.x<=1.08&&p.y>=-.08&&p.y<=1.08;
function pairHeading(f,left,right,mirror,confidence,kind){
 const p=f?.pose,w=f?.world,a=p?.[left],b=p?.[right];
 if(!inFrame(a)||!inFrame(b))return null;
 const low=kind==='shoulders'?Math.max(.16,confidence*.42):confidence;
 const high=kind==='shoulders'?Math.max(.3,confidence*.72):confidence;
 if(Math.min(score(a),score(b))<low||Math.max(score(a),score(b))<high)return null;
 const aspect=clamp(f.aspect||1,.25,4),sign=mirror?-1:1;
 const measure=(l,r,world)=>{
  if(!finite(l)||!finite(r))return null;
  const dx=(l.x-r.x)*(world?1:aspect),dy=-(l.y-r.y)*sign,dz=(l.z-r.z)*(world?1:aspect);
  const lateral=Math.hypot(dx,dz);
  if(lateral<(world?(kind==='shoulders'?.075:.055):.018))return null;
  return {yaw:Math.atan2(dz,dx)*sign,roll:Math.atan2(dy,lateral),source:world?'world':'image'};
 };
 // Trust the 3D pose when its shoulder/hip baseline is usable. A collapsed
 // 3D baseline can still recover orientation from normalized image depth.
 return measure(w?.[left],w?.[right],true)||measure(a,b,false);
}
export function measureBodyOrientation(f,mirror=false,confidence=.55){
 return {shoulders:pairHeading(f,11,12,mirror,confidence,'shoulders'),hips:pairHeading(f,23,24,mirror,confidence,'hips')};
}
export function measureRoot(f,mirror=false,confidence=.55){
 const p=f?.pose,w=f?.world,ids=[11,12,23,24];if(!ids.every(i=>valid(p,i,confidence)))return null;
 const hips=mid(p[23],p[24]),shoulders=mid(p[11],p[12]),aspect=clamp(f.aspect||1,.25,4);
 if([hips,shoulders].some(v=>v.x<-.1||v.x>1.1||v.y<-.1||v.y>1.1))return null;
 let size=Math.hypot((shoulders.x-hips.x)*aspect,shoulders.y-hips.y),yaw=null;
 if(ids.every(i=>valid(w,i,confidence))){
  const h=mid(w[23],w[24]),s=mid(w[11],w[12]),dx=s.x-h.x,dy=s.y-h.y,dz=s.z-h.z;
  const length=Math.hypot(dx,dy,dz),projected=Math.hypot(dx,dy);
  // Compensate apparent torso shortening from leaning toward the camera.
  if(length>.05&&projected/length>.45)size/=projected/length;else return null;
  const left=mid(w[11],w[23]),right=mid(w[12],w[24]);const sideX=left.x-right.x,sideZ=-(left.z-right.z)*(mirror?-1:1);
  if(Math.hypot(sideX,sideZ)>.08)yaw=Math.atan2(-sideZ,sideX);
 }
 if(size<.045||!Number.isFinite(size))return null;
 return {x:(hips.x-.5)*aspect*(mirror?-1:1),y:.5-hips.y,size,yaw};
}
export class RootMotion{
 constructor(){this.reset();}
 reset(){this.origin=null;this.last=null;this.key=null;this.tracked=false;this.headingTracked=false;this.torsoTracked=false;this.headingSource=null;this.torsoSource=null;this.hipYaw=null;this.shoulderYaw=null;}
 target(f,cfg){
  const key=String(cfg.mirror)+':'+(f?.aspect||1);if(this.key!==null&&key!==this.key&&f)this.reset();
  const m=measureRoot(f,cfg.mirror,cfg.confidence),orientation=measureBodyOrientation(f,cfg.mirror,cfg.confidence);
  const {hips,shoulders}=orientation;
  this.tracked=!!m;this.headingTracked=!!(hips||shoulders);this.torsoTracked=!!shoulders;
  this.headingSource=hips?'hips':shoulders?'shoulders':this.last?'hold':null;
  this.torsoSource=shoulders?shoulders.source:this.last?'hold':null;
  if(!m&&!hips&&!shoulders)return this.last;
  this.key=key;
  // Unwrap anatomical angles independently so a profile/back turn does not
  // jump at +/-180°. Pelvis heading is measured only from visible hips.
  const unwrap=(prior,next)=>prior===null?next:prior+wrapAngle(next-prior);
  if(hips)this.hipYaw=unwrap(this.hipYaw,hips.yaw);
  if(shoulders)this.shoulderYaw=unwrap(this.shoulderYaw??this.hipYaw,shoulders.yaw);
  if(hips&&shoulders){
   // When hip tracking is reacquired, choose the same revolution as shoulders.
   this.hipYaw=this.shoulderYaw+wrapAngle(this.hipYaw-this.shoulderYaw);
  }
  let yaw=this.last?.yaw??0,torsoOffset=this.last?.torsoOffset??0;
  if(hips)yaw=this.hipYaw;
  else if(shoulders){
   // With a cropped webcam, the invisible pelvis is not measurable. Follow
   // part of the shoulder turn with the stage so the spine never has to
   // absorb an extreme twist. The chest independently follows the rest.
   const base=this.hipYaw??0,delta=this.shoulderYaw-base;
   yaw=this.shoulderYaw-clamp(delta*.45,-1.25,1.25);
  }
  if(shoulders)torsoOffset=wrapAngle(this.shoulderYaw-yaw);
  const torsoYaw=yaw+torsoOffset,shoulderRoll=shoulders?.roll??this.last?.shoulderRoll??0;

  // A shoulder-only view must not recalibrate translation or invent hip
  // height/depth. Hold the last reliable position, or the initial origin.
  let {x=0,y=0,z=0}=this.last||{};
  if(m){
   if(!this.origin)this.origin=m;
   const o=this.origin,ratio=clamp(o.size/m.size,.55,2.3),gain=cfg.rootGain??1,depthGain=cfg.rootDepth??1;
   x=clamp((m.x*ratio-o.x)/o.size*.55*gain,-1.6,1.6);
   z=clamp((1-ratio)*1.65*depthGain,-1.5,1.2);
   y=cfg.rootVertical!==false?clamp((m.y*ratio-o.y)/o.size*.55*(cfg.rootHeight??1),-.85,.95):0;
  }else if(cfg.rootVertical===false)y=0;
  this.last={x,y,z,yaw,torsoYaw,torsoOffset,shoulderRoll};return this.last;
 }
}
export function rootSample(f){return f?.root||{p:[0,0,0],q:[0,0,0,1]};}
