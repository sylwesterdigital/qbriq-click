// A single approximate camera-space floor for all subjects.
// Pose "world" points are hip-centred. Reconstruct translation by fitting
// their projection to the image under an assumed pinhole camera.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>{const n=Math.hypot(...a);return n>1e-8?a.map(x=>x/n):null;};
const quality=p=>Math.min(p?.visibility??1,p?.presence??1);
const finite=p=>p&&[p.x,p.y,p.z].every(Number.isFinite);
const visible=(p,c)=>finite(p)&&quality(p)>=c&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;
const median=a=>{const v=[...a].sort((x,y)=>x-y);return v.length?v[Math.floor(v.length/2)]:null;};
export const planeDistance=(plane,p)=>dot(plane.normal,p)+plane.offset;
export function reconstructFeet(person,aspect=1,confidence=.55,focal=1.2){
 const p=person?.pose,w=person?.world;
 if(!p||!w)return null;
 const joints=[];
 for(const i of [11,12,13,14,23,24,25,26,27,28,29,30,31,32]){
  const a=p[i],b=w[i];if(!visible(a,confidence)||!finite(b))continue;
  const u=(a.x-.5)*aspect/focal,v=(a.y-.5)/focal;
  joints.push({u,v,a:b.x-u*b.z,b:b.y-v*b.z});
 }
 if(joints.length<5||![23,24].some(i=>visible(p[i],confidence)))return null;
 // X=u*Z-a, Y=v*Z-b. Solve the centred linear least-squares system for Z.
 let u=0,v=0,a=0,b=0;
 for(const j of joints){u+=j.u;v+=j.v;a+=j.a;b+=j.b;}
 const n=joints.length;u/=n;v/=n;a/=n;b/=n;
 let num=0,den=0;
 for(const j of joints){num+=(j.u-u)*(j.a-a)+(j.v-v)*(j.b-b);den+=(j.u-u)**2+(j.v-v)**2;}
 if(den<.0002)return null;
 const z=num/den,x=u*z-a,y=v*z-b;
 if(!Number.isFinite(z)||z<.45||z>30)return null;
 const residual=median(joints.map(j=>Math.hypot(x-j.u*z+j.a,y-j.v*z+j.b)));
 if(residual>.13)return null;
 const feet=[];
 for(const [ankle,heel,toe] of [[27,29,31],[28,30,32]]){
  const candidates=[heel,toe].filter(i=>visible(p[i],confidence)&&finite(w[i]));
  // Ankles sit above the sole, so do not use them for plane fitting or jumps.
  if(!visible(p[ankle],confidence)||!candidates.length){feet.push(null);continue;}
  feet.push(candidates.map(i=>[x+w[i].x,-y-w[i].y,z+w[i].z]).sort((a,b)=>a[1]-b[1])[0]);
 }
 if(!feet.some(Boolean))return null;
 return {feet,depth:z,residual};
}
function planeFrom(a,b,c){
 const n=unit(cross(sub(b,a),sub(c,a)));if(!n)return null;
 if(n[1]<0)for(let i=0;i<3;i++)n[i]*=-1;
 if(n[1]<.68||Math.hypot(...cross(sub(b,a),sub(c,a)))<.055)return null;
 return {normal:n,offset:-dot(n,a)};
}
function spread(points){
 if(points.length<6)return false;
 let x=0,z=0;for(const p of points){x+=p[0];z+=p[2];}x/=points.length;z/=points.length;
 let xx=0,xz=0,zz=0;
 for(const p of points){const a=p[0]-x,b=p[2]-z;xx+=a*a;zz+=b*b;xz+=a*b;}
 xx/=points.length;zz/=points.length;xz/=points.length;
 const minor=(xx+zz-Math.hypot(xx-zz,2*xz))/2;
 return minor>.012; // Need independent lateral AND depth evidence.
}
function refine(points){
 let x=0,y=0,z=0;for(const p of points){x+=p[0];y+=p[1];z+=p[2];}x/=points.length;y/=points.length;z/=points.length;
 let xx=0,zz=0,xz=0,xy=0,zy=0;
 for(const p of points){const a=p[0]-x,b=p[1]-y,c=p[2]-z;xx+=a*a;zz+=c*c;xz+=a*c;xy+=a*b;zy+=c*b;}
 const d=xx*zz-xz*xz;if(d<1e-6)return null;
 const a=(xy*zz-zy*xz)/d,b=(zy*xx-xy*xz)/d,normal=unit([-a,1,-b]);
 if(!normal||normal[1]<.68)return null;
 return {normal,offset:-dot(normal,[x,y,z])};
}
export function fitSourceFloor(points){
 if(points.length<8||!spread(points))return null;
 let best=null,seed=481;
 const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%points.length;};
 for(let i=0;i<180;i++){
  const p=planeFrom(points[rand()],points[rand()],points[rand()]);if(!p)continue;
  let inliers=[],below=0,error=0;
  for(const a of points){const d=planeDistance(p,a);if(Math.abs(d)<.10){inliers.push(a);error+=Math.abs(d);}else if(d<-.10)below++;}
  // Prefer the lowest well-supported surface, not an airborne group of feet.
  const score=inliers.length-2.5*below-error*3;
  if(inliers.length>=Math.max(8,points.length*.48)&&below<=points.length*.18&&spread(inliers)&&(!best||score>best.score))best={score,inliers,p};
 }
 if(!best)return null;
 const p=refine(best.inliers)||best.p;
 return {...p,confidence:best.inliers.length/points.length};
}
export function floorAngles(p){
 if(!p)return null;
 return {pitch:Math.atan2(p.normal[2],p.normal[1])*180/Math.PI,roll:Math.atan2(p.normal[0],p.normal[1])*180/Math.PI};
}
export function estimatedLift(plane,reconstruction){
 if(!plane||!reconstruction?.feet?.every(Boolean))return null;
 const h=Math.min(...reconstruction.feet.map(p=>planeDistance(plane,p)));
 return clamp(h-.09,0,1.25);
}
export class SourceFloor {
 constructor(){this.reset();}
 reset(){this.samples=[];this.plane=null;this.lastSample=-Infinity;this.lastFit=-Infinity;this.lastGood=-Infinity;this.matches=0;this.candidate=null;}
 observe(people,t,aspect,confidence){
  const recon=people.map(p=>p?reconstructFeet(p,aspect,confidence):null);
  if(t-this.lastSample>=110){
   this.lastSample=t;
   for(const r of recon){
    if(!r)continue;
    const feet=r.feet.filter(Boolean);
    const lower=feet.sort((a,b)=>this.plane?planeDistance(this.plane,a)-planeDistance(this.plane,b):a[1]-b[1])[0];
    this.samples.push({p:lower,t});
   }
   this.samples=this.samples.filter(s=>t-s.t<8500).slice(-100);
  }
  if(t-this.lastFit>=500){
   this.lastFit=t;
   const p=fitSourceFloor(this.samples.map(s=>s.p));
   if(p){
    const consistent=this.candidate&&dot(p.normal,this.candidate.normal)>.985&&Math.abs(p.offset-this.candidate.offset)<.22;
    this.matches=consistent?this.matches+1:1;this.candidate=p;
    if(this.matches>=3){
     // A shot change or moving camera must reacquire instead of maintaining
     // an obsolete plane. A few stable fits temper landmark/depth jitter.
     const old=this.plane,close=old&&dot(old.normal,p.normal)>.985&&Math.abs(old.offset-p.offset)<.22;
     this.plane=close?{normal:unit(old.normal.map((x,i)=>x*.8+p.normal[i]*.2)),offset:old.offset*.8+p.offset*.2,confidence:p.confidence}:p;
     this.lastGood=t;
    }
   }else{this.matches=0;this.candidate=null;}
  }
  if(t-this.lastGood>1800)this.plane=null;
  return recon.map(r=>estimatedLift(this.plane,r));
 }
}
