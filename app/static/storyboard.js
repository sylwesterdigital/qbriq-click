'use strict';
// Lyrics storyboard. Drafts use the same saved edit/undo mechanism as the timeline.
const storyModels = {
  'gpt-image-2.5-flare':'GPT Image 2.5 Flare · OpenAI',
  'gpt-image-2.5-sunburst':'GPT Image 2.5 Sunburst · OpenAI',
  meta:'Muse Image 2 · Meta',
  'local-dreamshaper-7-lcm':'DreamShaper 7 LCM · Local',
  'grok-imagine-image-2.0':'Grok Imagine Image 2.0 · xAI',
  'grok-imagine-image':'Grok Imagine Image · xAI',
  'grok-imagine-video-1.5-lite':'Grok Imagine Video 1.5 Lite · xAI',
  'grok-imagine-video-1.5':'Grok Imagine Video 1.5 · xAI',
};
const storyLocal=model=>model==='local-dreamshaper-7-lcm';
const localImageStatus=()=>typeof me==='undefined'?null:me?.localImage;
const storyLocalAvailable=()=>localImageStatus()?.available===true;
const storyModelAvailable=model=>!storyLocal(model)||storyLocalAvailable();
const localSetupNote=()=>localImageStatus()?.supported&&!storyLocalAvailable()?localImageStatus().message:'';
const localSizes={
  '16:9':['768×432','1024×576'], '9:16':['432×768','576×1024'], '4:3':['640×480','768×576'],
  '3:4':['480×640','576×768'], '1:1':['512×512','768×768'], '21:9':['896×384','1120×480'],
};
// Higher image influence means less injected noise (not a pixel blend).
const localNumber=(v,lo,hi,fallback)=>v!==''&&v!=null&&Number.isFinite(+v)&&+v>=lo&&+v<=hi?+v:fallback;
const localInfluence=raw=>Math.round((1-localNumber(raw?.localStrength,.1,.9,.35))*100);
const localGuidance=raw=>localNumber(raw?.localGuidance,3,13,5);
function localControls(prefix,raw){
  const influence=localInfluence(raw), guidance=localGuidance(raw);
  return `<div id="${prefix}LocalControls" class="localImageControls" hidden>
    <label id="${prefix}InfluenceRow"><span>Image influence <output id="${prefix}InfluenceValue">${influence}%</output></span><input aria-label="Image influence" id="${prefix}Influence" type="range" min="10" max="90" step="1" value="${influence}"><small>Higher preserves more of the reference composition.</small></label>
    <label><span>Prompt guidance <output id="${prefix}GuidanceValue">${guidance}</output></span><input aria-label="Prompt guidance" id="${prefix}Guidance" type="range" min="3" max="13" step=".1" value="${guidance}"><small>Higher follows the text more strongly.</small></label>
  </div>`;
}
function readLocalControls(prefix){
  return {localStrength:Math.round(100-localNumber($('#'+prefix+'Influence')?.value,10,90,65))/100,
    localGuidance:localNumber($('#'+prefix+'Guidance')?.value,3,13,5)};
}
function refreshLocalControls(prefix,visible,reference){
  const box=$('#'+prefix+'LocalControls');
  if(!box)return;
  box.hidden=!visible;
  const row=$('#'+prefix+'InfluenceRow'), input=$('#'+prefix+'Influence');
  row.hidden=!reference;input.disabled=!visible||!reference;
  const values=readLocalControls(prefix);
  $('#'+prefix+'InfluenceValue').textContent=Math.round(100*(1-values.localStrength))+'%';
  $('#'+prefix+'GuidanceValue').textContent=String(values.localGuidance);
}
function storyOptions(selected, choices=Object.entries(storyModels)) {
  const available=choices.filter(([value])=>storyModelAvailable(value));
  const missing=!available.some(([value])=>value===selected);
  return (missing?'<option value="" disabled selected>Choose available model</option>':'')+
    available.map(([value,label])=>`<option value="${value}" ${selected===value?'selected':''}>${esc(label)}</option>`).join('');
}
const storyOpenai=model=>model?.startsWith('gpt-image-');
const storyVideo=model=>model?.startsWith('grok-imagine-video-');
function storyPrice(d,plan) {
  if(storyLocal(d.model))return 0;
  if(storyOpenai(d.model))return null;
  if(d.model==='grok-imagine-image')return plan.length*2;
  if(d.model==='grok-imagine-image-2.0')return plan.length*(d.quality==='preview'?4:8);
  if(storyVideo(d.model)) {
    const lite=d.model.endsWith('-lite'), rate=lite?(d.quality==='preview'?2:3):(d.quality==='preview'?8:14);
    return plan.reduce((n,s)=>n+s.seconds*rate,0);
  }
  return plan.length;
}
function storyPlan(d, limit=180) {
  const plan=[], duration=storyboardLength(d.source);
  for(let i=0;i<d.captions.length;i+=d.group) {
    const start=i?d.captions[i].start:0, end=d.captions[i+d.group]?.start??duration;
    const seconds=Math.round((end-start)*1000)/1000;
    if(seconds<.09999)throw Error('Group more captions. Cuts must be at least 0.1 s apart.');
    if(!storyVideo(d.model)) {plan.push({duration:seconds});continue;}
    let used=0;
    while(used<seconds-.00001) {
      let len=Math.round(Math.min(15,seconds-used)*1000)/1000;
      if(seconds-used-15>0&&seconds-used-15<.09999)len=Math.round((seconds-used-.1)*1000)/1000;
      plan.push({duration:len,seconds:Math.max(1,Math.ceil(len-1e-8))});
      used=Math.round((used+len)*1000)/1000;
    }
  }
  if(plan.length>limit)throw Error(`At most ${limit} shots per ${limit===180?'generation batch':'artwork sequence'}. Adjust grouping.`);
  return plan;
}
const storyboardKinds = ['caption', 'align', 'storyboard'];
const storyboardDefaults = 'Photorealistic cinematic music video, consistent characters, visual world, palette and lighting.';
const storyboardSizes = {
  '16:9': ['768×432','1280×720'], '9:16': ['432×768','720×1280'],
  '4:3': ['640×480','960×720'], '3:4': ['480×640','720×960'],
  '1:1': ['512×512','720×720'], '21:9': ['896×384','1680×720'],
};
const storyboardSource = () => structuredClone(S.music);
const storyboardSourceKey = (clips) => JSON.stringify(clips.map(c => [c.id, +c.start, +c.duration, c.speed || 1]));
const storyboardSourceMatches = (clips) => storyboardSourceKey(clips || []) === storyboardSourceKey(S.music);
const storyboardLength = (clips) => Math.round(clips.reduce((n, c) => n + c.duration, 0)*1000)/1000;
const storyboardTime = (n) => String(Math.round(n*1000)/1000);
const storyboardJobName = (j) => ({
  caption: (j.engine==='whisper'?'Local Whisper':j.engine==='meta'?'Muse Voice · Meta':'Vocal transcription') + ' · ' + money(j.price),
  align: 'Lyrics correction · Muse Spark',
  storyboard: (storyModels[j.model]||'Storyboard') + ' · ' + money(j.price),
  export: 'MP4 export',
  procedural: 'Procedural FX · local render',
  burst: 'DreamShaper image burst',
  muse: 'Muse Video 2 · ' + money(j.price),
})[j.kind] || j.kind;

