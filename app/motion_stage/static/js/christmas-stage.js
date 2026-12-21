import * as T from 'three';
import {treeLayout} from './accessory-physics.js';
export class ChristmasStage {
 constructor(scene){this.group=new T.Group();this.group.name='Christmas trees outside spectrum';scene.add(this.group);this.group.visible=false;this.key='';this.lights=[];}
 setEnabled(on){this.group.visible=!!on;}
 build(count,size){
  const geo=new Set(),mat=new Set();this.group.traverse(o=>{if(o.geometry)geo.add(o.geometry);if(o.material)mat.add(o.material);});for(const g of geo)g.dispose();for(const m of mat)m.dispose();this.group.clear();this.lights=[];
  const material=(color,extra={})=>new T.MeshStandardMaterial({color,flatShading:true,roughness:.78,...extra});
  const greens=['#0b624e','#17846a','#22a276'].map(c=>material(c)),snow=material('#e0f2ff'),wood=material('#76543c'),red=material('#df334d',{metalness:.35,roughness:.25}),gold=material('#ffc956',{metalness:.55,roughness:.27}),light=material('#fff0a2',{emissive:'#ffbf4e',emissiveIntensity:1.1});
  const add=(g,geometry,m,x,y,z)=>{const o=new T.Mesh(geometry,m);o.position.set(x,y,z);g.add(o);return o;};
  for(const pos of treeLayout(count,size)){
   const g=new T.Group();g.position.fromArray(pos);g.scale.setScalar(size);this.group.add(g);
   add(g,new T.CylinderGeometry(.10,.15,.72,7),wood,0,.36,0);
   add(g,new T.CylinderGeometry(.88,1.02,.075,12),snow,0,.025,0);
   for(let j=0;j<3;j++){
    const radius=.78-j*.19,height=1.48-j*.14,y=.58+j*.70+height/2;
    const cone=add(g,new T.ConeGeometry(radius,height,8),greens[j],0,y,0);cone.rotation.y=j*.36;
    const cap=add(g,new T.ConeGeometry(radius*.48,height*.49,8),snow,0,y+height*.26+.018,0);cap.rotation.y=cone.rotation.y;
    for(let k=0;k<8;k++){const a=k*Math.PI/4+j*.47,r=radius*.79;add(g,new T.IcosahedronGeometry(.067,1),k%2?red:gold,Math.cos(a)*r,y-height*.29,Math.sin(a)*r);}
    for(let k=0;k<5;k++){const a=k*2*Math.PI/5+j*.4,r=radius*.58;add(g,new T.IcosahedronGeometry(.043,0),light,Math.cos(a)*r,y-height*.04,Math.sin(a)*r);}
   }
   const starShape=new T.Shape();for(let k=0;k<10;k++){const a=Math.PI/2+k*Math.PI/5,r=k%2?.095:.24;const p=[Math.cos(a)*r,Math.sin(a)*r];if(!k)starShape.moveTo(...p);else starShape.lineTo(...p);}starShape.closePath();
   const star=add(g,new T.ExtrudeGeometry(starShape,{depth:.055,bevelEnabled:false}),light,0,3.39,0);star.rotation.y=Math.atan2(-pos[0],-pos[2]);this.lights.push(light);
  }
 }
 update(t,cfg,energy){
  this.setEnabled(cfg.funMode&&cfg.funChristmas);if(!this.group.visible)return;
  const count=Math.round(cfg.treeCount),key=count+':'+cfg.treeSize;if(key!==this.key){this.build(count,cfg.treeSize);this.key=key;}
  for(const m of this.lights)m.emissiveIntensity=cfg.treeTwinkle?.85+.45*Math.sin(t*.003)+.85*energy:1;
 }
}
