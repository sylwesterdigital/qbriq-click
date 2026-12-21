import {handsEnabled,HAND_LIMIT,handResults,wristTargets,assignHands,wristCrop,uncropHand,isDuplicateHand} from './hand-tracking.js';
const CDN='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm';
const MODEL='https://storage.googleapis.com/mediapipe-models';
const paths={pose:`${MODEL}/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`,face:`${MODEL}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,hand:`${MODEL}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`};
export const poseCount=value=>Math.max(1,Math.min(10,Math.round(Number(value)||2)));
export const trackingMode=value=>["body","hands","face","full"].includes(value)?value:"full";
export const faceEnabled=mode=>mode==="full"||mode==="face";
export const modeFromChannels=(face,hands)=>face?(hands?"full":"face"):(hands?"hands":"body");
export class Tracker{
 constructor({worker=false,numPoses=2,mode="full"}={}){this.worker=worker;this.numPoses=poseCount(numPoses);this.detail=trackingMode(mode);this.models={};this.errors={};this.ready=false;this.lastVideo=-1;this.initPromise=null;}
 async init(onProgress=()=>{}){if(this.ready&&Object.keys(this.models).length===3)return;if(this.initPromise)return this.initPromise;this.initPromise=this.load(onProgress).finally(()=>{this.initPromise=null;});return this.initPromise;}
 async load(onProgress){console.info('[tracking] Importing MediaPipe Tasks Vision');const M=await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs');this.M=M;console.info('[tracking] MediaPipe imported; resolving WASM',CDN);const files=await M.FilesetResolver.forVisionTasks(CDN);this.files=files;console.info('[tracking] WASM files resolved');const options={pose:{numPoses:this.numPoses,minPoseDetectionConfidence:.5,minTrackingConfidence:.5},face:{numFaces:this.numPoses===1?1:2,outputFaceBlendshapes:true,outputFacialTransformationMatrixes:true},hand:{numHands:this.numPoses===1?2:HAND_LIMIT,minHandDetectionConfidence:.45,minHandPresenceConfidence:.45,minTrackingConfidence:.45}};for(const [key,klass] of [['pose',M.PoseLandmarker],['face',M.FaceLandmarker],['hand',M.HandLandmarker]]){if(this.models[key])continue;onProgress(`Loading ${key} model…`);for(const delegate of ['GPU','CPU'])try{const started=performance.now();console.info('[tracking] Loading model',{key,delegate,url:paths[key]});this.models[key]=await klass.createFromOptions(files,{baseOptions:{modelAssetPath:paths[key],delegate},runningMode:'VIDEO',...(this.worker?{canvas:new OffscreenCanvas(1,1)}:{}),...options[key]});delete this.errors[key];console.info('[tracking] Model ready',{key,delegate,ms:Math.round(performance.now()-started)});break;}catch(e){this.errors[key]=String(e?.message||e);console.warn('[tracking] Model initialization failed',{key,delegate,url:paths[key]},e);}}this.ready=Object.keys(this.models).length>0;if(!this.ready)throw Error('No tracking model could load. Check network and browser WebGL/WASM support.');}
 async configure(options={}){const n=poseCount(options.numPoses??this.numPoses),mode=trackingMode(options.mode??this.detail);if(n!==this.numPoses){if(this.models.pose)await this.models.pose.setOptions({numPoses:n});if((n===1)!==(this.numPoses===1)){if(this.models.hand?.setOptions)await this.models.hand.setOptions({numHands:n===1?2:HAND_LIMIT});if(this.models.face?.setOptions)await this.models.face.setOptions({numFaces:n===1?1:2});}this.numPoses=n;console.info("[tracking] Pose count configured",n);}this.detail=mode;}
 frame(video,t){if(video.readyState<2||video.currentTime===this.lastVideo)return null;this.lastVideo=video.currentTime;return this.infer(video,t,video.videoWidth/Math.max(1,video.videoHeight));}
 // Separate IMAGE-mode detector for wrist crops. Never put cropped frames through
 // the full-frame VIDEO tracker: its temporal state and timestamps belong to that stream.
 warmHandDetail(){if(this.detailModel||this.detailPromise||this.detailFailed||!this.files)return;this.detailPromise=(async()=>{for(const delegate of ['GPU','CPU'])try{this.detailModel=await this.M.HandLandmarker.createFromOptions(this.files,{baseOptions:{modelAssetPath:paths.hand,delegate},runningMode:'IMAGE',numHands:1,minHandDetectionConfidence:.4,minHandPresenceConfidence:.4,...(this.worker?{canvas:new OffscreenCanvas(1,1)}:{})});console.info('[tracking] Wrist-region hand detail ready',delegate);return;}catch(e){console.warn('[tracking] Wrist-region hand model failed',delegate,e);}this.detailFailed=true;})().finally(()=>{this.detailPromise=null;});}
 recoverHands(input,people,rawHands,aspect){
  const limit=this.numPoses===1?2:HAND_LIMIT;if(rawHands.length>=limit)return;
  const width=input.videoWidth||input.width,height=input.videoHeight||input.height;
  const targets=wristTargets(people,aspect).filter(x=>!x.person.hands[x.side]&&wristCrop(x,width,height));
  if(!targets.length)return;
  if(!this.detailModel){this.warmHandDetail();return;}
  this.detailCanvas??=typeof OffscreenCanvas==='function'?new OffscreenCanvas(320,320):document.createElement('canvas');
  const canvas=this.detailCanvas;canvas.width=canvas.height=320;const ctx=canvas.getContext('2d');
  if(!ctx)return;ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  // Bound additional work to two crops per frame; rotate over missing wrists.
  const start=(this.detailCursor||0)%targets.length;
  for(let i=0;i<Math.min(2,targets.length)&&rawHands.length<limit;i++){
   const target=targets[(start+i)%targets.length],crop=wristCrop(target,width,height);
   try{ctx.drawImage(input,crop.x,crop.y,crop.size,crop.size,0,0,320,320);
    const list=handResults(this.detailModel.detect(canvas));
    for(const local of list){const hand=uncropHand(local,crop),w=hand.landmarks[0];const d=distance(w,target.point,aspect);
     // Do not attach a neighbour's hand simply because it was in this crop.
     if(d>Math.min(.10,crop.size/height*.42)||isDuplicateHand(hand,rawHands,aspect))continue;
     rawHands.push(hand);assignHands(people,[hand],aspect);break;
    }
   }catch(e){const time=performance.now();if(time-(this.lastDetailError??-10000)>5000){this.lastDetailError=time;console.warn('[tracking] Wrist-region inference failed',e);}}
  }
  this.detailCursor=start+Math.min(2,targets.length);
 }
 infer(input,t,aspect){
  const timings={},errors={};
  const safe=(key)=>{const start=performance.now();try{if(!this.models[key])return {};return this.models[key].detectForVideo(input,t)||{};}catch(e){errors[key]=this.errors[key]=String(e?.message||e);const now=performance.now();this.lastErrors??={};if(now-(this.lastErrors[key]??-10000)>5000){this.lastErrors[key]=now;console.warn('[tracking] Inference failed',key,e);}return {};}finally{timings[key]=Math.round((performance.now()-start)*10)/10;}};
  const enabled=handsEnabled(this.detail),faceOn=faceEnabled(this.detail),p=safe('pose'),f=faceOn?safe('face'):{},h=enabled?safe('hand'):{};
  const rawHands=handResults(h),rawFaces=faceResults(f),people=associatePeople(p,f,h,t,aspect,this.numPoses,rawHands,rawFaces);
  if(enabled&&this.models.hand&&!errors.hand&&people.some(person=>person.pose.length)){
   const started=performance.now();this.recoverHands(input,people,rawHands,aspect);timings.handDetail=Math.round((performance.now()-started)*10)/10;
  }
  return {t,aspect,timings,people,rawHands,rawFaces,faceStatus:{state:!faceOn?'off':!this.models.face?'unavailable':errors.face?'error':'ready',count:rawFaces.length},handStatus:{state:!enabled?'off':!this.models.hand?'unavailable':errors.hand?'error':'ready',count:rawHands.length,detail:this.detailModel?'ready':this.detailPromise?'loading':this.detailFailed?'unavailable':''}};
 }

}
const distance=(a,b,aspect=1)=>Math.hypot((a.x-b.x)*aspect,a.y-b.y);
const finite=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const valid=p=>finite(p)&&(p.visibility??1)>.3&&(p.presence??1)>.3;
export function faceResults(f){return (f.faceLandmarks||[]).map((face,i)=>({face,scores:Object.fromEntries((f.faceBlendshapes?.[i]?.categories||[]).map(c=>[c.categoryName,c.score])),matrix:f.facialTransformationMatrixes?.[i]||null})).filter(x=>finite(x.face?.[1]||x.face?.[0]));}
export function faceChannelStatus(status,mapped){if(!status)return 'Waiting';if(status.state==='off')return 'Off';if(status.state==='unavailable')return 'Unavailable';if(status.state==='error')return 'Error';return status.count?mapped?'Tracked':status.count+' detected / unmapped':'Not detected';}
export function personCenter(pose){const pts=[11,12,23,24].map(i=>pose?.[i]).filter(valid);if(pts.length<2)return valid(pose?.[0])?pose[0]:null;return {x:pts.reduce((s,p)=>s+p.x,0)/pts.length,y:pts.reduce((s,p)=>s+p.y,0)/pts.length};}
export function associatePeople(p,f,h,t,aspect=1,max=10,hands=handResults(h),faces=faceResults(f)){
 const empty=()=>({t,aspect,pose:[],world:[],face:[],scores:{},hands:{},matrix:null});
 const people=(p.landmarks||[]).slice(0,poseCount(max)).map((pose,i)=>({...empty(),pose,world:p.worldLandmarks?.[i]||[]}));

 if(!people.length){if(!faces.length&&!hands.length)return [];const x=empty();x.partial=true;if(faces.length===1)Object.assign(x,faces[0]);if(faces.length<=1)for(const hand of hands){let side=hand.label==='Left'?'Left':'Right';if(x.hands[side])side=side==='Left'?'Right':'Left';if(!x.hands[side])x.hands[side]=hand;}return [x];}
 // One-to-one spatial matching; never reuse a face or hand for another person.
 // Face Landmarker does not provide meaningful per-point pose visibility.
 // Its nose can be detected even when Pose's nose or far ear is low-confidence.
 const facePairs=[];
 for(const item of faces)for(const person of people){
  const nose=item.face[1]||item.face[0],p=person.pose;
  const head=[0,2,5,7,8,9,10].map(i=>p[i]).filter(finite);
  const visibleHead=head.filter(q=>(q.visibility??1)>.15&&(q.presence??1)>.15);
  const candidates=visibleHead.length?visibleHead:head;
  if(!finite(nose)||!candidates.length)continue;
  const center={x:candidates.reduce((s,q)=>s+q.x,0)/candidates.length,y:candidates.reduce((s,q)=>s+q.y,0)/candidates.length};
  const d=Math.min(distance(nose,center,aspect),finite(p[0])?distance(nose,p[0],aspect)+.015:Infinity);
  if(d<=(people.length===1?.28:.18))facePairs.push({item,person,d});
 }
 const usedFaces=new Set();
 for(const {item,person} of facePairs.sort((a,b)=>a.d-b.d)){if(usedFaces.has(item)||person.face.length)continue;Object.assign(person,item);usedFaces.add(item);}
 assignHands(people,hands,aspect);
 return people;
}
export class PersonSlots{
 constructor(limit=2){this.limit=poseCount(limit);this.serial=0;this.reset();}
 reset(){this.tracks=Array(this.limit).fill(null);}
 resize(limit){const n=poseCount(limit);this.tracks=Array.from({length:n},(_,i)=>this.tracks[i]||null);this.limit=n;}
 swap(a,b){if(a<0||b<0||a>=this.limit||b>=this.limit)return;[this.tracks[a],this.tracks[b]]=[this.tracks[b],this.tracks[a]];}
 assign(people,t,aspect=1){const slots=Array(this.limit).fill(null),used=new Set();const candidates=people.map((p,i)=>({p,i,c:personCenter(p.pose)})).filter(x=>x.c);
  for(let j=0;j<this.limit;j++)if(this.tracks[j]&&t-this.tracks[j].t>1800)this.tracks[j]=null;
  const pairs=[];for(let j=0;j<this.limit;j++){const old=this.tracks[j];if(!old)continue;const dt=Math.min(.5,Math.max(0,(t-old.t)/1000));const pred={x:old.c.x+old.vx*dt,y:old.c.y+old.vy*dt};for(const x of candidates){const d=distance(x.c,pred,aspect);if(d<.42)pairs.push({j,x,d});}}
  pairs.sort((a,b)=>a.d-b.d);const put=(j,x)=>{const prev=this.tracks[j],dt=prev?Math.max(.025,(t-prev.t)/1000):1;const clamp=v=>Math.max(-1.5,Math.min(1.5,v));this.tracks[j]={id:prev?.id??++this.serial,c:x.c,t,vx:prev?clamp((x.c.x-prev.c.x)/dt)*.6+prev.vx*.4:0,vy:prev?clamp((x.c.y-prev.c.y)/dt)*.6+prev.vy*.4:0};slots[j]=x.p;used.add(x.i);};
  for(const {j,x} of pairs)if(!slots[j]&&!used.has(x.i))put(j,x);
  for(const x of candidates.filter(x=>!used.has(x.i)).sort((a,b)=>a.c.x-b.c.x)){const j=this.tracks.findIndex((v,i)=>!v&&!slots[i]);if(j>=0)put(j,x);}
  if(!candidates.length&&people[0]?.partial&&!this.tracks.slice(1).some(Boolean))slots[0]=people[0];
  return slots;
 }
}
export const subjectColors=['#a5efdc','#ffb86c','#9cbbff','#e4b4ff','#ff8585','#f9e36a','#80d8ff','#b3f48c','#ff9cdb','#f4f4f4'];
const POSE=[[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32],[0,7],[0,8]];
const HAND=[[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[17,0]];
export function drawOverlay(canvas,video,f){if(canvas.width!==video.videoWidth||canvas.height!==video.videoHeight){canvas.width=video.videoWidth;canvas.height=video.videoHeight;}const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);if(!f)return;function lines(p,edges,color,poseVisibility=true){ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=Math.max(1,w/450);for(const [a,b] of edges){if(!p[a]||!p[b]||!Number.isFinite(p[a].x)||!Number.isFinite(p[b].x)||!Number.isFinite(p[a].y)||!Number.isFinite(p[b].y)||(poseVisibility&&((p[a].visibility??1)<.45||(p[b].visibility??1)<.45)))continue;ctx.beginPath();ctx.moveTo(p[a].x*w,p[a].y*h);ctx.lineTo(p[b].x*w,p[b].y*h);ctx.stroke();}for(const x of p){if(!Number.isFinite(x.x)||!Number.isFinite(x.y)||(poseVisibility&&(x.visibility??1)<.45))continue;ctx.beginPath();ctx.arc(x.x*w,x.y*h,Math.max(1.2,w/320),0,Math.PI*2);ctx.fill();}}const drawnHands=new Set(),drawnFaces=new Set();for(const [i,person] of (f.slots||[f]).entries()){if(!person)continue;const color=subjectColors[i%subjectColors.length];lines(person.pose,POSE,color);for(const hnd of Object.values(person.hands||{})){lines(hnd.landmarks,HAND,color,false);drawnHands.add(hnd);}if(person.face?.length){drawnFaces.add(person.face);ctx.fillStyle=color;for(let j=0;j<person.face.length;j+=5){const p=person.face[j];ctx.fillRect(p.x*w,p.y*h,1.5,1.5);}}const c=personCenter(person.pose);if(c){ctx.fillStyle=color;ctx.font=`bold ${Math.max(12,w/45)}px sans-serif`;ctx.fillText(String(i+1),c.x*w+6,c.y*h);}}for(const hand of f.rawHands||[])if(!drawnHands.has(hand))lines(hand.landmarks,HAND,'#ffbd56',false);ctx.fillStyle='#ffbd56';for(const {face} of f.rawFaces||[])if(!drawnFaces.has(face))for(let j=0;j<face.length;j+=5)if(finite(face[j]))ctx.fillRect(face[j].x*w,face[j].y*h,1.5,1.5);}