function storyboardRow(c) {
  return `<div class="captionRow" data-estimated="${c.estimated ? 'true' : 'false'}">
    <input type="number" step=".001" min="0" aria-label="Caption start in seconds" value="${esc(storyboardTime(c.start))}">
    <input type="number" step=".001" min="0" aria-label="Caption end in seconds" value="${esc(storyboardTime(c.end))}">
    <textarea maxlength="600" aria-label="Caption lyrics" rows="2" placeholder="Lyric or scene description">${esc(c.text)}</textarea>
    <button type="button" class="icon" data-caption-delete title="Remove caption" aria-label="Remove caption">${icon('X')}</button>
    ${c.estimated ? '<small class="estimatedCaption">Estimated timing</small>' : ''}
  </div>`;
}
function storyboardParse(text) {
  const seconds = (value) => {
    const parts = value.replace(',', '.').split(':').map(Number);
    if (parts.length < 2 || parts.length > 3 || parts.some(n => !Number.isFinite(n) || n < 0)) throw Error('Invalid subtitle time.');
    return parts.reduce((a,b) => a*60+b,0);
  };
  const rows = [];
  for (const chunk of text.replace(/^\uFEFF/,'').replace(/\r/g,'').trim().split(/\n\s*\n/)) {
    const lines = chunk.split('\n');
    const i = lines.findIndex(x => x.includes('-->'));
    if (i < 0) continue;
    const times = lines[i].trim().match(/^([\d:.,]+)\s*-->\s*([\d:.,]+)/);
    if (!times) throw Error('Invalid SRT or VTT time.');
    const lyric = lines.slice(i+1).join(' ').trim();
    if (lyric) rows.push({start:seconds(times[1]), end:seconds(times[2]), text:lyric, estimated:false});
  }
  if (!rows.length) throw Error('No timestamped captions found. Use an SRT or VTT file.');
  return rows;
}
function storyboardSrt(rows) {
  const stamp = (n) => {
    const ms = Math.round(n*1000);
    return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(v=>String(v).padStart(2,'0')).join(':')+','+String(ms%1000).padStart(3,'0');
  };
  const raw = rows.map((c,i)=>`${i+1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join('\n');
  const url = URL.createObjectURL(new Blob([raw],{type:'text/plain;charset=utf-8'}));
  const link = document.createElement('a');
  link.href=url; link.download='captions.srt'; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}
async function checkStoryModel(button, target, model) {
  const openai=storyOpenai(model);
  if(openai?!me.hasOpenaiKey:!me.hasXaiKey)return tell('Add your '+(openai?'OpenAI':'xAI')+' API key in Workspace settings first.');
  const start=performance.now(), old=button.innerHTML;
  button.disabled=true;
  button.textContent='Checking…';
  target.hidden=false;
  target.textContent='Checking model access (no generation)…';
  try {
    const r=await api('/api/keys/'+(openai?'openai':'xai')+'/generation-test','POST',{model});
    if(target.isConnected && (!$('#storyModel') || $('#storyModel').value===model) && (!$('#clipImageModel') || target.id!=='clipModelCheckResult' || $('#clipImageModel').value===model))
      providerResult(target,r,(performance.now()-start)/1000);
  } catch(e) {
    if(target.isConnected && (!$('#storyModel') || $('#storyModel').value===model) && (!$('#clipImageModel') || target.id!=='clipModelCheckResult' || $('#clipImageModel').value===model))
      target.innerHTML='<strong class="danger">'+esc(e.message||'Model check failed.')+'</strong>';
  } finally {
    button.innerHTML=old;
    button.disabled=false;
  }
}
function storyboardDraft() {
  return S.storyboard ? structuredClone(S.storyboard) : {
    source:storyboardSource(), captions:[], group:1, quality:'hd', style:storyboardDefaults, lyrics:'', refs:false, continuity:true,
  };
}
async function storyboardQueue(kind, button, extra={}) {
  if (button.disabled || activeJob()) return tell('Wait for the current job to finish.');
  const chosenModel=extra.model??S.storyboard?.model??'meta';
  if(kind==='storyboard'&&(!chosenModel||!storyModelAvailable(chosenModel)))return tell('Choose an available image model.');
  const useLocal=(kind==='storyboard'&&storyLocal(chosenModel))||(kind==='caption'&&extra.engine==='whisper');
  const useOpenai=kind==='storyboard'&&storyOpenai(chosenModel);
  const useXai=kind==='storyboard'&&!useLocal&&!useOpenai&&(extra.model||S.storyboard?.model||'meta')!=='meta';
  // Generation and resume buttons display the price or variable API billing before the user clicks.
  if(useOpenai){if(!me.hasOpenaiKey)return tell('Add your OpenAI API key in Workspace settings first.');extra.confirmOpenai=true;}
  if (!useLocal && !useOpenai && (useXai ? !me.hasXaiKey : !me.hasKey)) return tell('Add your '+(useXai?'xAI':'Meta')+' API key in Workspace settings first.');
  const pid = project.id, currentProject=project;
  const {livePlacement=false,...payload}=extra;
  let live=null;
  if(kind==='storyboard'&&livePlacement&&liveStoryboard)return tell('Stop the current live storyboard first.');
  button.disabled = true;
  const old = button.innerHTML;
  button.innerHTML = icon('LoaderCircle','spin')+' Queuing…';
  button.dataset.requestId ||= uid();
  try {
    await flush();
    if (project!==currentProject) return;
    if(kind==='storyboard'&&livePlacement)live=makeLiveStoryboard('ai');
    const r=await api(endpoint('/jobs'),'POST',{
      kind, id:button.dataset.requestId, revision:project.revision, ...payload,
    });
    if (project!==currentProject) return;
    if(live){live.id=r.id;liveStoryboard=live;liveStatus(live,'Waiting for the first scene…');}
    pending.add(r.id); hide();
    tell(kind === 'storyboard' ? (extra.clipImage||extra.playheadImage?'Image queued. It will appear in the timeline when ready.':livePlacement?'Live storyboard queued. Scenes appear as they finish.':'Storyboard queued. Results are saved individually.') :
      kind === 'caption' ? 'Transcribing the edited soundtrack…' : 'Correcting the captions…');
    await poll();
  } catch(e) {
    report(e);
  } finally {
    button.innerHTML=old;
    button.disabled=false;
    if(extra.clipImage||extra.playheadImage)updateImageDirectorJob();
  }
}
async function storyboardPanel(jobId=null, captionsOnly=false) {
  stop();
  const pid = project.id;
  await flush();
  if (project.id !== pid) return;
  if(localImageStatus()?.supported&&!storyLocalAvailable()){try{me=await api('/api/me');}catch(e){/* Existing availability remains valid. */}}
  if(project.id!==pid)return;
  let draft=storyboardDraft(), result=null;
  if (jobId) {
    result=await api(endpoint('/jobs/'+jobId+'/storyboard'));
    if (project.id !== pid) return;
    if (result.kind === 'storyboard') return storyboardResults(result);
    captionsOnly=true;
    if (result.status === 'completed' && result.result.captions?.length) {
      draft={...draft, source:result.source, captions:result.result.captions};
    }
  }
  if (!S.music.length && !draft.captions.length) {
    show(captionsOnly?'Captions':'Lyrics storyboard', '<p>Add an audio clip to the music track first. Then generate captions from the edited soundtrack.</p><div class="actions">'+action('song','Add soundtrack','Music2','primary')+'</div>');
    return;
  }
  const running=activeJob();
  const recent=project.jobs.filter(j=>captionsOnly?['caption','align'].includes(j.kind):storyboardKinds.includes(j.kind)).slice(0,5);
  const refs=S.refs.filter(id=>A[id]?.kind==='image').length;
  const duration=storyboardLength(S.music);
  show(captionsOnly?'Captions':'Lyrics storyboard', `<div id="storyboardEditor" class="stack">
    <div class="captionGenerateBox stack">
      <div class="row"><div><strong>Edited soundtrack</strong><div class="small">${timecode(duration)} · ${S.music.length} audio ${S.music.length===1?'clip':'clips'}</div></div></div>
      <div class="row captionActionRow"><label>Caption engine<select id="captionEngine">${me.local?'<option value="whisper">Local Whisper · no API fees</option>':''}<option value="meta">Meta Muse Voice</option></select></label><label>Language<select id="captionLanguage"><option value="auto">Auto detect</option><option value="pl">Polish</option><option value="en">English</option><option value="de">German</option><option value="fr">French</option><option value="es">Spanish</option></select></label><button id="transcribeSong" class="primary" ${running||duration<.1||(!me.local&&!me.hasKey)?'disabled':''}>${icon('AudioLines')}Generate captions · ${me.local?'Local':money(Math.ceil(duration/200))}</button></div>
      <p class="small">Local Whisper runs on the private server; first use may download the runtime and model. No automatic paid fallback. Review singing and phrase boundaries. Meta is optional.</p>
      ${draft.captions.length?'<p class="small">Existing timeline captions remain unchanged until you review and save new ones.</p>':''}
    </div>
    ${running ? `<div class="note">${esc(running.message||running.status)} · open Results for live progress</div>` : ''}
    ${recent.length ? `<div class="storyRecent">${recent.map(j=>`<button class="subtle compact" data-act="storyboardJob" data-job="${j.id}">${icon(j.status==='completed'?'Check':j.status==='failed'?'TriangleAlert':'Clock')}${esc(storyboardJobName(j))} · ${esc(j.status)}</button>`).join('')}</div>` : ''}
    ${result?.message ? `<p class="note">${esc(result.message)}${result.status==='completed'?' · Review and apply captions to the timeline.':' · Existing captions have not changed.'}</p>` : ''}
    <div class="storySection">
      <div class="row captionActionRow"><h3>${captionsOnly?'Timed captions':'1 · Timed captions'}</h3><div class="spacer"></div><button id="captionImport" class="outline compact">${icon('Upload')}SRT / VTT</button><button id="captionExport" class="outline compact">${icon('Download')}SRT</button></div>
      <input type="file" id="captionFile" accept=".srt,.vtt,text/plain,text/vtt" hidden>
      <div id="storySourceWarning" class="note" hidden>Soundtrack changed since these captions were timed. Review the times before using the current soundtrack. <button id="useCurrentAudio" class="outline compact">Use current audio timing</button></div>
      <div class="captionHeading"><span>Start (s)</span><span>End (s)</span><span>Caption / lyric</span><span></span></div>
      <div id="captionRows">${draft.captions.map(storyboardRow).join('')}</div>
      <p id="captionEmptyNote" class="small" ${draft.captions.length?'hidden':''}>No timed captions yet. Generate from the soundtrack, import an SRT/VTT file, or add one manually.</p>
      <div class="row captionActionRow"><button id="captionAdd" class="outline compact">${icon('Plus')}${captionsOnly?'Add at playhead':'Add caption'}</button><div class="spacer"></div><button id="captionSave" class="${captionsOnly?'primary':'outline compact'}">${icon('Save')}${captionsOnly?'Apply to timeline':'Save captions'}</button></div>
    </div>
    <div class="storySection">
      <div class="row"><h3>${captionsOnly?'Correct with source lyrics':'2 · Correct with source lyrics'} <span class="small">(optional)</span></h3><div class="spacer"></div><button id="lyricsImport" class="outline compact">${icon('Upload')}.txt</button></div>
      <input type="file" id="lyricsFile" accept=".txt,text/plain" hidden>
      <textarea id="storyLyrics" rows="4" maxlength="24000" placeholder="Paste the original Suno lyrics, without timestamps…">${esc(draft.lyrics||'')}</textarea>
      <div class="row"><span class="small">Muse Spark saves the current captions before requesting wording corrections within the existing time spans. One token-billed request.</span><div class="spacer"></div><button id="alignLyrics" class="outline" ${running?'disabled':''}>${captionsOnly?'Apply &amp; correct':'Correct captions'}</button></div>
    </div>
    <div class="storySection" ${captionsOnly?'hidden':''}>
      <h3>3 · Generate storyboard sequence</h3><div class="row"><button id="findArtwork" class="outline">Find existing licensed artwork</button><button id="repairArtwork" class="outline">Repair black gaps</button></div>
      <label>Generation model<select id="storyModel">${storyOptions(draft.model||'meta')}</select></label>
      ${localSetupNote()?'<small role="status">'+esc(localSetupNote())+' · Reopen Storyboard to refresh.</small>':''}
      <div class="row" id="storyModelCheckRow" hidden><button id="storyModelCheck" class="outline">Check model access</button><span class="small">Read-only · no charge</span></div>
      <div id="storyModelCheckResult" class="providerResult" hidden role="status" aria-live="polite"></div>
      <label>Visual direction<textarea id="storyStyle" rows="3" maxlength="2500" placeholder="Describe the shared visual style">${esc(draft.style)}</textarea></label>
      <div class="row"><label><span id="storyGroupLabel">Captions per image</span><input id="storyGroup" type="number" min="1" max="60" step="1" value="${draft.group}"></label>
        <label><span id="storyQualityLabel">Image resolution</span><select id="storyQuality"><option value="preview" ${draft.quality==='preview'?'selected':''}>Preview · ${storyboardSizes[S.ratio][0]}</option><option value="hd" ${draft.quality==='hd'?'selected':''}>HD · ${storyboardSizes[S.ratio][1]}</option></select></label></div>
      <label class="storyCheck"><input id="storyRefs" type="checkbox" ${draft.refs?'checked':''}> Use selected visual references (${refs})</label>
      <label class="storyCheck"><input id="storyContinuity" type="checkbox" ${draft.continuity?'checked':''}> Carry visual continuity from the previous image</label>
      ${localControls('story',draft)}
      <label>Generation scope<select id="storyScope"><option value="all">All caption groups</option></select></label>
      <label>Timeline placement<select id="storyPlacement"><option value="review">Review results first</option><option value="live">Live · place and follow each scene</option></select></label>
      <div id="storyPlan" class="note" role="status"></div>
      <div class="actions"><button class="subtle" data-act="close">Close</button><button id="generateStoryboard" class="primary" ${running?'disabled':''}>${icon('Sparkles')}Generate images</button></div>
      <p class="small" id="storyProviderNote"></p>
    </div>
  </div>`,true);
  body.dataset.storyboard='editor';
  cleanup=()=>delete body.dataset.storyboard;
  const rows=$('#captionRows'), note=$('#storyPlan'), generation=$('#generateStoryboard');
  const readRows=()=>[...rows.querySelectorAll('.captionRow')].map(el=>{
    const [a,b]=el.querySelectorAll('input');
    return {start:Math.round(a.valueAsNumber*1000)/1000,end:Math.round(b.valueAsNumber*1000)/1000,
      text:el.querySelector('textarea').value.trim(),estimated:el.dataset.estimated==='true'};
  });
  function readDraft() {
    const model=$('#storyModel').value||draft.model||'meta';
    return {...draft, model, captions:readRows(), group:$('#storyGroup').valueAsNumber,
      quality:$('#storyQuality').value, style:$('#storyStyle').value.trim(), lyrics:$('#storyLyrics').value,
      refs:(model==='meta'||model==='grok-imagine-image-2.0'||storyLocal(model))&&$('#storyRefs').checked, continuity:(model==='meta'||model==='grok-imagine-image-2.0'||storyLocal(model))&&$('#storyContinuity').checked,...(storyLocal(model)?readLocalControls('story'):{})};
  }
  function validate(d, needsRows=true) {
    if (d.captions.length>600) throw Error('Use up to 600 captions.');
    if (needsRows && !d.captions.length) throw Error('Transcribe vocals, import captions or add captions first.');
    const end=storyboardLength(d.source); let last=0;
    d.captions.forEach((c,i)=>{
      if (!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<last-.00001||c.end<c.start+.049||c.end>end+.00001||!c.text||c.text.length>600)
        throw Error('Review caption '+(i+1)+': ordered times inside the soundtrack, with lyric text.');
      last=c.end;
    });
    if (!Number.isInteger(d.group)||d.group<1||d.group>60) throw Error('Choose 1–60 captions per image.');
    if (d.style.length>2500) throw Error('Visual direction is too long.');
  }
  function refresh() {
    const d=readDraft(), scope=$('#storyScope'), prior=scope.value;
    const scopeOptions='<option value="all">All caption groups</option>'+d.captions.map((c,i)=>`<option value="${i}">${i+1} · ${esc(c.text.slice(0,100))}</option>`).join('');
    if(scope.dataset.options!==scopeOptions){scope.innerHTML=scopeOptions;scope.dataset.options=scopeOptions;scope.value=[...scope.options].some(o=>o.value===prior)?prior:'all';}
    const single=scope.value!=='all';
    const video=storyVideo(d.model), local=storyLocal(d.model), unavailable=!$('#storyModel').value, x=d.model!=='meta'&&!local;
    $('#storyGroupLabel').textContent=video?'Captions per scene':'Captions per image';
    $('#storyQualityLabel').textContent=video?'Video resolution':'Image resolution';
    const options=$('#storyQuality').options;
    $('#storyModelCheckRow').hidden=!x||!$('#storyModel').value;
    options[0].textContent=unavailable?'Preview':local?'4 steps · '+localSizes[S.ratio][0]:storyOpenai(d.model)?'Low quality · draft':video?'480p · preview':d.model==='grok-imagine-image'?'1K':x?'1K · low':('Preview · '+storyboardSizes[S.ratio][0]);
    options[1].textContent=unavailable?'HD':local?'Up to 8 steps · '+localSizes[S.ratio][1]:storyOpenai(d.model)?'Medium quality':video?'720p · HD':d.model==='grok-imagine-image'?'2K':x?'2K · medium':('HD · '+storyboardSizes[S.ratio][1]);
    refreshLocalControls('story',local&&!unavailable,(d.refs&&refs>0)||d.continuity);
    $('#storyRefs').disabled=$('#storyContinuity').disabled=unavailable||(x&&d.model!=='grok-imagine-image-2.0');
    $('#storyProviderNote').textContent=unavailable?'Choose an available model before generating.':local?'Local DreamShaper · one source image or text alone. Continuity uses the last generated image. No API charges.':storyOpenai(d.model)?'OpenAI · model access checked before generation. Variable token billing; check API credits. Text-only generation at project aspect ratio. No fixed price estimate available.':x
      ? 'xAI · model access is checked before generation. Text-driven generation from caption groups. Imagine 2.0 supports up to five reference images including continuity. Video scenes over 15 seconds are split into shorter clips. Costs are estimates; check your xAI credits before generating.'
      : 'Muse Image 2 · $0.01 per image. Review the results and replace the picture track in one undoable edit. The soundtrack stays unchanged.';
    $('#storySourceWarning').hidden=storyboardSourceMatches(d.source);
    generation.disabled=true;
    $('#alignLyrics').disabled=!!running||!d.captions.length||!storyboardSourceMatches(d.source)||!$('#storyLyrics').value.trim();
    $('#captionExport').disabled=!d.captions.length;
    $('#captionEmptyNote').hidden=!!d.captions.length;
    try {
      validate(d);
      if(!$('#storyModel').value||!storyModelAvailable(d.model))throw Error('Choose an available model.');
      if (!storyboardSourceMatches(d.source)) throw Error('Review timing for the changed soundtrack.');
      if (d.refs&&refs>(local?1:((d.model==='grok-imagine-image-2.0'?5:10)-(d.continuity?1:0)))) throw Error('Too many references for this model.');
      if(single&&video)throw Error("Choose an image model for a single caption.");
      if(single&&d.captions[+scope.value].end-d.captions[+scope.value].start<.09999)throw Error("Caption must last at least 0.1 seconds.");
      const plan=single?[{}]:storyPlan(d), count=plan.length, price=storyPrice(d,plan), noun=video?'video clips':'images';
      note.textContent=`${single?1:d.captions.length} captions → ${count} ${noun} · ${timecode(storyboardLength(d.source))} · estimated ${money(price)}`;
      generation.innerHTML=icon('Sparkles')+`Generate ${count} ${noun} · ${money(price)}`;
      generation.disabled=!!running;
    } catch (e) {note.textContent=e.message;generation.innerHTML=icon('Sparkles')+'Generate images';}
  }
  async function saveDraft() {
    const next=readDraft();validate(next,false);
    if(!storyboardSourceMatches(next.source))throw Error('Review the times and choose Use current audio timing before applying captions.');
    edit('Saved captions',()=>{S.storyboard=next;});
    draft=structuredClone(next);await flush();
    return next;
  }
  function replaceRows(newRows,source=draft.source) {
    draft.source=source; rows.innerHTML=newRows.map(storyboardRow).join('');refresh();
  }
  body.querySelector('#storyboardEditor').addEventListener('input',refresh);
  $('#storyScope').addEventListener('change',refresh);
  $('#storyModel').addEventListener('change',()=>{const target=$('#storyModelCheckResult');target.hidden=true;target.replaceChildren();});
  $('#storyModelCheck').onclick=()=>checkStoryModel($('#storyModelCheck'),$('#storyModelCheckResult'),$('#storyModel').value);
  rows.onclick=(e)=>{const b=e.target.closest('[data-caption-delete]');if(b){b.closest('.captionRow').remove();refresh();}};
  $('#captionAdd').onclick=()=>{
    if(rows.children.length>=600)return tell('Caption limit reached.');
    const all=readRows();
    if(captionsOnly) {
      if(!storyboardSourceMatches(draft.source))return tell('Review changed soundtrack timing first.');
      const start=Math.round(pos*1000)/1000;
      const existing=all.findIndex(c=>c.start<=start&&start<c.end);
      if(existing!==-1) {const field=rows.children[existing].querySelector('textarea');field.focus();field.select();return;}
      const next=all.findIndex(c=>c.start>start), at=next<0?all.length:next;
      const end=Math.min(storyboardLength(draft.source),all[at]?.start??Infinity,start+3);
      if(end-start<.05)return tell('Move the playhead into a gap of at least 0.05 seconds.');
      const html=storyboardRow({start,end,text:'',estimated:false});
      if(at===all.length)rows.insertAdjacentHTML('beforeend',html);
      else rows.children[at].insertAdjacentHTML('beforebegin',html);
      refresh();rows.children[at].querySelector('textarea').focus();
    } else {
      const start=all.length?all.at(-1).end:0, end=Math.min(storyboardLength(draft.source),start+3);
      if(end-start<.05)return tell('Make room within the soundtrack first.');
      rows.insertAdjacentHTML('beforeend',storyboardRow({start,end,text:'',estimated:false}));refresh();
      rows.lastElementChild.querySelector('textarea').focus();
    }
  };
  $('#captionImport').onclick=()=>$('#captionFile').click();
  $('#captionFile').onchange=async(e)=>{
    try {
      const f=e.target.files[0];if(!f)return;
      if(f.size>1024*1024)throw Error('Use a subtitle file under 1 MB.');
      const newRows=storyboardParse(await f.text());
      if (newRows.length>600) throw Error('Use up to 600 captions.');
      if(!rows.isConnected)return;
      replaceRows(newRows,storyboardSource());tell('Imported captions. Review and save.');
    } catch(ex){report(ex);}
  };
  $('#captionExport').onclick=()=>{try{const d=readDraft();validate(d);storyboardSrt(d.captions);}catch(ex){report(ex);}};
  $('#useCurrentAudio').onclick=()=>{draft.source=storyboardSource();refresh();tell('Review all caption times for the current soundtrack.');};
  $('#lyricsImport').onclick=()=>$('#lyricsFile').click();
  $('#lyricsFile').onchange=async(e)=>{
    try {
      const f=e.target.files[0];if(!f)return;
      if(f.size>128*1024)throw Error('Use a lyrics file under 128 KB.');
      const text=await f.text();
      if(text.length>24000)throw Error('Lyrics are limited to 24,000 characters.');
      if(!rows.isConnected)return;
      $('#storyLyrics').value=text;refresh();
    }catch(ex){report(ex);}
  };
  $('#captionSave').onclick=async(e)=>{
    const button=e.currentTarget;button.disabled=true;
    try{await saveDraft();if(captionsOnly&&button.isConnected)hide();tell('Captions saved to timeline.');}catch(ex){report(ex);}finally{button.disabled=false;}
  };
  $('#captionEngine').onchange=()=>{
    const local=$('#captionEngine').value==='whisper';
    $('#captionLanguage').disabled=!local;
    $('#transcribeSong').innerHTML=icon('AudioLines')+'Generate captions · '+(local?'Local':money(Math.ceil(duration/200)));
    $('#transcribeSong').disabled=!!running||duration<.1||(!local&&!me.hasKey);
  };
  $('#captionEngine').onchange();
  $('#transcribeSong').onclick=()=>{const engine=$('#captionEngine').value;storyboardQueue('caption',$('#transcribeSong'),{engine,language:$('#captionLanguage').value,cents:engine==='whisper'?0:Math.ceil(duration/200)});};
  $('#alignLyrics').onclick=async(e)=>{
    const button=e.currentTarget, lyrics=$('#storyLyrics').value.trim();
    button.disabled=true;
    try{await saveDraft();button.disabled=false;await storyboardQueue('align',button,{lyrics});}catch(ex){report(ex);button.disabled=false;}
  };
  $('#findArtwork').onclick=async()=>{try{const live=$('#storyPlacement')?.value==='live';const d=await saveDraft();if(d.captions.length)storyPlan({...d,model:'meta'},1200);artworkPanel(d,live);}catch(e){report(e);}};
  $('#repairArtwork').onclick=async()=>{try{const d=await saveDraft();artworkPanel(d,false,true);}catch(e){report(e);}};
  generation.onclick=async()=>{
    generation.disabled=true;
    try{const scope=$('#storyScope').value, livePlacement=$('#storyPlacement')?.value==='live';const d=await saveDraft();generation.disabled=false;await storyboardQueue('storyboard',generation,{livePlacement,model:d.model,cents:storyPrice(d,scope==='all'?storyPlan(d):[{}]),...(scope==='all'?{}:{captionIndex:+scope})});}catch(ex){report(ex);generation.disabled=false;}
  };
  refresh();
}
const pictureSignature=shots=>JSON.stringify(shots.map(c=>[c.id,+c.start,+c.duration,c.speed||1,c.fit||'contain']));
const pictureTargetMatches=target=>target?.project===project.id && Array.isArray(target.timeline) &&
  pictureSignature(S.shots)===pictureSignature(target.timeline);
const imageTargetMatches=target=>pictureTargetMatches(target) &&
  Number.isInteger(target.index) && !!S.shots[target.index];
const playheadTargetMatches=target=>pictureTargetMatches(target) && Array.isArray(target.placement) &&
  Number.isInteger(target.index) && target.placement[target.index]?.slot==='generated';
async function getTimelineGap(pid) {
  const reused=Object.values(A).find(a=>a.origin==='timeline-gap'&&a.kind==='image');
  if(reused)return reused.id;
  const item=await api('/api/projects/'+pid+'/timeline-gap','POST',{});
  if(project.id!==pid)throw Error('Project changed; open the original result.');
  A[item.id]=item;
  if(!project.assets.some(a=>a.id===item.id))project.assets.unshift(item);
  mediaBin();refreshStorage();
  return item.id;
}
// Apply one image atomically as an undoable timeline edit, without touching the soundtrack.
// A changed picture track is never overwritten by a late provider result.
async function placeDirectImage(job){
  const scene=job.plan?.[0], images=job.result?.images||[];
  const target=scene?.clipImage, head=scene?.playheadImage;
  if(!target&&!head)return false;
  if(job.status!=='completed'||images.length!==1||A[images[0]]?.kind!=='image')return false;
  const matches=()=>head?playheadTargetMatches(head):imageTargetMatches(target);
  if(!matches())return false;
  const pid=project.id;
  const gap=head&&head.placement.some(c=>c.slot==='gap')?await getTimelineGap(pid):null;
  if(project.id!==pid||!matches())return false;
  const next=head?head.placement.map(({slot,...clip})=>slot?{...clip,id:slot==='gap'?gap:images[0]}:clip):
    S.shots.map((clip,i)=>i===target.index?{...clip,id:images[0],start:0}:clip);
  if(!next.every(c=>A[c.id]))return false;
  if(modal.open&&body.dataset.jobs)hide();
  stop();imageDirectorMode='selection';imageDirectorKey='';
  edit(head?'Placed image at playhead':'Replaced timeline image',()=>{
    S.shots=next;lane='video';selected=(head||target).index;
    pos=scene.start;multiClips.clear();selectionAnchor=-1;
  });
  tell('Image placed at '+timecode(pos)+' · Undo to restore.');
  return true;
}
function storyboardResults(job) {
  const images=job.result.images||[], plan=job.plan||[], complete=images.length===plan.length && plan.length>0;
  const running=activeJob();
  const model=job.draft?.model||'meta', noun=storyVideo(model)?'video clips':'images', kind=storyVideo(model)?'video':'image';
  const single=plan.length===1&&Number.isInteger(plan[0].singleCaption);
  const target=plan[0]?.clipImage, playheadTarget=plan[0]?.playheadImage, direct=target||playheadTarget;
  const valid=playheadTarget?playheadTargetMatches(playheadTarget):target?imageTargetMatches(target):storyboardSourceMatches(job.source);
  const remaining=storyPrice(job.draft||{model:'meta',quality:'hd'},plan.slice(images.length));
  show('Storyboard results',`<div class="stack">
    <div class="row"><h3>${images.length} of ${plan.length} ${noun}</h3><div class="spacer"></div><span class="${job.status==='failed'?'danger':'small'}">${esc(job.message||job.status)}</span></div>
    ${job.status==='failed'&&model!=='meta'&&!storyLocal(model)?`<div class="row"><button id="resultModelCheck" class="outline">Check model access</button><span class="small">Read-only · no charge</span></div><div id="resultModelCheckResult" class="providerResult" hidden role="status" aria-live="polite"></div>`:''}
    ${!valid?'<div class="note">'+(direct?'The picture track changed. The generated image remains in Media.':'The soundtrack changed. These results remain in Media, but their original timing must match the soundtrack before applying.')+'</div>':''}
    <div class="storyResultGrid">${plan.map((p,i)=>`<article>${images[i]? `<button data-item="${images[i]}" title="Preview scene ${i+1}"><img loading="lazy" src="${file(images[i],true)}" alt=""></button>`:'<div class="storyPlaceholder">'+icon('Image')+'</div>'}
      <div class="small">${timecode(p.start)} – ${timecode(p.start+p.duration)}</div><p>${esc(p.text)}</p></article>`).join('')}</div>
    <p>${complete ? playheadTarget?'Place the new image at the saved playhead range. Footage outside this range and the soundtrack stay unchanged.':target?'Replace only the selected image clip.':single?'Replace only this caption time range. Other footage and soundtrack remain unchanged.':'Replace the '+S.shots.length+' current picture clips with this timed sequence. Your soundtrack and media stay unchanged. Undo restores the previous cut.' : storyLocal(model)?'Completed results are saved in Media. Resume the remaining local images without API charges.':'Completed results are saved in Media. Check the provider for interrupted requests before resuming. A known xAI request ID will be reused without resubmitting that scene.'}</p>
    ${!direct&&job.status==='failed'&&valid&&storyModelAvailable(model)?'<label>Timeline placement<select id="resumePlacement"><option value="review">Review results first</option><option value="live">Live · place and follow each scene</option></select></label>':''}
    <div class="actions"><button class="outline" data-act="storyboard">${job.status==='failed'&&model!=='meta'?'Change model / storyboard':'Back to captions'}</button><div class="spacer"></div>
    ${single&&complete&&storyModelAvailable(model)?`<button id="regenerateCaption" class="outline" ${running?'disabled':''}>Regenerate caption · ${money(storyPrice(job.draft,plan))}</button>`:''}
    ${complete?`<button id="applyStoryboard" class="primary" ${valid?'':'disabled'}>${icon('Film')}${playheadTarget?'Place at '+timecode(plan[0].start):target?'Replace selected section':`Place ${images.length} ${noun} on timeline`}</button>`:
      job.status==='failed'&&valid&&storyModelAvailable(model)?`<button id="resumeStoryboard" class="primary" ${running?'disabled':''}>Resume ${plan.length-images.length} ${noun} · ${money(remaining)}</button>`:''}</div>
    </div>`,true);
  body.dataset.storyboard='results';cleanup=()=>delete body.dataset.storyboard;
  const apply=$('#applyStoryboard');
  if (apply) apply.onclick=async()=>{
    if(!direct&&!storyboardSourceMatches(job.source))return tell('The soundtrack changed.');
    if(!images.every(id=>A[id]?.kind===kind))return tell('Reload this project to see the generated media.');
    if(direct){
      apply.disabled=true;
      try{
        // The manually opened results dialog may be dismissed before applying.
        hide();
        if(!await placeDirectImage(job))tell('Picture track changed. Generated image remains in Media.');
      }catch(e){report(e);}finally{apply.disabled=false;}
      return;
    }
    if(single){
      const pid=project.id,snapshot=JSON.stringify(S.shots), ranges=[{start:plan[0].start,end:plan[0].start+plan[0].duration}], chosen=new Map([[0,images[0]]]);
      apply.disabled=true;
      try{
        let next=artworkSequence(S.shots,ranges,chosen,null);
        if(next.some(c=>!c.id))next=artworkSequence(S.shots,ranges,chosen,await getTimelineGap(pid));
        if(project.id!==pid||!storyboardSourceMatches(job.source)||JSON.stringify(S.shots)!==snapshot)throw Error('Timeline changed; retry application.');
        hide();stop();edit('Placed caption image',()=>{S.shots=next;lane='video';selected=0;multiClips.clear();selectionAnchor=-1;});
      }catch(e){report(e);}finally{apply.disabled=false;}return;
    }
    hide();stop();
    edit('Placed lyrics storyboard',()=>{
      S.shots=plan.map((p,i)=>({id:images[i],start:0,duration:p.duration}));
      lane='video';selected=0;pos=0;multiClips.clear();selectionAnchor=-1;
    });
    tell('Storyboard placed on the picture track.');
  };
  const regen=$('#regenerateCaption');
  if(regen)regen.onclick=()=>{
    const d=S.storyboard, i=plan[0].singleCaption, c=d?.captions[i];
    if(!c||!storyboardSourceMatches(job.source)||c.text!==plan[0].text||c.start!==plan[0].start||Math.abs(c.end-c.start-plan[0].duration)>.001||d.model!==job.draft.model||d.quality!==job.draft.quality||d.style!==job.draft.style||(storyLocal(d.model)&&((d.localStrength??.75)!==(job.draft.localStrength??.75)||(d.localGuidance??8)!==(job.draft.localGuidance??8))))return tell('Caption or settings changed. Return to captions and select the caption again.');
    storyboardQueue('storyboard',regen,{captionIndex:i,model:d.model,cents:storyPrice(d,[{}])});
  };
  const checkButton=$('#resultModelCheck');
  if(checkButton)checkButton.onclick=()=>checkStoryModel(checkButton,$('#resultModelCheckResult'),model);
  const resume=$('#resumeStoryboard');
  if(resume)resume.onclick=()=>storyboardQueue('storyboard',resume,{resume:job.id,model,cents:remaining,livePlacement:$('#resumePlacement')?.value==='live'});
}
Object.assign(handlers,{
  storyboard:()=>storyboardPanel(),
  storyboardWorkflow:()=>storyboardWorkflow(),
  storyboardJob:(button)=>storyboardPanel(button.dataset.job),
});

// Picture tracks are contiguous: preserve existing footage and fill uncovered gaps explicitly.
function artworkSequence(shots, ranges, chosen, blankId, framing='contain', repair=false) {
  if(repair)validateGapRepair(shots,ranges,chosen,A);
  const ms=n=>Math.round(n*1000), out=[];
  const total=shots.reduce((n,c)=>n+ms(c.duration),0);
  const append=(c,len,offset=0)=>{if(!len)return;out.push({...c,start:A[c.id]?.kind==='image'||!c.id?0:Math.round(((c.start||0)+offset/1000*(c.speed||1))*1000)/1000,duration:len/1000});};
  const preserve=(a,b)=>{let t=0;for(const c of shots){const end=t+ms(c.duration),lo=Math.max(a,t),hi=Math.min(b,end);if(hi>lo){if(lo===t&&hi===end)out.push({...c});else append(c,hi-lo,lo-t);}t=end;if(t>=b)break;}if(b>Math.max(a,total))append({id:blankId,start:0},b-Math.max(a,total));};
  let cursor=0;
  for(const [i,r] of ranges.entries())if(chosen.has(i)){const a=ms(r.start),b=ms(r.end);if(b<=a||a<cursor)throw Error('Invalid scene timing.');preserve(cursor,a);const id=chosen.get(i),asset=A[id],clip={id,start:0,...(framing==='cover'?{fit:'cover'}:{})};
    if(asset?.kind==='video'){const available=Math.floor(asset.duration*1000);if(available<100)throw Error('Video is too short for a scene.');const n=Math.ceil((b-a)/available);if(n>1200)throw Error('Video loop exceeds timeline capacity.');for(let j=0;j<n;j++){const length=Math.floor((j+1)*(b-a)/n)-Math.floor(j*(b-a)/n);append(clip,length);}}
    else append(clip,b-a);cursor=b;}
  preserve(cursor,Math.max(cursor,total));
  if(out.length>1200||out.some(c=>c.duration<.001))throw Error('The resulting cut exceeds 1200 clips or contains a fragment shorter than 0.001 s. Adjust scene grouping or existing cuts.');
  return out;
}
// The live controller is intentionally scoped to the open project/browser session.
// Provider jobs keep running if following is stopped; no paid requests are repeated.
let liveStoryboard=null;
function makeLiveStoryboard(kind) {
  if(liveStoryboard)throw Error('Stop the current live storyboard first.');
  return {kind,project,original:structuredClone(S.shots),expected:pictureSignature(S.shots),
    soundtrack:storyboardSourceKey(S.music),captions:JSON.stringify(S.storyboard?.captions||[]),
    ratio:S.ratio,placed:new Map(),gap:null,stopped:false,busy:false};
}
function liveStatus(run,message) {
  if(liveStoryboard!==run)return;
  const bar=$('#liveStoryboardBar'), label=$('#liveStoryboardStatus');
  if(bar)bar.hidden=run.stopped;
  $('#studio')?.classList?.toggle('hasLiveStoryboard',!run.stopped);
  if(label)label.textContent=message;
}
function finishLiveStoryboard(run,message='') {
  if(liveStoryboard!==run)return;
  liveStoryboard=null;
  const bar=$('#liveStoryboardBar');if(bar)bar.hidden=true;
  $('#studio')?.classList?.remove('hasLiveStoryboard');
  if(message)tell(message);
}
function stopLiveStoryboard(message='Live placement stopped. Generated media remains in Media.',run=liveStoryboard) {
  if(!run||liveStoryboard!==run||run.stopped)return;
  run.stopped=true;liveStatus(run,'');
  if(message)tell(message);
  if(run.kind==='artwork')finishLiveStoryboard(run);
}
function liveMatches(run) {
  return liveStoryboard===run&&!run.stopped&&project===run.project&&
    pictureSignature(S.shots)===run.expected&&storyboardSourceKey(S.music)===run.soundtrack&&
    JSON.stringify(S.storyboard?.captions||[])===run.captions&&S.ratio===run.ratio;
}
function liveGuard(run) {
  if(liveMatches(run))return true;
  if(liveStoryboard===run&&!run.stopped)stopLiveStoryboard('Timeline changed. Live placement stopped; results remain in Media.',run);
  return false;
}
function liveEditorBusy() {
  return modal.open||playing||trimDrag||deriving;
}
function followLiveScene(start) {
  lane='video';seek(start);
  const region=$('#scroll');
  if(region&&zoom>1){
    const x=(start/span())*region.scrollWidth;
    if(x<region.scrollLeft||x>region.scrollLeft+region.clientWidth-25)region.scrollLeft=Math.max(0,x-30);
  }
}
async function applyLiveScene(run,ranges,index,id,framing='contain') {
  if(!liveGuard(run))return false;
  if(run.placed.get(index)===id)return true;
  if(!['image','video'].includes(A[id]?.kind))throw Error('Scene media is unavailable.');
  const selection=new Map(run.placed);selection.set(index,id);
  let next=artworkSequence(run.original,ranges,selection,run.gap,framing,run.repair===true);
  if(next.some(c=>!c.id)){
    run.gap=await getTimelineGap(run.project.id);
    if(!liveGuard(run))return false;
    next=artworkSequence(run.original,ranges,selection,run.gap,framing,run.repair===true);
  }
  if(!liveGuard(run))return false;
  if(liveEditorBusy())return false;
  if(!next.every(c=>A[c.id]))throw Error('Timeline media is unavailable.');
  const range=ranges[index];
  // The first scene may cover an instrumental intro. Follow the caption within
  // the scene rather than stopping on a captionless opening frame.
  const start=(S.storyboard?.captions||[]).find(c=>c.start>=range.start&&c.start<range.end)?.start??range.start;
  stop();imageDirectorMode='selection';imageDirectorKey='';
  if(pictureSignature(next)!==run.expected){
    edit('Placed storyboard scene '+(index+1),()=>{
      S.shots=next;lane='video';pos=start;selected=pictureIndexAtHead();
      multiClips.clear();selectionAnchor=-1;
    });
    run.expected=pictureSignature(S.shots);
  }
  run.placed=selection;
  followLiveScene(start);
  liveStatus(run,'Scene '+(index+1)+' / '+ranges.length+' · '+timecode(start)+' · placed '+run.placed.size);
  await flush();
  return liveGuard(run);
}
async function pollLiveStoryboard(run,list) {
  if(liveStoryboard!==run||run.kind!=='ai'||run.busy)return;
  const job=list.find(j=>j.id===run.id);
  if(!job)return;
  const terminal=['completed','failed'].includes(job.status);
  if(!liveGuard(run)){
    if(terminal)finishLiveStoryboard(run);
    return;
  }
  if(liveEditorBusy()){
    liveStatus(run,'Following paused · close dialogs or pause playback');
    return;
  }
  if(!terminal&&run.lastOutput===job.output){
    liveStatus(run,run.placed.size+' scenes placed · '+(job.message||job.status));
    return;
  }
  run.busy=true;
  try{
    // One response can contain several newly committed scenes. Process each in order.
    const detail=await api(endpoint('/jobs/'+run.id+'/storyboard'));
    if(!liveGuard(run))return;
    if(detail.plan?.[0]?.clipImage||detail.plan?.[0]?.playheadImage||!storyboardSourceMatches(detail.source)||detail.ratio!==run.ratio){
      stopLiveStoryboard('Storyboard timing or format changed. Results remain in Media.',run);return;
    }
    const ids=detail.result?.images||[], ranges=(detail.plan||[]).map(p=>({start:p.start,end:p.start+p.duration}));
    if(ids.length>ranges.length){stopLiveStoryboard('Invalid storyboard result. Open Results for details.',run);return;}
    if(ids.some(id=>!A[id])){
      const fresh=await api(endpoint());
      if(!liveGuard(run))return;
      project.assets=fresh.assets;A=Object.fromEntries(fresh.assets.map(a=>[a.id,a]));mediaBin();
    }
    for(let i=0;i<ids.length;i++){
      if(run.placed.get(i)===ids[i])continue;
      if(liveEditorBusy())return;
      try{if(!await applyLiveScene(run,ranges,i,ids[i]))return;}
      catch(e){stopLiveStoryboard('Live placement stopped · '+e.message+' · Results remain in Media.',run);return;}
    }
    if(!liveGuard(run))return;
    run.lastOutput=job.output;
    if(terminal&&['completed','failed'].includes(detail.status)){
      finishLiveStoryboard(run,detail.status==='completed'?'Storyboard complete · '+run.placed.size+' scenes placed.':'Storyboard stopped · '+run.placed.size+' scenes placed. Open Results for details.');
    }else if(!run.placed.size)liveStatus(run,job.message||'Waiting for the first scene…');
  }finally{run.busy=false;}
}
Object.assign(handlers,{stopLiveStoryboard:()=>stopLiveStoryboard()});
// Repair only explicitly marked placeholders and uncovered soundtrack tail.
function artworkGapScenes(shots,assets,ranges,groups,end,defaultQuery='abstract texture') {
  const ms=v=>Math.round(v*1000), gaps=[];let at=0;
  const add=(a,b)=>{if(b<=a)return;const last=gaps.at(-1);if(last&&last.end===a)last.end=b;else gaps.push({start:a,end:b});};
  for(const c of shots){const next=at+ms(c.duration);if(assets[c.id]?.origin==='timeline-gap')add(at,next);at=next;}
  if(Number.isFinite(end)&&ms(end)>at)add(at,ms(end));
  const result=[];
  for(const gap of gaps){
    const cuts=[gap.start];
    for(const r of ranges){const b=ms(r.start);if(b-cuts.at(-1)>=100&&gap.end-b>=100)cuts.push(b);}
    cuts.push(gap.end);
    for(let j=0;j<cuts.length-1;j++){
      const start=cuts[j]/1000,end=cuts[j+1]/1000,mid=(start+end)/2;
      let i=ranges.findIndex(r=>mid>=r.start&&mid<r.end);
      if(i<0&&ranges.length)i=ranges.reduce((best,r,k)=>Math.abs(r.start-mid)<Math.abs(ranges[best].start-mid)?k:best,0);
      result.push({start,end,query:groups[i]||defaultQuery});
    }
  }
  return result;
}
// Use source records, original/preview URLs and asset IDs, including earlier runs.
function artworkIdentity(item) {
  if(!item)return [];
  if(item.repository==='Website')return [item.download_url].filter(Boolean);
  return [item.image,item.source,item.original_url,item.download_url,item.record_id&&item.repository+':'+item.record_id].filter(Boolean);
}
function artworkUsed(shots, chosen, assets, except=-1) {
  const ids=new Set(), keys=new Set();
  const add=id=>{if(!id||assets[id]?.origin==='timeline-gap')return;ids.add(id);for(const k of artworkIdentity(assets[id]?.attribution))keys.add(k);};
  for(const c of shots)add(c.id);
  for(const [i,id] of chosen)if(i!==except)add(id);
  return {ids,keys};
}
function validateGapRepair(shots,ranges,chosen,assets) {
  const used=artworkUsed(shots,new Map(),assets);
  const ms=v=>Math.round(v*1000);
  for(const [i,id] of chosen){
    const r=ranges[i], a=ms(r?.start),b=ms(r?.end),asset=assets[id];
    if(!Number.isFinite(a)||!Number.isFinite(b)||a<0||b<=a||!asset||asset.origin==='timeline-gap'||!['image','video'].includes(asset.kind))throw Error('Invalid gap replacement.');
    let t=0;
    for(const clip of shots){const end=t+ms(clip.duration);if(Math.min(end,b)>Math.max(t,a)&&assets[clip.id]?.origin!=='timeline-gap')throw Error('Gap repair cannot replace existing footage. Rescan the timeline.');t=end;}
    const keys=artworkIdentity(asset.attribution);
    if(used.ids.has(id)||keys.some(k=>used.keys.has(k)))throw Error('This artwork is already on the timeline or selected for another gap.');
    if(asset.kind==='video'&&Math.floor(asset.duration*1000)<b-a)throw Error('Video is too short for this gap without looping.');
    used.ids.add(id);for(const k of keys)used.keys.add(k);
  }
}
// One search scene per selected clip: keep the exact edit boundaries.
function artworkSelectionScenes(shots, indices, ranges, groups, fallback='abstract texture') {
  const wanted=new Set(indices), result=[];let at=0;
  for(const [i,c] of shots.entries()){
    const end=at+Math.round(c.duration*1000);
    if(wanted.has(i)&&end>at){
      const start=at/1000, finish=end/1000, mid=(start+finish)/2;
      let k=ranges.findIndex(r=>mid>=r.start&&mid<r.end);
      if(k<0&&ranges.length)k=ranges.reduce((best,r,j)=>Math.abs(r.start-mid)<Math.abs(ranges[best].start-mid)?j:best,0);
      result.push({start,end:finish,query:groups[k]||fallback});
    }
    at=end;
  }
  return result;
}
function storyboardWorkflow() {
  stop();
  const d=storyboardDraft(), indices=lane==='video'?selectedClipIndices():[];
  if(!storyboardSourceMatches(d.source))return storyboardPanel();
  const groups=[], size=Math.max(1,d.group||1);
  for(let i=0;i<d.captions.length;i+=size)groups.push(d.captions.slice(i,i+size).map(c=>c.text).join(' '));
  const end=storyboardLength(d.source), ranges=groups.map((_,i)=>({start:i?d.captions[i*size].start:0,end:d.captions[(i+1)*size]?.start??end}));
  const missing=artworkGapScenes(S.shots,A,ranges,groups,end).length;
  if(!S.shots.length)return storyboardPanel();
  show('Storyboard',`<div class="storyWorkflow stack">
    <button class="outline workflowChoice" id="workflowGaps" ${missing?'':'disabled'}>${icon('ImagePlus')}<span><strong>Fill missing sections</strong><small>${missing?missing+' intervals · keep existing clips':'No marked gaps or uncovered soundtrack'}</small></span></button>
    <button class="outline workflowChoice" id="workflowSelection" ${indices.length?'':'disabled'}>${icon('RefreshCw')}<span><strong>Refresh selected ${indices.length===1?'clip':'clips'}</strong><small>${indices.length?indices.length+' selected · keep timing and other footage':'Select picture clips on the timeline first'}</small></span></button>
    <button class="outline workflowChoice" id="workflowBuild">${icon('Sparkles')}<span><strong>Build or rebuild storyboard</strong><small>Full soundtrack · captions and generation settings</small></span></button>
  </div>`);
  $('#workflowGaps').onclick=()=>artworkPanel(d,false,true);
  $('#workflowSelection').onclick=()=>artworkPanel(d,false,false,null,indices);
  $('#workflowBuild').onclick=()=>storyboardPanel().catch(report);
}
function artworkPanel(d, follow=false, repair=false, settings=null, selectionIndices=null) {
  const pid=project.id, artworkProject=project, groups=[], chosen=new Map(), selectedImages=new Map(), overrides=new Map(), approximate=new Map();
  for(let i=0;i<d.captions.length;i+=d.group)groups.push(d.captions.slice(i,i+d.group).map(c=>c.text).join(' '));
  let ranges=groups.map((_,i)=>({start:i?d.captions[i*d.group].start:0,end:d.captions[(i+1)*d.group]?.start??storyboardLength(d.source)}));
  const original=typeof S==='undefined'?[]:S.shots;
  const repairSnapshot=JSON.stringify(original);
  const gapScenes=artworkGapScenes(original,A,ranges,groups,storyboardLength(d.source),(d.style||'abstract texture').slice(0,500));
  const selectedScope=Array.isArray(selectionIndices), partial=repair||selectedScope;
  const scoped=selectedScope?artworkSelectionScenes(original,selectionIndices,ranges,groups,(d.style||'abstract texture').slice(0,500)):gapScenes;
  if(partial){ranges=scoped.map(({start,end})=>({start,end}));groups.splice(0,groups.length,...scoped.map(g=>g.query));}
  const unchanged=()=>!partial||(JSON.stringify(S.shots)===repairSnapshot&&storyboardSourceMatches(d.source));
  show(selectedScope?'Refresh selected clips':repair?'Fill missing sections':'Find artwork',`<div class="stack"><div class="row"><button id="artRepair" class="outline compact">${repair?'Rescan gaps':'Fill missing sections ('+gapScenes.length+')'}</button><span class="small">${partial?scoped.length+(selectedScope?' selected clips':' missing intervals')+' · other clips preserved':''}</span></div><label>Scene<select id="artScene"><option value="-1">Custom search</option>${groups.map((g,i)=>`<option value="${i}">${i+1} · ${partial?timecode(ranges[i].start)+'–'+timecode(ranges[i].end)+' · ':''}${esc(g.slice(0,100))}</option>`).join('')}</select></label><div class="artSearchFields"><label>Keywords / visual description<input id="artQuery" maxlength="500"></label><label>Source<select id="artSource"><option value="all">All sources</option><option value="openverse">Openverse</option><option value="commons">Wikimedia Commons</option><option value="chicago">Art Institute of Chicago</option><option value="met">Metropolitan Museum</option><option value="loc">Library of Congress</option><option value="cleveland">Cleveland Museum of Art</option><option value="wellcome">Wellcome Collection</option><option value="flickr">Flickr · via Openverse</option><option value="stocksnap">StockSnap · via Openverse</option><option value="commons-video">Wikimedia · video footage</option><option value="website">Website crawler</option></select></label><label>Connection<select id="artConnection"><option value="browser">Browser · direct</option><option value="server">Studio server</option></select></label></div><p class="small"><span id="artConnectionHint">Direct browser access · no API keys or AI tokens. Public repositories receive visual keywords. Browser-reported licence metadata. Made with Openverse.</span></p><div id="artWebsiteFields" hidden><label>Public website URL<input id="artWebsite" type="url" placeholder="https://example.org/gallery"></label><div class="row"><label>Assets<select id="artWebsiteKind"><option value="all">Images and video</option><option value="image">Images only</option><option value="video">Video only</option></select></label></div><label class="check"><input type="checkbox" id="artWebsitePermission"> I have permission to reuse the assets from this website, including any embedded sources.</label><p class="small">Otherwise only assets with explicit reusable licence metadata qualify. Up to 8 linked pages, cached for 10 minutes. No paywalls or login. Imported video is silent and loops to fill longer scenes.</p></div><label>Timeline placement<select id="artPlacement"><option value="review">Review results first</option><option value="live" ${follow?'selected':''}>Live · place and follow each scene</option></select></label><label>When no exact match<select id="artFallback"><option value="broaden">Broader unique matches only</option><option value="strict">Leave unmatched</option></select></label><button id="artAuto" class="primary" ${groups.length?'':'disabled'}>${selectedScope?'Find replacements for selected clips':repair?'Search and replace missing intervals':'Find and import artwork for all scenes'}</button><button id="artCancel" class="outline" disabled>Stop automatic search</button><div class="actions"><button id="artBack" class="outline">Back</button><button id="artProbe" class="outline">Test connections</button><button id="artSearch" class="primary">Search artwork</button></div><p id="artStatus" role="status" aria-live="polite"></p><div id="artAlternatives" class="artAlternatives"></div><details id="artDiagnostics" hidden><summary>Search details</summary><div id="artLog" class="small" role="log"></div></details><div id="artResults" class="storyResultGrid"></div><div class="row"><label>Image framing<select id="artFit"><option value="cover" selected>Fill frame · crop edges</option><option value="contain">Entire image · allow borders</option></select></label><div class="spacer"></div><button id="artFitExisting" class="outline" ${partial?'hidden':''} disabled>Apply to existing artwork</button></div><button id="artApply" class="primary" disabled>Apply selected scene sequence</button></div>`,true);
  const rememberAsset=asset=>{A[asset.id]=asset;if(!project.assets.some(a=>a.id===asset.id))project.assets.unshift(asset);mediaBin();refreshStorage();};
  const apply=$('#artApply'), framing=$('#artFit'), existingFit=$('#artFitExisting');
  framing.value='cover';
  if(follow)$('#artPlacement').value='live';
  const artworkIndices=()=>typeof S==='undefined'?[]:S.shots.flatMap((c,i)=>A[c.id]?.origin==='artwork'?[i]:[]);
  const refreshFit=()=>{existingFit.disabled=partial||!artworkIndices().length;};
  refreshFit();
  existingFit.onclick=()=>{
    if(project.id!==pid||partial)return;
    setClipFraming(selectedScope?artworkIndices().filter(i=>selectionIndices.includes(i)):artworkIndices(),framing.value);
    status.textContent='Framing updated for existing artwork clips.';
  };
  let blankId=null;
  const updateApply=()=>{apply.disabled=!chosen.size;apply.textContent=`Apply ${chosen.size} selected scene${chosen.size===1?'':'s'} to timeline`;};
  apply.onclick=async()=>{
    if(project.id!==pid||!storyboardSourceMatches(d.source))return tell('Soundtrack changed.');
    if(!unchanged())return tell('Timeline changed. Reopen storyboard to select the current intervals.');
    if(!chosen.size)return;
    apply.disabled=true;auto.disabled=true;search.disabled=true;probe.disabled=true;connection.disabled=true;
    try{
      const snapshot=JSON.stringify(S.shots), selection=new Map(chosen), mode=framing.value;
      let next=artworkSequence(S.shots,ranges,selection,blankId,mode,repair);
      if(next.some(c=>!c.id)){
        blankId=await getTimelineGap(pid);
        if(project.id!==pid)return;
        next=artworkSequence(S.shots,ranges,selection,blankId,mode,repair);
      }
      if(project.id!==pid||!storyboardSourceMatches(d.source)||JSON.stringify(S.shots)!==snapshot)throw Error('Timeline changed; retry application.');
      stop();edit(partial?'Updated storyboard sections':'Placed licensed artwork storyboard',()=>{S.shots=next;lane='video';pos=partial?ranges[Math.min(...selection.keys())].start:0;selected=partial?pictureIndexAtHead():0;multiClips.clear();selectionAnchor=-1;});
      status.textContent=`Placed ${selection.size} scenes. Other footage preserved. Use Storyboard → Fill missing sections to find remaining placeholders.`;
      auto.textContent=repair?'Rescan gaps before retrying':'Retry missing scenes';refreshFit();
    }catch(e){status.textContent=e.message;}finally{updateApply();auto.disabled=false;search.disabled=false;probe.disabled=false;connection.disabled=false;}
  };
  const fallback=$('#artFallback'), repairButton=$('#artRepair');
  fallback.value='broaden';

  const scene=$('#artScene'), query=$('#artQuery'), status=$('#artStatus'), results=$('#artResults'), search=$('#artSearch'), source=$('#artSource');
  const diagnostics=$('#artDiagnostics'), log=$('#artLog'), alternatives=$('#artAlternatives'), probe=$('#artProbe'), connection=$('#artConnection');
  const sceneQuery=i=>overrides.get(i)??(groups[i]||'').slice(0,500);
  const contextFor=i=>[i+1,i-1,i+2,i-2].map(n=>sceneQuery(n)).filter(Boolean).slice(0,4);
  connection.value='browser';
  connection.onchange=()=>{
    for(const option of source.options||[])option.disabled=connection.value==='browser'&&['met','loc'].includes(option.value);
    if(connection.value==='browser'&&['met','loc'].includes(source.value))source.value='all';
    $('#artConnectionHint').textContent=connection.value==='browser'?'Direct browser access · no AI tokens or keys. Public repositories receive visual keywords. Browser-reported licence metadata. Made with Openverse.':'Studio server access · licensed repositories and selected website. No AI tokens or keys. Made with Openverse.';
  };
  const site=$('#artWebsite'),siteType=$('#artWebsiteKind'),sitePermission=$('#artWebsitePermission');
  source.onchange=()=>{const website=source.value==='website';$('#artWebsiteFields').hidden=!website;
    if(['website','commons-video','flickr','stocksnap'].includes(source.value))connection.value='server';
    connection.onchange();};
  connection.onchange();
  const priorConnectionChange=connection.onchange;
  connection.onchange=()=>{if(['website','commons-video','flickr','stocksnap'].includes(source.value))connection.value='server';priorConnectionChange();};
  if(settings){
    source.value=settings.source;connection.value=settings.connection;site.value=settings.site;
    siteType.value=settings.kind;sitePermission.checked=settings.permission;framing.value=settings.framing;fallback.value=settings.fallback;
    source.onchange();
  }
  repairButton.onclick=()=>artworkPanel(d,$('#artPlacement')?.value==='live',true,{source:source.value,connection:connection.value,site:site.value,kind:siteType.value,permission:sitePermission.checked===true,framing:framing.value,fallback:fallback.value});
  const identity=artworkIdentity;
  const usedFor=(except=-1)=>artworkUsed(partial?original:[],chosen,A,except);
  const alreadyUsed=(asset,i)=>{const used=usedFor(i);return used.ids.has(asset.id)||identity(asset.attribution).some(k=>used.keys.has(k));};
  const canFit=(asset,i)=>!repair||asset.kind!=='video'||Math.floor(asset.duration*1000)>=Math.round(ranges[i].end*1000)-Math.round(ranges[i].start*1000);
  const trace=message=>{diagnostics.hidden=false;const line=document.createElement('div');line.textContent=message;log.append(line);while(log.children.length>200)log.firstElementChild.remove();};
  const previews=artworkPreviewGrid(pid,results,(item,message)=>trace('Preview · '+item.title+' · '+message));
  cleanup=()=>previews.dispose();
  const resetTrace=()=>{log.replaceChildren();alternatives.replaceChildren();diagnostics.hidden=true;};
  const searchRequest=async(key,i=-1,test=false)=>{
    const plan=await api('/api/projects/'+pid+'/artwork/search','POST',{query:key,llm:false,source:source.value,transport:connection.value,
      ...(source.value==='website'?{website:site.value.trim(),kind:siteType.value||'all',permission:sitePermission.checked===true}:{}),
      ...(test?{probe:true}:i>=0&&!overrides.has(i)?{context:contextFor(i)}:{})});
    return plan.transport==='browser'&&!plan.skipped?artworkBrowserSearch(pid,plan,trace):plan;
  };
  const importCandidate=item=>artworkImportCandidate(pid,item,message=>{status.textContent=message;});
  function showDetails(r,prefix=''){
    if(r.hint)trace(prefix+r.hint);
    if(r.skipped){trace(prefix+'Skipped · no visual keyword');return;}
    trace(prefix+'Search: '+r.query+(r.unavailable?' · repositories unavailable':r.items.length?' · '+r.items.length+' candidates':' · no licensed candidates'));
    for(const error of r.errors||[])trace(error);
  }
  function showAlternatives(r){
    alternatives.replaceChildren();
    for(const q of (r.queries||[]).filter(q=>q!==query.value).slice(0,3)){
      const b=document.createElement('button');b.className='outline compact';b.textContent=q;
      b.onclick=()=>{query.value=q;query.oninput();search.click();};alternatives.append(b);
    }
  }
  scene.onchange=()=>{query.value=sceneQuery(+scene.value);alternatives.replaceChildren();};
  query.oninput=()=>{const i=+scene.value;if(i>=0){if(query.value===(groups[i]||'').slice(0,500))overrides.delete(i);else overrides.set(i,query.value.trim());}};
  if(groups.length){scene.value='0';scene.onchange();}
  $('#artBack').onclick=()=>partial?storyboardWorkflow():storyboardPanel().catch(report);
  const auto=$('#artAuto'), cancel=$('#artCancel');
  let cancelled=false;
  probe.onclick=async()=>{
    probe.disabled=true;search.disabled=true;auto.disabled=true;source.disabled=true;connection.disabled=true;resetTrace();
    status.textContent='Testing selected repository connections using a known visual keyword…';
    try{
      const r=await searchRequest('forest',-1,true);
      if(!results.isConnected||project.id!==pid)return;
      const states=r.sourceStatus||[];
      for(const st of states)trace(st.error||st.id+': responded');
      if(r.proxyConfigured)trace('An outbound proxy is configured on the Studio host. Its response may differ from your browser.');
      const ready=states.filter(st=>!st.error).length;
      status.textContent=ready+' / '+states.length+' repositories responded · '+(r.candidateCount||0)+' licensed candidates for “forest”. '+(ready===0?'Selected connection cannot access the repositories; not a caption problem.':'Check details for individual source failures.')+' Existing search results are unchanged.';
      diagnostics.open=true;
    }catch(e){status.textContent=e.message;trace(e.message);diagnostics.open=true;}
    finally{probe.disabled=false;search.disabled=false;auto.disabled=!groups.length;source.disabled=false;connection.disabled=false;}
  };
  cancel.onclick=()=>{cancelled=true;status.textContent='Stopping after current request…';};
  auto.onclick=async()=>{
    if(!unchanged())return tell('Timeline changed. Reopen storyboard to select the current intervals.');
    const broaden=fallback.value==='broaden';
    const follow=$('#artPlacement')?.value==='live';
    let live=null;
    if(follow){
      try{await flush();if(project!==artworkProject||!results.isConnected||!unchanged())return;live=makeLiveStoryboard('artwork');live.repair=repair;liveStoryboard=live;}
      catch(e){status.textContent=e.message;return;}
    }
    cancelled=false;resetTrace();auto.disabled=true;search.disabled=true;probe.disabled=true;connection.disabled=true;apply.disabled=true;cancel.disabled=false;scene.disabled=true;query.disabled=true;source.disabled=true;site.disabled=true;siteType.disabled=true;sitePermission.disabled=true;fallback.disabled=true;repairButton.disabled=true;
    const used=new Set([...usedFor().keys,...selectedImages.values()]), failures=[], sourceErrors=new Set(), cache=new Map();
    let interrupted='';
    for(const id of chosen.values()){const a=A[id]?.attribution;if(a)for(const k of identity(a))used.add(k);}
    const active=()=>!cancelled&&project===artworkProject&&(live?liveGuard(live):results.isConnected);
    const mode=framing.value;
    const cachedSearch=async(key,i)=>{const k=JSON.stringify([key,i>=0&&!overrides.has(i)?contextFor(i):[]]);let r=cache.get(k);if(!r){r=await searchRequest(key,i);if(!(r.errors||[]).length)cache.set(k,r);}return r;};
    if(live){hide();liveStatus(live,'Searching licensed artwork…');}
    try{
      if(live){
        for(const [index,id] of [...chosen].sort((a,b)=>a[0]-b[0])){if(!await applyLiveScene(live,ranges,index,id,mode)){stopLiveStoryboard('Live artwork stopped. Imported images remain in Media.',live);return;}}
      }
      for(let i=0;i<groups.length&&active();i++){
        if(chosen.has(i))continue;
        scene.value=String(i);scene.onchange();
        status.textContent=`Scene ${i+1}/${groups.length} · searching: ${query.value}`;
        if(live)liveStatus(live,'Scene '+(i+1)+' / '+groups.length+' · searching artwork…');
        try{
          const key=sceneQuery(i)||(broaden?(contextFor(i)[0]||(d.style||'abstract texture').slice(0,500)):'');
          if(!key){failures.push('Scene '+(i+1)+': no visual keywords');trace(failures.at(-1));continue;}
          let r=await cachedSearch(key,i);
          for(const error of r.errors||[])sourceErrors.add(error);
          if(!active())break;
          showDetails(r,'Scene '+(i+1)+' · ');
          if(r.skipped&&!broaden){failures.push('Scene '+(i+1)+': no visual keywords');continue;}
          if(r.unavailable){interrupted='All selected sources are unavailable on this connection. Use Test connections or select the other connection in QBRIQ.';break;}
          const unique=items=>(items||[]).filter(item=>!identity(item).some(k=>used.has(k)));
          let ranked=unique(r.items).filter(item=>item.relevance>0).map(item=>({item,reason:''}));
          const weak=broaden?unique(r.items).filter(item=>!(item.relevance>0)).map(item=>({item,reason:'Broader source match'})):[];
          if(broaden&&!ranked.length&&active()){
            const nearby=contextFor(i).find(q=>q.trim()&&q!==key&&q!==r.query);
            const broader=nearby||(!weak.length?((d.style||'abstract texture').slice(0,500)):null);
            if(broader&&broader!==key&&broader!==r.query){
              try{const alt=await cachedSearch(broader,-1);if(!active())break;showDetails(alt,nearby?'Nearby caption · ':'General visual fallback · ');
                for(const error of alt.errors||[])sourceErrors.add(error);
                if(!alt.unavailable&&!alt.skipped)ranked=unique(alt.items).filter(item=>item.relevance>0).map(item=>({item,reason:nearby?'Nearby caption match':'General visual fallback'}));
              }catch(e){trace('Nearby search · '+e.message);if([429,503,507].includes(e.status)){interrupted=e.message;break;}}
            }
          }
          ranked.push(...weak.filter(({item})=>!ranked.some(other=>identity(other.item).some(k=>identity(item).includes(k)))));
          let asset=null, selectedItem=null, matchReason='';
          for(const {item,reason} of ranked.slice(0,broaden?4:3)){
            if(!active())break;
            status.textContent=`Scene ${i+1}/${groups.length} · downloading ${item.title}…`;
            if(live)liveStatus(live,'Scene '+(i+1)+' / '+groups.length+' · downloading…');
            try{asset=await importCandidate(item);if(alreadyUsed(asset,i)||!canFit(asset,i)){trace('Scene '+(i+1)+' · skipped duplicate or short video');asset=null;continue;}selectedItem=item;matchReason=reason;break;}
            catch(e){trace('Scene '+(i+1)+' · '+item.title+' · '+e.message);if([413,429,503,507].includes(e.status)){interrupted=e.message;break;}}
          }
          if(project!==artworkProject)break;
          if(interrupted)break;
          if(!asset){const msg=`Scene ${i+1}: no relevant, unused downloadable match`;failures.push(msg);trace(msg);continue;}
          rememberAsset(asset);
          if(matchReason){approximate.set(i,matchReason);trace('Scene '+(i+1)+' · '+matchReason);}
          chosen.set(i,asset.id);for(const k of identity(selectedItem))used.add(k);selectedImages.set(i,selectedItem.download_url||selectedItem.image);
          trace('Scene '+(i+1)+' · imported '+selectedItem.title+(asset.attribution?.importedFrom?.previewFallback?' · preview-sized fallback':''));
          if(live){
            if(!liveGuard(live))break;
            try{if(!await applyLiveScene(live,ranges,i,asset.id,mode)){stopLiveStoryboard('Live artwork stopped. Imported images remain in Media.',live);break;}}
            catch(e){stopLiveStoryboard('Live artwork stopped · '+e.message+' · Imported images remain in Media.',live);break;}
            continue;
          }
          if(!results.isConnected)break;
          const card=document.createElement('article'),img=document.createElement('img'),label=document.createElement('p');
          img.src=file(asset.id,true);img.loading='lazy';img.referrerPolicy='no-referrer';img.alt=selectedItem.title;
          label.textContent=`Scene ${i+1} · ${matchReason?matchReason+' · ':''}${selectedItem.title} · ${selectedItem.license} · ${selectedItem.repository}${selectedItem.collection?' / '+selectedItem.collection:''}${asset.attribution?.importedFrom?.previewFallback?' · preview-sized import':''}`;
          const remove=document.createElement('button');remove.className='outline';remove.textContent='Remove selection';remove.onclick=()=>{if(chosen.get(i)===asset.id){chosen.delete(i);selectedImages.delete(i);approximate.delete(i);updateApply();}card.remove();};card.append(img,label,remove);results.append(card);
        }catch(e){const msg=`Scene ${i+1}: ${e.message}`;failures.push(msg);trace(msg);if([429,502,503,504,507].includes(e.status)){interrupted=e.message;break;}}
      }
    }finally{
      auto.disabled=false;search.disabled=false;probe.disabled=false;connection.disabled=false;cancel.disabled=true;scene.disabled=false;query.disabled=false;source.disabled=false;site.disabled=false;siteType.disabled=false;sitePermission.disabled=false;fallback.disabled=false;repairButton.disabled=false;updateApply();
      if(chosen.size<groups.length)auto.textContent='Retry missing scenes';
      status.textContent=`${chosen.size}/${groups.length} scenes selected${cancelled?' · stopped':''}${approximate.size?' · '+approximate.size+' fallback matches':''}${groups.length-chosen.size?' · '+(groups.length-chosen.size)+' remaining':''}. ${interrupted|| (chosen.size?'Review and apply the selected scenes.':'No images imported. Try the suggested visual keywords or another source.')}`;
      if(interrupted||sourceErrors.size)diagnostics.open=true;
      if(live)finishLiveStoryboard(live,live.placed.size+'/'+groups.length+' artwork scenes placed'+(approximate.size?' · '+approximate.size+' fallback matches':'')+'. '+(interrupted||'Unmatched gaps or footage left unchanged.'));
    }
  };
  search.onclick=async()=>{
    search.disabled=true;auto.disabled=true;probe.disabled=true;connection.disabled=true;source.disabled=true;scene.disabled=true;repairButton.disabled=true;resetTrace();previews.clear();results.replaceChildren();status.textContent='Searching selected repositories…';
    try{
      const sceneIndex=+scene.value;
      const r=await searchRequest(query.value,sceneIndex);
      if(!results.isConnected||project.id!==pid)return;
      showDetails(r);showAlternatives(r);
      if(r.skipped){status.textContent=r.hint;return;}
      status.textContent=r.unavailable?'Repositories unavailable — this is not a zero-match result. See retry details below.':`${r.items.length} licensed candidates · ${r.query}${!r.items.length?' · Try a shorter visual keyword or another source.':''}`;
      if((r.errors||[]).length)diagnostics.open=true;
      for(const item of r.items){
        const card=document.createElement('article'), img=document.createElement('img'), text=document.createElement('p'), link=document.createElement('a'), button=document.createElement('button');
        img.loading='lazy';img.referrerPolicy='no-referrer';img.alt=item.title;
        const previewLabel=document.createElement('div');previewLabel.className='artPreviewMessage';previewLabel.textContent='Loading preview…';
        const previewBox=document.createElement('div');previewBox.className='artPreviewBox';previewBox.append(img,previewLabel);
        text.textContent=[item.kind==='video'?'Video · silent':'',item.title,item.creator,item.license,item.repository,item.collection].filter(Boolean).join(' · ');
        link.href=item.source;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Source / licence';
        button.textContent=sceneIndex>=0?'Use for scene '+(sceneIndex+1):'Import to media';button.className='outline';
        button.onclick=async()=>{
          if(partial&&sceneIndex>=0&&identity(item).some(k=>usedFor(sceneIndex).keys.has(k)))return tell('Already used artwork. Choose a different result.');
          if(!unchanged())return tell('Timeline changed. Reopen storyboard to select the current intervals.');
          let live=null;
          const mode=framing.value;
          if(sceneIndex>=0&&$('#artPlacement')?.value==='live'){
            try{live=makeLiveStoryboard('artwork');live.repair=repair;liveStoryboard=live;hide();liveStatus(live,'Downloading artwork…');}
            catch(e){status.textContent=e.message;return;}
          }
          button.disabled=true;button.textContent='Downloading…';repairButton.disabled=true;auto.disabled=true;search.disabled=true;probe.disabled=true;apply.disabled=true;
          try{
            const asset=await importCandidate(item);
            if(project!==artworkProject)return;
            rememberAsset(asset);
            if(partial&&sceneIndex>=0&&(alreadyUsed(asset,sceneIndex)||!canFit(asset,sceneIndex)))throw Error('Choose unused artwork that fits this interval. Existing clips are unchanged.');
            if(live){if(await applyLiveScene(live,ranges,sceneIndex,asset.id,mode))finishLiveStoryboard(live,'Artwork placed · '+timecode(ranges[sceneIndex].start));else finishLiveStoryboard(live,'Artwork saved in Media; timeline was busy or changed.');return;}previews.local(img,previewLabel,file(asset.id,true));
            button.textContent=asset.attribution?.importedFrom?.previewFallback?'Imported · preview sized':'Imported';
            if(sceneIndex>=0){
              chosen.set(sceneIndex,asset.id);approximate.delete(sceneIndex);selectedImages.set(sceneIndex,item.download_url||item.image);updateApply();
              status.textContent=chosen.size+' / '+groups.length+' scenes selected';
            }else if(!partial){
              const place=document.createElement('button');place.className='outline';place.textContent='Append to picture track';
              place.onclick=()=>{if(project.id===pid){appendShot(asset.id,framing.value);place.disabled=true;refreshFit();}};card.append(place);
            }
          }catch(e){button.disabled=false;button.textContent='Retry import';status.textContent=e.message;trace(e.message);}
          finally{if(live)finishLiveStoryboard(live,'Artwork import ended. Check Media or retry search.');auto.disabled=!groups.length;search.disabled=false;probe.disabled=false;repairButton.disabled=false;updateApply();}
        };
        card.append(previewBox,text,link,button);results.append(card);
        if(item.kind==='video'&&!item.image){img.hidden=true;previewLabel.textContent='Video · thumbnail after import';}else previews.add(img,previewLabel,item);
      }
    }catch(e){status.textContent=e.message;trace(e.message);diagnostics.open=true;}finally{search.disabled=false;auto.disabled=!groups.length;probe.disabled=false;connection.disabled=false;source.disabled=false;scene.disabled=false;repairButton.disabled=false;}
  };
  if(repair&&!groups.length)status.textContent='No black placeholders or uncovered soundtrack intervals found.';
  query.onkeydown=e=>{if(e.key==='Enter'&&!search.disabled){e.preventDefault();search.click();}};
}

// Context-sensitive image director. The original generation recipe lives on the immutable media asset.
let imageDirectorKey='', imageDirectorMode='selection';
let headSuggestion='', headDefaultDuration=0, headLastStart=-1;
// Picture intervals are half-open; the soundtrack may extend past the last shot.
function pictureIndexAtHead(){
  const ms=Math.round(pos*1000);
  let end=0;
  for(let i=0;i<S.shots.length;i++){
    const clip=S.shots[i];
    end+=Math.round(clip.duration*1000);
    if(ms<end)return A[clip.id]&&A[clip.id].origin!=='timeline-gap'?i:-1;
  }
  return -1;
}
function updateImageDirectorJob(){
  if(!project||$('#imageDirector')?.hidden)return;
  const button=$('#clipImageGenerate'), note=$('#imageJobStatus');
  if(!button||!note)return;
  const job=activeJob();
  button.disabled=!!job||$('#clipImageModel')?.value==='';
  note.hidden=!job;
  note.textContent=job?[jobModelLabel(job),job.message||'Waiting for worker'].filter(Boolean).join(' · '):'';
  if(typeof refreshBurstDirector==='function')refreshBurstDirector();
}
function openImageAtPlayhead(){
  stop();
  imageDirectorMode='playhead';
  imageDirector();
  if(window.innerWidth<=800)$('#director').scrollIntoView({block:'nearest',behavior:'smooth'});
}
Object.assign(handlers,{imageAtPlayhead:openImageAtPlayhead});
function imageDirector(){
  if(typeof fxSession!=='undefined'&&fxSession)return;
  const panel=$('#imageDirector'), index=pictureIndexAtHead(), clip=S.shots[index], asset=clip&&A[clip.id];
  if(!panel)return;
  const continuation=typeof currentBurstContinuation==='function'?currentBurstContinuation():null;
  const atHead=!!continuation||imageDirectorMode==='playhead'||(imageDirectorMode==='selection'&&index<0);
  const on=atHead||(imageDirectorMode!=='video'&&asset?.kind==='image');
  $('#params').hidden=!!on;panel.hidden=!on;
  $('#director').classList.toggle('imageMode',!!on);
  $('#director .bar h2').textContent=continuation?'Continue from last frame':atHead?'Image at playhead':on?'Image director':'Muse Video 2';
  if(typeof refreshContinuationAction==='function')refreshContinuationAction(asset);
  if(!on){imageDirectorKey='';return;}
  const generation=continuation?continuation.recipe:atHead?null:asset.imageGeneration;
  const key=project.id+':'+(continuation?'continue:'+continuation.frame.id:atHead?'playhead':index+':'+clip.id);
  const start=continuation?continuation.end:atHead?roundTime(pos):clipStart(index,'video');
  // Do not default to a fraction of a second when the cursor is near a caption's end.
  const length=continuation?continuation.duration:atHead?roundTime(Math.max(.1,Math.min(1200-start,S.duration||8))):clip.duration;
  const clipLabel=timecode(start)+' – '+timecode(start+length);
  const captions=S.storyboard?.captions||[];
  const lyric=atHead?(captions.find(c=>c.start<=start&&start<c.end)?.text||
    captions.find(c=>c.start>=start&&c.start<start+length)?.text||''):
    captions.filter(c=>c.start<start+length&&c.end>start).map(c=>c.text).join(' ');
  if(key===imageDirectorKey){
    if(atHead) {
      const input=$('#headImageDuration'), prompt=$('#clipImagePrompt');
      if(start!==headLastStart){
        if(prompt.value===headSuggestion)prompt.value=lyric;
        if(input.valueAsNumber===headDefaultDuration)input.valueAsNumber=length;
        headSuggestion=lyric;headDefaultDuration=length;headLastStart=start;
      }
      $('#headImageStart').textContent=timecode(start);
      input.max=String(Math.max(0,roundTime(1200-start)));
      $('#headImageRange').textContent=timecode(start)+' – '+timecode(start+(input.valueAsNumber||0));
    }else $('#clipImageTime').textContent=clipLabel;
    if(typeof refreshBurstDirector==='function')refreshBurstDirector();
    return;
  }
  imageDirectorKey=key;
  if(atHead){headSuggestion=lyric;headDefaultDuration=length;headLastStart=start;}
  const prompt=generation?.prompt??lyric;
  const initialModel=continuation?'local-dreamshaper-7-lcm':atHead?(S.storyboard?.model||asset?.imageGeneration?.model||asset?.model||'meta'):(generation?.model||asset?.model||S.storyboard?.model||'meta');
  const choices=[['meta','Meta Muse Image 2'],['grok-imagine-image-2.0','Grok Imagine 2.0'],['grok-imagine-image','Grok Imagine'],['gpt-image-2.5-flare','OpenAI Flare'],['gpt-image-2.5-sunburst','OpenAI Sunburst']];
  if(storyLocalAvailable())choices.push(['local-dreamshaper-7-lcm','DreamShaper 7 LCM · Local']);
  const preferred=storyLocal(initialModel)||choices.some(([m])=>m===initialModel)?initialModel:'meta';
  panel.innerHTML=`<div class="imageDirectorForm">
    ${continuation?`<div class="imageDirectorSelection"><img src="${file(continuation.frame.id,true)}" alt=""><div><strong title="${esc(continuation.name)}">Last frame</strong><small title="${esc(continuation.name)}">${esc(continuation.name)}</small></div></div>`:''}
    ${atHead?`<div class="headImageTiming"><div><small>${continuation?'After clip':'Playhead'}</small><strong id="headImageStart">${timecode(start)}</strong></div><label>Duration (s)<input id="headImageDuration" type="number" min=".1" max="${Math.max(0,1200-start)}" step=".001" value="${length}"></label><button class="icon outline" id="closeHeadImage" title="Switch to video director" aria-label="Switch to video director">${icon('Film')}</button></div><small id="headImageRange">${esc(clipLabel)}</small>`:`<div class="imageDirectorSelection"><img src="${file(clip.id,true)}" alt=""><div><strong title="${esc(asset.name)}">${esc(asset.name)}</strong><small id="clipImageTime">${esc(clipLabel)}</small></div><button class="icon outline" id="newHeadImage" title="New image at playhead" aria-label="New image at playhead">${icon('ImagePlus')}</button></div>`}
    <label>Prompt<textarea id="clipImagePrompt" rows="5" maxlength="10000" placeholder="${atHead?'Describe a new image':'Describe the replacement image'}">${esc(prompt)}</textarea></label>
    ${generation?'<small class="imagePromptHint">Original generation prompt · edit to create a variation.</small>':lyric?'<small class="imagePromptHint">Prompt suggested from the timed captions.</small>':''}
    <div class="imageDirectorSettings"><label>Model<select id="clipImageModel">${storyOptions(preferred,choices)}</select></label>
    <label>Quality<select id="clipImageQuality"><option value="preview" ${(generation?.quality||(atHead?S.storyboard?.quality:null))==='preview'?'selected':''}>Low / preview</option><option value="hd" ${(generation?.quality||(atHead?S.storyboard?.quality:null))!=='preview'?'selected':''}>Medium / HD</option></select></label></div>
    <div id="clipImageRefs">
      <div class="row imageReferenceHeading"><strong>References</strong><div class="spacer"></div><small id="clipRefCount"></small></div>
      ${atHead?'':`<button type="button" id="clipSelfRef" class="imageSelfReference" aria-pressed="true"><img src="${file(clip.id,true)}" alt=""><span>Use selected image</span><span id="clipSelfStatus">✓</span></button>`}
      <div id="clipSelectedRefs" class="imageSelectedRefs" hidden></div>
      <details id="clipRefPicker" class="imageRefPicker"><summary>${atHead?'Choose reference images':'Add other images'}</summary><input id="clipRefSearch" type="search" placeholder="Search project images" aria-label="Search reference images"><div id="clipOtherRefs" class="imageRefGrid"></div></details>
    </div>
    ${localControls('clip',generation?.model==='local-dreamshaper-7-lcm'?generation:S.storyboard)}
    <small id="clipTextOnly" hidden>This model generates from text only. Select Grok Imagine 2.0 or Meta to use image references.</small>
    ${localSetupNote()?'<small role="status">'+esc(localSetupNote())+' · Reload Studio to refresh.</small>':''}
    <small id="clipImageCost" role="status"></small>
    <div id="clipModelCheckRow" class="row" hidden><button id="clipModelCheck" class="subtle compact" type="button">Check model access</button></div>
    <div id="clipModelCheckResult" class="providerResult" hidden role="status" aria-live="polite"></div>
    ${typeof burstDirectorMarkup==='function'&&storyLocalAvailable()?burstDirectorMarkup(atHead,continuation):''}
    <div class="imageDirectorActions"><button class="primary" id="clipImageGenerate">${atHead?'Generate image':'Generate variation'}</button><button class="icon outline" id="clipImageJobs" title="Results and jobs" aria-label="Results and jobs">${icon('Clock')}</button></div>
    <small id="imageJobStatus" role="status" aria-live="polite" hidden></small>
    <small id="clipPlacementHint">${atHead?'Places automatically at this range. Undo restores the previous cut.':'Replaces only this section. Undo restores the original.'}</small>
    </div>`;
  panel.scrollTop=0;
  const model=$('#clipImageModel'), quality=$('#clipImageQuality'), button=$('#clipImageGenerate'), picker=$('#clipRefPicker');
  const supportsRefs=()=>storyLocal(model.value)||['meta','grok-imagine-image-2.0'].includes(model.value);
  const maxRefs=()=>storyLocal(model.value)?1:model.value==='grok-imagine-image-2.0'?5:10;
  let selfRef=!atHead;
  if(atHead){
    $('#closeHeadImage').onclick=()=>{imageDirectorMode='video';imageDirectorKey='';imageDirector();};
    $('#headImageDuration').oninput=()=>imageDirector();
  }else $('#newHeadImage').onclick=openImageAtPlayhead;
  const chosen=new Set(continuation?[continuation.frame.id]:[]);
  const selection=()=>supportsRefs()?[...(selfRef?[clip.id]:[]),...chosen]:[];
  function renderChosen(){
    const ids=[...chosen];
    const selectedRefs=$('#clipSelectedRefs');
    selectedRefs.hidden=!ids.length;
    selectedRefs.innerHTML=ids.map(id=>`<button type="button" data-remove-ref="${esc(id)}" title="Remove ${esc(A[id]?.name||'reference')}" aria-label="Remove reference"><img src="${file(id,true)}" alt=""><span>×</span></button>`).join('');
    selectedRefs.querySelectorAll('[data-remove-ref]').forEach(b=>b.onclick=()=>{chosen.delete(b.dataset.removeRef);refreshRefs();});
  }
  function renderPicker(){
    if(!picker.open)return;
    const query=$('#clipRefSearch').value.trim().toLowerCase();
    const candidates=Object.values(A).filter(a=>a.kind==='image'&&a.origin!=='timeline-gap'&&(atHead||a.id!==clip.id)&&(!query||a.name.toLowerCase().includes(query)));
    const grid=$('#clipOtherRefs');
    grid.innerHTML=candidates.map(a=>`<button type="button" data-image-ref="${esc(a.id)}" aria-pressed="${chosen.has(a.id)}" title="${esc(a.name)}"><img loading="lazy" src="${file(a.id,true)}" alt=""><span>${esc(a.name)}</span></button>`).join('')||'<small>No matching images.</small>';
    grid.querySelectorAll('[data-image-ref]').forEach(b=>b.onclick=()=>{
      const id=b.dataset.imageRef;
      if(chosen.has(id))chosen.delete(id);
      else if(storyLocal(model.value)){selfRef=false;chosen.clear();chosen.add(id);}
      else if(selection().length>=maxRefs())return tell('Reference limit: '+maxRefs()+' images.');
      else chosen.add(id);
      refreshRefs();
    });
  }
  function refreshRefs(){
    if(!atHead){
      $('#clipSelfRef').setAttribute('aria-pressed',String(selfRef));
      $('#clipSelfStatus').textContent=selfRef?'✓':'+';
    }
    $('#clipRefCount').textContent=selection().length+' / '+maxRefs();
    refreshLocalControls('clip',storyLocal(model.value),selection().length>0);
    if(storyLocal(model.value))$('#clipImageCost').textContent=selection().length?'Local · image-to-image · no API charges':'Local · text-to-image · no API charges';
    renderChosen();renderPicker();
    if(typeof refreshBurstDirector==='function')refreshBurstDirector();
  }
  function update(){
    $('#clipModelCheckRow').hidden=!model.value||model.value==='meta'||storyLocal(model.value);
    quality.options[0].textContent=storyLocal(model.value)?'4 steps · '+localSizes[S.ratio][0]:'Low / preview';
    quality.options[1].textContent=storyLocal(model.value)?'Up to 8 steps · '+localSizes[S.ratio][1]:'Medium / HD';
    $('#clipImageRefs').hidden=!supportsRefs();
    $('#clipTextOnly').hidden=supportsRefs();
    const price=storyPrice({model:model.value,quality:quality.value},[{}]);
    if(storyLocal(model.value)&&selection().length>1){if(selfRef)chosen.clear();else{const first=[...chosen][0];chosen.clear();chosen.add(first);}}
    $('#clipImageCost').textContent=storyLocal(model.value)?(selection().length?'Local · image-to-image · no API charges':'Local · text-to-image · no API charges'):!model.value?'Choose an available model':price===null?'OpenAI · variable API cost (image and prompt tokens)':money(price)+' estimated per generation';
    refreshRefs();
  }
  model.onchange=()=>{
    const target=$('#clipModelCheckResult');target.hidden=true;target.replaceChildren();update();updateImageDirectorJob();
  };
  quality.onchange=update;
  $('#clipInfluence').oninput=$('#clipGuidance').oninput=()=>refreshLocalControls('clip',storyLocal(model.value),selection().length>0);
  $('#clipModelCheck').onclick=()=>checkStoryModel($('#clipModelCheck'),$('#clipModelCheckResult'),model.value);
  picker.ontoggle=renderPicker;
  $('#clipRefSearch').oninput=renderPicker;
  if(!atHead)$('#clipSelfRef').onclick=()=>{
    if(!selfRef&&storyLocal(model.value))chosen.clear();
    if(!selfRef&&selection().length>=maxRefs())return tell('Remove another reference first.');
    selfRef=!selfRef;refreshRefs();
  };
  update();
  if(typeof bindBurstDirector==='function'&&storyLocalAvailable())bindBurstDirector({atHead,model,quality,selection,button,continuation});
  updateImageDirectorJob();
  $('#clipImageJobs').onclick=()=>jobPanel();
  button.onclick=()=>{
    if(typeof burstDirectorActive==='function'&&burstDirectorActive())return queueDirectorBurst();
    if(activeJob())return tell('Wait for the current job.');
    if(!model.value||!storyModelAvailable(model.value))return tell('Choose an available model.');
    stop();
    if(button!==$('#clipImageGenerate'))return;
    const prompt=$('#clipImagePrompt').value.trim();
    if(!prompt)return tell('Enter a prompt.');
    const refs=selection();
    if(refs.length>maxRefs())return tell('Too many image references for this model.');
    const cents=storyPrice({model:model.value,quality:quality.value},[{}]);
    let placement;
    if(atHead){
      if(continuation&&continuation.signature!==pictureSignature(S.shots))return tell('Source clip changed. Reopen continuation.');
      const start=continuation?continuation.end:roundTime(pos), duration=roundTime($('#headImageDuration').valueAsNumber);
      if(!Number.isFinite(duration)||duration<.1||start+duration>1200.00001)return tell('Choose a valid image duration (at least 0.1 s within 20 minutes).');
      // Validate fragment lengths before the paid job; the backend checks the same snapshot.
      try{artworkSequence(S.shots,[{start,end:start+duration}],new Map([[0,'generated']]),null);}catch(e){return tell(e.message);}
      placement={playheadImage:{start,duration,timeline:structuredClone(S.shots)}};
    }else placement={clipImage:{index,id:clip.id,timeline:structuredClone(S.shots)}};
    delete button.dataset.requestId;
    storyboardQueue('storyboard',button,{...placement,project:project.id,imagePrompt:prompt,imageRefs:refs,model:model.value,quality:quality.value,cents,...(storyLocal(model.value)?readLocalControls('clip'):{})});
  };
}
