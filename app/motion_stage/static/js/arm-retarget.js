// Screen-aware two-bone arm solver. Coordinates are camera-relative, +Y up.
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const mul=(a,k)=>a.map(v=>v*k);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const len=a=>Math.hypot(...a);
const unit=a=>len(a)>1e-7?mul(a,1/len(a)):null;
const clamp=(v,l,h)=>Math.max(l,Math.min(h,v));
const valid=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const visible=(p,c)=>valid(p)&&(p.visibility??1)>=c&&(p.presence??1)>=c;
const xy=(p,aspect,mirror)=>[p.x*aspect*(mirror?-1:1),-p.y,0];
// Use screen XY to preserve the observed direction, world depth only when valid.
function segment(a,b,wa,wb,aspect,mirror){
 const screen=sub(xy(b,aspect,mirror),xy(a,aspect,mirror));
 const d2=len(screen);let depth=0;
 if(valid(wa)&&valid(wb)&&Number.isFinite(wa.z)&&Number.isFinite(wb.z)){
  const horizontal=Math.hypot(wb.x-wa.x,wb.y-wa.y);
  if(horizontal>1e-5)depth=clamp(-(wb.z-wa.z)/horizontal,-2.5,2.5)*d2;
 }else if(Number.isFinite(a.z)&&Number.isFinite(b.z))depth=clamp(-(b.z-a.z)*aspect,-2*d2,2*d2);
 return [screen[0],screen[1],depth];
}
export function solveArm(frame,side,mirror,confidence,lengths=[1,1]){
 const source=mirror?(side==='Left'?'Right':'Left'):side;
 const [s,e,w]=source==='Left'?[11,13,15]:[12,14,16];
 const p=frame?.pose||[],world=frame?.world||[],hand=frame?.hands?.[source];
 const sh=p[s],el=p[e];let wrist=p[w],fallback=false;
 if(!visible(wrist,confidence)&&valid(hand?.landmarks?.[0])&&(hand.confidence??1)>=confidence){wrist=hand.landmarks[0];fallback=true;}
 if(!visible(sh,confidence)||!visible(el,confidence)||!visible(wrist,confidence))return null;
 const aspect=clamp(frame.aspect||1,.4,3);
 const upper=segment(sh,el,world[s],world[e],aspect,mirror);
 const lower=segment(el,wrist,world[e],fallback?null:world[w],aspect,mirror);
 const reach=add(upper,lower),axis=unit(reach),u=unit(upper),v=unit(lower);
 if(!u||!v)return null;
 const [l1,l2]=lengths;if(!axis||!(l1>0&&l2>0))return {upper:u,lower:v,source,fallback,raised:wrist.y<sh.y};
 // Match the direction and relative extension of the observed wrist. The observed elbow defines the bend plane.
 const ratio=clamp(len(reach)/(len(upper)+len(lower)),0,1);
 const d=clamp(ratio*(l1+l2),Math.abs(l1-l2)+1e-5,l1+l2-1e-5);
 const along=(l1*l1-l2*l2+d*d)/(2*d);
 const height=Math.sqrt(Math.max(0,l1*l1-along*along));
 let pole=unit(sub(upper,mul(axis,dot(upper,axis))));
 if(!pole){const ref=Math.abs(axis[2])<.9?[0,0,1]:[1,0,0];pole=unit(sub(ref,mul(axis,dot(ref,axis))));}
 const elbow=add(mul(axis,along),mul(pole,height));
 return {upper:unit(elbow)||u,lower:unit(sub(mul(axis,d),elbow))||v,source,fallback,raised:wrist.y<sh.y,aboveHead:visible(p[0],confidence)&&wrist.y<p[0].y};
}
