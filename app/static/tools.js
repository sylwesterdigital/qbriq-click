'use strict';
const dimensions = {
  '16:9': [1280, 720],
  '9:16': [720, 1280],
  '4:3': [960, 720],
  '3:4': [720, 960],
  '1:1': [720, 720],
  '21:9': [1680, 720],
};
function canvasMarkup() {
  const [w, h] = dimensions[S.ratio];
  return `<canvas class="toolCanvas" id="art" width="${w}" height="${h}" style="width:min(100%,${(55 * w) / h}vh);align-self:center"></canvas>`;
}
async function keepCanvas(canvas, name) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return tell('Canvas unavailable.');
  hide();
  tell('Adding image…');
  const ids = await uploadFiles([new File([blob], name + '.png', { type: 'image/png' })], 'ref');
  if (ids?.length) tell('Saved to Media and references');
}
function draw() {
  stop();
  show(
    'Drawing canvas',
    `<div class="toolbar">
 <select id="shape" aria-label="Tool"><option>Brush</option><option>Line</option><option>Circle</option><option>Rectangle</option><option>Eraser</option></select>
 <input id="ink" class="swatch" type="color" value="#18191c" title="Brush colour"><input id="brushSize" type="range" min="1" max="95" value="12" aria-label="Stroke width">
 <div class="spacer"></div><button id="backDraw" class="icon" title="Undo">${icon('Undo2')}</button><button id="nextDraw" class="icon" title="Redo">${icon('Redo2')}</button><button id="clearDraw" class="subtle">Clear</button></div>
 ${canvasMarkup()}<div class="actions"><label>Paper <input type="color" id="paper" class="swatch" value="#f5f1e9"></label><div class="spacer"></div><button class="primary" id="saveDrawing">${icon('Plus')}Use drawing</button></div>`,
    true,
  );
  const c = $('#art'),
    ctx = c.getContext('2d', { willReadFrequently: true });
  const past = [],
    future = [];
  let point, prev, baseLayer;
  function paper() {
    ctx.fillStyle = $('#paper').value;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  function snapshot() {
    return ctx.getImageData(0, 0, c.width, c.height);
  }
  function remember() {
    past.push(snapshot());
    if (past.length > 15) past.shift();
    future.length = 0;
  }
  function restore(from, to) {
    if (from.length) {
      to.push(snapshot());
      ctx.putImageData(from.pop(), 0, 0);
    }
  }
  function xy(e) {
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) * c.width) / r.width, ((e.clientY - r.top) * c.height) / r.height];
  }
  paper();
  $('#backDraw').onclick = () => restore(past, future);
  $('#nextDraw').onclick = () => restore(future, past);
  $('#paper').onchange = $('#clearDraw').onclick = () => {
    remember();
    paper();
  };
  c.onpointerdown = (e) => {
    c.setPointerCapture(e.pointerId);
    remember();
    baseLayer = past.at(-1);
    point = prev = xy(e);
    stroke(e);
  };
  function stroke(e) {
    if (!point || !c.hasPointerCapture(e.pointerId)) return;
    const kind = $('#shape').value,
      [x, y] = xy(e),
      [x0, y0] = point;
    ctx.strokeStyle = kind === 'Eraser' ? $('#paper').value : $('#ink').value;
    ctx.lineWidth =
      Number($('#brushSize').value) * (e.pointerType === 'pen' ? Math.max(0.1, e.pressure * 2) : 1);
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    if (kind === 'Brush' || kind === 'Eraser') {
      ctx.moveTo(...prev);
      ctx.lineTo(x + 0.01, y + 0.01);
      prev = [x, y];
    } else {
      ctx.putImageData(baseLayer, 0, 0);
      if (kind === 'Rectangle') ctx.rect(x0, y0, x - x0, y - y0);
      if (kind === 'Circle') ctx.arc(x0, y0, Math.hypot(x - x0, y - y0), 0, 2 * Math.PI);
      if (kind === 'Line') {
        ctx.moveTo(...point);
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }
  c.onpointermove = stroke;
  c.onlostpointercapture = () => (point = null);
  $('#saveDrawing').onclick = () => keepCanvas(c, 'Sketch').catch(report);
}
function recorder(stream, button, name, mic = false) {
  let rec,
    discard = false,
    timer,
    started,
    parts = [];
  const reset = () => {
    clearInterval(timer);
    button.disabled = false;
    button.textContent = 'Record again';
  };
  if (!window.MediaRecorder) {
    button.disabled = true;
    button.textContent = 'Recorder unavailable';
  }
  button.onclick = () => {
    try {
      if (rec && rec.state === 'recording') {
        rec.stop();
        button.disabled = true;
        return;
      }
      parts = [];
      discard = false;
      const types = mic
        ? ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm']
        : ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
      const type = types.find((t) => MediaRecorder.isTypeSupported(t));
      rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      rec.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data);
      };
      rec.onstop = async () => {
        reset();
        if (discard || !parts.length) return;
        const ext = rec.mimeType.includes('mp4') ? (mic ? 'm4a' : 'mp4') : 'webm';
        const out = new File(parts, name + '.' + ext, { type: rec.mimeType });
        hide();
        tell('Processing recording…');
        try {
          const ids = await uploadFiles([out], 'record');
          if (ids?.length) inspect(ids[0]);
        } catch (e) {
          report(e);
        }
      };
      rec.onerror = () => {
        discard = true;
        reset();
        tell('Recording failed. Check capture permissions.');
      };
      rec.start(250);
      started = Date.now();
      const update = () => {
        const t = (Date.now() - started) / 1000;
        button.textContent = 'Stop · ' + timecode(t);
        if (t >= 30 && rec.state === 'recording') rec.stop();
      };
      timer = setInterval(update, 100);
      update();
    } catch (e) {
      report(e);
    }
  };
  return () => {
    discard = true;
    clearInterval(timer);
    if (rec?.state === 'recording') rec.stop();
    stream.getTracks().forEach((t) => t.stop());
  };
}
function capture() {
  stop();
  show(
    'Capture media',
    `<div class="stack">
 <button class="outline" id="camera">${icon('Camera')}Webcam</button><button class="outline" id="screenCapture">${icon('ScreenShare')}Screen or tab stream</button><button class="outline" id="mic">${icon('Mic')}Microphone</button>
 <label class="switchLabel"><input id="withAudio" type="checkbox"><span class="switch"></span>Include audio with video when available</label><p>Capture runs in your browser. Use headphones to prevent feedback. Record 4–30 seconds for a Muse video input.</p></div>`,
  );
  for (const [id, name] of [
    ['camera', 'Webcam'],
    ['screenCapture', 'Screen'],
    ['mic', 'Microphone'],
  ]) {
    const b = $('#' + id);
    b.onclick = async () => {
      try {
        const devices = navigator.mediaDevices,
          mic = id === 'mic',
          sound = mic || $('#withAudio').checked;
        if (!devices || (id === 'screenCapture' && !devices.getDisplayMedia))
          throw Error('Use a browser that supports capture over HTTPS or localhost.');
        let stream =
          id === 'screenCapture'
            ? await devices.getDisplayMedia({ video: true, audio: sound })
            : await devices.getUserMedia({
                video: mic ? false : { width: { ideal: 1280 }, height: { ideal: 720 } },
                audio: sound,
              });
        if (!b.isConnected || !modal.open) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        show(
          name,
          `${mic ? '<p>Microphone ready. Select Record to begin.</p>' : '<video id="live" muted autoplay playsinline class="previewMedia"></video>'}
     <div class="actions">${mic ? '' : '<button id="snap" class="outline">Snapshot</button>'}<button class="primary" id="rec">Record</button></div>`,
          true,
        );
        if (!mic) {
          const v = $('#live');
          v.srcObject = stream;
          $('#snap').onclick = () => {
            if (!v.videoWidth) return;
            const c = document.createElement('canvas');
            c.width = v.videoWidth;
            c.height = v.videoHeight;
            c.getContext('2d').drawImage(v, 0, 0);
            keepCanvas(c, name).catch(report);
          };
        }
        cleanup = recorder(stream, $('#rec'), name, mic);
      } catch (e) {
        report(e);
      }
    };
  }
}
async function primitiveStage() {
  stop();
  show('3D Stage', `<div class="stageEditor" id="stageEditor">
    <div class="stageTools"><label>Add <select id="stageShape"><option>Cube</option><option>Sphere</option><option>Cylinder</option><option>Cone</option><option>Torus</option><option>Plane</option><option>Icosahedron</option></select></label><button id="stageAdd" class="outline">Add primitive</button><button id="stageImport" class="outline">Import GLB</button><input type="file" id="stageFile" accept=".glb,model/gltf-binary" hidden><label>Objects <select id="stageObjects"></select></label><button id="stageDelete" class="outline">Delete</button></div>
    <div class="stageTools"><label>Tool <select id="stageMode"><option value="translate">Move</option><option value="rotate">Rotate</option><option value="scale">Scale</option></select></label><label>Colour <input id="stageColor" type="color" value="#9d87ff"></label><label>Material <select id="stageShader"><option value="standard">Standard</option><option value="metal">Metal</option><option value="matte">Matte</option><option value="wire">Wireframe</option></select></label><label>Background <input type="color" id="stageBg" value="#171222"></label><label>Light <input id="stageLight" type="range" min="0" max="5" value="2" step=".1"></label></div>
    <div class="stageTools"><label>Weather <select id="stageWeather"><option>None</option><option>Dust</option><option>Rain</option><option>Snow</option><option>Mist</option></select></label><label>Environment <select id="stageEnvironment"><option>Studio</option><option>Sunset</option><option>Night</option></select></label><button id="stageSave" class="outline">Save scene</button><button id="stageLoad" class="outline">Load scene</button><button id="stageExport" class="outline">Export JSON</button><button id="stageFull" class="outline">Full window</button><button id="stageFrame" class="primary">Use frame</button></div>
    <canvas id="stageCanvas" class="stageCanvas" width="1280" height="720" aria-label="Interactive 3D scene"></canvas><div class="stageHint">Click object to select · drag to transform on active axis · drag empty area to orbit · scroll to zoom · drop GLB onto stage · scene saved in this browser</div>
  </div>`, true);
  const T = await import('/static/three.module.js');
  if (!document.querySelector('#stageCanvas')) return;
  const editor = $('#stageEditor'), c = $('#stageCanvas');
  const gl = c.getContext('webgl2', {antialias:true,preserveDrawingBuffer:true});
  if (!gl) { editor.innerHTML = '<p>WebGL 2 is required for the 3D Stage.</p>'; return; }
  const renderer = new T.WebGLRenderer({canvas:c,context:gl,antialias:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1,2)); renderer.setSize(1280,720,false);
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(48,1280/720,.05,500);
  camera.position.set(4,3.2,7); camera.lookAt(0,0,0);
  const ambient = new T.HemisphereLight(0xe5ecff,0x474056,1.4), key = new T.DirectionalLight(0xffffff,2);
  key.position.set(4,7,5); scene.add(ambient,key);
  const grid = new T.GridHelper(20,20,0x535a68,0x34363d);scene.add(grid);
  const items=[]; let selected=null, raf=0, orbit=false, dragAxis=null, pointer=null;
  const axes=new T.Group(); scene.add(axes);
  const axisMeshes=[];
  ['x','y','z'].forEach((axis,i)=>{
    const color=[0xff5a65,0x6ee98e,0x69a5ff][i];
    const mesh=new T.Mesh(new T.CylinderGeometry(.045,.045,1.25,12),new T.MeshBasicMaterial({color,depthTest:false}));
    mesh.rotation.set(axis==='z'?Math.PI/2:0,0,axis==='x'?-Math.PI/2:0);
    mesh.position[axis]=.7;mesh.userData.axis=axis;mesh.renderOrder=100;axes.add(mesh);axisMeshes.push(mesh);
  }); axes.visible=false;
  function geometry(type){return ({Cube:()=>new T.BoxGeometry(1.4,1.4,1.4),Sphere:()=>new T.SphereGeometry(.9,32,20),Cylinder:()=>new T.CylinderGeometry(.7,.7,1.5,32),Cone:()=>new T.ConeGeometry(.85,1.7,32),Torus:()=>new T.TorusGeometry(.8,.25,16,64),Plane:()=>new T.PlaneGeometry(2,2),Icosahedron:()=>new T.IcosahedronGeometry(1,1)})[type]?.();}
  function material(color='#9d87ff',shader='standard'){return new T.MeshStandardMaterial({color,metalness:shader==='metal'?.85:0,roughness:shader==='matte'?1:.45,wireframe:shader==='wire',side:T.DoubleSide});}
  function refresh(){const list=$('#stageObjects');list.replaceChildren();items.forEach((o,i)=>{const option=document.createElement('option');option.value=String(i);option.textContent=o.userData.name;list.append(option)});list.value=String(items.indexOf(selected));$('#stageDelete').disabled=!selected;if(selected){const mesh=selected.isMesh?selected:selected.getObjectByProperty('isMesh',true);if(mesh?.material?.color)$('#stageColor').value='#'+mesh.material.color.getHexString();}}
  function select(o){selected=o;axes.visible=!!o;if(o)axes.position.copy(o.position);refresh();}
  function add(type,name){const o=new T.Mesh(geometry(type),material());o.userData={name:name||type+' '+(items.length+1),kind:type};scene.add(o);items.push(o);select(o);return o;}
  function clear(){select(null);for(const o of items.splice(0)){scene.remove(o);o.traverse(n=>{n.geometry?.dispose();if(n.material){(Array.isArray(n.material)?n.material:[n.material]).forEach(m=>m.dispose())}})}refresh();}
  $('#stageAdd').onclick=()=>add($('#stageShape').value);
  $('#stageObjects').onchange=e=>select(items[+e.target.value]||null);
  $('#stageDelete').onclick=()=>{if(!selected)return;const old=selected;select(null);items.splice(items.indexOf(old),1);scene.remove(old);old.traverse(n=>{n.geometry?.dispose();n.material?.dispose?.()});refresh()};
  $('#stageColor').oninput=e=>selected?.traverse(n=>{if(n.isMesh&&n.material?.color)n.material.color.set(e.target.value)});
  $('#stageShader').onchange=e=>selected?.traverse(n=>{if(!n.isMesh)return;const old=n.material;n.material=material('#'+(old?.color?.getHexString()||'9d87ff'),e.target.value);old?.dispose?.()});
  $('#stageBg').oninput=e=>scene.background=new T.Color(e.target.value);
  $('#stageLight').oninput=e=>key.intensity=+e.target.value;
  $('#stageEnvironment').onchange=e=>{const mode=e.target.value;scene.background=new T.Color(mode==='Sunset'?'#684358':mode==='Night'?'#090e21':$('#stageBg').value);ambient.intensity=mode==='Night'?.35:1.4;key.color.set(mode==='Sunset'?'#ffaf80':'#ffffff')};
  $('#stageFull').onclick=()=>document.fullscreenElement?document.exitFullscreen():editor.requestFullscreen();
  $('#stageFrame').onclick=()=>keepCanvas(c,'Stage').catch(report);
  const storageKey=stageKey(project.id);
  function state(){return {version:1,background:'#'+scene.background.getHexString(),light:key.intensity,weather:$('#stageWeather').value,environment:$('#stageEnvironment').value,objects:items.filter(o=>o.userData.kind!=='GLB').map(o=>({kind:o.userData.kind,name:o.userData.name,color:'#'+o.material.color.getHexString(),position:o.position.toArray(),rotation:o.rotation.toArray().slice(0,3),scale:o.scale.toArray()}))};}
  $('#stageSave').onclick=()=>{try{localStorage.setItem(storageKey,JSON.stringify(state()));tell('Scene saved for this project in this browser. Imported GLB meshes are excluded.')}catch(e){report(e)}};
  function load(data){if(data.version!==1||!Array.isArray(data.objects)||data.objects.length>500)throw Error('Invalid scene');clear();for(const v of data.objects){if(!geometry(v.kind))continue;const o=add(v.kind,v.name);o.material.color.set(v.color);o.position.fromArray(v.position);o.rotation.set(...v.rotation);o.scale.fromArray(v.scale)}$('#stageBg').value=data.background;$('#stageBg').dispatchEvent(new Event('input'));$('#stageLight').value=data.light;$('#stageLight').dispatchEvent(new Event('input'));$('#stageWeather').value=data.weather||'None';$('#stageEnvironment').value=data.environment||'Studio';select(items[0]||null)}
  $('#stageLoad').onclick=()=>{try{const raw=localStorage.getItem(storageKey) ?? localStorage.getItem('qbriq.stage.scene.v1');if(!raw)throw Error('No saved scene');load(JSON.parse(raw));tell('Scene loaded')}catch(e){report(e)}};
  $('#stageExport').onclick=()=>{const blob=new Blob([JSON.stringify(state(),null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='qbriq-stage.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)};
  // Import standalone binary glTF geometry. The scene is editable but imported models are not persisted in localStorage.
  async function importGLB(file){
    if(!/\.glb$/i.test(file.name)||file.size>100*1024*1024)throw Error('Use a GLB model smaller than 100 MB');
    const bytes=await file.arrayBuffer(),view=new DataView(bytes);if(view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2)throw Error('Invalid GLB');
    let offset=12,doc=null,bin=null;while(offset+8<=bytes.byteLength){const length=view.getUint32(offset,true),kind=view.getUint32(offset+4,true);offset+=8;if(offset+length>bytes.byteLength)throw Error('Invalid GLB chunk');if(kind===0x4e4f534a)doc=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,offset,length)));if(kind===0x004e4942)bin=bytes.slice(offset,offset+length);offset+=length}
    if(!doc||!bin||!Array.isArray(doc.meshes))throw Error('GLB requires embedded mesh data');
    const components={5120:[Int8Array,1],5121:[Uint8Array,1],5122:[Int16Array,2],5123:[Uint16Array,2],5125:[Uint32Array,4],5126:[Float32Array,4]};const sizes={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
    function accessor(id){const a=doc.accessors[id],v=doc.bufferViews[a.bufferView],info=components[a.componentType],n=sizes[a.type];if(!v||!info||!n||a.sparse)throw Error('Unsupported GLB accessor');const step=v.byteStride||info[1]*n,begin=(v.byteOffset||0)+(a.byteOffset||0),dv=new DataView(bin);const out=new info[0](a.count*n);for(let i=0;i<a.count;i++)for(let j=0;j<n;j++){const at=begin+i*step+j*info[1];if(at+info[1]>bin.byteLength)throw Error('GLB buffer truncated');out[i*n+j]=a.componentType===5126?dv.getFloat32(at,true):a.componentType===5125?dv.getUint32(at,true):a.componentType===5123?dv.getUint16(at,true):a.componentType===5122?dv.getInt16(at,true):a.componentType===5121?dv.getUint8(at):dv.getInt8(at)}return new T.BufferAttribute(out,n,a.normalized||false)}
    const group=new T.Group();group.userData={name:file.name,kind:'GLB'};let count=0;
    for(const m of doc.meshes)for(const prim of m.primitives||[]){if(prim.mode!=null&&prim.mode!==4)continue;if(prim.attributes?.POSITION==null)continue;const geo=new T.BufferGeometry();for(const [from,to] of [['POSITION','position'],['NORMAL','normal'],['TEXCOORD_0','uv'],['COLOR_0','color']])if(prim.attributes[from]!=null)geo.setAttribute(to,accessor(prim.attributes[from]));if(prim.indices!=null)geo.setIndex(accessor(prim.indices));if(!geo.getAttribute('normal'))geo.computeVertexNormals();const pbr=doc.materials?.[prim.material]?.pbrMetallicRoughness;const col=pbr?.baseColorFactor||[.7,.7,.8,1];const mat=new T.MeshStandardMaterial({color:new T.Color().setRGB(col[0],col[1],col[2]),metalness:pbr?.metallicFactor??0,roughness:pbr?.roughnessFactor??.8,side:T.DoubleSide,vertexColors:!!geo.getAttribute('color')});group.add(new T.Mesh(geo,mat));count++}
    if(!count)throw Error('No supported triangle geometry in GLB');scene.add(group);items.push(group);select(group);tell('Imported '+file.name+' ('+count+' meshes). Save scene exports primitives only.');
  }
  $('#stageImport').onclick=()=>$('#stageFile').click();$('#stageFile').onchange=e=>{if(e.target.files[0])importGLB(e.target.files[0]).catch(report);e.target.value=''};
  c.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'};c.ondrop=e=>{e.preventDefault();const file=[...e.dataTransfer.files].find(f=>/\.glb$/i.test(f.name));if(file)importGLB(file).catch(report)};
  const ray=new T.Raycaster(),ndc=new T.Vector2();function hits(e,objects){const rect=c.getBoundingClientRect();ndc.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);ray.setFromCamera(ndc,camera);return ray.intersectObjects(objects,true)}
  c.onpointerdown=e=>{pointer={x:e.clientX,y:e.clientY};const axis=selected&&hits(e,axisMeshes)[0]?.object?.userData.axis;if(axis){dragAxis=axis}else{const hit=hits(e,items)[0];if(hit){let o=hit.object;while(o.parent&&o.parent!==scene)o=o.parent;select(o);dragAxis=$('#stageMode').value==='rotate'?'y':'x'}else orbit=true}c.setPointerCapture(e.pointerId)};
  c.onpointermove=e=>{if(!pointer||!c.hasPointerCapture(e.pointerId))return;const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;pointer={x:e.clientX,y:e.clientY};if(orbit){const a=dx*.007,b=dy*.007;camera.position.applyAxisAngle(new T.Vector3(0,1,0),-a);camera.position.y+=b*camera.position.length();camera.lookAt(0,0,0)}else if(selected&&dragAxis){const mode=$('#stageMode').value,d=(dx-dy)*.008;if(mode==='translate')selected.position[dragAxis]+=d;else if(mode==='rotate')selected.rotation[dragAxis]+=d;else selected.scale[dragAxis]=Math.max(.05,selected.scale[dragAxis]+d);axes.position.copy(selected.position)}};
  c.onpointerup=c.onpointercancel=()=>{pointer=null;dragAxis=null;orbit=false};c.onwheel=e=>{e.preventDefault();camera.position.multiplyScalar(e.deltaY>0?1.08:.92);camera.lookAt(0,0,0)};
  const dustGeo=new T.BufferGeometry(),dustPoints=[];for(let i=0;i<450;i++)dustPoints.push((Math.random()-.5)*20,Math.random()*10-3,(Math.random()-.5)*20);dustGeo.setAttribute('position',new T.Float32BufferAttribute(dustPoints,3));const particles=new T.Points(dustGeo,new T.PointsMaterial({color:0xe3e7ff,size:.045,transparent:true,opacity:.55}));scene.add(particles);
  const resize=()=>{const rect=c.getBoundingClientRect();if(!rect.width||!rect.height)return;const w=Math.min(2200,Math.max(320,Math.round(rect.width*(devicePixelRatio||1)))),h=Math.min(1600,Math.max(240,Math.round(rect.height*(devicePixelRatio||1))));renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()};
  const observer=new ResizeObserver(resize);observer.observe(c);scene.background=new T.Color($('#stageBg').value);add('Cube');resize();
  function frame(t){raf=requestAnimationFrame(frame);const weather=$('#stageWeather').value;particles.visible=weather!=='None'&&weather!=='Mist';scene.fog=weather==='Mist'?new T.FogExp2(scene.background,.085):null;if(particles.visible){const attr=dustGeo.getAttribute('position');const speed=weather==='Rain'?.12:weather==='Snow'?.014:.003;for(let i=0;i<attr.count;i++){let y=attr.getY(i)-speed;if(y< -3)y=7;attr.setY(i,y)}attr.needsUpdate=true;particles.material.size=weather==='Rain'?.025:weather==='Snow'?.09:.035}renderer.render(scene,camera)}raf=requestAnimationFrame(frame);
  cleanup=()=>{cancelAnimationFrame(raf);observer.disconnect();if(document.fullscreenElement===editor)document.exitFullscreen().catch(()=>{});clear();axisMeshes.forEach(m=>{m.geometry.dispose();m.material.dispose()});dustGeo.dispose();particles.material.dispose();renderer.dispose();renderer.forceContextLoss()};
}
async function stage() {
  stop(); await flush();
  sessionStorage.setItem('qbriq.motionStage', JSON.stringify({project:project.id,videos:project.assets.filter(a=>a.kind==='video').map(a=>({id:a.id,name:a.name}))}));
  location.assign('/stage/');
}
Object.assign(handlers, { draw, capture, stage, primitiveStage });
