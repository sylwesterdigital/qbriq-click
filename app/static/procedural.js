'use strict';
// Local clip generator, not a creative export preset. The generated video remains a normal media asset.
const proceduralDefaults={paletteMode:"procedural",paletteSize:8,paletteLock:"yes",post0:0,post1:0,post2:0,post3:0,post4:0,post5:0,post6:0,post7:0,post8:0,post9:0,post10:0,post11:0,post12:0,post13:0,geometry:"off",geoDepthSource:"luminance",geoGrid:64,geoDepth:100,geoSize:80,geoX:25,geoY:-25,geoZ:0,geoOrbit:15,geoZoom:100,geoAudio:50,geoInvert:"no",distortionStrength:100,htSize:100,htAngle:0,htRotation:0,htContrast:100,htThreshold:0,htSoftness:100,htMotion:0,htAudio:45,htOpacity:100,htExposure:0,htSaturation:100,htHue:0,htLow:0,htHigh:100,htPixel:1,htSharp:0,htInk:'source',htBlend:'normal',htInvert:'no',htForeground:'#000000',htBackground:'#ffffff',engine:'graphics',shader:'fluid',halftone:'off',halftonePitch:12,halftoneGrid:'straight',speed:100,scale:100,turbulence:100,mode:'generate',shape:'dot',pattern:'spectrum',reaction:'bands',columns:24,size:70,
  sensitivity:100,opacity:85,foreground:'#d7ff85',accent:'#ff466f',background:'#101115',resolution:'720p',
  seed:42,captions:true,alphabet:'QB RIQ 0123456789 +-*'};
