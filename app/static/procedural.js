'use strict';
// Local clip generator, not a creative export preset. The generated video remains a normal media asset.
const proceduralDefaults={engine:'graphics',shader:'fluid',halftone:'off',halftonePitch:12,halftoneGrid:'straight',speed:100,scale:100,turbulence:100,mode:'generate',shape:'dot',pattern:'spectrum',reaction:'bands',columns:24,size:70,
  sensitivity:100,opacity:85,foreground:'#d7ff85',accent:'#ff466f',background:'#101115',resolution:'720p',
  seed:42,captions:true,alphabet:'QB RIQ 0123456789 +-*'};
const proceduralChoices={
  shape:[['dot','Dot'],['line','Line'],['square','Square'],['cross','Cross'],['triangle','Triangle'],['diamond','Diamond / rhombus'],['ascii','ASCII characters'],['mixed','Mixed shapes']],
  pattern:[['spectrum','Frequency matrix'],['ripple','Radial ripple'],['wave','Travelling wave'],['scatter','Distributed motion']],
  reaction:[['bands','Frequency bands · bass / mid / treble'],['volume','Volume'],['bass','Bass'],['mid','Midrange'],['top','Treble'],['accent','Transients / rhythmic accents']],
  resolution:[['720p','720p class'],['1080p','Full HD']],
  mode:[['generate','Generate new graphics'],['overlay','Overlay on existing pictures']],
};
let lastProcedural=null;
const fxOptions=(key,value)=>proceduralChoices[key].map(([v,n])=>`<option value="${v}" ${v===value?'selected':''}>${esc(n)}</option>`).join('');
async function proceduralPanel(){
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
  const scope=test?'range':selected?'clip':'head';
  const saved=item?.proceduralGeneration||(lastProcedural?.project===pid?lastProcedural.settings:null);
  const defaults={...proceduralDefaults,...saved};
  if(!metal){defaults.engine="graphics";if(defaults.mode==="distort")defaults.mode="overlay";}
  if(!saved)defaults.mode=clip||test?'overlay':'generate';
  show('Procedural FX',`<form id="proceduralForm" class="stack proceduralForm">
    <div class="finishGrid">
      <label>Target<select id="fxScope">${Object.keys(scopes).map(k=>`<option value="${k}" ${k===scope?'selected':''}>${({head:'From playhead',clip:'Current clip',range:'Timeline IN / OUT'})[k]}</option>`).join('')}</select></label>
      <label ${metal?'':'hidden'}>Engine<select id="fx_engine"><option value="graphics">Graphics</option>${metal?`<option value="metal" ${defaults.engine==='metal'?'selected':''}>Metal shaders · GPU</option>`:''}</select></label>
      <label>Output<select id="fx_mode">${fxOptions('mode',defaults.mode)}${metal?`<option value="distort" ${defaults.mode==='distort'?'selected':''}>Distort existing pictures</option>`:''}</select></label>
      <label>Start (s)<input type="number" id="fxStart" min="0" max="1199.9" step=".001"></label>
      <label>Duration (s)<input type="number" id="fxDuration" min=".1" max="120" step=".001"></label>
    </div>
    <div id="fxMetalControls" class="finishGrid">
      <label>Shader<select id="fx_shader">${['fluid','swirl','waves','fractal','tunnel','kaleidoscope','plasma','vortex','fire','cycle'].map(v=>`<option value="${v}" ${v===defaults.shader?'selected':''}>${v==='cycle'?'Continuous transitions':v[0].toUpperCase()+v.slice(1)}</option>`).join('')}</select></label>
      ${[['speed','Speed (%)',0],['scale','Scale (%)',10],['turbulence','Turbulence (%)',0]].map(([id,label,min])=>`<label>${label}<input type="number" id="fx_${id}" min="${min}" max="400" step="1" value="${defaults[id]}"></label>`).join('')}
    </div>
    <div id="fxHalftoneControls" class="finishGrid">
      <label>Halftone<select id="fx_halftone">${['off','dot','square','diamond','triangle','cross','plus','star','glyph'].map(v=>`<option value="${v}" ${v===defaults.halftone?'selected':''}>${v[0].toUpperCase()+v.slice(1)}</option>`).join('')}</select></label>
      <label>Halftone pitch (px at 720p)<input type="number" id="fx_halftonePitch" min="2" max="80" step="1" value="${defaults.halftonePitch}"></label>
      <label>Halftone grid<select id="fx_halftoneGrid">${['straight','offset'].map(v=>`<option value="${v}" ${v===defaults.halftoneGrid?'selected':''}>${v}</option>`).join('')}</select></label>
    </div>
    <div class="finishGrid">
      <label id="fxShapeWrap">Shape<select id="fx_shape">${fxOptions('shape',defaults.shape)}</select></label>
      <label id="fxPatternWrap">Pattern<select id="fx_pattern">${fxOptions('pattern',defaults.pattern)}</select></label>
      <label>Audio reaction<select id="fx_reaction">${fxOptions('reaction',defaults.reaction)}</select></label>
      <label>Resolution<select id="fx_resolution">${fxOptions('resolution',defaults.resolution)}</select></label>
      ${[['columns','Grid columns',4,64],['size','Shape size (%)',10,100],['sensitivity','Sensitivity (%)',0,200],['opacity','Overlay opacity (%)',10,100],['seed','Seed',0,4294967295]].map(([id,label,min,max])=>`<label id="fxWrap_${id}">${label}<input type="number" id="fx_${id}" min="${min}" max="${max}" step="1" value="${defaults[id]}"></label>`).join('')}
    </div>
    <div class="fxColours" id="fxColours">${[['foreground','Foreground'],['accent','Accent'],['background','Background']].map(([id,label])=>`<label id="fxWrap_${id}">${label}<input type="color" id="fx_${id}" value="${esc(defaults[id])}"></label>`).join('')}</div>
    <label id="fxAlphabetLabel">ASCII character set<input id="fx_alphabet" maxlength="120" value="${esc(defaults.alphabet)}"></label>
    <label class="captionCheck" id="fxCaptionWrap"><input type="checkbox" id="fx_captions" ${defaults.captions?'checked':''}>React to timed caption words</label>
    <small id="fxCaptionStatus"></small>
    <div id="fxNotice" role="status" class="small"></div>
    <div class="actions"><button type="button" class="subtle" data-act="close">Cancel</button><button id="fxRender" type="submit" class="primary">${icon('Sparkles')}Render local clip</button></div>
  </form>`);
  const select=$('#fxScope'), mode=$('#fx_mode'), start=$('#fxStart'), duration=$('#fxDuration'), button=$('#fxRender');
  function syncScope(){
    const s=scopes[select.value];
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
    const a=roundTime(start.valueAsNumber),d=roundTime(duration.valueAsNumber),s=readSettings();
    $('#fxMetalControls').hidden=!isMetal;
    $('#fxHalftoneControls').hidden=!isMetal;
    $('#fx_halftonePitch').disabled=$('#fx_halftoneGrid').disabled=!isMetal||s.halftone==='off';
    for(const id of ['fxShapeWrap','fxPatternWrap','fxWrap_columns','fxWrap_size','fxWrap_seed','fxCaptionWrap'])$('#'+id).hidden=isMetal;
    $('#fxWrap_foreground').hidden=$('#fxWrap_accent').hidden=isMetal;
    $('#fxWrap_opacity').hidden=s.mode==='generate';$('#fxWrap_background').hidden=s.mode!=='generate'||isMetal;
    $('#fxAlphabetLabel').hidden=isMetal||!['ascii','mixed'].includes(s.shape);
    const captions=usableCaptions();
    $('#fxCaptionStatus').textContent=isMetal?'Metal uses audio modulation; caption glyphs are available in Graphics.':s.captions?(captions.length?'Words follow saved caption intervals; word timing is distributed inside each caption.':'No aligned captions; audio reaction still works.'):'Caption reaction off.';
    let note=timecode(a)+' – '+timecode(a+d)+' · '+d.toFixed(3)+' s · 24 fps · local render, no API charges';
    let valid=Number.isFinite(a)&&Number.isFinite(d)&&a>=0&&d>=.1&&d<=120&&a+d<=1200.00001;
    if(!valid)note='Choose a 0.1–120 second range inside the 20-minute timeline.';
    if(s.mode!=='generate'&&a+d>total()+.00001){valid=false;note='Overlay needs existing picture footage across this range. Choose Generate instead.';}
    if(valid)try{artworkSequence(snapshot,[{start:a,end:a+d}],new Map([[0,'generated']]),null);}catch(e){valid=false;note=e.message;}
    button.disabled=!valid||!!activeJob();
    $('#fxNotice').textContent=note;
  }
  select.onchange=syncScope;
  $('#proceduralForm').oninput=refresh;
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
      pending.add(r.id);hide();tell('Procedural clip queued · follow progress in Jobs.');await poll();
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
