// Independent hand results, spatial association helpers and pose-guided crop coordinates.
export const handsEnabled=mode=>mode==='full'||mode==='hands';
export const HAND_LIMIT=4;
const finite=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const visible=p=>finite(p)&&(p.visibility??1)>=.4&&(p.presence??1)>=.4;
const distance=(a,b,aspect=1)=>Math.hypot((a.x-b.x)*aspect,a.y-b.y);
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
export function handResults(result={}){
 return (result.landmarks||[]).map((landmarks,i)=>{
  const category=(result.handedness?.[i]?.[0]||result.handednesses?.[i]?.[0]);
  return {landmarks,world:result.worldLandmarks?.[i]||[],label:category?.categoryName,confidence:category?.score??.8};
 }).filter(h=>h.landmarks?.length&&finite(h.landmarks[0]));
}
// Wrist position remains useful even if a closed/occluded hand lowers its pose confidence.
// Strong wrist matches win. Low-confidence wrists require much closer agreement and
// optionally corroboration from Pose's thumb/index/pinky landmarks.
export function wristTargets(people,aspect=1){
 return people.flatMap(person=>[['Left',15,17,19,21,13],['Right',16,18,20,22,14]].map(([side,w,pinky,index,thumb,elbow])=>{
  const p=person.pose||[],wrist=p[w],fingers=[p[pinky],p[index],p[thumb]].filter(visible);
  const backup=fingers.length>=2?{x:fingers.reduce((s,q)=>s+q.x,0)/fingers.length,y:fingers.reduce((s,q)=>s+q.y,0)/fingers.length}:null;
  const reliable=visible(wrist);
  const point=reliable?wrist:backup||(finite(wrist)?wrist:null);
  return {person,side,point,wrist,elbow:p[elbow],reliable,backup};
 }));
}
export function assignHands(people,hands,aspect=1){
 const targets=wristTargets(people,aspect),pairs=[];
 // Restore the single-subject behavior used before multi-person tracking. Two
 // visible hands are paired jointly, rather than independently with a tight gate.
 // Keep a broad safety bound so an unrelated hand across the scene is not attached.
 if(people.length===1&&hands.length===2&&targets.every(x=>finite(x.wrist)&&!x.person.hands[x.side])){
  const [l,r]=targets,[a,b]=hands;
  const d=(h,t)=>distance(h.landmarks[0],t.wrist,aspect);
  const direct=d(a,l)+d(b,r),cross=d(a,r)+d(b,l),left=direct<=cross?a:b,right=direct<=cross?b:a;
  if(d(left,l)<=.35&&d(right,r)<=.35){l.person.hands.Left=left;r.person.hands.Right=right;return new Set([left,right]);}
 }
 for(const hand of hands)for(const target of targets){
  if(!finite(target.point)||!finite(hand.landmarks?.[0])||target.person.hands[target.side])continue;
  const d=distance(target.point,hand.landmarks[0],aspect);
  const limit=people.length===1 ? .28 : target.reliable ? .18 : target.backup ? .10 : .055;
  if(d<=limit)pairs.push({hand,target,score:d+(target.reliable ? 0 : target.backup ? .025 : .045)});
 }
 pairs.sort((a,b)=>a.score-b.score);
 const used=new Set();
 for(const {hand,target} of pairs){
  if(used.has(hand)||target.person.hands[target.side])continue;
  target.person.hands[target.side]=hand;used.add(hand);
 }
 return used;
}
// A square region around the pose wrist, extended toward the hand from the elbow.
// Source-pixel coordinates; do not stretch a rectangular crop into a distorted hand.
export function wristCrop(target,width,height){
 const w=target.reliable?target.wrist:target.backup;if(!finite(w)||!Number.isFinite(width)||!Number.isFinite(height)||width<2||height<2||w.x<0||w.x>1||w.y<0||w.y>1)return null;
 const e=target.elbow;
 const dx=visible(e)?(w.x-e.x)*width:0,dy=visible(e)?(w.y-e.y)*height:0;
 const fore=Math.hypot(dx,dy);
 const size=Math.min(width,height,Math.round(clamp(fore*1.45,Math.min(120,height,width),Math.min(width,height)*.52)));
 if(size<32)return null;
 const shift=fore>1?Math.min(.25, size*.18/fore):0;
 const x=Math.round(clamp(w.x*width+dx*shift-size/2,0,width-size));
 const y=Math.round(clamp(w.y*height+dy*shift-size/2,0,height-size));
 return {x,y,size,width,height};
}
export function uncropHand(hand,crop){
 return {...hand,landmarks:hand.landmarks.map(p=>({...p,x:(crop.x+p.x*crop.size)/crop.width,y:(crop.y+p.y*crop.size)/crop.height,z:Number.isFinite(p.z)?p.z*crop.size/crop.width:0})),detail:true};
}
export function isDuplicateHand(hand,others,aspect=1){
 return others.some(other=>distance(hand.landmarks[0],other.landmarks[0],aspect)<.035);
}
export function handFrameStatus(frame,enabled,mapped=0){
 if(!enabled)return 'Hands off · enable Body + hands or Full';
 if(!frame)return 'Hands · waiting for tracking';
 const {state,count=0,detail=''}=frame;
 if(state==='unavailable')return 'Hand model unavailable · see Diagnostics';
 if(state==='error')return 'Hand inference failed · see Diagnostics';
 return `Hands: ${count} detected · ${mapped} mapped${detail==='loading'?' · detail loading':''}`;
}
