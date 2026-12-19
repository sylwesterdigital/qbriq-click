'use strict';
// One-off render treatments. The timeline itself is never rewritten.
const finishFlags=['drift','pulse','shake','colour','glitch','bassBoost','compress','echo'];
const finishPreset=(strength,extra={})=>({...Object.fromEntries(finishFlags.map(k=>[k,false])),
  strength,grade:'original',scan:'off',transition:'none',transitionSeconds:.65,...extra});
const finishPresets={
  clean:finishPreset(0),
  drift:finishPreset(25,{drift:true,transition:'fade'}),
  pulse:finishPreset(50,{drift:true,pulse:true,transition:'fade'}),
  kinetic:finishPreset(75,{drift:true,pulse:true,transition:'random',grade:'warm'}),
  spectral:finishPreset(100,{drift:true,pulse:true,colour:true,glitch:true,transition:'random',grade:'cyberpunk'}),
  redline:finishPreset(135,{drift:true,pulse:true,colour:true,glitch:true,transition:'random',transitionSeconds:.4,grade:'matrix',scan:'auto'}),
};
const finishNames={clean:'Clean · original timeline',drift:'Cinematic Drift · subtle',pulse:'Pulse · moderate',
  kinetic:'Kinetic · energetic',spectral:'Spectral · intense',redline:'Redline · extreme',custom:'Custom'};
const finishDescriptions={
  clean:'Original timing, framing and audio. No creative effects.',
  drift:'Slow centred cinematic zoom, with gentle dissolves.',
  pulse:'Smooth, centred zoom responding to bass and volume. Dissolves at cuts.',
  kinetic:'Stronger centred bass-driven zoom, warm grading and varied transitions.',
  spectral:'Electric cyan grade, midrange hue modulation and audio-triggered chromatic glitch.',
  redline:'Deep centred bass pulses, green phosphor grade, glitch and delayed row/column slit-scan.',
  custom:'Choose and combine the effects below.',
};
let finishDraft=null;
function creativeExportUI() {
  const saved=S.exportStyle||{...finishPresets.clean,preset:'clean',seed:42};
  // Named presets use their current defaults, even when an older project
  // saved a preset that used to include shake. Preserve explicit custom choices.
  finishDraft=structuredClone(finishPresets[saved.preset]?
    {...finishPresets[saved.preset],preset:saved.preset,seed:saved.seed,
      strength:saved.strength,transitionSeconds:saved.transitionSeconds}:saved);
  return `<section class="creativeExport">
    <div class="row"><h3>Export treatment</h3><div class="spacer"></div><span class="small">Local render</span></div>
    <label class="finishSelect"><span class="srOnly">Creative export preset</span><select id="exportPreset">${Object.entries(finishNames).map(([v,n])=>`<option value="${v}" ${finishDraft.preset===v?'selected':''}>${n}</option>`).join('')}</select></label>
    <p class="small" id="finishDescription"></p>
    <div id="finishOptions" hidden>
      <div class="row finishStrength"><label for="finishStrength">Intensity</label><input id="finishStrength" type="range" min="10" max="150" step="5"><output id="finishStrengthValue"></output></div>
      <div class="finishSeed"><label>Seed<input id="finishSeed" type="number" min="0" max="4294967295" step="1" value="42"></label><button type="button" id="shuffleFinish" class="outline compact" title="Choose a new random seed">${icon('Repeat2')}Randomise</button></div>
      <button class="outline compact" id="customiseFinish" type="button">${icon('SlidersHorizontal')}Customise this preset</button>
      <div id="finishCustom" hidden>
        <h4>Motion & optical effects</h4>
        <div class="finishChecks">
          ${[['drift','Slow centred zoom'],['pulse','Bass & volume pulse'],['shake','Treble shake (intentional movement)'],['colour','Colour modulation'],['glitch','Chromatic glitch']].map(([k,n])=>`<label class="captionCheck"><input type="checkbox" id="fin_${k}">${n}</label>`).join('')}
        </div>
        <div class="finishGrid">
          <label>Colour grade<select id="fin_grade"><option value="original">Original</option><option value="warm">Cinematic warm</option><option value="cyberpunk">Cyberpunk cyan</option><option value="matrix">Matrix green</option><option value="noir">Noir</option></select></label>
          <label>Slit-scan<select id="fin_scan"><option value="off">Off</option><option value="auto">Auto · vary direction</option><option value="rows">Horizontal bands</option><option value="columns">Vertical bands</option></select></label>
          <label>Transitions<select id="fin_transition"><option value="none">Hard cuts</option><option value="fade">Crossfade</option><option value="random">Seeded mix</option><option value="wipe">Wipes</option><option value="slide">Slides</option></select></label>
          <label>Transition (s)<input id="finishSeconds" type="number" min=".15" max="1.5" step=".05"></label>
        </div>
        <h4>Audio finishing <span class="small">Optional</span></h4>
        <div class="finishChecks">
          ${[['bassBoost','Bass boost'],['compress','Dynamic compression'],['echo','Short echo']].map(([k,n])=>`<label class="captionCheck"><input type="checkbox" id="fin_${k}">${n}</label>`).join('')}
        </div>
      </div>
      <p class="small" id="finishSafety">Effects follow the mixed soundtrack. Transitions stay within existing shot durations. Audio is kept unmodified unless an audio effect is enabled.</p>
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
    $('#customiseFinish').hidden=custom;
    $('#finishStrength').value=s.strength||50;
    $('#finishStrengthValue').textContent=(s.strength||50)+'%';
    $('#finishSeed').value=s.seed;
    $('#finishSeconds').value=s.transitionSeconds;
    for(const f of finishFlags)$('#fin_'+f).checked=s[f];
    for(const f of ['grade','scan','transition'])$('#fin_'+f).value=s[f];
  }
  function read() {
    const s=finishDraft;
    if(s.preset==='clean')return;
    s.strength=+$('#finishStrength').value;
    s.seed=$('#finishSeed').valueAsNumber;
    if(s.preset==='custom'){
      for(const f of finishFlags)s[f]=$('#fin_'+f).checked;
      for(const f of ['grade','scan','transition'])s[f]=$('#fin_'+f).value;
      s.transitionSeconds=$('#finishSeconds').valueAsNumber;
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
    if(!Number.isFinite(style.transitionSeconds)||style.transitionSeconds<.15||style.transitionSeconds>1.5)throw Error('Transition duration must be 0.15–1.5 seconds.');
  }
  return structuredClone(style);
}
