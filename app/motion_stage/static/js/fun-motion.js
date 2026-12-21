// Audio envelopes and spectral colours, independent of Three.js.
const clamp=(x,min=0,max=1)=>Math.max(min,Math.min(max,x));
const mix=(a,b,dt,tau)=>a+(b-a)*(1-Math.exp(-Math.max(0,dt)/tau));
export class DanceEnvelope{
 constructor(count){this.levels=new Float32Array(count);this.reset();}
 reset(){this.levels.fill(0);this.energy=0;this.bass=0;this.baseline=0;this.pulse=0;this.cooldown=0;this.phase=0;}
 step(frame,dt,gain=1){dt=clamp(dt,0,.1);gain=clamp(Number(gain)||1,.25,3);let bass=0,mean=0;
  for(let i=0;i<this.levels.length;i++){const x=clamp((frame.bands[i]||0)*gain);const target=x**.68;const prev=this.levels[i];this.levels[i]=mix(prev,target,dt,target>prev?.045:.20);mean+=target/this.levels.length;if(i<6)bass+=x/6;}
  const rms=clamp(Math.max(0,frame.rms||0)*gain);const target=clamp(Math.max(Math.sqrt(rms*2.5),mean*.75));
  this.energy=mix(this.energy,target,dt,target>this.energy?.055:.24);this.bass=mix(this.bass,bass,dt,bass>this.bass?.035:.18);
  this.cooldown=Math.max(0,this.cooldown-dt);const threshold=Math.max(.10,this.baseline*1.28+.035);
  if(bass>threshold&&this.cooldown===0&&rms>.006){this.pulse=Math.max(this.pulse,clamp(.45+bass*.55));this.cooldown=.27;}
  this.baseline=mix(this.baseline,bass,dt,.8);this.pulse=mix(this.pulse,0,dt,.32);this.phase=(this.phase+dt*(.025+this.energy*.10+this.pulse*.04))%1;
  return this;
 }
}
export function spectrumHue(base,index,count,phase){return ((base+index/Math.max(1,count-1)*.83+phase)%1+1)%1;}
