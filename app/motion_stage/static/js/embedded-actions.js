// Convert avatar-native animation tracks to the shared motion timeline on demand.
// Three.js interpolants preserve native STEP/LINEAR/CUBICSPLINE evaluation at sample times.
export function sampleEmbedded(rig,clip,binding,{rate=15,maxSeconds=300}={}){
 const duration=Number(clip.duration);if(!Number.isFinite(duration)||duration<0||duration>maxSeconds)throw Error(`Embedded action must be between 0 and ${maxSeconds} seconds to enter the motion library`);
 const entries=Object.entries(rig.bones),indices=new Map(entries.map(([,b],i)=>[b,i]));
 const bones=entries.map(([name,b])=>({name,parent:indices.get(b.parent)??-1,rest:rig.rest[name].q.toArray(),position:rig.rest[name].p.toArray(),scale:b.scale.toArray()}));
 const tracks=[];let hasPosition=false;const faceNames=new Set();let ignored=0;
 for(const track of clip.tracks){try{
  const p=binding.parseTrackName(track.name);let node=binding.findNode(rig.root,p.nodeName);
  if(p.objectName==='bones'){const skeleton=node?.skeleton;node=skeleton?.getBoneByName(p.objectIndex)||entries.find(([,b])=>b.name===p.objectIndex)?.[1];}
  else if(p.objectName){ignored++;continue;}
  const i=indices.get(node);const interpolant=track.createInterpolant();
  if(i!==undefined&&['quaternion','position'].includes(p.propertyName)&&p.propertyIndex===undefined){const size=p.propertyName==='quaternion'?4:3;if(interpolant.valueSize!==size){ignored++;continue;}tracks.push({i,kind:p.propertyName,interpolant});hasPosition||=p.propertyName==='position';}
  else if(p.propertyName==='morphTargetInfluences'&&node?.morphTargetDictionary){const names=Object.entries(node.morphTargetDictionary).filter(([n])=>/^[A-Za-z0-9_]{1,80}$/.test(n));const selected=p.propertyIndex===undefined?names:names.filter(([n,j])=>n===p.propertyIndex||String(j)===String(p.propertyIndex));const keys=[];for(const [n,j] of selected){if(!faceNames.has(n)&&faceNames.size>=80)continue;faceNames.add(n);keys.push([n,p.propertyIndex===undefined?j:0]);}if(keys.length)tracks.push({kind:'face',keys,interpolant});else ignored++;}
  else ignored++;
 }catch(e){ignored++;console.warn('[actions] Unsupported animation track',track.name,e.message);}}
 if(!tracks.length)throw Error('No compatible joint or facial animation tracks in this clip.');
 const round=x=>Math.round(x*100000)/100000,frames=[],count=Math.ceil(duration*rate);
 for(let k=0;k<=count;k++){const t=k===count?duration:k/rate,q=bones.flatMap(b=>b.rest),p=hasPosition?bones.flatMap(b=>b.position):null,face={};
  for(const track of tracks){const v=track.interpolant.evaluate(t);if(track.kind==='quaternion'){const norm=Math.hypot(...v);if(norm>1e-9&&Number.isFinite(norm))for(let j=0;j<4;j++)q[track.i*4+j]=v[j]/norm;}else if(track.kind==='position'){for(let j=0;j<3;j++)if(Number.isFinite(v[j]))p[track.i*3+j]=v[j];}else for(const [n,j] of track.keys)if(Number.isFinite(v[j]))face[n]=Math.max(0,Math.min(1,v[j]));}
  const frame={t,q:q.map(round),face:Object.fromEntries(Object.entries(face).map(([n,v])=>[n,round(v)]))};if(p)frame.p=p.map(round);frames.push(frame);
 }
 console.info('[actions] Embedded clip sampled',{name:clip.name,frames:frames.length,tracks:tracks.length,ignored,translation:hasPosition});
 return {format:'personas.motion',version:1,rate,avatar:rig.label||'Imported avatar',bones,frames,captions:[]};
}
