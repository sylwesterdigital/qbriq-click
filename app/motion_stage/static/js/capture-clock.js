// Map distinct decoded video frames onto a normal-speed, pause-aware take.
export class SourceCaptureClock {
 constructor(sourceTime){this.resume(sourceTime);this.last=null;this.duration=0;}
 resume(sourceTime){this.minimum=sourceTime;this.anchor=null;this.base=this.duration||0;}
 sample(sourceTime){
  if(!Number.isFinite(sourceTime)||sourceTime<this.minimum-0.001)return null;
  if(this.last!==null&&sourceTime<=this.last+0.00001)return null;
  if(this.anchor===null){this.anchor=this.last===null?sourceTime:this.minimum;}
  const t=this.base+Math.max(0,sourceTime-this.anchor);
  if(this.last!==null&&t<=this.duration+0.00001)return null;
  this.last=sourceTime;this.duration=t;return t;
 }
}
