import {SnowStage} from './snow-stage.js';
import {ChristmasStage} from './christmas-stage.js';
import * as T from 'three';
import {BAND_COUNT,VideoSpectrum} from './stage-audio.js';
import {DanceEnvelope,spectrumHue} from './fun-motion.js';
const clamp=(n,min=0,max=1)=>Math.max(min,Math.min(max,n));
const TAU=Math.PI*2;
const neon=(opts={})=>new T.MeshBasicMaterial({color:0xffffff,toneMapped:false,fog:false,transparent:true,depthWrite:false,...opts});
export class FunStage{
 constructor({scene,stageGroup,video,onError}){this.audio=new VideoSpectrum(video,{onError});this.snow=new SnowStage(scene);this.christmas=new ChristmasStage(scene);this.group=new T.Group();this.group.name='Audio spectrum surround';this.floor=new T.Group();this.floor.name='Audio reactive platform rings';scene.add(this.group);stageGroup.add(this.floor);this.group.visible=this.floor.visible=false;this.envelope=new DanceEnvelope(BAND_COUNT);this.color=new T.Color();this.base=new T.Color();this.dummy=new T.Object3D();this.rings=[];this.lastSample=0;this.last=null;}
 create(){if(this.bars)return;const N=BAND_COUNT*4;
  this.bars=new T.InstancedMesh(new T.BoxGeometry(.13,1,.10),neon({opacity:.94}),N);this.bars.name='360° neon frequency columns';this.bars.instanceMatrix.setUsage(T.DynamicDrawUsage);this.bars.frustumCulled=false;this.group.add(this.bars);
  this.halos=new T.InstancedMesh(new T.BoxGeometry(.24,1,.19),neon({opacity:.20,blending:T.AdditiveBlending}),N);this.halos.instanceMatrix.setUsage(T.DynamicDrawUsage);this.halos.frustumCulled=false;this.group.add(this.halos);
  // Backdrop is an inside-facing, continuous 360-degree gradient. Keep the avatar and lights unchanged.
  this.backdrop=new T.Mesh(new T.CylinderGeometry(4.9,4.9,6,96,1,true),new T.ShaderMaterial({side:T.BackSide,depthWrite:false,toneMapped:false,uniforms:{phase:{value:0},energy:{value:0},pulse:{value:0},hue:{value:0}},vertexShader:`varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,fragmentShader:`varying vec2 vUv; uniform float phase,energy,pulse,hue;
  vec3 rainbow(float h){return clamp(abs(mod(h*6.+vec3(0.,4.,2.),6.)-3.)-1.,0.,1.);}
  void main(){float a=vUv.x*6.2831853;float wave=.5+.5*sin(a*4.+vUv.y*8.-phase*6.2831853);float glow=pow(max(0.,1.-abs(vUv.y-(.29+.11*wave))*2.4),2.);vec3 c=rainbow(hue+vUv.x+phase+.14*wave);float beam=pow(.5+.5*cos(a*12.+phase*6.2831853),5.);vec3 col=vec3(.065,.075,.12)+c*(.095+glow*(.23+.24*energy)+beam*(.045+.07*pulse));gl_FragColor=vec4(col,1.);}` }));this.backdrop.position.y=2.5;this.backdrop.renderOrder=-10;this.group.add(this.backdrop);
  for(let i=0;i<4;i++){const radius=.17+i*.18;const r=new T.Mesh(new T.TorusGeometry(radius,.012,10,96),neon({opacity:.85}));r.rotation.x=Math.PI/2;r.position.y=.014+i*.001;this.floor.add(r);const glow=new T.Mesh(new T.RingGeometry(radius-.034,radius+.034,96),neon({opacity:.28,side:T.DoubleSide,blending:T.AdditiveBlending}));glow.rotation.x=-Math.PI/2;glow.position.y=.009+i*.001;this.floor.add(glow);this.rings.push({r,glow});}
  this.waves=[];for(let i=0;i<3;i++){const mesh=new T.Mesh(new T.RingGeometry(.93,1,96),neon({opacity:0,side:T.DoubleSide,blending:T.AdditiveBlending}));mesh.rotation.x=-Math.PI/2;mesh.position.y=.022+i*.001;this.floor.add(mesh);this.waves.push(mesh);}
 }
 setEnabled(enabled,cfg={}){if(enabled&&(cfg.funSurround||cfg.funRings))this.create();this.group.visible=!!(enabled&&cfg.funSurround);this.floor.visible=!!(enabled&&cfg.funRings);this.snow.setEnabled(enabled&&cfg.funSnow);this.christmas.setEnabled(enabled&&cfg.funChristmas);if(!enabled){this.envelope.reset();this.last=null;}}
 activate(){return this.audio.activate();}
 update(t,dt,cfg,isFile){if(!cfg.funMode)return;if(!this.bars&&(cfg.funSurround||cfg.funRings))this.create();this.group.visible=cfg.funSurround;this.floor.visible=cfg.funRings;if(!this.last||t-this.lastSample>=32){this.lastSample=t;this.last=this.audio.sample(isFile);}const {levels,energy,pulse,phase}=this.envelope.step(this.last,dt,cfg.funGain);this.snow.update(dt,cfg,energy);this.christmas.update(t,cfg,energy);this.base.set(cfg.funColor);const hsl=this.base.getHSL({});const d=this.dummy;const radius=4.35;
  if(cfg.funSurround){const scale=cfg.funChristmas?1.8:1;this.backdrop.scale.set(scale,1,scale);const u=this.backdrop.material.uniforms;u.phase.value=phase;u.energy.value=energy;u.pulse.value=pulse;u.hue.value=hsl.h;
   for(let i=0;i<this.bars.count;i++){const a=i/this.bars.count*TAU;const index=i%BAND_COUNT;const v=levels[index];const height=.17+v*3.75+pulse*.28;d.position.set(Math.cos(a)*radius,height*.5-.04,Math.sin(a)*radius);d.rotation.set(0,-a,0);d.scale.set(1,height,1);d.updateMatrix();this.bars.setMatrixAt(i,d.matrix);this.halos.setMatrixAt(i,d.matrix);this.color.setHSL(spectrumHue(hsl.h,index,BAND_COUNT,phase),.96,.47+v*.19);this.bars.setColorAt(i,this.color);this.halos.setColorAt(i,this.color);}
   for(const mesh of [this.bars,this.halos]){mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;}this.bars.material.opacity=.73+energy*.25;this.halos.material.opacity=.13+energy*.20;
  }
  if(cfg.funRings){for(let i=0;i<this.rings.length;i++){let band=0;for(let j=i*6;j<i*6+6;j++)band+=levels[j]/6;const v=clamp(.60*band+.23*energy+.17*pulse);const {r,glow}=this.rings[i];const hue=spectrumHue(hsl.h,i,4,phase);r.scale.setScalar(1+.065*v);glow.scale.copy(r.scale);r.material.opacity=.59+.41*v;glow.material.opacity=.13+.62*v;r.material.color.setHSL(hue,.96,.53+.20*v);glow.material.color.copy(r.material.color);}
   for(let i=0;i<this.waves.length;i++){const w=this.waves[i];const p=(phase*4+i/3)%1;w.scale.setScalar(.2+p*1.12);w.material.opacity=(1-p)*clamp(energy*.30+pulse*.46);w.material.color.setHSL(spectrumHue(hsl.h,i,3,phase),.95,.62);}
  }
 }
}
