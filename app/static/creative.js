'use strict';
// One-off render treatments. The timeline itself is never rewritten.
const finishFlags=['drift','pulse','shake','colour','glitch','bassBoost','compress','echo'];
const finishPreset=(strength,extra={})=>({...Object.fromEntries(finishFlags.map(k=>[k,false])),
  strength,grade:'original',scan:'off',scanDepth:16,scanRate:100,engine:'standard',resolution:'720p',transition:'none',transitionSeconds:.65,...extra});
const finishPresets={
  clean:finishPreset(0),
  drift:finishPreset(25,{drift:true,transition:'fade'}),
  pulse:finishPreset(50,{pulse:true,transition:'fade'}),
  kinetic:finishPreset(75,{pulse:true,transition:'fade',grade:'warm'}),
  spectral:finishPreset(100,{pulse:true,colour:true,glitch:true,transition:'fade',grade:'cyberpunk'}),
  datamosh:finishPreset(75,{resolution:'1080p'}),
  redline:finishPreset(135,{colour:true,glitch:true,engine:'redline',resolution:'1080p',grade:'redline',scan:'auto'}),
};
const finishNames={clean:'Clean · original timeline',drift:'Cinematic Drift · subtle',pulse:'Pulse · moderate',
  kinetic:'Kinetic · energetic',spectral:'Spectral · intense',redline:'Redline · extreme',datamosh:'Datamosh · motion transfer',custom:'Custom'};
