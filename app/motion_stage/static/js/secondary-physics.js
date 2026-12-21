// World-space position based dynamics. Units: metres and seconds.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const norm=a=>Math.hypot(...a);
export class Strand {
 constructor(count,length){this.count=count;this.length=length;this.p=[];this.prev=[];}
 reset(rest){this.p=rest.map(p=>p.slice());this.prev=rest.map(p=>p.slice());}
 step(rest,dt,{stiffness=12,damping=.2,gravity=3,colliders=[]}={}){
  const collide=()=>{for(const b of this.p.slice(1))for(const {center,radius} of colliders){const d=sub(b,center),l=norm(d);if(l<radius){const v=l>1e-8?d.map(x=>x/l):[0,0,-1];for(let k=0;k<3;k++)b[k]=center[k]+v[k]*radius;}}};
  if(!this.p.length||norm(sub(rest[0],this.p[0]))>.35){this.reset(rest);collide();this.prev=this.p.map(p=>p.slice());return this.p;}
  const n=Math.max(1,Math.ceil(clamp(dt,0,.05)*120)),h=clamp(dt,0,.05)/n;if(!h)return this.p;
  const oldAnchor=this.p[0].slice();
  for(let s=0;s<n;s++){
   this.p[0]=oldAnchor.map((v,k)=>v+(rest[0][k]-v)*(s+1)/n);
   const decay=Math.exp(-damping*12*h),pull=1-Math.exp(-stiffness*h*h*8);
   for(let j=1;j<=this.count;j++){
    const p=this.p[j],v=sub(p,this.prev[j]);this.prev[j]=p.slice();
    for(let k=0;k<3;k++)p[k]+=v[k]*decay+(rest[j][k]-p[k])*pull+(k===1?-gravity*h*h:0);
   }
   for(let iter=0;iter<8;iter++){
    for(let j=1;j<=this.count;j++){
     const a=this.p[j-1],b=this.p[j],d=sub(b,a),l=norm(d);if(l>1e-8){const f=(l-this.length)/l;for(let k=0;k<3;k++){const c=d[k]*f*(j===1?1:.5);b[k]-=c;if(j>1)a[k]+=c;}}
    }
    collide();
   }
  }
  return this.p;
 }
}
export class SoftSpring {
 constructor(){this.reset();}
 reset(){this.x=0;this.v=0;}
 step(acceleration,dt,{frequency=4,damping=.7,limit=.012,gain=.55}={}){
  const duration=clamp(dt,0,.05),n=Math.max(1,Math.ceil(duration*180)),h=duration/n,w=2*Math.PI*frequency;
  const force=-clamp(acceleration,-35,35)*gain;
  for(let i=0;i<n;i++){this.v+=(force-w*w*this.x-2*damping*w*this.v)*h;this.x+=this.v*h;if(Math.abs(this.x)>limit){this.x=Math.sign(this.x)*limit;if(this.v*this.x>0)this.v=0;}}
  return this.x;
 }
}
export function secondaryBoneSide(name){const n=name.toLowerCase().replace(/^.*:/,'').replace(/[^a-z0-9]/g,'');for(const [side,s] of [['Left','l'],['Right','r']]){const a=side.toLowerCase();if(['breast','pectoral','chestsoft','secondarychest'].some(k=>[k+s,s+k,k+a,a+k].includes(n)))return side;}return null;}
