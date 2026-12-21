import * as T from 'three';
import {RootMotion,wrapAngle} from './root-motion.js';
import {HeadTracker} from './head-retarget.js';
import {HandTracker} from './hand-retarget.js';
import {solveArm} from './arm-retarget.js';
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const clamp=T.MathUtils.clamp;
export const defaults={mode:'live',mirror:true,smoothing:.08,delay:.65,strength:1,head:1,face:1,hands:1,body:1,idle:.35,floor:true,skeleton:false,camera:'portrait',background:'#101520',fps:24,confidence:.55,voiceGain:1,rootMove:true,rootTurn:true,rootVertical:true,groundMode:'ground',rootGain:1,rootDepth:1,rootHeight:1,funMode:false,funSurround:true,funRings:true,funGain:1,funColor:'#49d9d1',funSnow:false,snowDensity:950,snowSize:.034,snowSpeed:.55,snowWind:.15,snowDrift:.4,snowOpacity:.86,snowColor:'#e3f5ff',snowAudio:false,hairStyle:'off',hairColor:'#51382f',hairFit:1,hairStiffness:12,hairDamping:.25,softChest:false,softGain:.55,softFrequency:4,softDamping:.7,softDebug:false,hairOffset:-0.07, beltEnabled:false, beltRadius:0.2, beltDepth:0.72, beltThickness:0.055, beltColor:"#d2ac4d", beltOffset:0.07, spikeCount:0, spikeLength:0.26, spikeColor:"#d89dff", spikeStiffness:12, spikeDamping:0.24, spikeOffset:0, hoopCount:0, hoopRadius:0.39, hoopThickness:0.012, hoopColor:"#45ffd8", hoopOffset:0.08, hoopInertia:3.5, wandMode:"off", wandHand:"Right", wandOffset:0, wandLength:0.46, wandColor:"#ffce72", wandRate:70, wandLife:1.2, wandSize:0.035, wandSpread:0.65, toolOffset:0, funChristmas:false, treeCount:1, treeSize:1, treeTwinkle:true};
const now=()=>performance.now();
const pt=(a,i,mirror)=>{const p=a?.[i];return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z)?V(p.x*(mirror?-1:1),-p.y,-p.z):null;};
const diff=(a,b)=>a&&b?b.clone().sub(a):null;
const center=(a,b)=>a&&b?a.clone().add(b).multiplyScalar(.5):null;
function visible(p,i,c){return p?.[i]&&(p[i].visibility??1)>=c&&(p[i].presence??1)>=c;}
export class MotionEngine{
 constructor(){this.rootMotion=new RootMotion();this.groundLift=0;this.groundStatus='waiting';this.headTracker=new HeadTracker();this.handTracker=new HandTracker();this.handDetailEnabled=true;this.headStatus=null;this.buffer=[];this.last=null;this.gesture='Waiting';this.response='The avatar is in idle mode.';this.count=0;this.candidate='';this.since=0;this.lastEvent=0;this.event=null;this.held=null;this.lastMode='';this.lastSeen=0;this.armCache={};this.armState={};this.armCandidate={};}
 reset(){this.rootMotion.reset();this.groundLift=0;this.groundStatus='waiting';this.headTracker.reset();this.handTracker.reset();this.headStatus=null;this.buffer=[];this.last=null;this.gesture='Waiting';this.response='The avatar is in idle mode.';this.count=0;this.candidate='';this.since=0;this.lastEvent=0;this.event=null;this.held=null;this.lastSeen=0;this.armCache={};this.armState={};this.armCandidate={};}
 push(frame){this.last=frame;this.buffer.push(frame);this.lastSeen=frame.t;while(this.buffer.length>180||this.buffer[0].t<frame.t-4200)this.buffer.shift();const g=this.classify(frame);if(g!==this.candidate){this.candidate=g;this.since=frame.t;}if(frame.t-this.since>230&&g!==this.gesture){this.gesture=g;if(g!=='Neutral'&&g!=='Waiting'&&frame.t-this.lastEvent>750){this.count++;this.event={name:g,t:frame.t,side:frame.raised};this.lastEvent=frame.t;}}}
 classify(f){const p=f.pose;const s=f.scores||{};if(s.jawOpen>.42)return 'Mouth open';if((s.mouthSmileLeft+s.mouthSmileRight)/2>.36)return 'Smile';if(p?.length){for(const [side,w,shoulder] of [['Left',15,11],['Right',16,12]])if(visible(p,w,.5)&&visible(p,shoulder,.5)&&p[w].y<p[shoulder].y-.07){f.raised=side;return 'Raised hand';}}for(const h of Object.values(f.hands||{})){if(h.landmarks?.length===21){const l=h.landmarks;const dist=(a,b)=>Math.hypot(l[a].x-l[b].x,l[a].y-l[b].y,l[a].z-l[b].z);if(dist(4,8)<dist(0,9)*.32)return 'Pinch';}}if(!f.pose?.length&&!f.face?.length&&!Object.keys(f.hands||{}).length)return 'Waiting';return 'Neutral';}
 select(t,cfg){if(cfg.mode!==this.lastMode){this.held=null;this.lastMode=cfg.mode;}if(cfg.mode==='hold'){this.held??=this.last;this.response='Pose held. Change mode to resume.';return this.held;}if(!this.last||t-this.lastSeen>650){this.response='Waiting for a visible subject.';return null;}if(cfg.mode==='live'){this.response='Following the current movement.';return this.last;}const delay=cfg.mode==='responsive'?Math.max(.25,cfg.delay):cfg.delay;const target=t-delay*1000;let f=null;for(let i=this.buffer.length-1;i>=0;i--)if(this.buffer[i].t<=target){f=this.buffer[i];break;}this.response=cfg.mode==='echo'?`Reflecting motion with a ${delay.toFixed(2)} s echo.`:'Observing movement and responding to stable gestures.';return f;}
 apply(rig,cfg,t,dt,audio=null,pausedVideo=false){const f=pausedVideo?this.last:this.select(t,cfg),a=1-Math.exp(-dt/Math.max(.025,cfg.smoothing)),power=cfg.strength;const p=f?.world?.length?f.world:f?.pose;const conf=cfg.confidence;const m=cfg.mirror;const b=cfg.body*power;const h=cfg.hands*power;const time=t/1000;const response=cfg.mode==='responsive'&&this.event&&t-this.event.t<2500&&t-this.event.t>350?this.event:null;
  // Root is a separate world-space group, independent of the imported asset's normalization.
  const root=rig.root, target=this.rootMotion.target(f,cfg), rootAlpha=1-Math.exp(-dt/Math.max(.12,cfg.smoothing));
  const rootPower=cfg.body*power, desired=cfg.rootMove&&target?V(target.x,cfg.rootVertical?target.y:0,target.z).multiplyScalar(rootPower):V();
  const grounding=cfg.groundMode!=='free'&&rig.ground?.available;
  if(grounding)desired.y=root.position.y;
  root.position.lerp(desired,rootAlpha);
  const heading=cfg.rootTurn&&target?target.yaw*rootPower:0;
  const headingQ=new T.Quaternion().setFromAxisAngle(V(0,1,0),heading);
  root.quaternion.slerp(headingQ,rootAlpha);root.updateMatrixWorld(true);
  const rootQ=root.quaternion.clone(),invRoot=rootQ.clone().invert();
  // neutral idle, with arms resting instead of a perpetual T pose
  const idle=(n,d,amount=1)=>rig.aim(n,d,a,amount);const breath=Math.sin(time*1.6)*.015*cfg.idle;
  const good=(...i)=>i.every(i=>visible(f?.pose,i,conf)&&pt(p,i,m));const point=i=>pt(p,i,m);
  // The chest tracks shoulders separately from the pelvis/stage. Even a
  // seated webcam crop can turn the torso; head and face remain independent.
  let torsoPitch=0,torsoRoll=target?.shoulderRoll??0;
  if(good(11,12,23,24)){
   const shoulders=center(point(11),point(12)),hips=center(point(23),point(24));
   const up=diff(hips,shoulders).normalize().applyQuaternion(invRoot);
   const lean=clamp(-up.x,-.45,.45);
   torsoPitch=clamp(up.z*.43,-.42,.42);torsoRoll=torsoRoll*.55+lean*.45;
   rig.rot('Hips',0,0,lean*.25*b,a);
  }else rig.relax('Hips',a);
  const chestYaw=target?wrapAngle(target.torsoYaw-(cfg.rootTurn?target.yaw:0)):0;
  rig.torsoPose({yaw:clamp(chestYaw,-1.48,1.48)*b,pitch:torsoPitch*b+breath,roll:clamp(torsoRoll,-.65,.65)*b},a);
  for(const [s,sign,indices] of [['Left',1,[11,13,15,23,25,27,31]],['Right',-1,[12,14,16,24,26,28,32]]]){const i=m?(s==='Left'?[12,14,16,24,26,28,32]:[11,13,15,23,25,27,31]):indices;const [sh,el,wr,hip,knee,ankle,toe]=i;const dirs={Arm:V(sign*.18,-1,.06+breath),ForeArm:V(sign*.10,-1,.17),UpLeg:V(sign*.07,-1,0),Leg:V(0,-1,0),Foot:V(0,-.25,1)};const pairs={Arm:[sh,el],ForeArm:[el,wr],UpLeg:[hip,knee],Leg:[knee,ankle],Foot:[ankle,toe]};
   const lengths=[rig.rest[s+'ForeArm']?.p.length()||1,rig.rest[s+'Hand']?.p.length()||1];
   let solved=solveArm(f,s,m,conf,lengths);const key=s+':'+m;
   if(solved&&f){this.armCache[key]={solved,t:f.t};}else if(f&&this.armCache[key]&&f.t-this.armCache[key].t<450)solved=this.armCache[key].solved;
   const armState=solved?(solved.aboveHead?'above head':solved.raised?'raised':'tracked')+(solved.fallback?' / hand wrist':''):'not tracked';
   if(this.armCandidate[s]?.state!==armState)this.armCandidate[s]={state:armState,since:t};if(this.armState[s]!==armState&&t-this.armCandidate[s].since>=350){this.armState[s]=armState;console.info('[retarget] '+s+' arm: '+armState,{mode:cfg.mode});}
   for(const [name,[from,to]] of Object.entries(pairs)){let d=dirs[name].clone().applyQuaternion(rootQ);const arm=name==='Arm'||name==='ForeArm';const measured=arm?(solved?V(...solved[name==='Arm'?'upper':'lower']):null):(good(from,to)?diff(point(from),point(to)):null);if(measured?.lengthSq()>.00001){const neutral=d.normalize(),target=measured.normalize();const q=new T.Quaternion().setFromUnitVectors(neutral,target);d=neutral.applyQuaternion(new T.Quaternion().slerp(q,b));}if(response?.name==='Raised hand'&&(m?(response.side==='Left'?'Right':'Left'):response.side)===s){const wave=Math.sin((t-response.t)*.012)*.24;if(name==='Arm')d.lerp(V(sign*.85,.15,.15).applyQuaternion(rootQ),.65*power);if(name==='ForeArm')d.lerp(V(sign*wave,.95,.12).applyQuaternion(rootQ),.8*power);}idle(s+name,d);}
   const hand=this.handDetailEnabled?this.handTracker.update(f,s,m,t):null;
   rig.handPose(s,hand,a,h);
  }
  // The head is skeletal motion: no dependence on facial-expression strength,
  // visible hips, rootTurn, or whether Face Landmarker is enabled.
  const head=this.headTracker.update(f,m,t),headPower=clamp((cfg.head??1)*power,0,1);
  this.headStatus=headPower>0?head:null;
  if(head&&headPower>0)rig.headPose(head,a,headPower);
  else{rig.relax('Neck',a);rig.relax('Head',a);}
  const facePower=cfg.face*power;
  const scores={...(f?.scores||{})};if(!f?.face?.length&&cfg.mode!=='hold'){const phase=time%4.8;if(phase>4.58){scores.eyeBlinkLeft=scores.eyeBlinkRight=Math.sin((phase-4.58)/.22*Math.PI)*.85*cfg.idle;}}if(response?.name==='Smile'){scores.mouthSmileLeft=Math.max(scores.mouthSmileLeft||0,.65*power);scores.mouthSmileRight=Math.max(scores.mouthSmileRight||0,.65*power);}if(response?.name==='Mouth open')scores.jawOpen=Math.max(scores.jawOpen||0,.25*power);if(response?.name==='Pinch')scores.browInnerUp=.45*power;// Microphone animation is a local energy/shape approximation, not phoneme alignment.
  if(audio?.active&&cfg.mode!=='hold'){const weight=cfg.voiceGain*(f?.face?.length?0.55:1);scores.jawOpen=Math.max(scores.jawOpen||0,audio.jaw*weight);scores.mouthPucker=Math.max(scores.mouthPucker||0,audio.round*weight*.55);scores.mouthFunnel=Math.max(scores.mouthFunnel||0,audio.round*weight*.65);}
  rig.face(scores,a,facePower,m);
  // Ground the actual posed rig, not its hip estimate. This runs before
  // recording, for every slot, and is intentionally bypassed during playback.
  if(grounding){
   const jump=cfg.groundMode==='air'&&cfg.rootMove&&cfg.rootVertical&&f?.floorLift!=null?clamp(f.floorLift*(cfg.rootHeight??1)*b,0,1.25):0;
   if(cfg.groundMode!=='air'||!cfg.rootVertical||!cfg.rootMove)this.groundLift=0;
   else{this.groundLift+=(jump-this.groundLift)*(1-Math.exp(-dt/(jump>this.groundLift?.10:.075)));if(this.groundLift<.006)this.groundLift=0;}
   const ok=rig.ground.apply(this.groundLift);
   this.groundStatus=ok?(this.groundLift>.015?'airborne':'grounded'):'unavailable';
  }else{this.groundLift=0;this.groundStatus=cfg.groundMode==='free'?'free':'unavailable';}
  if(response)this.response=`Responding to ${response.name.toLowerCase()} with a brief, blended gesture.`;
 }
}
export function demoFrame(t){const sec=t/1000;const p=Array.from({length:33},()=>({x:.5,y:.5,z:0,visibility:1}));const set=(i,x,y,z=0)=>p[i]={x,y,z,visibility:1};const turn=.55*Math.sin(sec*.85),headX=.5;const feature=(i,x,y,z)=>set(i,headX+x*Math.cos(turn)+z*Math.sin(turn),y,-z*Math.cos(turn)+x*Math.sin(turn));feature(0,0,.16,.042);feature(7,.044,.16,0);feature(8,-.044,.16,0);feature(2,.022,.148,.025);feature(5,-.022,.148,.025);feature(9,.017,.176,.024);feature(10,-.017,.176,.024);set(11,.62,.31);set(12,.38,.31);set(13,.74,.44);set(14,.26,.46);const wave=Math.sin(sec*1.6);set(15,.78+.045*wave,.32-.14*Math.max(0,wave),-.08);set(16,.25,.63,-.025);set(23,.56,.61);set(24,.44,.61);set(25,.57,.79);set(26,.43,.79);set(27,.57,.96);set(28,.43,.96);set(31,.58,.98,-.08);set(32,.42,.98,-.08);const hands={};for(const [s,i,sign] of [['Left',15,1],['Right',16,-1]]){const w=p[i];const hand=[{...w}];for(let f=0;f<5;f++)for(let j=1;j<=4;j++)hand.push({x:w.x+sign*(.014+(f-2)*.012+(f===0?.012:0)),y:w.y-j*.021+Math.sin(sec*2+f)*j*.004,z:-j*.004});hands[s]={landmarks:hand,world:[]};}return {t,pose:p,world:p,face:[],hands,scores:{mouthSmileLeft:Math.max(0,wave)*.7,mouthSmileRight:Math.max(0,wave)*.7,jawOpen:Math.max(0,-wave)*.28,eyeBlinkLeft:Math.max(0,Math.sin(sec*1.3+1.4))**35,eyeBlinkRight:Math.max(0,Math.sin(sec*1.3+1.4))**35}};}
