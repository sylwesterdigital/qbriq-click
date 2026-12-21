// Geometry heuristics, independent of renderer and tracking backend.
const sub=(a,b)=>[a.x-b.x,a.y-b.y,(a.z||0)-(b.z||0)];
const mag=a=>Math.hypot(...a), dist=(a,b)=>mag(sub(a,b));
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cos=(a,b)=>dot(a,b)/Math.max(1e-8,mag(a)*mag(b));
const valid=l=>l?.length===21&&l.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z??0));
function points(h){return valid(h?.landmarks)?h.landmarks:null;}
export const avatarSide=(side,mirror)=>mirror?(side==='Left'?'Right':'Left'):side;
export function classifyHand(hand){
 const l=points(hand);if(!l)return 'Not tracked';
 const p=valid(hand.world)?hand.world:l, scale=Math.max(dist(p[0],p[9]),.00001);
 const straight=[5,9,13,17].map(i=>cos(sub(p[i+1],p[i]),sub(p[i+2],p[i+1]))>.45&&cos(sub(p[i+2],p[i+1]),sub(p[i+3],p[i+2]))>.45&&dist(p[i+3],p[0])>dist(p[i+1],p[0])*1.16);
 const [i,m,r,k]=straight, n=straight.filter(Boolean).length;
 const pinch=dist(p[4],p[8])/scale<.27;
 if(pinch&&m&&r&&k)return 'OK';
 if(pinch&&n<=1)return 'Finger heart / pinch';
 if(i&&m&&!r&&!k)return 'Victory';
 if(n===4)return 'Open palm';
 if(n===0){const th=sub(l[4],l[2]),s=Math.max(dist(l[0],l[9]),.00001);if(dist(p[4],p[5])/scale>.55&&cos(sub(p[3],p[2]),sub(p[4],p[3]))>.5){if(Math.abs(th[1])>Math.abs(th[0])*1.2&&Math.abs(th[1])>s*.35)return th[1]<0?'Thumb up':'Thumb down';if(th[2]<-s*.4)return 'Thumb forward';}return 'Fist';}
 if(i&&!m&&!r&&!k){const v=sub(p[8],p[5]);return v[2]<-Math.hypot(v[0],v[1])*.8?'Point forward':'Point';}
 return 'Other';
}
export function twoHandHeart(a,b){const l=points(a),r=points(b);if(!l||!r)return false;const s=(dist(l[0],l[9])+dist(r[0],r[9]))/2;if(s<.0001)return false;return dist(l[4],r[4])<s*.32&&dist(l[8],r[8])<s*.32&&dist(l[4],l[8])>s*.30&&dist(l[5],r[5])>s*.65&&(l[4].y+r[4].y)>(l[8].y+r[8].y)+s*.12;}
export class GestureState{
 constructor(){this.reset();}
 reset(){this.sides={Left:{},Right:{}};this.heart=false;this.last=-Infinity;}
 update(frame,mirror){if(!frame||!Number.isFinite(frame.t)||frame.t===this.last)return;this.last=frame.t;for(const input of ['Left','Right']){const side=avatarSide(input,mirror),s=this.sides[side],h=frame.hands?.[input],l=points(h);let raw=classifyHand(h);if(l&&raw==='Fist'&&s.wrist&&frame.t>s.t&&frame.t-s.t<250){const dt=(frame.t-s.t)/1000;const speed=dist(l[0],s.wrist)/dt;if(speed>1.15)s.punchUntil=frame.t+280;}if(raw==='Fist'&&frame.t<(s.punchUntil||0))raw='Punch';s.wrist=l?{...l[0]}:null;s.t=frame.t;if(raw!==s.candidate){s.candidate=raw;s.since=frame.t;}if(raw==='Not tracked'||frame.t-s.since>=120)s.label=raw;}this.heart=twoHandHeart(frame.hands?.Left,frame.hands?.Right);}
 label(side,t){return t-this.last>600?'Not tracked':this.sides[side].label||'Waiting';}
}
export function impactAction(speed,threshold){return speed>=threshold?'pop':speed>.12?'bounce':'none';}
