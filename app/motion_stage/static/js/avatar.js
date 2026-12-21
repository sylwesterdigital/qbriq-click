import {AvatarGround} from './avatar-ground.js';
import {parseTexturedFBX} from './fbx-textures.js';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {parseGLB} from './glb-loader.js';
import {palmBasis,basisQuaternion,segmentBasis,toLocal,twistAngle} from './hand-retarget.js';
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const Q=()=>new T.Quaternion();
const fingers=['Thumb','Index','Middle','Ring','Pinky'];
export const boneNames=['Hips','Spine','Spine1','Spine2','Neck','Head','HeadTop_End',...['Left','Right'].flatMap(s=>['Shoulder','Arm','ForeArm','Hand','UpLeg','Leg','Foot','ToeBase','Toe_End',...fingers.flatMap(f=>[1,2,3,4].map(i=>`Hand${f}${i}`))].map(n=>s+n))];
const aliases={hips:['pelvis','hip'],spine:['spine01'],spine1:['chest','spine02'],spine2:['upperchest','spine03'],leftarm:['leftupperarm','upperarml'],rightarm:['rightupperarm','upperarmr'],leftforearm:['leftlowerarm','forearml'],rightforearm:['rightlowerarm','forearmr'],leftupleg:['leftupperleg','leftthigh','thighl'],rightupleg:['rightupperleg','rightthigh','thighr'],leftleg:['leftlowerleg','calfl'],rightleg:['rightlowerleg','calfr']};
const norm=n=>n.toLowerCase().replace(/^.*:/,'').replace(/^mixamorig\d*/,'').replace(/[^a-z0-9]/g,'');
const mat=(color,roughness=.65,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness});
function ellipsoid(parent,m,pos,scale){const o=new T.Mesh(new T.SphereGeometry(1,32,24),m);o.position.set(...pos);o.scale.set(...scale);o.castShadow=true;parent.add(o);return o;}
function tube(parent,m,points,r=.012){const curve=new T.CatmullRomCurve3(points.map(p=>V(...p)));const mesh=new T.Mesh(new T.TubeGeometry(curve,24,r,8,false),m);parent.add(mesh);return mesh;}
function profile(parent,m,points){const o=new T.Mesh(new T.LatheGeometry(points.map(p=>new T.Vector2(...p)),48),m);o.castShadow=true;parent.add(o);return o;}
export function createStudioAvatar(){
 const root=new T.Group(), b={};root.name='AVA 01';
 function bone(n,p,xyz){const o=new T.Bone();o.name='mixamorig:'+n;o.position.set(...xyz);(p?b[p]:root).add(o);b[n]=o;return o;}
 bone('Hips',null,[0,.93,0]);bone('Spine','Hips',[0,.10,0]);bone('Spine1','Spine',[0,.15,0]);bone('Spine2','Spine1',[0,.13,0]);bone('Neck','Spine2',[0,.13,0]);bone('Head','Neck',[0,.10,0]);bone('HeadTop_End','Head',[0,.25,0]);
 for(const [s,sign] of [['Left',1],['Right',-1]]){
  bone(s+'Shoulder','Spine2',[sign*.105,.05,0]);bone(s+'Arm',s+'Shoulder',[sign*.09,0,0]);bone(s+'ForeArm',s+'Arm',[sign*.27,-.055,0]);bone(s+'Hand',s+'ForeArm',[sign*.245,-.035,0]);
  fingers.forEach((f,i)=>{const thumb=i===0,len=[.047,.064,.073,.067,.052][i];bone(s+'Hand'+f+'1',s+'Hand',[sign*(thumb?.029:.075),thumb?-.028:0,thumb?.043:(2.5-i)*.021]);for(let j=2;j<=4;j++)bone(s+'Hand'+f+j,s+'Hand'+f+(j-1),[sign*len*(j===2?.53:.31),thumb?-.008:0,0]);});
  bone(s+'UpLeg','Hips',[sign*.105,-.045,0]);bone(s+'Leg',s+'UpLeg',[sign*.012,-.425,0]);bone(s+'Foot',s+'Leg',[0,-.405,0]);bone(s+'ToeBase',s+'Foot',[0,-.045,.105]);bone(s+'Toe_End',s+'ToeBase',[0,0,.065]);
 }
 root.updateMatrixWorld(true);const skeleton=new T.Skeleton(Object.values(b));const skin=mat('#bd876b'),suit=mat('#243e4b',.48,.15),trim=mat('#385b67',.48,.2),hair=mat('#36252b'),hairLight=mat('#51353b'),boot=mat('#18232e',.42,.2),white=mat('#f6eee3'),iris=mat('#567d72'),black=mat('#17161f'),lip=mat('#a9585c'),metal=mat('#e2be80',.35,.65);
 // Each segment is a genuine skinned mesh in the common bind pose. The studio rig uses simple segment weights; imported production rigs can use smooth multi-bone weights.
 function skinned(n,geo,m,position=V(),scale=V(1,1,1),rotation=Q()){
  const matrix=new T.Matrix4().compose(position,rotation,scale);geo.applyMatrix4(matrix).applyMatrix4(b[n].matrixWorld);
  const count=geo.attributes.position.count,indices=new Uint16Array(count*4),weights=new Float32Array(count*4),idx=skeleton.bones.indexOf(b[n]);for(let i=0;i<count;i++){indices[i*4]=idx;weights[i*4]=1;}geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(indices,4));geo.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));const mesh=new T.SkinnedMesh(geo,m);root.add(mesh);mesh.bind(skeleton,new T.Matrix4());mesh.frustumCulled=false;mesh.castShadow=true;return mesh;
 }
 const sphere=(n,m,p,s)=>skinned(n,new T.SphereGeometry(1,32,24),m,V(...p),V(...s));
 function limb(n,child,m,r1,r2){const d=b[child].position.clone();const rot=Q().setFromUnitVectors(V(0,1,0),d.clone().normalize());skinned(n,new T.CylinderGeometry(r2,r1,d.length(),20,1),m,d.clone().multiplyScalar(.5),V(1,1,1),rot);}
 sphere('Hips',suit,[0,-.016,0],[.193,.138,.115]);
 // Continuous torso silhouette, layered tailoring, small metallic clasp.
 skinned('Spine1',new T.LatheGeometry([[.13,-.20],[.155,-.13],[.126,-.04],[.14,.03],[.184,.12],[.18,.17],[.107,.205]].map(p=>new T.Vector2(...p)),48),suit,V(),V(1,1,.67));
 const chestMesh=sphere('Spine2',suit,[0,.014,.015],[.177,.10,.104]);
 // Subtle signed morphs on the clothed studio torso, not separate visible body parts.
 const chestOrigin=b.Spine2.getWorldPosition(V()),pos=chestMesh.geometry.attributes.position;
 chestMesh.geometry.morphTargetsRelative=true;chestMesh.geometry.morphAttributes.position=[];
 for(const side of ['Left','Right']){const delta=new Float32Array(pos.count*3),sign=side==='Left'?1:-1;for(let i=0;i<pos.count;i++){const x=(pos.getX(i)-chestOrigin.x)/.177,y=(pos.getY(i)-chestOrigin.y-.014)/.10,z=(pos.getZ(i)-chestOrigin.z-.015)/.104;const mask=Math.max(0,z)**2*Math.max(0,1-Math.abs(x*sign-.48)/.52)*Math.max(0,1-Math.abs(y));delta[i*3+1]=.012*mask;delta[i*3+2]=.003*mask;}const a=new T.Float32BufferAttribute(delta,3);a.name='secondaryChest'+side;chestMesh.geometry.morphAttributes.position.push(a);}chestMesh.updateMorphTargets();sphere('Spine1',trim,[0,-.045,0],[.139,.023,.09]);sphere('Neck',skin,[0,.035,0],[.048,.076,.047]);
 for(const s of ['Left','Right']){const sign=s==='Left'?1:-1;sphere(s+'Arm',suit,[0,0,0],[.072,.075,.071]);limb(s+'Arm',s+'ForeArm',suit,.067,.045);sphere(s+'ForeArm',trim,[0,0,0],[.047,.047,.047]);limb(s+'ForeArm',s+'Hand',skin,.044,.027);sphere(s+'Hand',skin,[sign*.043,0,0],[.06,.025,.049]);for(const f of fingers){for(let j=1;j<=3;j++){const n=s+'Hand'+f+j;limb(n,s+'Hand'+f+(j+1),skin,j===1?.010:.008,j===3?.005:.008);sphere(n,skin,[0,0,0],[.009,.009,.009]);}}sphere(s+'UpLeg',suit,[0,0,0],[.094,.095,.095]);limb(s+'UpLeg',s+'Leg',suit,.092,.055);sphere(s+'Leg',suit,[0,0,0],[.056,.058,.056]);limb(s+'Leg',s+'Foot',suit,.057,.037);sphere(s+'Foot',boot,[0,-.025,.058],[.052,.057,.126]);}
 const head=b.Head;ellipsoid(head,skin,[0,.105,0],[.105,.142,.095]);ellipsoid(head,skin,[0,.061,.021],[.084,.087,.081]);ellipsoid(head,hair,[0,.17,-.026],[.117,.113,.102]);ellipsoid(head,hair,[0,.078,-.062],[.112,.157,.055]);ellipsoid(head,hair,[-.08,.115,-.002],[.035,.115,.054]);ellipsoid(head,hair,[.081,.105,-.014],[.036,.125,.053]);const fringe=ellipsoid(head,hairLight,[-.028,.191,.063],[.087,.041,.037]);fringe.rotation.z=-.25;ellipsoid(head,hair,[.093,.059,-.058],[.032,.12,.04]);
 const facial={eyes:[],brows:[],mouth:null,jaw:null,smile:[]};
 for(const sign of [-1,1]){ellipsoid(head,skin,[sign*.105,.102,0],[.023,.036,.019]);ellipsoid(head,metal,[sign*.112,.076,.005],[.009,.012,.008]);const eye=new T.Group();eye.position.set(sign*.043,.121,.084);head.add(eye);ellipsoid(eye,black,[0,0,0],[.030,.016,.008]);ellipsoid(eye,white,[0,0,.004],[.026,.012,.007]);const pupil=new T.Group();eye.add(pupil);ellipsoid(pupil,iris,[0,0,.010],[.011,.012,.004]);ellipsoid(pupil,black,[0,0,.013],[.005,.008,.002]);ellipsoid(pupil,white,[-.003,.004,.015],[.0024,.0024,.001]);facial.eyes.push({eye,pupil});const brow=tube(head,hair,[[sign*.018,.149,.085],[sign*.043,.155,.087],[sign*.069,.149,.074]],.004);facial.brows.push(brow);}
 ellipsoid(head,skin,[0,.102,.092],[.015,.028,.021]);ellipsoid(head,skin,[0,.087,.103],[.022,.013,.017]);const mouth=new T.Group();mouth.position.set(0,.061,.091);head.add(mouth);ellipsoid(mouth,lip,[0,0,0],[.029,.009,.011]);const opening=ellipsoid(mouth,black,[0,-.001,.009],[.021,.0025,.003]);facial.mouth=mouth;facial.opening=opening;ellipsoid(head,skin,[0,.028,.055],[.049,.032,.045]);
 for(const sign of [-1,1])tube(b.Spine2,trim,[[sign*.052,.055,.077],[sign*.09,.02,.085],[sign*.122,-.06,.068]],.006);ellipsoid(b.Spine2,metal,[0,.04,.105],[.009,.014,.004]);
 return {root,facial,label:'AVA 01 · Original stylised studio rig'};
}
export async function loadAvatar(file,textures=[]){const ext=file.name.split('.').pop().toLowerCase();let root,animations=[],textureReport=null;if(ext==='glb'){const data=await file.arrayBuffer();const gltf=await parseGLB(data,{GLTFLoader,DRACOLoader,MeshoptDecoder});root=gltf.scene;animations=gltf.animations||[];}else if(ext==='fbx'){const result=await parseTexturedFBX(await file.arrayBuffer(),textures,{LoadingManager:T.LoadingManager,FBXLoader});root=result.root;textureReport=result.report;animations=root.animations||[];}else throw Error('Choose a self-contained GLB or FBX.');root.updateMatrixWorld(true);const bounds=new T.Box3().setFromObject(root);const size=bounds.getSize(V());if(!Number.isFinite(size.y)||size.y<.0001)throw Error('Avatar has no valid geometry.');const wrapper=new T.Group();wrapper.add(root);wrapper.scale.setScalar(1.72/size.y);wrapper.position.set(-bounds.getCenter(V()).x*wrapper.scale.x,-bounds.min.y*wrapper.scale.y,-bounds.getCenter(V()).z*wrapper.scale.z);wrapper.updateMatrixWorld(true);return {root:wrapper,facial:null,label:file.name,animations,textureReport};}
export class Rig {
 constructor(asset){this.root=new T.Group();this.root.name="PersonasMotionRoot";this.root.add(asset.root);this.label=asset.label;this.animations=asset.animations||[];this.facial=asset.facial;this.bones={};this.morphs=[];this.rest={};this.root.updateMatrixWorld(true);this.root.traverse(o=>{if(o.isBone){const k=norm(o.name);const n=boneNames.find(n=>norm(n)===k||(aliases[norm(n)]||[]).includes(k));if(n&&!this.bones[n])this.bones[n]=o;}if(o.isMesh){o.castShadow=true;o.receiveShadow=true;if(o.morphTargetDictionary&&o.morphTargetInfluences)this.morphs.push(o);}});for(const [n,b] of Object.entries(this.bones)){const child=(n.endsWith('Hand')?this.bones[n+'Middle1']:null)||b.children.find(c=>c.isBone);this.rest[n]={q:b.quaternion.clone(),worldQ:b.getWorldQuaternion(Q()),p:b.position.clone(),axis:child?child.position.clone().normalize():V(0,1,0)};}this.neutral={};this.faceKeys=new Set();this.hipOrigin=null;this.handBind={};this.handTwist={};this.prepareHands();this.ground=new AvatarGround(this.root,this.bones);}
 reset(){this.handTwist={};this.root.position.set(0,0,0);this.root.quaternion.identity();for(const [n,b] of Object.entries(this.bones)){b.quaternion.copy(this.rest[n].q);b.position.copy(this.rest[n].p);}this.hipOrigin=null;this.root.updateMatrixWorld(true);}
 aim(n,d,alpha,strength=1){const b=this.bones[n],r=this.rest[n];if(!b||!d||d.lengthSq()<1e-9)return;b.parent.updateWorldMatrix(true,false);const parentQ=b.parent.getWorldQuaternion(Q());const local=d.clone().normalize().applyQuaternion(parentQ.invert());const restAxis=r.axis.clone().applyQuaternion(r.q);const target=Q().setFromUnitVectors(restAxis,local).multiply(r.q);b.quaternion.slerp(r.q.clone().slerp(target,strength),alpha);b.updateWorldMatrix(false,true);}
 rot(n,x,y,z,a,strength=1){const b=this.bones[n],r=this.rest[n];if(!b)return;const q=Q().setFromEuler(new T.Euler(x,y,z,'YXZ'));b.quaternion.slerp(r.q.clone().multiply(q),a*strength);b.updateWorldMatrix(false,true);}
 // Build a bind-pose palm frame from the actual imported knuckles, not
 // an assumed global Z axis. Cache each finger segment's bind-axis offset.
 prepareHands(){
  const position=b=>b?.getWorldPosition(V()).toArray();
  for(const side of ['Left','Right']){
   const wrist=this.bones[side+'Hand'];if(!wrist)continue;
   const knuckles=fingers.slice(1).map(f=>position(this.bones[side+'Hand'+f+'1'])).filter(Boolean);
   if(knuckles.length<2)continue;
   const first=knuckles[0],last=knuckles.at(-1),middle=position(this.bones[side+'HandMiddle1'])||first.map((v,i)=>(v+last[i])*.5);
   const frame=palmBasis(position(wrist),first,middle,last,position(this.bones[side+'HandRing1']));
   if(!frame)continue;
   const q=Q().fromArray(basisQuaternion(frame)),offset=q.clone().invert().multiply(this.rest[side+'Hand'].worldQ),segments={};
   for(const digit of fingers)for(let j=1;j<=3;j++){
    const name=side+'Hand'+digit+j,b=this.bones[name],r=this.rest[name];if(!b||!r)continue;
    const next=this.bones[side+'Hand'+digit+(j+1)]||b.children.find(c=>c.isBone),prev=this.bones[side+'Hand'+digit+(j-1)];
    // Mixamo/GLB exports often omit end bones. Infer the terminal phalanx
    // direction from the previous actual segment instead of guessing local +Y.
    let direction=next?next.getWorldPosition(V()).sub(b.getWorldPosition(V())):prev?b.getWorldPosition(V()).sub(prev.getWorldPosition(V())):r.axis.clone().applyQuaternion(r.worldQ);
    if(direction.lengthSq()<1e-12)continue;
    const local=toLocal(frame,direction.normalize().toArray()),ref=digit==='Thumb'?[0,0,1]:[1,0,0],basis=segmentBasis(local,ref);
    if(!basis)continue;
    const restSegment=q.clone().multiply(Q().fromArray(basisQuaternion(basis)));
    segments[name]=restSegment.invert().multiply(r.worldQ);
   }
   this.handBind[side]={offset,segments};
  }
 }
 // Keep the forearm axis pointed toward the wrist, while distributing some
 // axial rotation down a conventional forearm->hand chain. The wrist then
 // supplies the residual, so palm orientation is never clipped.
 distributeHandTwist(side,desired,alpha,strength){
  const fore=this.bones[side+'ForeArm'],wrist=this.bones[side+'Hand'],r=this.rest[side+'ForeArm'],wr=this.rest[side+'Hand'];
  if(!fore||!wrist||wrist.parent!==fore||!r||!wr)return;
  fore.parent.updateWorldMatrix(true,false);fore.updateWorldMatrix(false,true);
  const axis=wrist.getWorldPosition(V()).sub(fore.getWorldPosition(V()));if(axis.lengthSq()<1e-12||wr.p.lengthSq()<1e-12)return;axis.normalize();
  const bindAxis=wr.p.clone().normalize(),parent=fore.parent.getWorldQuaternion(Q());
  const local=axis.clone().applyQuaternion(parent.clone().invert());
  const base=Q().setFromUnitVectors(bindAxis.clone().applyQuaternion(r.q),local).multiply(r.q);
  const neutral=parent.clone().multiply(base).multiply(wr.q);
  const delta=desired.clone().multiply(neutral.invert());
  const raw=twistAngle(delta.toArray(),axis.toArray());
  // Unwrap the quaternion branch at +/-180° to avoid a sudden forearm reversal.
  const previous=this.handTwist[side]||{angle:raw,value:0};
  const unwrapped=T.MathUtils.clamp(previous.angle+Math.atan2(Math.sin(raw-previous.angle),Math.cos(raw-previous.angle)),-Math.PI*1.15,Math.PI*1.15);
  const target=T.MathUtils.clamp(unwrapped*.58,-1.45,1.45)*strength;
  const value=T.MathUtils.lerp(previous.value,target,alpha);
  this.handTwist[side]={angle:unwrapped,value};
  fore.quaternion.copy(base.multiply(Q().setFromAxisAngle(bindAxis,value)));fore.updateWorldMatrix(false,true);
 }
 handPose(side,pose,alpha,strength=1){
  const handName=side+'Hand',wrist=this.bones[handName],bind=this.handBind[side];
  if(!pose||strength<=0){
   delete this.handTwist[side];this.relax(handName,alpha);
   for(const digit of fingers)for(let j=1;j<=3;j++)this.relax(handName+digit+j,alpha);
   return;
  }
  const palm=Q().fromArray(pose.palmQ),apply=(name,target)=>{
   const bone=this.bones[name],rest=this.rest[name];if(!bone||!rest)return;
   bone.parent.updateWorldMatrix(true,false);
   const local=bone.parent.getWorldQuaternion(Q()).invert().multiply(target);
   bone.quaternion.slerp(rest.q.clone().slerp(local,strength),alpha);
   bone.updateWorldMatrix(false,true);
  };
  let actualPalm=palm;
  if(wrist&&bind){
   const desired=palm.clone().multiply(bind.offset);
   this.distributeHandTwist(side,desired,alpha,strength);
   apply(handName,desired);
   // Express every phalanx in the *rendered* palm frame. This keeps a
   // fist coherent during wrist smoothing and prevents palm roll from
   // being mistaken for finger flexion.
   actualPalm=wrist.getWorldQuaternion(Q()).multiply(bind.offset.clone().invert());
  }else this.aim(handName,V(...pose.forward),alpha,strength);
  for(const digit of pose.fingers)for(let j=1;j<=3;j++){
   const name=handName+digit.name+j,segment=digit.segments[j-1];
   if(!segment){this.relax(name,alpha);continue;}
   const offset=bind?.segments[name],frame=segmentBasis(segment.direction,segment.side);
   if(offset&&frame)apply(name,actualPalm.clone().multiply(Q().fromArray(basisQuaternion(frame))).multiply(offset));
   else this.aim(name,V(...segment.direction).applyQuaternion(actualPalm),alpha,strength);
  }
 }
 // Independent chest rotation. Apply cumulative orientation targets along
 // the imported spine so its bind-axis conventions cannot reverse yaw.
 // The final upper-spine orientation is relative to the motion root; the
 // pelvis/root is not rotated a second time.
 torsoPose(angles,alpha){
  const names=['Spine','Spine1','Spine2'].filter(n=>this.bones[n]);
  if(!names.length){if(this.bones.Hips)this.rot('Hips',angles.pitch,angles.yaw,angles.roll,alpha);return;}
  const first=this.bones[names[0]],rest=this.rest[names[0]];
  first.parent.updateWorldMatrix(true,false);
  const base=first.parent.getWorldQuaternion(Q()).multiply(rest.q).multiply(rest.worldQ.clone().invert());
  const desired=this.root.getWorldQuaternion(Q()).multiply(Q().setFromEuler(new T.Euler(angles.pitch,angles.yaw,angles.roll,'YXZ')));
  for(let i=0;i<names.length;i++){
   const n=names[i],bone=this.bones[n],r=this.rest[n];
   bone.parent.updateWorldMatrix(true,false);
   const world=base.clone().slerp(desired,(i+1)/names.length).multiply(r.worldQ);
   const local=bone.parent.getWorldQuaternion(Q()).invert().multiply(world);
   bone.quaternion.slerp(local,alpha);bone.updateWorldMatrix(false,true);
  }
 }
 // Absolute camera-relative head direction expressed in each rig's own bind axes.
 // Clamp relative to the actual torso, not the root estimator (which may be unavailable).
 headPose(angles,alpha,strength=1){
  const head=this.bones.Head,neck=this.bones.Neck,base=neck||head;if(!head||!base)return;
  const rest=this.rest[neck?'Neck':'Head'];base.parent.updateWorldMatrix(true,false);
  const neutral=base.parent.getWorldQuaternion(Q()).multiply(rest.q).multiply(rest.worldQ.clone().invert());
  const observed=Q().setFromEuler(new T.Euler(angles.pitch,angles.yaw,angles.roll,'YXZ'));
  const rel=new T.Euler().setFromQuaternion(neutral.clone().invert().multiply(observed),'YXZ');
  rel.x=T.MathUtils.clamp(rel.x,-1.30,1.30);rel.y=T.MathUtils.clamp(rel.y,-1.48,1.48);rel.z=T.MathUtils.clamp(rel.z,-.92,.92);
  const target=neutral.multiply(Q().setFromEuler(rel));
  const apply=(name,weight)=>{const b=this.bones[name],r=this.rest[name];if(!b||!r)return;b.parent.updateWorldMatrix(true,false);const local=b.parent.getWorldQuaternion(Q()).invert().multiply(target).multiply(r.worldQ);b.quaternion.slerp(r.q.clone().slerp(local,weight),alpha);b.updateWorldMatrix(false,true);};
  if(neck)apply('Neck',strength*.24);
  apply('Head',strength);
 }
 relax(n,a){const b=this.bones[n];if(b)b.quaternion.slerp(this.rest[n].q,a);}
 face(scores,alpha,gain,mirror){const f=this.facial;for(const k of Object.keys(scores))this.faceKeys.add(k);const value=n=>T.MathUtils.clamp(((scores[n]||0)-(this.neutral[n]||0))*gain,0,1);const get=n=>value(mirror?n.replace(/Left|Right/g,m=>m==='Left'?'Right':'Left'):n);this.recordFace??={};for(const k of new Set([...this.faceKeys,...Object.keys(this.recordFace),...Array.from(this.faceKeys,k=>k.replace(/Left|Right/g,m=>m==='Left'?'Right':'Left'))]))this.recordFace[k]=T.MathUtils.lerp(this.recordFace[k]||0,get(k),alpha);for(const mesh of this.morphs){for(const [name,i] of Object.entries(mesh.morphTargetDictionary)){const key=[...this.faceKeys].find(k=>norm(k)===norm(name.replace(/^blendshape[._-]?/i,'')));if(key||Object.keys(this.neutral).some(k=>norm(k)===norm(name)))mesh.morphTargetInfluences[i]=T.MathUtils.lerp(mesh.morphTargetInfluences[i],key?get(key):0,alpha);else if(/^(jawopen|mouthsmile|eyeblink|brow)/i.test(name))mesh.morphTargetInfluences[i]*=1-alpha;}}if(!f)return;for(let i=0;i<2;i++){const side=i===0?'Right':'Left';const {eye,pupil}=f.eyes[i];eye.scale.y=T.MathUtils.lerp(eye.scale.y,Math.max(.075,1-get('eyeBlink'+side)),alpha);pupil.position.x=T.MathUtils.lerp(pupil.position.x,(get('eyeLookOut'+side)-get('eyeLookIn'+side))*.008*(i?1:-1),alpha);pupil.position.y=T.MathUtils.lerp(pupil.position.y,(get('eyeLookUp'+side)-get('eyeLookDown'+side))*.008,alpha);f.brows[i].position.y=T.MathUtils.lerp(f.brows[i].position.y,(get('browOuterUp'+side)+value('browInnerUp')-get('browDown'+side))*.012,alpha);}const smile=(get('mouthSmileLeft')+get('mouthSmileRight'))/2;const open=value('jawOpen');f.mouth.scale.x=T.MathUtils.lerp(f.mouth.scale.x,1+smile*.40-value('mouthPucker')*.3,alpha);f.mouth.scale.y=T.MathUtils.lerp(f.mouth.scale.y,1+open*1.25,alpha);f.opening.scale.y=T.MathUtils.lerp(f.opening.scale.y,.0025+open*.014,alpha);f.mouth.position.y=T.MathUtils.lerp(f.mouth.position.y,.061-open*.009+smile*.004,alpha);}
}
