'use strict';
// Lyrics storyboard. Drafts use the same saved edit/undo mechanism as the timeline.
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
  caption: 'Vocal transcription · ' + money(j.price),
  align: 'Lyrics correction · Muse Spark',
  storyboard: 'Storyboard · ' + money(j.price),
  export: 'MP4 export',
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
function storyboardDraft() {
  return S.storyboard ? structuredClone(S.storyboard) : {
    source:storyboardSource(), captions:[], group:1, quality:'hd', style:storyboardDefaults, lyrics:'', refs:false, continuity:true,
  };
}
async function storyboardQueue(kind, button, extra={}) {
  if (button.disabled || activeJob()) return tell('Wait for the current job to finish.');
  if (!me.hasKey) return tell('Add your Meta API key in Workspace settings first.');
  const pid = project.id;
  button.disabled = true;
  const old = button.innerHTML;
  button.innerHTML = icon('LoaderCircle','spin')+' Queuing…';
  button.dataset.requestId ||= uid();
  try {
    await flush();
    if (project.id !== pid) return;
    const r=await api(endpoint('/jobs'),'POST',{
      kind, id:button.dataset.requestId, revision:project.revision, ...extra,
    });
    if (project.id !== pid) return;
    pending.add(r.id); hide(); await poll();
    tell(kind === 'storyboard' ? 'Storyboard queued. Images are saved individually.' :
      kind === 'caption' ? 'Transcribing the edited soundtrack…' : 'Correcting the captions…');
  } catch(e) {
    report(e);
  } finally {
    button.innerHTML=old;
    button.disabled=false;
  }
}
async function storyboardPanel(jobId=null) {
  stop();
  const pid = project.id;
  await flush();
  if (project.id !== pid) return;
  let draft=storyboardDraft(), result=null;
  if (jobId) {
    result=await api(endpoint('/jobs/'+jobId+'/storyboard'));
    if (project.id !== pid) return;
    if (result.kind === 'storyboard') return storyboardResults(result);
    if (result.result.captions?.length) {
      draft={...draft, source:result.source, captions:result.result.captions};
    }
  }
  if (!S.music.length && !draft.captions.length) {
    show('Lyrics storyboard', '<p>Add an audio clip to the music track first. Then open Storyboard to transcribe the edited soundtrack.</p><div class="actions">'+action('song','Add soundtrack','Music2','primary')+'</div>');
    return;
  }
  const running=activeJob();
  const recent=project.jobs.filter(j=>storyboardKinds.includes(j.kind)).slice(0,5);
  const refs=S.refs.filter(id=>A[id]?.kind==='image').length;
  const duration=storyboardLength(S.music);
  show('Lyrics storyboard', `<div id="storyboardEditor" class="stack">
    <div class="row"><div><strong>Soundtrack</strong><div class="small">${timecode(duration)} · ${S.music.length} audio ${S.music.length===1?'clip':'clips'}</div></div><div class="spacer"></div>
      <button id="transcribeSong" class="outline" ${running||!duration?'disabled':''}>${icon('AudioLines')}Transcribe vocals</button></div>
    <p class="small">Muse Voice Transcribe · estimated ${money(Math.ceil(duration/200))} · sends the edited audio to Meta. Singing and estimated phrase boundaries need review.</p>
    ${running ? `<div class="note">${esc(running.message||running.status)} · open Results for live progress</div>` : ''}
    ${recent.length ? `<div class="storyRecent">${recent.map(j=>`<button class="subtle compact" data-act="storyboardJob" data-job="${j.id}">${icon(j.status==='completed'?'Check':j.status==='failed'?'TriangleAlert':'Clock')}${esc(storyboardJobName(j))} · ${esc(j.status)}</button>`).join('')}</div>` : ''}
    ${result?.message ? `<p class="note">${esc(result.message)}. Review before saving or generating.</p>` : ''}
    <div class="storySection">
      <div class="row"><h3>1 · Timed captions</h3><div class="spacer"></div><button id="captionImport" class="outline compact">${icon('Upload')}SRT / VTT</button><button id="captionExport" class="outline compact">${icon('Download')}SRT</button></div>
      <input type="file" id="captionFile" accept=".srt,.vtt,text/plain,text/vtt" hidden>
      <div id="storySourceWarning" class="note" hidden>Soundtrack changed since these captions were timed. Review the times before using the current soundtrack. <button id="useCurrentAudio" class="outline compact">Use current audio timing</button></div>
      <div class="captionHeading"><span>Start (s)</span><span>End (s)</span><span>Caption / lyric</span><span></span></div>
      <div id="captionRows">${draft.captions.map(storyboardRow).join('')}</div>
      <div class="row"><button id="captionAdd" class="outline compact">${icon('Plus')}Add caption</button><div class="spacer"></div><button id="captionSave" class="outline compact">${icon('Save')}Save captions</button></div>
    </div>
    <div class="storySection">
      <div class="row"><h3>2 · Correct with source lyrics <span class="small">(optional)</span></h3><div class="spacer"></div><button id="lyricsImport" class="outline compact">${icon('Upload')}.txt</button></div>
      <input type="file" id="lyricsFile" accept=".txt,text/plain" hidden>
      <textarea id="storyLyrics" rows="4" maxlength="24000" placeholder="Paste the original Suno lyrics, without timestamps…">${esc(draft.lyrics||'')}</textarea>
      <div class="row"><span class="small">Muse Spark corrects wording within the existing time spans. One token-billed request.</span><div class="spacer"></div><button id="alignLyrics" class="outline" ${running?'disabled':''}>Correct captions</button></div>
    </div>
    <div class="storySection">
      <h3>3 · Generate image sequence</h3>
      <label>Visual direction<textarea id="storyStyle" rows="3" maxlength="2500" placeholder="Describe the shared visual style">${esc(draft.style)}</textarea></label>
      <div class="row"><label>Captions per image<input id="storyGroup" type="number" min="1" max="60" step="1" value="${draft.group}"></label>
        <label>Image resolution<select id="storyQuality"><option value="preview" ${draft.quality==='preview'?'selected':''}>Preview · ${storyboardSizes[S.ratio][0]}</option><option value="hd" ${draft.quality==='hd'?'selected':''}>HD · ${storyboardSizes[S.ratio][1]}</option></select></label></div>
      <label class="storyCheck"><input id="storyRefs" type="checkbox" ${draft.refs?'checked':''}> Use selected visual references (${refs})</label>
      <label class="storyCheck"><input id="storyContinuity" type="checkbox" ${draft.continuity?'checked':''}> Carry visual continuity from the previous image</label>
      <div id="storyPlan" class="note" role="status"></div>
      <div class="actions"><button class="subtle" data-act="close">Close</button><button id="generateStoryboard" class="primary" ${running?'disabled':''}>${icon('Sparkles')}Generate images</button></div>
      <p class="small">Muse Image 2 · $0.01 per image at either resolution. Review results and replace the picture track in one undoable edit. The music track stays unchanged.</p>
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
    return {...draft, captions:readRows(), group:$('#storyGroup').valueAsNumber,
      quality:$('#storyQuality').value, style:$('#storyStyle').value.trim(), lyrics:$('#storyLyrics').value,
      refs:$('#storyRefs').checked, continuity:$('#storyContinuity').checked};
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
    const d=readDraft();
    $('#storySourceWarning').hidden=storyboardSourceMatches(d.source);
    generation.disabled=true;
    $('#alignLyrics').disabled=!!running||!d.captions.length||!storyboardSourceMatches(d.source)||!$('#storyLyrics').value.trim();
    $('#captionExport').disabled=!d.captions.length;
    try {
      validate(d);
      if (!storyboardSourceMatches(d.source)) throw Error('Review timing for the changed soundtrack.');
      const count=Math.ceil(d.captions.length/d.group);
      if (count>180) throw Error('Group more captions to make at most 180 images.');
      if (d.refs&&refs>(d.continuity?9:10)) throw Error('Use fewer visual references (9 with continuity, 10 without).');
      let last=0;
      for(let i=d.group;i<d.captions.length;i+=d.group) {
        if(d.captions[i].start-last<.09999) throw Error('Group more captions. Image cuts must be at least 0.1 s apart.');
        last=d.captions[i].start;
      }
      if(storyboardLength(d.source)-last<.09999) throw Error('The final image is too short. Group more captions.');
      note.textContent=`${d.captions.length} captions → ${count} images · ${timecode(storyboardLength(d.source))} · estimated ${money(count)}`;
      generation.innerHTML=icon('Sparkles')+`Generate ${count} ${count===1?'image':'images'} · ${money(count)}`;
      generation.disabled=!!running;
    } catch (e) {note.textContent=e.message;generation.innerHTML=icon('Sparkles')+'Generate images';}
  }
  async function saveDraft() {
    const next=readDraft();validate(next,false);
    edit('Saved storyboard captions',()=>{S.storyboard=next;});
    draft=structuredClone(next);await flush();
    return next;
  }
  function replaceRows(newRows,source=draft.source) {
    draft.source=source; rows.innerHTML=newRows.map(storyboardRow).join('');refresh();
  }
  body.querySelector('#storyboardEditor').addEventListener('input',refresh);
  rows.onclick=(e)=>{const b=e.target.closest('[data-caption-delete]');if(b){b.closest('.captionRow').remove();refresh();}};
  $('#captionAdd').onclick=()=>{
    if(rows.children.length>=600)return tell('Caption limit reached.');
    const all=readRows(), start=all.length?all.at(-1).end:0, end=Math.min(storyboardLength(draft.source),start+3);
    if(end-start<.05)return tell('Make room within the soundtrack first.');
    rows.insertAdjacentHTML('beforeend',storyboardRow({start,end,text:'',estimated:false}));refresh();
    rows.lastElementChild.querySelector('textarea').focus();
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
  $('#captionSave').onclick=async()=>{try{await saveDraft();tell('Captions saved.');}catch(ex){report(ex);}};
  $('#transcribeSong').onclick=()=>storyboardQueue('caption',$('#transcribeSong'),{cents:Math.ceil(duration/200)});
  $('#alignLyrics').onclick=async(e)=>{
    const button=e.currentTarget, lyrics=$('#storyLyrics').value.trim();
    button.disabled=true;
    try{await saveDraft();button.disabled=false;await storyboardQueue('align',button,{lyrics});}catch(ex){report(ex);button.disabled=false;}
  };
  generation.onclick=async()=>{
    generation.disabled=true;
    try{const d=await saveDraft();generation.disabled=false;await storyboardQueue('storyboard',generation,{cents:Math.ceil(d.captions.length/d.group)});}catch(ex){report(ex);generation.disabled=false;}
  };
  refresh();
}
function storyboardResults(job) {
  const images=job.result.images||[], plan=job.plan||[], complete=images.length===plan.length && plan.length>0;
  const valid=storyboardSourceMatches(job.source), running=activeJob();
  show('Storyboard results',`<div class="stack">
    <div class="row"><h3>${images.length} of ${plan.length} images</h3><div class="spacer"></div><span class="small">${esc(job.message||job.status)}</span></div>
    ${!valid?'<div class="note">The soundtrack changed. These images remain in Media, but their original timing must match the soundtrack before applying.</div>':''}
    <div class="storyResultGrid">${plan.map((p,i)=>`<article>${images[i]? `<button data-item="${images[i]}" title="Preview scene ${i+1}"><img loading="lazy" src="${file(images[i],true)}" alt=""></button>`:'<div class="storyPlaceholder">'+icon('Image')+'</div>'}
      <div class="small">${timecode(p.start)} – ${timecode(p.start+p.duration)}</div><p>${esc(p.text)}</p></article>`).join('')}</div>
    <p>${complete ? 'Replace the '+S.shots.length+' current picture clips with this timed sequence. Your soundtrack and media stay unchanged. Undo restores the previous cut.' : 'Completed images are saved in Media. A failed batch can resume its remaining images after you check Meta for the interrupted request.'}</p>
    <div class="actions"><button class="outline" data-act="storyboard">Back to captions</button><div class="spacer"></div>
    ${complete?`<button id="applyStoryboard" class="primary" ${valid?'':'disabled'}>${icon('Film')}Place ${images.length} images on timeline</button>`:
      job.status==='failed'&&valid?`<button id="resumeStoryboard" class="primary" ${running?'disabled':''}>Resume ${plan.length-images.length} images · ${money(plan.length-images.length)}</button>`:''}</div>
    </div>`,true);
  body.dataset.storyboard='results';cleanup=()=>delete body.dataset.storyboard;
  const apply=$('#applyStoryboard');
  if (apply) apply.onclick=()=>{
    if(!storyboardSourceMatches(job.source))return tell('The soundtrack changed.');
    if(!images.every(id=>A[id]?.kind==='image'))return tell('Reload this project to see the generated images.');
    hide();stop();
    edit('Placed lyrics storyboard',()=>{
      S.shots=plan.map((p,i)=>({id:images[i],start:0,duration:p.duration}));
      lane='video';selected=0;pos=0;multiClips.clear();selectionAnchor=-1;
    });
    tell('Storyboard placed on the picture track.');
  };
  const resume=$('#resumeStoryboard');
  if(resume)resume.onclick=()=>storyboardQueue('storyboard',resume,{resume:job.id,cents:plan.length-images.length});
}
Object.assign(handlers,{
  storyboard:()=>storyboardPanel(),
  storyboardJob:(button)=>storyboardPanel(button.dataset.job),
});
