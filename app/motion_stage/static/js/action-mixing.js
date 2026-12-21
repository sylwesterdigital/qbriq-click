// Pure motion helpers: quaternion sign invariant pose matching and eased blending.
export function blendWeight(elapsed,duration){const x=duration>0?Math.max(0,Math.min(1,elapsed/duration)):1;return x*x*(3-2*x);}
export function nearestPoseTime(data,reference,weights={},tail=0){
 const frames=data.frames, end=frames.at(-1).t, limit=Math.max(0,end-Math.max(0,tail));
 const channels=data.bones.map((b,i)=>({q:reference[b.name],i:i*4,w:weights[b.name]??1})).filter(c=>c.q&&c.w>0);
 if(!channels.length)return 0;
 let best=Infinity,time=0;
 for(const f of frames){if(f.t>limit)break;let cost=0;for(const {q,i,w} of channels){const a=f.q;const norm=Math.hypot(a[i],a[i+1],a[i+2],a[i+3])||1;const dot=Math.min(1,Math.abs(q[0]*a[i]+q[1]*a[i+1]+q[2]*a[i+2]+q[3]*a[i+3])/norm);cost+=w*(1-dot*dot);}if(cost<best-1e-10){best=cost;time=f.t;}}
 return time;
}
export function entryTime(mode,data,{reference={},weights={},phase=0,manual=0,blend=.6}={}){const end=data.frames.at(-1).t;switch(mode){case 'nearest':return nearestPoseTime(data,reference,weights,Math.min(blend,end*.25));case 'phase':return Math.max(0,Math.min(1,phase))*end;case 'manual':return Math.max(0,Math.min(end,Number(manual)||0));default:return 0;}}
export function mixFace(a,b,w){const out={};for(const k of new Set([...Object.keys(a||{}),...Object.keys(b||{})]))out[k]=(a?.[k]||0)*(1-w)+(b?.[k]||0)*w;return out;}
