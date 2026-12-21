import * as T from 'three';
import {SnowField,snowSettings} from './snow-motion.js';

// Perspective-correct world-size flakes with soft edges and crystalline
// silhouettes. They are depth-tested against avatars and scenery, not a HUD.
const vertex=`
attribute float flakeSize;
attribute float flakeSeed;
attribute float flakeOpacity;
uniform float uSize,uBufferHeight,uOpacity,uTime;
varying float vSeed,vAlpha;
void main(){
 vec4 mv=modelViewMatrix*vec4(position,1.);
 float depth=max(.05,-mv.z);
 gl_Position=projectionMatrix*mv;
 gl_PointSize=clamp(uSize*flakeSize*projectionMatrix[1][1]*uBufferHeight/(2.*depth),1.2,64.);
 vSeed=flakeSeed+uTime*(.35+flakeSize*.18);
 vAlpha=flakeOpacity*uOpacity*smoothstep(.08,.48,depth)*(1.-.48*smoothstep(7.,15.,depth));
}`;
const fragment=`
uniform vec3 uColor;
varying float vSeed,vAlpha;
void main(){
 vec2 p=(gl_PointCoord-.5)*2.;
 float r=length(p);
 if(r>1.)discard;
 float angle=atan(p.y,p.x)+vSeed;
 float arms=pow(abs(cos(angle*3.)),12.);
 float crystal=(1.-smoothstep(.12,.34,r))*0.9+arms*(1.-smoothstep(.35,.87,r))*.64;
 float halo=exp(-r*r*4.5)*.35;
 float alpha=(crystal+halo)*(1.-smoothstep(.70,1.,r))*vAlpha;
 if(alpha<.015)discard;
 gl_FragColor=vec4(uColor,clamp(alpha,0.,1.));
 #include <colorspace_fragment>
}`;
export class SnowStage{
 constructor(scene){this.scene=scene;this.field=null;this.points=null;this.bufferSize=new T.Vector2();}
 create(){
  if(this.points)return;
  const field=this.field=new SnowField(),geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.BufferAttribute(field.positions,3).setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('flakeSize',new T.BufferAttribute(field.sizes,1));geometry.setAttribute('flakeSeed',new T.BufferAttribute(field.seeds,1));geometry.setAttribute('flakeOpacity',new T.BufferAttribute(field.opacity,1));
  geometry.setDrawRange(0,0);
  const material=new T.ShaderMaterial({transparent:true,depthTest:true,depthWrite:false,toneMapped:false,uniforms:{uSize:{value:.034},uBufferHeight:{value:720},uOpacity:{value:.86},uTime:{value:0},uColor:{value:new T.Color('#e3f5ff')}},vertexShader:vertex,fragmentShader:fragment});
  const points=this.points=new T.Points(geometry,material);points.name='3D snowfall';points.frustumCulled=false;points.visible=false;points.renderOrder=4;
  points.onBeforeRender=renderer=>{renderer.getDrawingBufferSize(this.bufferSize);material.uniforms.uBufferHeight.value=this.bufferSize.y;};
  this.scene.add(points);
 }
 setEnabled(on){if(on)this.create();if(this.points)this.points.visible=!!on;}
 update(dt,cfg,energy){
  const on=!!(cfg.funMode&&cfg.funSnow);this.setEnabled(on);if(!on)return;
  const s=snowSettings(cfg),n=this.field.step(dt,cfg,energy),g=this.points.geometry,u=this.points.material.uniforms;
  g.setDrawRange(0,n);g.attributes.position.needsUpdate=true;u.uSize.value=s.size;u.uOpacity.value=s.opacity;u.uTime.value=this.field.elapsed;u.uColor.value.set(cfg.snowColor||'#e3f5ff');
 }
}