const finishDescriptions={
  clean:'Original timing, framing and audio. No creative effects.',
  drift:'Slow centred cinematic zoom, with gentle dissolves.',
  pulse:'Smooth, centred zoom responding to bass and volume. Dissolves at cuts.',
  kinetic:'Stronger centred bass-driven zoom, warm grading and dissolves.',
  spectral:'Electric cyan grade, midrange hue modulation and audio-triggered chromatic glitch.',
  datamosh:'Real predictive-frame motion transfer within clips and across cuts. Intensity controls recovery time; no zoom or shake. Full HD by default.',
  redline:'Reference REDLINE mixer: vermilion/black and CRT palettes, rhythmic micro-edits, vandalizer tears and true wave, radial and fluid slit-scan. Full HD by default.',
  custom:'Choose and combine the effects below.',
};
const artNames={art_bitplane:'Bitplane',art_echo:'Temporal echo',art_lag:'Lag trails',art_jet:'Jet colour',art_pseudo:'Pseudocolour',art_difference:'Temporal difference',art_xor:'Temporal XOR',art_rainbow:'Rainbow trails',art_color:'Channel remix'};
for(const [key,name] of Object.entries(artNames)){
  finishPresets[key]=finishPreset(75,{resolution:'1080p'});
  finishNames[key]='Art School · '+name;
  finishDescriptions[key]=name+' · native FFmpeg treatment. Intensity adjusts the effect; no added camera movement. Temporal effects reset at shot boundaries.';
}
const continuumNames={continuum_flow:'Liquid Continuum',continuum_loom:'Time Loom',continuum_trace:'Contour Imprint'};
const continuumControls=[['memory','Temporal memory (s)',.25,3,.25],['motion','Flow speed',.25,2,.25],['fidelity','Source fidelity (%)',0,100,5],['reactivity','Sound response (%)',0,100,5]];
for(const [key,name] of Object.entries(continuumNames)){
  finishPresets[key]=finishPreset(100,{resolution:'1080p',memory:1.5,motion:1,fidelity:35,reactivity:65});
  finishNames[key]='Continuous · '+name;
}
Object.assign(finishDescriptions,{
  continuum_flow:'Fluid image material flows through a slow, audio-driven field and retains colour and texture from previous shots.',
  continuum_loom:'Moving folds weave earlier and current frames together across cuts, with a continuously evolving temporal map.',
  continuum_trace:'Luminous contours and texture trails move across the entire cut. Original source colours remain visible.'
});
const exportMetalNames=['Chromatic aberration','Lens distortion','Prismatic refraction','Bloom and halation','Colorama','Emboss','Solarisation','Liquid chrome','Contour mapping','Posterisation','Slit scan','Recursive feedback','Pixel sorting','Temporal echo'];
let finishDraft=null;
function creativeExportUI(draft=null) {
  const saved=draft||S.exportStyle||{...finishPresets.clean,preset:'clean',seed:42};
  // Named presets use their current defaults, even when an older project
  // saved a preset that used to include shake. Preserve explicit custom choices.
  const defaults=finishPresets[saved.preset]||finishPresets.pulse;
  finishDraft=structuredClone(saved.preset==='custom'?{...defaults,...saved}:
    {...defaults,preset:saved.preset,seed:saved.seed??42,
      strength:saved.strength??defaults.strength,transitionSeconds:saved.transitionSeconds??defaults.transitionSeconds,
      resolution:saved.resolution??defaults.resolution,scanDepth:saved.scanDepth??defaults.scanDepth,scanRate:saved.scanRate??defaults.scanRate});
  if(saved.preset in continuumNames)for(const [key] of continuumControls)finishDraft[key]=saved[key]??defaults[key];
  return `<section class="creativeExport">
    <div class="row"><h3>Export treatment</h3><div class="spacer"></div><span class="small">Local render</span></div>
    <label class="finishSelect"><span class="srOnly">Creative export preset</span><select id="exportPreset">${Object.entries(finishNames).map(([v,n])=>`<option value="${v}" ${finishDraft.preset===v?'selected':''}>${n}</option>`).join('')}</select></label>
    <p class="small" id="finishDescription"></p>
    <div id="finishOptions" hidden>
      <div class="row finishStrength"><label for="finishStrength">Intensity</label><input id="finishStrength" type="range" min="10" max="150" step="5"><output id="finishStrengthValue"></output></div>
      <label>Export resolution<select id="fin_resolution"><option value="720p">720p class</option><option value="1080p">1080p class · Full HD</option></select></label>
      <div class="finishSeed"><label>Seed<input id="finishSeed" type="number" min="0" max="4294967295" step="1" value="42"></label><button type="button" id="shuffleFinish" class="outline compact" title="Choose a new random seed">${icon('Repeat2')}Randomise</button></div>
      <div id="finishContinuum" hidden><div class="finishGrid">
        ${continuumControls.map(([key,label,min,max,step])=>`<label>${label}<input id="cont_${key}" type="number" min="${min}" max="${max}" step="${step}"></label>`).join('')}
      </div></div>
      <button class="outline compact" id="customiseFinish" type="button">${icon('SlidersHorizontal')}Customise this preset</button>
      <div id="finishCustom" hidden>
        <h4>Motion & optical effects</h4>
        <label>Render engine<select id="fin_engine"><option value="standard">Standard</option><option value="redline">REDLINE reference mixer</option></select></label>
        <div class="finishChecks">
          ${[['drift','Centred slow zoom (without pulse)'],['pulse','Bass & volume pulse'],['shake','Treble shake (intentional movement)'],['colour','Colour modulation'],['glitch','Chromatic glitch']].map(([k,n])=>`<label class="captionCheck"><input type="checkbox" id="fin_${k}">${n}</label>`).join('')}
        </div>
        <div class="finishGrid">
          <label>Colour grade<select id="fin_grade"><option value="original">Original source colours</option><option value="redline">REDLINE · vermilion / CRT / silver</option><option value="warm">Cinematic warm</option><option value="cyberpunk">Cyberpunk cyan</option><option value="matrix">Matrix green</option><option value="noir">Noir</option></select></label>
          <label>Slit-scan<select id="fin_scan"><option value="off">Off</option><option value="auto">Auto · vary direction</option><option value="rows">Rows · temporal sweep</option><option value="columns">Columns · temporal sweep</option><option value="wave">Wave · moving folds</option><option value="radial">Radial · outward time map</option><option value="fluid">Fluid · animated time map</option></select></label>
          <label>Scan spread (frames)<input id="fin_scanDepth" type="number" min="1" max="32" step="1"></label>
          <label>Scan coverage (%)<input id="fin_scanRate" type="number" min="0" max="100" step="1"></label>
          <label>Transitions<select id="fin_transition"><option value="none">Hard cuts</option><option value="fade">Crossfade</option><option value="random">Seeded mix</option><option value="wipe">Wipes</option><option value="slide">Slides</option></select></label>
          <label>Transition (s)<input id="finishSeconds" type="number" min=".15" max="1.5" step=".05"></label>
        </div>
        <details id="finishMetal"><summary>Metal post-processing FX</summary><p class="small" id="finishMetalStatus">Checking local Metal support…</p><div class="finishGrid">${exportMetalNames.map((name,i)=>`<label>${name} (%)<input id="fin_post${i}" type="number" min="0" max="100" step="1" value="0" disabled></label>`).join('')}</div></details>
        <h4>Audio finishing <span class="small">Optional</span></h4>
        <div class="finishChecks">
          ${[['bassBoost','Bass boost'],['compress','Dynamic compression'],['echo','Short echo']].map(([k,n])=>`<label class="captionCheck"><input type="checkbox" id="fin_${k}">${n}</label>`).join('')}
        </div>
      </div>
      <p class="small" id="finishSafety">Effects follow the mixed soundtrack. Shot order, duration and audio stay intact. The REDLINE reference mixer and temporal scans require a local C++17 compiler.</p>
    </div></section>`;
}
function initCreativeExport() {
  const preset=$('#exportPreset');
  if(!preset)return;
  const metalPanel=$('#finishMetal');
  if(metalPanel && typeof api==='function') Promise.resolve().then(()=>api('/api/procedural-capabilities')).then(c=>{
    if(!metalPanel.isConnected)return;
    metalPanel.querySelector('#finishMetalStatus').textContent=c.metal?'Applied across the complete selected range, including cuts.':'Metal is unavailable on this host.';
    metalPanel.querySelectorAll('input').forEach(el=>el.disabled=!c.metal);
  }).catch(()=>{if(metalPanel.isConnected)metalPanel.querySelector('#finishMetalStatus').textContent='Metal availability could not be verified.';});
  function display() {
    const s=finishDraft,custom=s.preset==='custom';
    preset.value=s.preset;
    $('#finishDescription').textContent=finishDescriptions[s.preset];
    $('#finishOptions').hidden=s.preset==='clean';
    $('#finishCustom').hidden=!custom;
    const continuous=s.preset in continuumNames;
    $('#customiseFinish').hidden=custom||s.preset==='datamosh'||s.preset in artNames||continuous;
    $('#finishContinuum').hidden=!continuous;
    if(continuous)for(const [key] of continuumControls)$('#cont_'+key).value=s[key];
    $('#finishSafety').textContent=continuous?'Effects evolve across the whole selected range, including cuts. No camera zoom or shake. Original soundtrack and timing are preserved; temporal memory begins at IN.':'Effects follow the mixed soundtrack. Shot order, duration and audio stay intact. The REDLINE reference mixer and temporal scans require a local C++17 compiler.';
    $('#finishStrength').value=s.strength||50;
    $('#finishStrengthValue').textContent=(s.strength||50)+'%';
    $('#finishSeed').value=s.seed;
    $('#finishSeconds').value=s.transitionSeconds;
    $('#fin_resolution').value=s.resolution;
    $('#fin_scanDepth').value=s.scanDepth;
    $('#fin_scanRate').value=s.scanRate;
    if(s.pulse){s.drift=false;s.shake=false;}
    for(const f of finishFlags)$('#fin_'+f).checked=s[f];
    for(const f of ['drift','shake'])$('#fin_'+f).disabled=!!s.pulse;
    for(const f of ['grade','scan','transition','engine'])$('#fin_'+f).value=s[f];
    exportMetalNames.forEach((_,i)=>{const el=$('#fin_post'+i);if(el)el.value=s['post'+i]??0;});
    refreshExportDialog();
  }
  function read() {
    const s=finishDraft;
    if(s.preset==='clean')return;
    s.strength=+$('#finishStrength').value;
    s.seed=$('#finishSeed').valueAsNumber;
    s.resolution=$('#fin_resolution').value;
    if(s.preset in continuumNames)for(const [key] of continuumControls)s[key]=$('#cont_'+key).valueAsNumber;
    if(s.preset==='custom'){
      for(const f of finishFlags)s[f]=$('#fin_'+f).checked;
      if(s.pulse){s.drift=false;s.shake=false;}
      for(const f of ['drift','shake']){ $('#fin_'+f).checked=s[f]; $('#fin_'+f).disabled=!!s.pulse; }
      for(const f of ['grade','scan','transition','engine'])s[f]=$('#fin_'+f).value;
      s.transitionSeconds=$('#finishSeconds').valueAsNumber;
      s.scanDepth=$('#fin_scanDepth').valueAsNumber;
      s.scanRate=$('#fin_scanRate').valueAsNumber;
      exportMetalNames.forEach((_,i)=>{const el=$('#fin_post'+i);if(el)s['post'+i]=el.valueAsNumber;});
    }
    $('#finishStrengthValue').textContent=s.strength+'%';
    refreshExportDialog();
  }
  preset.onchange=()=>{
    const next=preset.value,seed=Number.isInteger(finishDraft.seed)?finishDraft.seed:42;
    finishDraft=next==='custom'?{...(finishDraft.preset==='clean'?finishPresets.pulse:finishDraft),preset:'custom',seed}:
      {...finishPresets[next],preset:next,seed};
    display();
  };
  $('#finishOptions').oninput=read;
  $('#customiseFinish').onclick=()=>{read();finishDraft.preset='custom';display();};
  $('#shuffleFinish').onclick=()=>{finishDraft.seed=crypto.getRandomValues(new Uint32Array(1))[0];$('#finishSeed').value=finishDraft.seed;};
  display();
}
function readCreativeExport() {
  const style=finishDraft||{...finishPresets.clean,preset:'clean',seed:42};
  if(style.preset!=='clean'){
    if(!Number.isInteger(style.seed)||style.seed<0||style.seed>4294967295)throw Error('Enter a whole seed from 0 to 4294967295.');
    if(!Number.isInteger(style.scanDepth)||style.scanDepth<1||style.scanDepth>32||!Number.isInteger(style.scanRate)||style.scanRate<0||style.scanRate>100)throw Error('Choose a scan spread of 1–32 frames and coverage of 0–100%.');
    if(style.preset in continuumNames)for(const [key,label,min,max] of continuumControls){
      const v=style[key];if(!Number.isFinite(v)||v<min||v>max||(['fidelity','reactivity'].includes(key)&&!Number.isInteger(v)))throw Error(label+' is out of range.');
    }
    if(!Number.isFinite(style.transitionSeconds)||style.transitionSeconds<.15||style.transitionSeconds>1.5)throw Error('Transition duration must be 0.15–1.5 seconds.');
  }
  if(style.preset==='custom')exportMetalNames.forEach((_,i)=>{const v=style['post'+i]??0;if(!Number.isInteger(v)||v<0||v>100)throw Error('Metal effect intensity must be 0–100%.');});
  return structuredClone(style);
}

