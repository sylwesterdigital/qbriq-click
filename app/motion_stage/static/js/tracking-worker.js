/* Classic worker: MediaPipe's WASM loader can use importScripts here. */
let tracker;
for(const level of ['log','info','warn','error','debug']){
 const original=console[level].bind(console);
 console[level]=(...args)=>{try{postMessage({type:'log',level,args:args.map(v=>v instanceof Error?{name:v.name,message:v.message,stack:v.stack}:v)});}catch{original(...args);}};
}
self.onmessage=async({data:m})=>{
 try{
  if(m.type==='init'){
   const {Tracker}=await import('./tracking.js');tracker=new Tracker({worker:true,numPoses:m.options?.numPoses,mode:m.options?.mode});
   await tracker.init(message=>postMessage({type:'progress',message}));
   postMessage({type:'ready',models:Object.keys(tracker.models),errors:tracker.errors});
  }else if(m.type==='frame'){
   try{await tracker.configure(m.options);const f=tracker.infer(m.bitmap,m.t,m.aspect);postMessage({type:'frame',id:m.id,frame:f});}finally{m.bitmap.close();}
  }
 }catch(e){postMessage({type:'failure',id:m.id,message:e?.message||String(e),stack:e?.stack});}
};
