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
let finishDraft=null;
function creativeExportUI() {
  const saved=S.exportStyle||{...finishPresets.clean,preset:'clean',seed:42};
  // Named presets use their current defaults, even when an older project
  // saved a preset that used to include shake. Preserve explicit custom choices.
  const defaults=finishPresets[saved.preset]||finishPresets.pulse;
  finishDraft=structuredClone(saved.preset==='custom'?{...defaults,...saved}:
    {...defaults,preset:saved.preset,seed:saved.seed??42,
      strength:saved.strength??defaults.strength,transitionSeconds:saved.transitionSeconds??defaults.transitionSeconds,
      resolution:saved.resolution??defaults.resolution,scanDepth:saved.scanDepth??defaults.scanDepth,scanRate:saved.scanRate??defaults.scanRate});
  return `<section class="creativeExport">
    <div class="row"><h3>Export treatment</h3><div class="spacer"></div><span class="small">Local render</span></div>
    <label class="finishSelect"><span class="srOnly">Creative export preset</span><select id="exportPreset">${Object.entries(finishNames).map(([v,n])=>`<option value="${v}" ${finishDraft.preset===v?'selected':''}>${n}</option>`).join('')}</select></label>
    <p class="small" id="finishDescription"></p>
    <div id="finishOptions" hidden>
      <div class="row finishStrength"><label for="finishStrength">Intensity</label><input id="finishStrength" type="range" min="10" max="150" step="5"><output id="finishStrengthValue"></output></div>
      <label>Export resolution<select id="fin_resolution"><option value="720p">720p class</option><option value="1080p">1080p class · Full HD</option></select></label>
      <div class="finishSeed"><label>Seed<input id="finishSeed" type="number" min="0" max="4294967295" step="1" value="42"></label><button type="button" id="shuffleFinish" class="outline compact" title="Choose a new random seed">${icon('Repeat2')}Randomise</button></div>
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
  function display() {
    const s=finishDraft,custom=s.preset==='custom';
    preset.value=s.preset;
    $('#finishDescription').textContent=finishDescriptions[s.preset];
    $('#finishOptions').hidden=s.preset==='clean';
    $('#finishCustom').hidden=!custom;
    $('#customiseFinish').hidden=custom||s.preset==='datamosh'||s.preset in artNames;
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
  }
  function read() {
    const s=finishDraft;
    if(s.preset==='clean')return;
    s.strength=+$('#finishStrength').value;
    s.seed=$('#finishSeed').valueAsNumber;
    s.resolution=$('#fin_resolution').value;
    if(s.preset==='custom'){
      for(const f of finishFlags)s[f]=$('#fin_'+f).checked;
      if(s.pulse){s.drift=false;s.shake=false;}
      for(const f of ['drift','shake']){ $('#fin_'+f).checked=s[f]; $('#fin_'+f).disabled=!!s.pulse; }
      for(const f of ['grade','scan','transition','engine'])s[f]=$('#fin_'+f).value;
      s.transitionSeconds=$('#finishSeconds').valueAsNumber;
      s.scanDepth=$('#fin_scanDepth').valueAsNumber;
      s.scanRate=$('#fin_scanRate').valueAsNumber;
    }
    $('#finishStrengthValue').textContent=s.strength+'%';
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
    if(!Number.isFinite(style.transitionSeconds)||style.transitionSeconds<.15||style.transitionSeconds>1.5)throw Error('Transition duration must be 0.15–1.5 seconds.');
  }
  return structuredClone(style);
}

// Independent frame-aligned export range; never changes the project timeline.
function exportRangeUI(){
  const frames=Math.max(1,Math.round(total()*24));
  return `<section class="creativeExport"><h3>Export range</h3>
    <label class="captionCheck"><input type="checkbox" id="testExport">Test export · selected range only</label>
    <div id="exportRangeControls" hidden>
      <label>IN <output id="exportInLabel"></output><input aria-label="Export start" id="exportIn" type="range" min="0" max="${frames-1}" value="0" step="1"></label>
      <label>OUT <output id="exportOutLabel"></output><input aria-label="Export end" id="exportOut" type="range" min="1" max="${frames}" value="${frames}" step="1"></label>
      <div class="exportRangeTrack"><div id="exportRangeFill"></div><i id="exportInNeedle"></i><i id="exportOutNeedle"></i></div>
      <p class="small" id="exportRangeLength"></p><p class="small">Effects begin at IN; temporal effects do not include earlier frames.</p>
    </div></section>`;
}
function initExportRange(){
  const toggle=$('#testExport'), a=$('#exportIn'), b=$('#exportOut');
  const max=Number(b.max);
  function update(changed){
    if(+a.value>=+b.value){if(changed===a)a.value=+b.value-1;else b.value=+a.value+1;}
    const start=+a.value,end=+b.value;
    $('#exportInLabel').textContent=(start/24).toFixed(2)+' s';
    $('#exportOutLabel').textContent=(end/24).toFixed(2)+' s';
    $('#exportRangeLength').textContent=((end-start)/24).toFixed(2)+' s · '+(end-start)+' frames';
    $('#exportRangeFill').style.left=(100*start/max)+'%';
    $('#exportRangeFill').style.width=(100*(end-start)/max)+'%';
    $('#exportInNeedle').style.left=(100*start/max)+'%';
    $('#exportOutNeedle').style.left=(100*end/max)+'%';
    $('#exportRangeControls').hidden=!toggle.checked;
    $('#submitJob').textContent=toggle.checked?'Test Export MP4':'Export MP4';
  }
  a.oninput=()=>update(a);b.oninput=()=>update(b);toggle.onchange=()=>update();update();
}
function readExportRange(){
  if(!$('#testExport')?.checked)return null;
  const start=+$('#exportIn').value,end=+$('#exportOut').value;
  if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>Math.round(total()*24))throw Error('Choose a valid export range.');
  return {start,frames:end-start};
}
