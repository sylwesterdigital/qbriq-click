import * as T from 'three';
import {Strand,SoftSpring,secondaryBoneSide} from './secondary-physics.js';
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),Q=()=>new T.Quaternion();
const Y=V(0,1,0),styles={short:{length:.16,segments:5},medium:{length:.32,segments:7},long:{length:.55,segments:9}};
export class SecondaryMotion {
 constructor(scene){this.scene=scene;this.group=new T.Group();this.group.name='Experimental secondary motion';scene.add(this.group);this.rig=null;this.hair=[];this.channels=[];this.applied=[];this.style='off';this.lastColor='';this.lastFit='';this.lastOffset='';this.debug=new T.Group();this.group.add(this.debug);this.debug.visible=false;}
 clearOffsets(){for(const c of this.applied){if(c.bone)c.bone.position.sub(c.offset);else c.mesh.morphTargetInfluences[c.index]-=c.offset;}this.applied=[];}
 clearHair(){for(const h of this.hair){this.group.remove(h.group);h.group.traverse(o=>{if(o.geometry)o.geometry.dispose();});h.material.dispose();}this.hair=[];}
 clearDebug(){for(const line of [...this.debug.children]){line.geometry.dispose();line.material.dispose();this.debug.remove(line);}}
 bind(rig){this.clearOffsets();this.clearHair();this.clearDebug();this.rig=rig;this.style='off';this.lastFit='';this.lastOffset='';this.channels=[];this.lastCenter=null;this.velocity=null;if(!rig)return;
  const mapped=new Set(Object.values(rig.bones));rig.root.traverse(o=>{const side=o.isBone&&!mapped.has(o)?secondaryBoneSide(o.name):null;if(side&&o.parent)this.channels.push({side,bone:o,spring:new SoftSpring()});});
  // Prefer explicit weighted bones over morph targets; never move arbitrary chest/spine bones.
  for(const mesh of rig.morphs)for(const side of ['Left','Right']){const index=mesh.morphTargetDictionary['secondaryChest'+side];if(Number.isInteger(index)&&!this.channels.some(c=>c.side===side&&c.bone))this.channels.push({side,mesh,index,spring:new SoftSpring()});}
  this.head=rig.bones.Head;this.chest=rig.bones.Spine2||rig.bones.Spine1||rig.bones.Spine;
  this.head.updateWorldMatrix(true,false);this.headOrigin=this.head.getWorldPosition(V());
  this.restHeadQ=this.head.getWorldQuaternion(Q());this.restHeadScale=this.head.getWorldScale(V());
  console.info('[secondary] Rig bound',{hair:!!this.head,chestChannels:this.channels.map(c=>c.bone?.name||'secondaryChest'+c.side)});
 }
 status(cfg){return `Hair: ${cfg.hairStyle==='off'?'off':cfg.hairStyle+' · 11 strands'} · Torso: ${this.channels.length?cfg.softChest?this.channels.length+' spring channels active':'available / off':'no compatible weighted bones or morphs'}`;}
 buildHair(cfg){this.clearHair();this.style=cfg.hairStyle;this.lastFit=String(cfg.hairFit);this.lastOffset=String(cfg.hairOffset);if(!styles[this.style])return;const {length,segments}=styles[this.style];const fit=Number(cfg.hairFit)||1;
  // Convert normalised avatar-world offsets at bind to skull-local coordinates, including imported scale.
  const local=p=>V(...p).multiplyScalar(fit).add(V(0,cfg.hairOffset??-.07,0)).applyQuaternion(this.restHeadQ.clone().invert()).divide(this.restHeadScale);
  for(let i=0;i<11;i++){
   const angle=Math.PI*(.12+.76*i/10),x=Math.cos(angle),z=-Math.sin(angle),root=[x*.086,.174+Math.sin(angle)*.025,z*.085];
   const direction=V(x*.21,-.93,z*.30).normalize(),rest=[local(root)];for(let j=1;j<=segments;j++){const p=V(...root).addScaledVector(direction,length*j/segments);rest.push(local(p.toArray()));}
   const group=new T.Group();this.group.add(group);const material=new T.MeshStandardMaterial({color:cfg.hairColor,roughness:.52,metalness:.06});const color=new T.Color(cfg.hairColor);color.multiplyScalar(.77+.30*(i%3)/2);material.color.copy(color);
   const parts=[];for(let j=0;j<segments;j++){const radius=(.022*(1-j/segments*.80))*fit;const mesh=new T.Mesh(new T.CylinderGeometry(radius*.76,radius,1,8,1),material);mesh.castShadow=true;group.add(mesh);const joint=new T.Mesh(new T.SphereGeometry(radius,8,6),material);joint.castShadow=true;group.add(joint);parts.push({mesh,joint});}
   this.hair.push({group,material,rest,parts,solver:new Strand(segments,length*fit/segments)});
  }
  this.lastColor=cfg.hairColor;
 }
 update(dt,cfg){if(!this.rig)return;const enabled=cfg.hairStyle!=='off';if(this.style!==cfg.hairStyle||this.lastFit!==String(cfg.hairFit)||this.lastOffset!==String(cfg.hairOffset))this.buildHair(cfg);this.head.updateWorldMatrix(true,false);
  if(enabled){const center=this.head.localToWorld(V(0,.115,0).multiplyScalar(cfg.hairFit).applyQuaternion(this.restHeadQ.clone().invert()).divide(this.restHeadScale)).toArray();for(let i=0;i<this.hair.length;i++){const h=this.hair[i];if(this.lastColor!==cfg.hairColor)h.material.color.set(cfg.hairColor).multiplyScalar(.77+.30*(i%3)/2);const rest=h.rest.map(p=>this.head.localToWorld(p.clone()).toArray());const p=h.solver.step(rest,dt,{stiffness:cfg.hairStiffness,damping:cfg.hairDamping,colliders:[{center,radius:.10*cfg.hairFit}]});for(let j=0;j<h.parts.length;j++){const a=V(...p[j]),b=V(...p[j+1]),d=b.clone().sub(a);const {mesh,joint}=h.parts[j];mesh.position.copy(a).add(b).multiplyScalar(.5);mesh.scale.y=d.length();if(d.lengthSq()>1e-10)mesh.quaternion.setFromUnitVectors(Y,d.normalize());joint.position.copy(a);}}this.lastColor=cfg.hairColor;}
  if(!cfg.softChest||!this.chest||!this.channels.length){this.lastCenter=null;this.velocity=null;for(const c of this.channels)c.spring.reset();this.debug.visible=false;return;}
  this.chest.updateWorldMatrix(true,false);const center=this.chest.getWorldPosition(V()),q=this.chest.getWorldQuaternion(Q());let acc=V();if(this.lastCenter&&dt>0&&dt<.09&&center.distanceTo(this.lastCenter)<.25){const vel=center.clone().sub(this.lastCenter).divideScalar(dt);if(this.velocity)acc.copy(vel).sub(this.velocity).divideScalar(dt);this.velocity=vel;}else{this.velocity=null;for(const c of this.channels)c.spring.reset();}this.lastCenter=center.clone();acc.applyQuaternion(q.clone().invert());
  this.debug.visible=!!cfg.softDebug;
  if(this.debug.visible&&this.debug.children.length!==this.channels.length){this.clearDebug();for(const c of this.channels){const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(new Float32Array(9),3));const line=new T.Line(geometry,new T.LineBasicMaterial({color:'#90e6cf',depthTest:false,transparent:true,opacity:.8}));line.frustumCulled=false;this.debug.add(line);}}
  for(let i=0;i<this.channels.length;i++){const c=this.channels[i];const x=c.spring.step(acc.y+(c.side==='Left'?1:-1)*acc.x*.18,dt,{frequency:cfg.softFrequency,damping:cfg.softDamping,gain:cfg.softGain,limit:.012});let a=center.clone().add(V(c.side==='Left'?.08:-.08,.025,.105).applyQuaternion(q)),b=a.clone().addScaledVector(V(0,1,0).applyQuaternion(q),x);if(c.bone){c.bone.parent.updateWorldMatrix(true,false);a=c.bone.getWorldPosition(V());b=a.clone().addScaledVector(V(0,1,0).applyQuaternion(q),x);const off=c.bone.parent.worldToLocal(b.clone()).sub(c.bone.parent.worldToLocal(a.clone()));c.bone.position.add(off);this.applied.push({...c,offset:off});}else{const old=c.mesh.morphTargetInfluences[c.index],offset=T.MathUtils.clamp(old+x/.012,-1,1)-old;c.mesh.morphTargetInfluences[c.index]+=offset;this.applied.push({...c,offset});}if(this.debug.visible){const line=this.debug.children[i],p=line.geometry.attributes.position;const end=a.clone().add(V(0,0,.075).applyQuaternion(q));p.setXYZ(0,...a.toArray());p.setXYZ(1,...b.toArray());p.setXYZ(2,...end.add(b.clone().sub(a)).toArray());p.needsUpdate=true;}}
 }
}