const proceduralChoices={
  shape:[['dot','Dot'],['line','Line'],['square','Square'],['cross','Cross'],['triangle','Triangle'],['diamond','Diamond / rhombus'],['ascii','ASCII characters'],['mixed','Mixed shapes']],
  pattern:[['spectrum','Frequency matrix'],['ripple','Radial ripple'],['wave','Travelling wave'],['scatter','Distributed motion']],
  reaction:[['bands','Frequency bands · bass / mid / treble'],['volume','Volume'],['bass','Bass'],['mid','Midrange'],['top','Treble'],['accent','Transients / rhythmic accents']],
  resolution:[['720p','720p class'],['1080p','Full HD']],
  mode:[['generate','Generate new graphics'],['overlay','Overlay on existing pictures']],
};
let lastProcedural=null, fxSession=null;
function closeProcedural(){if(fxSession)fxSession.close();}
function syncProcedural(){if(fxSession)fxSession.sync();}
const fxSlider=(id,label,min,max,value)=>`<div class="fxParameter" id="fxWrap_${id}"><label for="fx_${id}">${label}</label><div class="fxScrub"><input type="number" class="fxTime" id="fx_${id}" min="${min}" max="${max}" step="1" value="${value}" aria-label="${label}"><button type="button" class="fxGrip" data-fx-scrub="${id}" aria-label="Drag to adjust ${label}">↔</button></div></div>`;
// Incremental drag preserves the value when Shift changes mid-gesture.
function bindFxScrub(grip,input){
  let drag=null;
  const update=value=>{
    const next=Math.round(Math.max(+input.min,Math.min(+input.max,value)));
    if(input.valueAsNumber===next)return;
    input.value=next;input.dispatchEvent(new Event('input',{bubbles:true}));
  };
  grip.addEventListener('pointerdown',e=>{
    if(e.button!==0||input.disabled||drag)return;
    drag={id:e.pointerId,x:e.clientX,value:Number.isFinite(input.valueAsNumber)?input.valueAsNumber:+input.min};
    grip.setPointerCapture(e.pointerId);e.preventDefault();
  });
  grip.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const rate=Math.max(1,(+input.max- +input.min)/180)*(e.shiftKey?.1:1);
    drag.value=Math.max(+input.min,Math.min(+input.max,drag.value+(e.clientX-drag.x)*rate));
    drag.x=e.clientX;update(drag.value);
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])grip.addEventListener(event,e=>{if(drag?.id===e.pointerId)drag=null;});
  grip.addEventListener('keydown',e=>{
    if(input.disabled||!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(e.key))return;
    e.preventDefault();update((Number.isFinite(input.valueAsNumber)?input.valueAsNumber:+input.min)+(['ArrowLeft','ArrowDown'].includes(e.key)?-1:1)*(e.shiftKey?10:1));
  });
}
const fxOptions=(key,value)=>proceduralChoices[key].map(([v,n])=>`<option value="${v}" ${v===value?'selected':''}>${esc(n)}</option>`).join('');
async function proceduralPanel(){
  if(fxSession){closeProcedural();return;}
  stop();
  if(activeJob())return jobPanel();
  const pidBefore=project.id;
  let metal=false; try{metal=(await api("/api/procedural-capabilities")).metal===true;}catch(e){}
  if(project.id!==pidBefore)return;
  const pid=project.id, snapshot=structuredClone(S.shots), idx=pictureIndexAtHead(), clip=S.shots[idx], item=clip&&A[clip.id];
  const test=readExportRange(), head=roundTime(pos), selected=clip?{start:roundTime(clipStart(idx,'video')),duration:clip.duration}:null;
  const scopes={head:{start:head,duration:roundTime(Math.min(120,1200-head,S.duration||8))}};
  if(selected)scopes.clip=selected;
  if(test)scopes.range={start:roundTime(test.start/24),duration:roundTime(test.frames/24)};
  const scope=test?'range':'head';
  const saved=item?.proceduralGeneration||(lastProcedural?.project===pid?lastProcedural.settings:null);
  const defaults={...proceduralDefaults,...saved};
  if(!metal){defaults.engine="graphics";defaults.geometry="off";if(defaults.mode==="distort")defaults.mode="overlay";}
  if(!saved)defaults.mode=clip||test?'overlay':'generate';
  hide();
  const dock=document.createElement('div');dock.id='fxDock';$('#director').append(dock);$('#director').classList.add('fxMode');$('#director .bar h2').textContent='Procedural FX';
  dock.innerHTML=`<form id="proceduralForm" class="stack proceduralForm">
    <div class="fxInspector"><section class="fxGroup"><h3>Range & output</h3><div class="finishGrid">
      <label>Target<select id="fxScope">${Object.keys(scopes).map(k=>`<option value="${k}" ${k===scope?'selected':''}>${({head:'From playhead',clip:'Current clip',range:'Timeline IN / OUT'})[k]}</option>`).join('')}</select></label>
      <label ${metal?'':'hidden'}>Engine<select id="fx_engine"><option value="graphics">Graphics</option>${metal?`<option value="metal" ${defaults.engine==='metal'?'selected':''}>Metal shaders · GPU</option>`:''}</select></label>
      <label>Output<select id="fx_mode">${fxOptions('mode',defaults.mode)}${metal?`<option value="distort" ${defaults.mode==='distort'?'selected':''}>Distort existing pictures</option>`:''}</select></label>
      <label>Start (s)<input type="number" class="fxTime" id="fxStart" min="0" max="1199.9" step=".001"></label>
      <label>Duration (s)<input type="number" class="fxTime" id="fxDuration" min=".1" max="120" step=".001"></label>
    </div>
    </section><section id="fxMetalControls" class="fxGroup"><h3>Shader</h3><div class="finishGrid">
      <label>Shader<select id="fx_shader">${['fluid','swirl','waves','fractal','tunnel','kaleidoscope','plasma','vortex','fire','cycle','source'].map(v=>`<option value="${v}" ${v===defaults.shader?'selected':''}>${v==='source'?'Source only':v==='cycle'?'Continuous transitions':v[0].toUpperCase()+v.slice(1)}</option>`).join('')}</select></label>
      ${fxSlider("distortionStrength","Distortion strength (%)",0,300,defaults.distortionStrength)}
      ${[['speed','Speed (%)',0],['scale','Scale (%)',10],['turbulence','Turbulence (%)',0]].map(([id,label,min])=>fxSlider(id,label,min,400,defaults[id])).join('')}
    </div>
    </section><section id="fxPaletteControls" class="fxGroup"><h3>Source palette</h3><div class="finishGrid"><label>Colours<select id="fx_paletteMode">${[["procedural","Procedural / unchanged"],["nearest","Extracted palette"],["gradient","Source gradient"],["mono","Monochrome"]].map(([v,n])=>`<option value="${v}" ${v===defaults.paletteMode?"selected":""}>${n}</option>`).join("")}</select></label>${fxSlider("paletteSize","Palette colours",2,32,defaults.paletteSize)}<label>Lock first frame<select id="fx_paletteLock"><option value="yes">Yes</option><option value="no" ${defaults.paletteLock==="no"?"selected":""}>No</option></select></label></div></section><section id="fxGeometryControls" class="fxGroup"><h3>3D pixel geometry</h3><div class="finishGrid">
<label>Geometry<select id="fx_geometry">${[['off','Off'],['points','Point cloud'],['voxels','Voxels'],['mesh','Surface mesh'],['columns','Extruded columns'],['spheres','Spheres'],['ribbons','Ribbons']].map(([v,n])=>`<option value="${v}" ${v===defaults.geometry?'selected':''}>${n}</option>`).join('')}</select></label>
<div id="fxGeometryExtra" class="finishGrid"><label>Depth source<select id="fx_geoDepthSource">${['luminance','red','green','blue','noise','audio'].map(v=>`<option ${v===defaults.geoDepthSource?'selected':''}>${v}</option>`).join('')}</select></label>
${[['geoGrid','Grid columns',8,128],['geoDepth','Depth (%)',0,300],['geoSize','Object size (%)',5,100],['geoX','Tilt (°)',-180,180],['geoY','Yaw (°)',-180,180],['geoZ','Roll (°)',-180,180],['geoOrbit','Orbit (°/s)',-180,180],['geoZoom','Zoom (%)',25,200],['geoAudio','Audio depth (%)',0,200]].map(([id,label,min,max])=>fxSlider(id,label,min,max,defaults[id])).join('')}
<label>Invert depth<select id="fx_geoInvert"><option value="no">No</option><option value="yes" ${defaults.geoInvert==='yes'?'selected':''}>Yes</option></select></label></div></div>
</section><section id="fxHalftoneControls" class="fxGroup"><h3>Halftone</h3><div class="finishGrid">
      <label>Halftone<select id="fx_halftone">${['off','dot','square','diamond','triangle','cross','plus','star','glyph'].map(v=>`<option value="${v}" ${v===defaults.halftone?'selected':''}>${v[0].toUpperCase()+v.slice(1)}</option>`).join('')}</select></label>
      ${fxSlider("halftonePitch","Pitch (px at 720p)",2,80,defaults.halftonePitch)}
      <label id="fxGridWrap">Grid<select id="fx_halftoneGrid">${['straight','offset'].map(v=>`<option value="${v}" ${v===defaults.halftoneGrid?'selected':''}>${v}</option>`).join('')}</select></label><div id="fxHalftoneExtra" class="finishGrid">${fxSlider("htSize","Mark size (%)",0,200,defaults.htSize)}${fxSlider("htAngle","Grid angle (\u00b0)",-180,180,defaults.htAngle)}${fxSlider("htRotation","Mark rotation (\u00b0)",-180,180,defaults.htRotation)}${fxSlider("htContrast","Contrast (%)",0,300,defaults.htContrast)}${fxSlider("htThreshold","Threshold (%)",0,100,defaults.htThreshold)}${fxSlider("htSoftness","Softness (%)",0,400,defaults.htSoftness)}${fxSlider("htMotion","Rotation speed (\u00b0/s)",-360,360,defaults.htMotion)}${fxSlider("htAudio","Audio size (%)",0,200,defaults.htAudio)}${fxSlider("htOpacity","Halftone opacity (%)",0,100,defaults.htOpacity)}${fxSlider("htExposure","Exposure (\u00d70.01 EV)",-300,300,defaults.htExposure)}${fxSlider("htSaturation","Saturation (%)",0,300,defaults.htSaturation)}${fxSlider("htHue","Hue (\u00b0)",-180,180,defaults.htHue)}${fxSlider("htLow","Colour low (%)",0,99,defaults.htLow)}${fxSlider("htHigh","Colour high (%)",1,100,defaults.htHigh)}${fxSlider("htPixel","Pixelation (px)",1,80,defaults.htPixel)}${fxSlider("htSharp","Sharpness (%)",0,400,defaults.htSharp)}<label>Ink<select id="fx_htInk">${["source", "custom", "mono"].map(v=>`<option value="${v}" ${v===defaults.htInk?'selected':''}>${v}</option>`).join('')}</select></label><label>Blend<select id="fx_htBlend">${["normal", "multiply", "screen"].map(v=>`<option value="${v}" ${v===defaults.htBlend?'selected':''}>${v}</option>`).join('')}</select></label><label>Invert<select id="fx_htInvert">${["no", "yes"].map(v=>`<option value="${v}" ${v===defaults.htInvert?'selected':''}>${v}</option>`).join('')}</select></label><label>Ink colour<input type="color" id="fx_htForeground" value="${esc(defaults.htForeground)}"></label><label>Paper colour<input type="color" id="fx_htBackground" value="${esc(defaults.htBackground)}"></label></div>
    </div>
    </section><section id="fxPostControls" class="fxGroup"><h3>Post-processing FX</h3><div class="finishGrid">${fxSlider("post0","Chromatic aberration (%)",0,100,defaults.post0)}${fxSlider("post1","Lens distortion (%)",0,100,defaults.post1)}${fxSlider("post2","Prismatic refraction (%)",0,100,defaults.post2)}${fxSlider("post3","Bloom and halation (%)",0,100,defaults.post3)}${fxSlider("post4","Colorama (%)",0,100,defaults.post4)}${fxSlider("post5","Emboss (%)",0,100,defaults.post5)}${fxSlider("post6","Solarisation (%)",0,100,defaults.post6)}${fxSlider("post7","Liquid chrome (%)",0,100,defaults.post7)}${fxSlider("post8","Contour mapping (%)",0,100,defaults.post8)}${fxSlider("post9","Posterisation (%)",0,100,defaults.post9)}${fxSlider("post10","Slit scan (%)",0,100,defaults.post10)}${fxSlider("post11","Recursive feedback (%)",0,100,defaults.post11)}${fxSlider("post12","Pixel sorting (%)",0,100,defaults.post12)}${fxSlider("post13","Temporal echo (%)",0,100,defaults.post13)}</div></section><section class="fxGroup"><h3>Motion & appearance</h3><div class="finishGrid">
      <label id="fxShapeWrap">Shape<select id="fx_shape">${fxOptions('shape',defaults.shape)}</select></label>
      <label id="fxPatternWrap">Pattern<select id="fx_pattern">${fxOptions('pattern',defaults.pattern)}</select></label>
      <label>Audio reaction<select id="fx_reaction">${fxOptions('reaction',defaults.reaction)}</select></label>
      <label>Resolution<select id="fx_resolution">${fxOptions('resolution',defaults.resolution)}</select></label>
      ${[['columns','Grid columns',4,64],['size','Shape size (%)',10,100],['sensitivity','Sensitivity (%)',0,200],['opacity','Overlay opacity (%)',10,100],['seed','Seed',0,4294967295]].map(([id,label,min,max])=>id==="seed"?`<label id="fxWrap_seed">Seed<input class="fxTime" type="number" id="fx_seed" min="0" max="4294967295" step="1" value="${defaults.seed}"></label>`:fxSlider(id,label,min,max,defaults[id])).join('')}
    </div>
    <div class="fxColours" id="fxColours">${[['foreground','Foreground'],['accent','Accent'],['background','Background']].map(([id,label])=>`<label id="fxWrap_${id}">${label}<input type="color" id="fx_${id}" value="${esc(defaults[id])}"></label>`).join('')}</div>
    <label id="fxAlphabetLabel">ASCII character set<input id="fx_alphabet" maxlength="120" value="${esc(defaults.alphabet)}"></label>
    <label class="captionCheck" id="fxCaptionWrap"><input type="checkbox" id="fx_captions" ${defaults.captions?'checked':''}>React to timed caption words</label>
    <small id="fxCaptionStatus"></small></section></div>
    <div class="fxFooter"><div id="fxNotice" role="status" class="small"></div>
    <div class="actions"><button type="button" class="subtle" id="fxClose">Close</button><button id="fxRender" type="submit" class="primary">${icon('Sparkles')}Render local clip</button></div>
    </div>
  </form>`;
  const select=$('#fxScope'), mode=$('#fx_mode'), start=$('#fxStart'), duration=$('#fxDuration'), button=$('#fxRender');
  const toolbar=document.createElement('div');toolbar.id='fxViewerTools';toolbar.innerHTML='<button type="button" class="subtle compact" id="fxCompare">Original</button><small id="fxPreviewStatus" role="status">Preparing preview…</small>';$('#view .bar').append(toolbar);
  const frames=document.createElement('div');frames.id='fxFrames';$('#frame').append(frames);
  let compare=false;
  $('#fxCompare').onclick=()=>{compare=!compare;frames.hidden=compare||frames.classList.contains('stale')||playing;$('#fxCompare').textContent=compare?'Show FX':'Original';};
  $('#fxClose').onclick=closeProcedural;
  for(const group of dock.querySelectorAll('.fxGroup')){const heading=group.querySelector('h3');const details=document.createElement('details');details.className='fxGroup';details.open=heading.textContent==='Shader'||heading.textContent==='Range & output';const summary=document.createElement('summary');summary.textContent=heading.textContent;details.append(summary);heading.remove();while(group.firstChild)details.append(group.firstChild);if(group.id)details.id=group.id;group.replaceWith(details);}
  const extra=$('#fxHalftoneExtra');for(const [title,ids] of [['Geometry',['htSize','htAngle','htRotation']],['Tone & texture',['htContrast','htThreshold','htSoftness','htExposure','htPixel','htSharp','htInvert']],['Colour',['htSaturation','htHue','htLow','htHigh','htInk','htForeground','htBackground']],['Motion & blend',['htMotion','htAudio','htOpacity','htBlend']]]){const group=document.createElement('details');group.className='fxSubgroup';const summary=document.createElement('summary');summary.textContent=title;group.append(summary);const grid=document.createElement('div');grid.className='finishGrid';group.append(grid);for(const id of ids){const el=$('#fxWrap_'+id)||$('#fx_'+id).closest('label');grid.append(el);}extra.append(group);}

  for(const grip of document.querySelectorAll('#proceduralForm [data-fx-scrub]')){
    bindFxScrub(grip,$('#fx_'+grip.dataset.fxScrub));
  }
  const previewStatus=$('#fxPreviewStatus');
  let timer, running=false, generation=0, queued=null, closed=false;
  let lastHead=pos, previewUrl=null, headDuration=scopes.head.duration;
  fxSession={close(){closed=true;clearTimeout(timer);if(previewUrl)URL.revokeObjectURL(previewUrl);frames.remove();toolbar.remove();dock.remove();$('#director').classList.remove('fxMode');fxSession=null;imageDirectorKey='';imageDirector();},sync(){if(project.id!==pid){closeProcedural();return;}if(pictureSignature(snapshot)!==pictureSignature(S.shots)){closeProcedural();return;}if(playing){frames.hidden=true;return;}if(Math.abs(pos-lastHead)>.001){lastHead=pos;if(select.value==='head'){start.value=roundTime(pos);duration.value=roundTime(Math.max(.1,Math.min(headDuration,total()-pos)));}if(select.value==='clip'){const i=pictureIndexAtHead();if(i>=0){start.value=roundTime(clipStart(i,'video'));duration.value=S.shots[i].duration;}}refresh();}else if(frames.firstChild&&!frames.classList.contains('stale'))frames.hidden=compare;}};
  async function runPreview(){
    if(closed||running||!queued)return;
    const request=queued;queued=null;running=true;
    previewStatus.textContent='Rendering animated preview…';
    try{
      const result=await api('/api/projects/'+pid+'/procedural-preview','POST',request.payload);
      if(!closed&&project.id===pid&&request.generation===generation){
        const video=document.createElement('video');const bytes=Uint8Array.from(atob(result.video),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}));video.muted=true;video.loop=true;video.autoplay=true;video.playsInline=true;video.onloadeddata=()=>{if(closed||request.generation!==generation){URL.revokeObjectURL(url);return;}if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=url;frames.replaceChildren(video);frames.classList.remove('stale');frames.hidden=compare||playing;previewStatus.textContent='FX preview · '+result.seconds.toFixed(2)+' s';video.play().catch(()=>{previewStatus.textContent='Preview paused · playback blocked';});};video.onerror=()=>{URL.revokeObjectURL(url);if(!closed)previewStatus.textContent='Preview playback failed';};
        video.src=url;video.load();
      }
    }catch(e){if(!closed&&project.id===pid&&request.generation===generation)previewStatus.textContent=e.message;}
    finally{running=false;if(queued&&!closed)runPreview();}
  }
  function schedulePreview(valid,settings,a,d){
    generation++;clearTimeout(timer);queued=null;frames.classList.add('stale');frames.hidden=true;frames.replaceChildren();if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null;}
    if(!valid){previewStatus.textContent='Choose a valid range to preview.';return;}
    const sample=roundTime(Math.max(0,pos));const length=Math.min(.75,settings.mode==='generate'?1200-sample:total()-sample);if(length<.1){previewStatus.textContent='No picture at playhead';return;}const request={generation,payload:{settings,start:sample,duration:length,state:structuredClone(S)}};
    previewStatus.textContent='Settings changed · updating preview…';
    timer=setTimeout(()=>{queued=request;runPreview();},180);
  }

  function syncScope(){
    const i=pictureIndexAtHead();const s=select.value==='head'?{start:roundTime(pos),duration:Math.max(.1,Math.min(headDuration,total()-pos))}:select.value==='clip'&&i>=0?{start:roundTime(clipStart(i,'video')),duration:S.shots[i].duration}:scopes[select.value];
    start.value=s.start;duration.value=s.duration;
    start.readOnly=duration.readOnly=select.value!=='head';
    if(+start.value+ +duration.value>total()+.00001)mode.value='generate';
    refresh();
  }
  function readSettings(){
    const settings={};
    for(const key of Object.keys(proceduralDefaults)){
      const el=$('#fx_'+key);
      settings[key]=typeof proceduralDefaults[key]==='number'?el.valueAsNumber:typeof proceduralDefaults[key]==='boolean'?el.checked:el.value;
    }
    return settings;
  }
  function refresh(){
    const isMetal=$('#fx_engine').value==='metal';
    const distort=mode.querySelector('option[value="distort"]');if(distort)distort.hidden=distort.disabled=!isMetal;
    if(!isMetal&&mode.value==='distort')mode.value='overlay';
    if(!isMetal)$('#fx_geometry').value='off';
    if(isMetal&&$('#fx_geometry').value!=='off'&&mode.value==='generate')mode.value='distort';
    const a=roundTime(start.valueAsNumber),d=roundTime(duration.valueAsNumber),s=readSettings();
    $('#fxMetalControls').hidden=!isMetal;$('#fxPaletteControls').hidden=!isMetal||s.mode==='generate';
    $('#fxPostControls').hidden=!isMetal;$('#fxGeometryControls').hidden=!isMetal;$('#fxGeometryExtra').hidden=s.geometry==='off';
    if(s.geometry!=='off')$('#fxMetalControls').hidden=true;
    $('#fxHalftoneControls').hidden=!isMetal;
    $('#fxHalftoneExtra').hidden=s.halftone==='off';
    $('#fxWrap_halftonePitch').hidden=$('#fxGridWrap').hidden=s.halftone==='off';
    $('#fxCaptionStatus').hidden=isMetal;
    $('#fx_halftonePitch').disabled=$('#fx_halftoneGrid').disabled=!isMetal||s.halftone==='off';
    for(const id of ['fxShapeWrap','fxPatternWrap','fxWrap_columns','fxWrap_size','fxWrap_seed','fxCaptionWrap'])$('#'+id).hidden=isMetal;
    $('#fxColours').hidden=isMetal;$('#fxWrap_foreground').hidden=$('#fxWrap_accent').hidden=isMetal;
    $('#fxWrap_distortionStrength').hidden=!isMetal||s.mode!=='distort'||s.shader==='source';$('#fxWrap_opacity').hidden=s.mode!=='overlay';$('#fxWrap_background').hidden=s.mode!=='generate'||isMetal; if(isMetal&&s.geometry!=='off')$('#fxWrap_background').hidden=false;
    $('#fxAlphabetLabel').hidden=isMetal||!['ascii','mixed'].includes(s.shape);
    const captions=usableCaptions();
    $('#fxCaptionStatus').textContent=isMetal?'Metal uses audio modulation; caption glyphs are available in Graphics.':s.captions?(captions.length?'Words follow saved caption intervals; word timing is distributed inside each caption.':'No aligned captions; audio reaction still works.'):'Caption reaction off.';
    let note=timecode(a)+' – '+timecode(a+d)+' · '+d.toFixed(3)+' s · 24 fps · local render, no API charges';
    let valid=Object.values(s).every(v=>typeof v!=='number'||Number.isFinite(v))&&Array.from(document.querySelectorAll('#proceduralForm .fxParameter input')).every(el=>el.validity.valid)&&Number.isFinite(a)&&Number.isFinite(d)&&a>=0&&d>=.1&&d<=120&&a+d<=1200.00001;
    if(s.htLow>=s.htHigh||(isMetal&&s.shader==='source'&&(s.mode==='generate'||(s.halftone==='off'&&s.geometry==='off'&&!Array.from({length:14},(_,i)=>s['post'+i]).some(Boolean)))))valid=false;
    if(!valid)note='Choose a 0.1–120 second range inside the 20-minute timeline.';
    if(s.mode!=='generate'&&a+d>total()+.00001){valid=false;note='Overlay needs existing picture footage across this range. Choose Generate instead.';}
    if(valid)try{artworkSequence(snapshot,[{start:a,end:a+d}],new Map([[0,'generated']]),null);}catch(e){valid=false;note=e.message;}
    button.disabled=!valid||!!activeJob();
    $('#fxNotice').textContent=note;
    for(const [key,value] of Object.entries(s)){const out=$('#fxValue_'+key);if(out)out.textContent=value;}
    schedulePreview(valid,s,a,d);
  }
  select.onchange=syncScope;
  $('#proceduralForm').oninput=e=>{if(e.target===duration&&select.value==='head')headDuration=+duration.value;refresh();};
  syncScope();
  $('#proceduralForm').onsubmit=async e=>{
    e.preventDefault();
    if(button.disabled||activeJob())return;
    if(project.id!==pid||pictureSignature(snapshot)!==pictureSignature(S.shots))return tell('Picture track changed. Reopen Procedural FX.');
    const settings=readSettings(), a=roundTime(start.valueAsNumber),d=roundTime(duration.valueAsNumber);
    button.disabled=true;button.textContent='Queuing local render…';
    try{
      await flush();if(project.id!==pid)return;
      const r=await api(endpoint('/jobs'),'POST',{kind:'procedural',id:uid(),revision:project.revision,
        timeline:snapshot,start:a,duration:d,settings});
      if(project.id!==pid)return;
      lastProcedural={project:pid,settings};
      pending.add(r.id);closeProcedural();tell('Procedural clip queued · follow progress in Jobs.');await poll();
    }catch(ex){report(ex);button.disabled=false;button.textContent='Render local clip';}
  };
}
const proceduralCaptionKey=rows=>JSON.stringify((rows||[]).map(c=>[+c.start,+c.end,c.text]));
function proceduralTargetMatches(task){
  return task?.project===project.id&&task.ratio===S.ratio&&pictureSignature(task.timeline)===pictureSignature(S.shots)&&
    pictureSignature(task.music)===pictureSignature(S.music)&&
    (!task.settings.captions||proceduralCaptionKey(task.captions)===proceduralCaptionKey(usableCaptions()))&&
    task.placement?.[task.index]?.slot==='generated';
}
async function placeProcedural(result){
  const task=result.task, item=A[result.output];
  if(result.status!=='completed'||item?.kind!=='video'||!proceduralTargetMatches(task))return false;
  const pid=project.id,gap=task.placement.some(c=>c.slot==='gap')?await getTimelineGap(pid):null;
  if(project.id!==pid||!proceduralTargetMatches(task)||item.duration+.003<task.duration)return false;
  const next=task.placement.map(({slot,...clip})=>slot?{...clip,id:slot==='gap'?gap:item.id}:clip);
  if(!next.every(c=>A[c.id]))return false;
  if(modal.open&&body.dataset.jobs)hide();
  stop();imageDirectorMode='selection';imageDirectorKey='';
  edit('Placed procedural graphics',()=>{
    S.shots=next;lane='video';selected=task.index;pos=task.start;multiClips.clear();selectionAnchor=-1;
  });
  tell('Procedural clip placed at '+timecode(pos)+' · Undo restores the previous cut.');
  return true;
}
async function proceduralJob(button){
  const pid=project.id,result=await api(endpoint('/jobs/'+button.dataset.job+'/procedural'));
  if(project.id!==pid)return;
  hide();
  if(!await placeProcedural(result)){
    tell('The original range or soundtrack changed. The clip remains available in Media.');
    if(result.output)inspect(result.output);
  }
}
Object.assign(handlers,{procedural:proceduralPanel,proceduralJob});
