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
async function stage() {
  stop();
  show(
    '3D stage',
    `<div class="toolbar"><select aria-label="Geometry" id="geometry"><option>Knot</option><option>Sphere</option><option>Icosahedron</option><option>Cube</option><option>Ring</option></select>
 <input class="swatch" id="surface" type="color" value="#9d87ff" title="Object colour"><input class="swatch" id="bg" type="color" value="#171222" title="Background colour">
 <label>Scale <input type="range" id="scale" min="35" max="165" value="95"></label><div class="spacer"></div><label class="switchLabel"><input type="checkbox" id="spin" checked><span class="switch"></span>Spin</label></div>
 ${canvasMarkup()}<div class="actions"><small>Drag to rotate · Shift-drag to move</small><div class="spacer"></div><button id="rec" class="outline">Record</button><button id="snapshot" class="primary">Use frame</button></div>`,
    true,
  );
  const c = $('#art'),
    T = await import('/static/three.module.js');
  if (!c.isConnected) return;
  const ctx = c.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
  if (!ctx) {
    body.innerHTML =
      '<p>WebGL 2 is unavailable. Enable browser hardware acceleration to use this stage.</p>';
    return;
  }
  const render = new T.WebGLRenderer({
    canvas: c,
    context: ctx,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  render.setSize(c.width, c.height, false);
  render.toneMapping = T.ACESFilmicToneMapping;
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(36, c.width / c.height, 0.1, 60);
  cam.position.z = 6 / Math.min(1, cam.aspect);
  const mat = new T.MeshPhysicalMaterial({
    color: $('#surface').value,
    roughness: 0.27,
    metalness: 0.36,
    clearcoat: 0.7,
  });
  const mesh = new T.Mesh(new T.TorusKnotGeometry(0.92, 0.29, 220, 36), mat);
  mesh.rotation.set(0.35, 0.4, 0.12);
  scene.add(mesh);
  scene.add(new T.HemisphereLight(0xcbd4ff, 0x928698, 1.5));
  for (const [color, intensity, x, y, z] of [
    [0xffede3, 3, 2, 4, 3],
    [0x45cefc, 5, -3, -2, 0],
    [0xff7a66, 6, 3, 1, -3],
  ]) {
    const light = new T.DirectionalLight(color, intensity);
    light.position.set(x, y, z);
    scene.add(light);
  }
  $('#geometry').onchange = (e) => {
    mesh.geometry.dispose();
    mesh.geometry = {
      Knot: () => new T.TorusKnotGeometry(0.92, 0.29, 220, 36),
      Ring: () => new T.TorusGeometry(1, 0.32, 46, 120),
      Sphere: () => new T.SphereGeometry(1.2, 80, 60),
      Cube: () => new T.BoxGeometry(1.7, 1.7, 1.7),
      Icosahedron: () => new T.IcosahedronGeometry(1.4, 0),
    }[e.target.value]();
  };
  c.onpointerdown = (e) => c.setPointerCapture(e.pointerId);
  c.onpointermove = (e) => {
    if (!c.hasPointerCapture(e.pointerId)) return;
    if (e.shiftKey) {
      mesh.position.x += 0.008 * e.movementX;
      mesh.position.y -= 0.008 * e.movementY;
    } else {
      mesh.rotation.y += 0.012 * e.movementX;
      mesh.rotation.x += 0.012 * e.movementY;
    }
  };
  let last = performance.now(),
    raf;
  function display(t) {
    if ($('#spin').checked) mesh.rotation.y += 0.00062 * (t - last);
    last = t;
    mesh.scale.setScalar(+$('#scale').value / 100);
    mat.color.set($('#surface').value);
    render.setClearColor($('#bg').value);
    render.render(scene, cam);
    raf = requestAnimationFrame(display);
  }
  display(last);
  const finish = c.captureStream ? recorder(c.captureStream(24), $('#rec'), 'Stage') : () => {};
  if (!c.captureStream) $('#rec').hidden = true;
  cleanup = () => {
    cancelAnimationFrame(raf);
    finish();
    mesh.geometry.dispose();
    mat.dispose();
    render.dispose();
    render.forceContextLoss();
  };
  $('#snapshot').onclick = () => keepCanvas(c, 'Stage').catch(report);
}
Object.assign(handlers, { draw, capture, stage });