// Export range is editor state, not a clip edit. All positions are integer 24fps frames.
let exportRangeState={project:null,enabled:false,start:0,end:null,touched:false};
let exportReviewDraft=null;
function exportRangeLimit(){return Math.max(0,Math.round(total()*24));}
function normaliseExportRange(){
  const id=project?.id,max=exportRangeLimit();
  if(exportRangeState.project!==id)exportRangeState={project:id,enabled:false,start:0,end:null,touched:false};
  const r=exportRangeState;
  if(!max){r.enabled=false;r.start=0;r.end=null;r.touched=false;return r;}
  if(!r.touched||r.end===null)r.end=max;
  if(r.start>=max){const length=Math.max(1,r.end-r.start);r.start=Math.max(0,max-length);}
  r.start=clamp(r.start,0,max-1);
  r.end=clamp(r.end,r.start+1,max);
  return r;
}
function exportTime(frame){
  const t=frame/24,minutes=Math.floor(t/60),seconds=t-minutes*60;
  return String(minutes).padStart(2,'0')+':'+seconds.toFixed(2).padStart(5,'0');
}
function readExportRange(){
  const r=normaliseExportRange();
  return r.enabled?{start:r.start,frames:r.end-r.start}:null;
}
function syncExportRangeTimeline(){
  if(!project||!S)return;
  const r=normaliseExportRange(),max=exportRangeLimit(),on=r.enabled&&max>0;
  $('#studio').classList.toggle('hasExportRange',on);
  const toggle=$('#exportRangeToggle');
  toggle.disabled=!max;toggle.setAttribute('aria-pressed',String(on));
  $('#exportRangeLane').hidden=$('#exportRangeOverlay').hidden=$('#exportRangeLabel').hidden=!on;
  if(!on)return;
  // span includes soundtrack beyond the final picture; markers are bounded by picture length.
  const scale=100/(span()*24),overlay=$('#exportRangeOverlay');
  overlay.style.left=(r.start*scale)+'%';
  overlay.style.width=((r.end-r.start)*scale)+'%';
  for(const [which,id,min,maxValue] of [['start','#exportInNeedle',0,r.end-1],['end','#exportOutNeedle',r.start+1,max]]){
    const h=$(id),frame=r[which],label=which==='start'?'IN':'OUT';
    h.style.setProperty('--marker',(frame*scale)+'%');
    h.setAttribute('aria-valuemin',String(min));h.setAttribute('aria-valuemax',String(maxValue));
    h.setAttribute('aria-valuenow',String(frame));h.setAttribute('aria-valuetext',exportTime(frame));
    h.title=label+' '+exportTime(frame)+' · drag or use arrow keys';
  }
  $('#exportTimelineIn').textContent='IN  '+exportTime(r.start);
  $('#exportTimelineOut').textContent='OUT '+exportTime(r.end);
  $('#exportRangeLabel').title=((r.end-r.start)/24).toFixed(2)+' s · '+(r.end-r.start)+' frames';
}
function setExportRangeEnabled(enabled){
  const r=normaliseExportRange();
  if(!exportRangeLimit())return false;
  r.enabled=enabled;
  if(enabled)r.touched=true;
  syncExportRangeTimeline();
  refreshExportDialog();
  return true;
}
function setExportMarker(which,frame){
  const r=normaliseExportRange(),max=exportRangeLimit();
  if(!max||!Number.isFinite(frame))return;
  r.enabled=true;r.touched=true;frame=Math.round(frame);
  if(which==='start')r.start=clamp(frame,0,r.end-1);
  else r.end=clamp(frame,r.start+1,max);
  syncExportRangeTimeline();
  refreshExportDialog();
}
function setExportMarkerAtPlayhead(which){setExportMarker(which,pos*24);}
function installExportMarkers(){
  // Capture pointer on each handle, with the grip offset so it never jumps when grabbed.
  for(const [which,id] of [['start','#exportInNeedle'],['end','#exportOutNeedle']]){
    const h=$(id);let drag=null;
    h.addEventListener('pointerdown',e=>{
      if(e.button!==0||e.isPrimary===false||!normaliseExportRange().enabled)return;
      e.preventDefault();e.stopPropagation();
      stop();
      const rect=$('#sequence').getBoundingClientRect();
      if(rect.width<=0)return;
      const r=normaliseExportRange(),x=rect.left+r[which]/(span()*24)*rect.width;
      drag={id:e.pointerId,offset:e.clientX-x,project:project.id};
      h.setPointerCapture(e.pointerId);
      h.focus({preventScroll:true});
    });
    h.addEventListener('pointermove',e=>{
      if(!drag||e.pointerId!==drag.id||project?.id!==drag.project)return;
      const rect=$('#sequence').getBoundingClientRect();
      if(rect.width>0)setExportMarker(which,(e.clientX-drag.offset-rect.left)/rect.width*span()*24);
    });
    for(const event of ['pointerup','pointercancel','lostpointercapture'])h.addEventListener(event,e=>{
      if(drag&&e.pointerId===drag.id){drag=null;if(h.hasPointerCapture(e.pointerId))h.releasePointerCapture(e.pointerId);}
    });
    h.addEventListener('keydown',e=>{
      const r=normaliseExportRange(),step=e.shiftKey?24:1;
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      if(e.key==='Home')setExportMarker(which,which==='start'?0:r.start+1);
      else if(e.key==='End')setExportMarker(which,which==='start'?r.end-1:exportRangeLimit());
      else setExportMarker(which,r[which]+(e.key==='ArrowRight'?step:-step));
    });
  }
}
function exportRangeUI(){
  return `<div class="exportRangeSummary"><div><strong id="exportRangeSummary"></strong><small id="exportRangeLength"></small></div>
    <button class="outline compact" id="editExportRange" data-act="adjustExportRange">Set IN / OUT on timeline</button>
    <button class="subtle compact" id="fullExportRange" data-act="fullExportRange" hidden>Use full timeline</button></div>`;
}
function refreshExportDialog(){
  const summary=$('#exportRangeSummary');
  if(!summary||!project||!S)return;
  const r=readExportRange(),frames=r?.frames??exportRangeLimit();
  summary.textContent=r?'IN '+exportTime(r.start)+' · OUT '+exportTime(r.start+r.frames):'Full picture timeline';
  $('#exportRangeLength').textContent=(frames/24).toFixed(2)+' s · '+frames+' frames'+(r?' · Effects start at IN':'');
  $('#editExportRange').textContent=r?'Adjust on timeline':'Set IN / OUT on timeline';
  $('#fullExportRange').hidden=!r;
  $('#submitJob').textContent=r?'Test Export MP4':'Export MP4';
  if($('#exportSummaryFormat'))$('#exportSummaryFormat').textContent=(frames/24).toFixed(2)+' s · '+S.ratio+' · '+(finishDraft?.resolution||'720p')+' · 24 fps';
}
function adjustExportRange(){
  // Preserve unsent rendering controls while the modal is closed for timeline editing.
  exportReviewDraft={project:project.id,style:structuredClone(finishDraft),burn:!!$('#exportCaptions')?.checked};
  hide();
  setExportRangeEnabled(true);
  if(window.innerWidth<=800)$('#timeline').scrollIntoView({block:'nearest'});
}
Object.assign(handlers,{
  toggleExportRange:()=>{const on=normaliseExportRange().enabled;setExportRangeEnabled(!on);},
  exportIn:()=>setExportMarkerAtPlayhead('start'),
  exportOut:()=>setExportMarkerAtPlayhead('end'),
  adjustExportRange,
  fullExportRange:()=>setExportRangeEnabled(false),
});
installExportMarkers();
