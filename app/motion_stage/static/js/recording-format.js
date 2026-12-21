// Native motion sessions store local joint rotations (XYZW), rest transforms,
// effective facial coefficients, and optional caption events on a seconds timeline.
export const FORMAT='personas.motion', VERSION=1, MAX_SECONDS=300, FPS=15;
export function frameAt(data,t){
 const a=data.frames;let lo=0,hi=a.length-1;while(lo<hi){const m=Math.ceil((lo+hi)/2);if(a[m].t<=t)lo=m;else hi=m-1;}const x=a[lo],y=a[Math.min(lo+1,a.length-1)];return {x,y,u:y.t>x.t?Math.max(0,Math.min(1,(t-x.t)/(y.t-x.t))):0};
}
export function toGLTF(data,name='Motion'){
 // glTF 2.0 animation-only node hierarchy; no mesh or skin needed for TRS tracks.
 const nodes=data.bones.map(b=>({name:'mixamorig'+b.name,translation:b.position,rotation:unit(b.rest),scale:b.scale}));const roots=[];
 data.bones.forEach((b,i)=>{if(b.parent<0)roots.push(i);else (nodes[b.parent].children??=[]).push(i);});
 const views=[],accessors=[],chunks=[];let offset=0;
 function floats(values,type,count,range){const buf=new ArrayBuffer(values.length*4),v=new DataView(buf);values.forEach((n,i)=>v.setFloat32(i*4,n,true));const bytes=new Uint8Array(buf);const view=views.length;views.push({buffer:0,byteOffset:offset,byteLength:bytes.length});chunks.push(bytes);offset+=bytes.length;const acc=accessors.length;accessors.push({bufferView:view,componentType:5126,count,type,...range});return acc;}
 const times=data.frames.map(f=>Math.fround(f.t));const input=floats(times,'SCALAR',times.length,{min:[times[0]],max:[times.at(-1)]});const samplers=[],channels=[];
 nodes.forEach((_,i)=>{let last=null;const values=[];for(const f of data.frames){let q=unit(f.q.slice(4*i,4*i+4));if(last&&q.reduce((s,v,j)=>s+v*last[j],0)<0)q=q.map(v=>-v);values.push(...q);last=q;}const output=floats(values,'VEC4',times.length,{});const sampler=samplers.length;samplers.push({input,output,interpolation:'LINEAR'});channels.push({sampler,target:{node:i,path:'rotation'}});});
 if(data.frames.some(f=>f.p))nodes.forEach((_,i)=>{const values=data.frames.flatMap(f=>f.p?f.p.slice(3*i,3*i+3):data.bones[i].position);const output=floats(values,'VEC3',times.length,{}),sampler=samplers.length;samplers.push({input,output,interpolation:'LINEAR'});channels.push({sampler,target:{node:i,path:'translation'}});});
 // Optional world-space root motion. Existing version-1 sessions remain compatible.
 if(data.frames.some(f=>f.root)){
  const children=roots.map(i=>{const b=data.bones[i].basis;if(!b)return i;const n=nodes.length;nodes.push({name:'SkeletonBasis_'+i,translation:b.p,rotation:unit(b.q),scale:b.s,children:[i]});return n;});const node=nodes.length;nodes.push({name:'PersonasMotionRoot',children});roots.splice(0,roots.length,node);
  const p=[],q=[];let last=null;for(const f of data.frames){p.push(...(f.root?.p||[0,0,0]));let r=unit(f.root?.q||[0,0,0,1]);if(last&&r.reduce((s,v,j)=>s+v*last[j],0)<0)r=r.map(v=>-v);q.push(...r);last=r;}
  for(const [path,values,type] of [['translation',p,'VEC3'],['rotation',q,'VEC4']]){const output=floats(values,type,times.length,{}),sampler=samplers.length;samplers.push({input,output,interpolation:'LINEAR'});channels.push({sampler,target:{node,path}});}
 }
 // GLB container: binary aligned to 4 bytes and JSON padded with spaces.
 const doc={asset:{version:'2.0',generator:'WebXR Personas'},scene:0,scenes:[{nodes:roots}],nodes,bufferViews:views,accessors,buffers:[{byteLength:offset}],animations:[{name,samplers,channels}]};
 const json=new TextEncoder().encode(JSON.stringify(doc)),padded=(json.length+3)&~3,total=12+8+padded+8+offset;const out=new Uint8Array(total),dv=new DataView(out.buffer);dv.setUint32(0,0x46546c67,true);dv.setUint32(4,2,true);dv.setUint32(8,total,true);dv.setUint32(12,padded,true);dv.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+padded);out.set(json,20);let pos=20+padded;dv.setUint32(pos,offset,true);dv.setUint32(pos+4,0x004e4942,true);pos+=8;for(const b of chunks){out.set(b,pos);pos+=b.length;}return out;
}
function unit(q){const l=Math.hypot(...q)||1;return q.map(v=>v/l);}
