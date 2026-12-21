import * as T from 'three';
import {Strand} from './secondary-physics.js';
import {FollowSpring,ParticleTrail} from './accessory-physics.js';
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),Q=()=>new T.Quaternion(),Y=V(0,1,0);
function dispose(group){
 const geometries=new Set(),materials=new Set();
 group.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)materials.add(o.material);if(o.isInstancedMesh)o.dispose();});
 for(const g of geometries)g.dispose();for(const m of materials)m.dispose();group.clear();
}
const metal=color=>new T.MeshStandardMaterial({color,roughness:.32,metalness:.55});
function mesh(parent,geometry,material,x=0,y=0,z=0){const m=new T.Mesh(geometry,material);m.position.set(x,y,z);m.castShadow=true;parent.add(m);return m;}
export class AvatarAccessories {
 constructor(scene){
  this.group=new T.Group();this.group.name='Wearable accessories';scene.add(this.group);
  this.waist=new T.Group();this.hoops=new T.Group();this.wand=new T.Group();this.spikes=new T.Group();
  this.group.add(this.waist,this.hoops,this.wand,this.spikes);this.dummy=new T.Object3D();this.trail=new ParticleTrail();this.bufferSize=new T.Vector2();
  this.rig=null;this.spikeKey='';this.hoopKey='';this.hoopStates=[];this.strands=[];this.group.visible=false;
 }
 bind(rig){this.rig=rig;this.resetMotion();this.group.visible=!!rig;}
 resetMotion(){this.trail.clear();if(this.points)this.points.visible=false;for(const s of this.strands){s.p=[];s.prev=[];}for(const s of this.hoopStates){s.follow.reset();s.initial=false;}}
 buildBelt(){
  this.beltMaterial=metal('#d2ac4d');this.belt=mesh(this.waist,new T.CylinderGeometry(1,1,1,48,1,true),this.beltMaterial);this.beltMaterial.side=T.DoubleSide;
  const trim=metal('#f3db92');this.edges=[-1,1].map(()=>mesh(this.waist,new T.TorusGeometry(1,.013,8,48).rotateX(Math.PI/2),trim));
  this.buckle=mesh(this.waist,new T.BoxGeometry(1,1,1),trim);
 }
 buildSpikes(count,length){
  dispose(this.spikes);this.strands=[];this.spikeMesh=null;
  if(!count)return;
  const segments=4;this.strands=Array.from({length:count},()=>new Strand(segments,length/segments));
  this.spikeMesh=new T.InstancedMesh(new T.CylinderGeometry(.72,1,1,8),metal('#d89dff'),count*segments);
  this.spikeMesh.frustumCulled=false;this.spikeMesh.castShadow=true;this.spikes.add(this.spikeMesh);
 }
 buildHoops(count,radius,thickness){
  dispose(this.hoops);this.hoopStates=[];
  const mat=metal('#45ffd8'),accent=new T.MeshStandardMaterial({color:'#fff2b1',metalness:.4,roughness:.33});
  if(!count){mat.dispose();accent.dispose();return;}
  for(let i=0;i<count;i++){
   const g=new T.Group(),r=radius+i*.055;this.hoops.add(g);mesh(g,new T.TorusGeometry(r,thickness,10,64).rotateX(Math.PI/2),mat);
   for(let j=0;j<4;j++){const a=j*Math.PI/2;mesh(g,new T.SphereGeometry(thickness*1.65,8,6),accent,Math.cos(a)*r,0,Math.sin(a)*r);}
   this.hoopStates.push({g,follow:new FollowSpring(),initial:false,phase:i*Math.PI/3});
  }
  this.hoopMaterial=mat;
 }
 buildWand(){
  this.wandMaterial=metal('#bba8f3');this.tipMaterial=new T.MeshStandardMaterial({color:'#ffce72',emissive:'#ffce72',emissiveIntensity:1.3,roughness:.35});
  mesh(this.wand,new T.CylinderGeometry(.009,.013,.75,12),this.wandMaterial,0,.325,0);
  mesh(this.wand,new T.CylinderGeometry(.021,.021,.21,12),metal('#303849'),0,.04,0);
  mesh(this.wand,new T.CylinderGeometry(.023,.023,.035,12),this.wandMaterial,0,.15,0);
  mesh(this.wand,new T.SphereGeometry(.032,12,8),this.tipMaterial,0,.73,0);
  const g=new T.BufferGeometry(),trail=this.trail;
  for(const [name,data,n] of [['position',trail.positions,3],['particleSize',trail.sizes,1],['particleAlpha',trail.alpha,1]])g.setAttribute(name,new T.BufferAttribute(data,n).setUsage(T.DynamicDrawUsage));
  g.setDrawRange(0,0);
  const mat=new T.ShaderMaterial({transparent:true,depthTest:true,depthWrite:false,toneMapped:false,
   uniforms:{uColor:{value:new T.Color('#ffce72')},uHeight:{value:720},uSmoke:{value:0}},
   vertexShader:`attribute float particleSize,particleAlpha;uniform float uHeight;varying float vAlpha;void main(){vec4 m=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*m;gl_PointSize=clamp(particleSize*projectionMatrix[1][1]*uHeight/(2.*max(.05,-m.z)),1.,160.);vAlpha=particleAlpha;}`,
   fragmentShader:`uniform vec3 uColor;uniform float uSmoke;varying float vAlpha;void main(){float r=length(gl_PointCoord-.5)*2.;if(r>1.)discard;float halo=pow(max(0.,1.-r),1.7);float core=1.-smoothstep(.03,.35,r);float alpha=mix(halo*.8+core*.4,halo,uSmoke)*vAlpha;if(alpha<.007)discard;gl_FragColor=vec4(mix(uColor,vec3(1.),core*.7*(1.-uSmoke)),alpha);
   #include <colorspace_fragment>
   }`});
  this.points=new T.Points(g,mat);this.points.name='World-space wand trail';this.points.frustumCulled=false;this.points.visible=false;this.points.renderOrder=3;
  this.points.onBeforeRender=r=>{r.getDrawingBufferSize(this.bufferSize);mat.uniforms.uHeight.value=this.bufferSize.y;};this.group.add(this.points);
 }
 update(dt,cfg){
  const rig=this.rig,on=!!(rig&&rig.root.visible);this.group.visible=on;if(!on){this.resetMotion();return;}
  const hp=rig.bones.Hips.getWorldPosition(V()),hq=rig.bones.Hips.getWorldQuaternion(Q()).multiply(rig.rest.Hips.worldQ.clone().invert());
  this.waist.visible=cfg.beltEnabled;this.spikes.visible=cfg.beltEnabled&&Math.round(cfg.spikeCount)>0;this.hoops.visible=cfg.hoopCount>0;
  if(cfg.beltEnabled){
   if(!this.belt)this.buildBelt();const r=cfg.beltRadius,d=cfg.beltDepth,w=cfg.beltThickness;
   this.waist.position.copy(hp).add(V(0,cfg.beltOffset,0).applyQuaternion(hq));this.waist.quaternion.copy(hq);
   this.beltMaterial.color.set(cfg.beltColor);this.belt.scale.set(r,w,r*d);this.edges.forEach((e,i)=>{e.scale.set(r,Math.min(r,.32),r*d);e.position.y=(i?1:-1)*w/2;});
   this.buckle.position.z=r*d+.006;this.buckle.scale.set(w*1.12,w*.83,.018);
   if(Math.round(cfg.spikeCount)>0){
    const count=Math.round(cfg.spikeCount),length=cfg.spikeLength,key=count+':'+length;
    if(this.spikeKey!==key){this.buildSpikes(count,length);this.spikeKey=key;}
    this.spikeMesh.material.color.set(cfg.spikeColor);this.waist.updateWorldMatrix(true,false);const center=this.waist.getWorldPosition(V()).toArray();
    for(let i=0;i<count;i++){
     const a=i*Math.PI*2/count,x=Math.cos(a),z=Math.sin(a),rest=Array.from({length:5},(_,j)=>this.waist.localToWorld(V(x*(r+length*j/4),cfg.spikeOffset,z*(r*d)+z*length*j/4)).toArray());
     const points=this.strands[i].step(rest,dt,{stiffness:cfg.spikeStiffness,damping:cfg.spikeDamping,gravity:.55,colliders:[{center,radius:r*Math.min(1,d)*.92}]});
     for(let j=0;j<4;j++){const start=V(...points[j]),end=V(...points[j+1]),dir=end.clone().sub(start),len=dir.length(),radius=.014*(1-j*.21),o=this.dummy;o.position.copy(start).add(end).multiplyScalar(.5);o.quaternion.identity();if(len>1e-7)o.quaternion.setFromUnitVectors(Y,dir.normalize());o.scale.set(radius,len,radius);o.updateMatrix();this.spikeMesh.setMatrixAt(i*4+j,o.matrix);}
    }this.spikeMesh.instanceMatrix.needsUpdate=true;
   }else for(const s of this.strands){s.p=[];s.prev=[];}
  }else for(const s of this.strands){s.p=[];s.prev=[];}
  const count=Math.round(cfg.hoopCount),key=[count,cfg.hoopRadius,cfg.hoopThickness].join(':');
  if(this.hoopKey!==key){this.buildHoops(count,cfg.hoopRadius,cfg.hoopThickness);this.hoopKey=key;}
  if(count){this.hoopMaterial.color.set(cfg.hoopColor);for(let i=0;i<count;i++){
   const s=this.hoopStates[i],target=hp.clone().add(V(0,cfg.hoopOffset+i*.065,0).applyQuaternion(hq)),p=V(...s.follow.step(target.toArray(),dt,cfg.hoopInertia));
   const lag=p.clone().sub(target).applyQuaternion(hq.clone().invert());s.phase+=dt*(2+i*.4);
   const tilt=new T.Euler(T.MathUtils.clamp(lag.z*4,-.5,.5)+Math.sin(s.phase)*.06, s.phase*.4,T.MathUtils.clamp(-lag.x*4,-.5,.5)+Math.cos(s.phase)*.06,'YXZ');
   s.g.position.copy(p);const q=hq.clone().multiply(Q().setFromEuler(tilt));if(!s.initial){s.g.quaternion.copy(q);s.initial=true;}else s.g.quaternion.slerp(q,1-Math.exp(-dt*10));
  }}
  const side=cfg.wandHand,hand=rig.bones[side+'Hand'];this.wand.visible=cfg.wandMode!=='off'&&!!hand;
  if(!this.wand.visible){this.trail.clear();if(this.points)this.points.visible=false;return;}
  if(!this.points)this.buildWand();
  const p=hand.getWorldPosition(V()),middle=rig.bones[side+'HandMiddle1'],index=rig.bones[side+'HandIndex1'],pinky=rig.bones[side+'HandPinky1'];
  const handQ=hand.getWorldQuaternion(Q());const dir=index&&pinky?index.getWorldPosition(V()).sub(pinky.getWorldPosition(V())):rig.rest[side+'Hand'].axis.clone().applyQuaternion(handQ);
  if(dir.lengthSq()<1e-9)dir.set(0,1,0);dir.normalize();if(middle)p.lerp(middle.getWorldPosition(V()),.55);
  p.y+=cfg.wandOffset;this.wand.position.copy(p);this.wand.quaternion.setFromUnitVectors(Y,dir);this.wand.scale.set(1,cfg.wandLength/.75,1);this.wand.updateWorldMatrix(true,false);
  const tip=this.wand.localToWorld(V(0,.73,0));this.tipMaterial.color.set(cfg.wandColor);this.tipMaterial.emissive.set(cfg.wandColor);
  const n=this.trail.step(dt,tip.toArray(),dir.toArray(),cfg),g=this.points.geometry,u=this.points.material.uniforms;this.points.visible=true;g.setDrawRange(0,n);for(const attr of Object.values(g.attributes))attr.needsUpdate=true;u.uColor.value.set(cfg.wandColor);u.uSmoke.value=cfg.wandMode==='smoke'?1:0;
 }
}
