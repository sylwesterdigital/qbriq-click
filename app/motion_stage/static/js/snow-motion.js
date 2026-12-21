// CPU simulation of a bounded 3D snowfall volume. One buffer / draw call,
// no per-particle mesh or physics object. Independent of source video speed.
export const MAX_FLAKES=3200;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const safe=(v,fallback,min,max)=>clamp(Number.isFinite(v)?v:fallback,min,max);
export function snowSettings(cfg={}){
 return {count:Math.round(safe(cfg.snowDensity,950,100,MAX_FLAKES)),size:safe(cfg.snowSize,.034,.012,.09),speed:safe(cfg.snowSpeed,.55,.15,2.4),wind:safe(cfg.snowWind,.15,-1.6,1.6),drift:safe(cfg.snowDrift,.4,0,1.5),opacity:safe(cfg.snowOpacity,.86,.15,1),audio:!!cfg.snowAudio};
}
const wrap=(x,r)=>((x+r)%(r*2)+r*2)%(r*2)-r;
export class SnowField {
 constructor({capacity=MAX_FLAKES,radius=5.2,height=5.4,random=Math.random}={}){
  this.capacity=capacity;this.radius=radius;this.height=height;this.random=random;
  this.positions=new Float32Array(capacity*3);this.sizes=new Float32Array(capacity);this.seeds=new Float32Array(capacity);this.speeds=new Float32Array(capacity);this.opacity=new Float32Array(capacity);this.elapsed=0;this.count=0;
  for(let i=0;i<capacity;i++){this.sizes[i]=.55+random()**2*1.4;this.seeds[i]=random()*Math.PI*2;this.speeds[i]=.65+random()*.7;this.opacity[i]=.55+random()*.45;this.spawn(i,true);}
 }
 spawn(i,initial=false){
  const r=this.radius,j=i*3;this.positions[j]=(this.random()*2-1)*r;this.positions[j+2]=(this.random()*2-1)*r;this.positions[j+1]=.025+(initial?this.random()*this.height:this.height);
 }
 step(dt,cfg,energy=0){
  const s=snowSettings(cfg),p=this.positions,r=this.radius;dt=safe(dt,0,0,.1);this.elapsed+=dt;this.count=Math.min(this.capacity,s.count);
  const gust=s.audio?safe(energy,0,0,1):0,wind=s.wind*(1+gust*.6),speed=s.speed*(1+gust*.48),drift=s.drift*(1+gust*.65),time=this.elapsed;
  for(let i=0;i<this.count;i++){
   const j=i*3,phase=this.seeds[i],fall=this.speeds[i];
   p[j]=wrap(p[j]+(wind+Math.sin(time*.95+phase+p[j+1]*.62)*drift*.5)*dt,r);
   p[j+2]=wrap(p[j+2]+Math.cos(time*.63+phase*1.7)*drift*.47*dt,r);
   p[j+1]-=speed*fall*dt;
   if(p[j+1]<.025)this.spawn(i,false);
  }
  return this.count;
 }
}
