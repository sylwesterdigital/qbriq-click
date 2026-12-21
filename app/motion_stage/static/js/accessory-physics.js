// Independent world-space secondary-motion helpers (seconds, metres).
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export class FollowSpring {
 constructor(){this.reset();}
 reset(){this.p=null;this.v=[0,0,0];}
 step(target,dt,frequency=3.5){
  if(!this.p||Math.hypot(...target.map((x,i)=>x-this.p[i]))>.8){this.p=target.slice();this.v.fill(0);return this.p;}
  const duration=clamp(dt,0,.08),n=Math.max(1,Math.ceil(duration*180)),h=duration/n,w=2*Math.PI*frequency;
  for(let s=0;s<n;s++)for(let i=0;i<3;i++){this.v[i]+=(w*w*(target[i]-this.p[i])-1.4*w*this.v[i])*h;this.p[i]+=this.v[i]*h;}
  return this.p;
 }
}
export class ParticleTrail {
 constructor(capacity=768,random=Math.random){this.capacity=capacity;this.random=random;this.positions=new Float32Array(capacity*3);this.sizes=new Float32Array(capacity);this.alpha=new Float32Array(capacity);this.clear();}
 clear(){this.particles=[];this.acc=0;this.last=null;this.mode=null;this.count=0;}
 step(dt,origin,direction,cfg){
  const mode=cfg.wandMode;
  if(mode==='off'){this.clear();return 0;}
  if(this.mode!==mode){this.clear();this.mode=mode;}
  dt=clamp(dt,0,.1);const smoke=mode==='smoke',random=this.random;
  if(!this.last||Math.hypot(...origin.map((v,i)=>v-this.last[i]))>.65)this.last=origin.slice();
  for(const p of this.particles){p.age+=dt;for(let i=0;i<3;i++){p.v[i]*=Math.exp(-(smoke?1.7:.5)*dt);p.v[i]+=(i===1?(smoke?.55:-1.1):0)*dt;p.p[i]+=p.v[i]*dt;}}
  this.particles=this.particles.filter(p=>p.age<p.life);
  this.acc+=dt*cfg.wandRate;
  const count=Math.floor(this.acc);this.acc-=count;
  for(let j=0;j<count;j++){
   const f=(j+1)/count,spread=cfg.wandSpread*(smoke?.45:1);
   const p=origin.map((v,i)=>this.last[i]+(v-this.last[i])*f),v=direction.map(d=>d*(smoke?.18:.9)+(random()-.5)*2*spread);
   this.particles.push({p,v,age:0,life:cfg.wandLife*(.75+.5*random()),size:cfg.wandSize*(.65+.7*random())});
  }
  if(this.particles.length>this.capacity)this.particles.splice(0,this.particles.length-this.capacity);
  this.last=origin.slice();this.count=this.particles.length;
  for(let i=0;i<this.count;i++){const p=this.particles[i],f=p.age/p.life;this.positions.set(p.p,i*3);this.sizes[i]=p.size*(smoke?1+3*f:1-.35*f);this.alpha[i]=(1-f)*(smoke?.45:1);}
  return this.count;
 }
}
export function treeLayout(count,size){return Array.from({length:count},(_,i)=>{const angle=Math.PI-.30+i*Math.PI*2/count,radius=5.55+.65*size;return [Math.sin(angle)*radius,0,Math.cos(angle)*radius];});}
