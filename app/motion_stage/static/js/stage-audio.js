// One Web Audio graph for the lifetime of the video element. No microphone monitoring.
export const BAND_COUNT=24;
const clamp=(n,min=0,max=1)=>Math.max(min,Math.min(max,n));
export function bandRanges(sampleRate,bins,count=BAND_COUNT){
 const hz=sampleRate/(2*bins),low=45,high=Math.min(16000,sampleRate/2),ranges=[];
 for(let i=0;i<count;i++){const a=low*(high/low)**(i/count),b=low*(high/low)**((i+1)/count);const start=clamp(Math.floor(a/hz),1,bins-1);ranges.push([start,clamp(Math.ceil(b/hz),start+1,bins)]);}
 return ranges;
}
export function readBands(spectrum,ranges,out){
 for(let j=0;j<ranges.length;j++){const [a,b]=ranges[j];let peak=0,energy=0;for(let i=a;i<b;i++){const x=spectrum[i]/255;peak=Math.max(peak,x);energy+=x*x;}out[j]=.65*peak+.35*Math.sqrt(energy/Math.max(1,b-a));}return out;
}
export function rmsLevel(wave){let sum=0;for(const x of wave)sum+=x*x;return Math.sqrt(sum/Math.max(1,wave.length));}
export function approach(from,to,dt){return from+(to-from)*(1-Math.exp(-Math.max(0,dt)/(to>from?.10:.28)));}
export class VideoSpectrum{
 constructor(video,{Context=globalThis.AudioContext||globalThis.webkitAudioContext,onError=console.warn}={}){this.video=video;this.Context=Context;this.onError=onError;this.context=null;this.node=null;this.pending=null;this.failed=false;this.bands=new Float32Array(BAND_COUNT);this.frame={bands:this.bands,rms:0};}
 // Called directly from user interaction, never from the render loop. Do not replace or disconnect the media node on toggle or file change.
 activate(){if(this.pending)return this.pending;if(this.failed)return Promise.resolve(false);this.pending=this.open().finally(()=>{this.pending=null;});return this.pending;}
 async open(){try{if(!this.Context)throw Error('Web Audio unavailable');if(!this.context)this.context=new this.Context();const ctx=this.context;if(ctx.state!=='running')await ctx.resume();if(ctx.state!=='running')throw Error('Audio context not running; press Play or enable Fun Mode again');if(!this.node){const a=ctx.createAnalyser();a.fftSize=4096;a.smoothingTimeConstant=.62;a.minDecibels=-78;a.maxDecibels=-18;const node=ctx.createMediaElementSource(this.video);this.node=node;node.connect(ctx.destination); // one audible path, analyser branch has no output
 node.connect(a);this.analyser=a;this.freq=new Uint8Array(a.frequencyBinCount);this.wave=new Float32Array(a.fftSize);this.ranges=bandRanges(ctx.sampleRate,this.freq.length);console.info('[fun] Video audio spectrum connected',{sampleRate:ctx.sampleRate,bands:BAND_COUNT});}return true;
 }catch(e){if(!this.node&&this.context?.state==='running')this.failed=true;this.onError(e);return false;}}
 sample(active){const f=this.frame;if(!active||!this.analyser||this.context.state!=='running'||this.video.paused||this.video.ended||this.video.seeking||this.video.muted||this.video.volume===0){this.bands.fill(0);f.rms=0;return f;}this.analyser.getByteFrequencyData(this.freq);this.analyser.getFloatTimeDomainData(this.wave);readBands(this.freq,this.ranges,this.bands);f.rms=rmsLevel(this.wave);return f;}
}
