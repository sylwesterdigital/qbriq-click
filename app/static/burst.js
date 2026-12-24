'use strict';
// One growing local video asset, not hundreds of timeline stills.
let burstRun=null;
const burstLimit=2400;
const burstFps=rate=>[24,30,48,60,120,240].find(n=>n>=rate);
function burstPanel(){
  if(!storyLocalAvailable())return tell('DreamShaper must be ready on this Mac.');
  if(activeJob())return jobPanel();
  stop();
  const current=project, snapshot=structuredClone(S.shots), index=pictureIndexAtHead(), selectedClip=S.shots[index], selectedAsset=A[selectedClip?.id];
  const sources=Object.values(A).filter(a=>a.kind==='image'&&a.origin!=='timeline-gap');
  if(!sources.length)return tell('Import or generate a source image first.');
  const reference=selectedAsset?.kind==='image'?selectedAsset:sources[0];
  const head=roundTime(pos), range=readExportRange();
  const scopes={head:{start:head,duration:roundTime(Math.min(8,1200-head))}};
  if(selectedClip)scopes.clip={start:roundTime(clipStart(index,'video')),duration:selectedClip.duration};
  if(range)scopes.test={start:roundTime(range.start/24),duration:roundTime(range.frames/24)};
  const chosen=selectedClip?'clip':range?'test':'head';
  const prompt=reference.imageGeneration?.prompt||S.prompt||S.storyboard?.captions?.find(c=>c.start<=head&&c.end>head)?.text||'Preserve the source composition, subtle variation';
  show('DreamShaper burst',`<form id="burstForm" class="stack">
    <div class="burstSource"><img id="burstSourcePreview" src="${file(reference.id,true)}" alt=""><label>Source image<select id="burstSource">${sources.map(a=>`<option value="${a.id}" ${a.id===reference.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select></label></div>
    <label>Prompt<textarea id="burstPrompt" maxlength="10000" rows="4">${esc(prompt)}</textarea></label>
    <label>Timeline range<select id="burstScope"><option value="head">From playhead</option>${scopes.clip?'<option value="clip">Selected clip</option>':''}${scopes.test?'<option value="test">IN / OUT range</option>':''}<option value="custom">Custom</option></select></label>
    <div class="row"><label>Start (s)<input id="burstStart" type="number" min="0" max="1199.9" step=".001"></label><label>Duration (s)<input id="burstDuration" type="number" min=".1" max="1200" step=".001"></label></div>
    <div class="row"><label>Frequency<input id="burstFrequency" type="number" min=".02" max="240" step="any" value="2"></label><label>Unit<select id="burstUnit"><option value="fps">Images / second</option><option value="interval">Seconds / image</option></select></label></div>
    <div class="row"><label>Reference mode<select id="burstContinuity"><option value="anchor">Fixed source · stable</option><option value="previous">Previous frame · evolving</option></select></label><label>Quality<select id="burstQuality"><option value="preview">Preview · 4 steps</option><option value="hd">HD · up to 8 steps</option></select></label></div>
    ${localControls('burst',{localStrength:Math.min(reference.imageGeneration?.localStrength??.15,.15),localGuidance:Math.min(reference.imageGeneration?.localGuidance??4,4)})}
    <label>Seed <input id="burstSeed" type="number" min="0" max="4294967295" step="1" placeholder="Random"></label>
    <label class="storyCheck"><input id="burstLive" type="checkbox" checked> Place growing video and follow the playhead</label>
    <div id="burstEstimate" class="note" role="status"></div>
    <p class="small">Frequency sets the video timing, not generation speed. Each still is generated locally; dense bursts may take a long time. Source MP4 retains up to 240 fps; standard project exports remain 24 fps. Stop keeps completed frames.</p>
    <div class="actions"><button type="button" class="subtle" data-act="close">Cancel</button><button id="burstGenerate" type="submit" class="primary">Start burst</button></div>
  </form>`,true);
  const form=$('#burstForm'), scope=$('#burstScope'), start=$('#burstStart'), duration=$('#burstDuration'), frequency=$('#burstFrequency'), unit=$('#burstUnit'), button=$('#burstGenerate');
  scope.value=chosen;
  function setScope(){
    const r=scopes[scope.value];if(r){start.value=r.start;duration.value=r.duration;}
    start.disabled=duration.disabled=scope.value!=='custom';refresh();
  }
  function values(){
    const f=frequency.valueAsNumber, rate=unit.value==='fps'?f:1/f, a=roundTime(start.valueAsNumber),d=roundTime(duration.valueAsNumber);
    const count=Math.ceil(d*rate-1e-9);
    return {f,rate,a,d,count,fps:burstFps(rate)};
  }
  function refresh(){
    const v=values();let error='';
    if(!Number.isFinite(v.a)||!Number.isFinite(v.d)||v.a<0||v.d<.1||v.a+v.d>1200.00001)error='Choose a range of at least 0.1 seconds inside the timeline.';
    else if(!Number.isFinite(v.rate)||v.rate<.02||v.rate>240)error='Choose one image per 50 seconds up to 240 images per second.';
    else if(v.count>burstLimit)error=v.count.toLocaleString()+' images exceed the '+burstLimit+' image limit. Reduce duration or frequency.';
    else if(!$('#burstPrompt').value.trim())error='Enter a prompt.';
    else try{artworkSequence(snapshot,[{start:v.a,end:v.a+v.d}],new Map([[0,'generated']]),null);}catch(e){error=e.message;}
    const seed=$('#burstSeed');if(seed.value!==''&&(!Number.isInteger(seed.valueAsNumber)||seed.valueAsNumber<0||seed.valueAsNumber>4294967295))error='Choose a valid integer seed.';
    button.disabled=!!error||!!activeJob();
    $('#burstEstimate').textContent=error||v.count.toLocaleString()+' generated images · '+v.d.toFixed(3)+' s · '+v.fps+' fps MP4 · no API charges';
    refreshLocalControls('burst',true,true);
  }
  scope.onchange=setScope;
  unit.onchange=()=>{
    frequency.min=unit.value==='fps'?.02:1/240;frequency.max=unit.value==='fps'?240:50;
    frequency.value=unit.value==='fps'?2:1;refresh();
  };
  $('#burstSource').onchange=()=>{$('#burstSourcePreview').src=file($('#burstSource').value,true);refresh();};
  form.oninput=refresh;setScope();
  form.onsubmit=async e=>{
    e.preventDefault();if(button.disabled||activeJob())return;
    if(project!==current||pictureSignature(S.shots)!==pictureSignature(snapshot))return tell('Picture track changed. Reopen Burst.');
    const v=values(),follow=$('#burstLive').checked, seed=$('#burstSeed').value;
    const payload={kind:'burst',id:uid(),timeline:snapshot,start:v.a,duration:v.d,frequency:v.f,unit:unit.value,
      reference:$('#burstSource').value,prompt:$('#burstPrompt').value.trim(),quality:$('#burstQuality').value,
      continuity:$('#burstContinuity').value,...readLocalControls('burst'),seed:seed===''?null:Number(seed)};
    button.disabled=true;button.textContent='Queuing burst…';
    try{
      await flush();if(project!==current)return;
      const run={project:current,original:snapshot,expected:pictureSignature(snapshot),music:storyboardSourceKey(S.music),
        ratio:S.ratio,follow,last:0,gap:null};
      const r=await api(endpoint('/jobs'),'POST',{...payload,revision:project.revision});
      if(project!==current)return;
      run.id=r.id;burstRun=run;pending.add(r.id);hide();tell('DreamShaper burst queued. Stop keeps completed frames.');await poll();
    }catch(e){report(e);button.disabled=false;button.textContent='Start burst';}
  };
}
function burstClear(){
  burstRun=null;
  const bar=$('#burstBar');if(bar)bar.hidden=true;
  $('#studio')?.classList?.remove('hasBurst');
}
function burstJobUI(){
  const bar=$('#burstBar'),link=$('#burstLink');
  if(link)link.hidden=!storyLocalAvailable();
  if(!bar||!project)return;
  const job=project.jobs.find(j=>j.kind==='burst'&&!['completed','failed'].includes(j.status))||
    (burstRun?.project===project&&project.jobs.find(j=>j.id===burstRun.id));
  bar.hidden=!job;$('#studio')?.classList?.toggle('hasBurst',!!job);
  if(!job)return;
  const count=job.burstGenerated||0, published=job.burstPublished||0;
  $('#burstProgress').textContent='Burst · '+count+'/'+(job.burstCount||'?')+' images · '+(job.cancel_requested?'stopping safely':published+' in video');
  const preview=$('#burstLatest'), url=endpoint('/jobs/'+job.id+'/burst/preview?frame='+count);
  preview.hidden=!count||['completed','failed'].includes(job.status);
  if(!preview.hidden&&preview.getAttribute('src')!==url)preview.src=url;
  const stop=$('#burstStop');stop.dataset.job=job.id;stop.disabled=!!job.cancel_requested||['completed','failed'].includes(job.status);
  stop.textContent=job.cancel_requested?'Stopping…':'Stop & keep frames';
}
function burstMatches(run){
  return run.project===project&&run.expected===pictureSignature(S.shots)&&run.music===storyboardSourceKey(S.music)&&run.ratio===S.ratio;
}
async function burstPlace(run,detail){
  if(!burstMatches(run)||!detail.asset||!detail.result.duration)return false;
  const task=detail.task,d=detail.result.duration,id=detail.output;
  if(detail.asset.duration+.003<d)return false;
  const ranges=[{start:task.start,end:roundTime(task.start+d)}],chosen=new Map([[0,id]]);
  let next;
  try{
    next=artworkSequence(run.original,ranges,chosen,run.gap);
    if(next.some(c=>!c.id)){run.gap=await getTimelineGap(project.id);if(!burstMatches(run))return false;next=artworkSequence(run.original,ranges,chosen,run.gap);}
  }catch(e){return false;} // a provisional range can leave a sub-.1s fragment; try next checkpoint.
  if(!burstMatches(run)||modal.open||playing||trimDrag||deriving)return false;
  const offset=Math.max(0,Math.min(d-.001,(detail.result.published-1)*task.rateDenominator/task.rateNumerator));
  const at=roundTime(task.start+offset);
  stop();imageDirectorMode='selection';imageDirectorKey='';
  if(pictureSignature(next)!==run.expected){
    edit('Placed DreamShaper burst',()=>{S.shots=next;lane='video';pos=at;selected=pictureIndexAtHead();multiClips.clear();selectionAnchor=-1;});
    run.expected=pictureSignature(S.shots);
  }
  run.last=detail.result.published;followLiveScene(at);
  try{await flush();}catch(e){run.follow=false;report(e);return false;}return true;
}
async function burstPoll(list,finished=null){
  const current=project,run=burstRun?.project===current?burstRun:null;
  const job=(run&&list.find(j=>j.id===run.id))||list.find(j=>j.kind==='burst'&&!['completed','failed'].includes(j.status))||(finished?.kind==='burst'?finished:null);
  if(!job)return;
  const terminal=['completed','failed'].includes(job.status), count=job.burstPublished||0;
  if(run?.follow&&!burstMatches(run)){run.follow=false;tell('Timeline changed. Burst continues in Media without automatic placement.');}
  const needsAsset=job.output&&A[job.output]?.burstFrames!==count;
  if(needsAsset||(run&&run.follow&&count>run.last)||terminal){
    const detail=await api(endpoint('/jobs/'+job.id+'/burst'));
    if(project!==current)return;
    if(detail.asset){
      A[detail.output]=detail.asset;
      const i=project.assets.findIndex(a=>a.id===detail.output);
      if(i<0)project.assets.unshift(detail.asset);else project.assets[i]=detail.asset;
      mediaBin();
    }
    if(run?.follow&&detail.result.published>run.last){
      if(modal.open||playing||trimDrag||deriving)return;
      if(!await burstPlace(run,detail)&&terminal)tell('Burst saved in Media. Place it from Jobs if the range changed.');
    }
  }
  if(terminal){if(run)burstClear();else burstJobUI();tell(job.message||'Burst complete.');}
}
async function burstStop(button){
  const current=project;button.disabled=true;
  try{await api(endpoint('/jobs/'+button.dataset.job+'/burst/stop'),'POST',{});if(project===current){tell('Stopping burst safely. Completed images will be retained.');await poll();}}
  catch(e){report(e);button.disabled=false;}
}
async function burstFinalize(button){
  const current=project;button.disabled=true;
  try{const r=await api(endpoint('/jobs/'+button.dataset.job+'/burst/finalize'),'POST',{});if(project===current){pending.add(r.id);hide();await poll();}}
  catch(e){report(e);button.disabled=false;}
}
async function burstJob(button){
  const current=project,detail=await api(endpoint('/jobs/'+button.dataset.job+'/burst'));
  if(project!==current)return;
  if(!detail.asset)return tell('No playable burst yet.');
  A[detail.output]=detail.asset;const i=project.assets.findIndex(a=>a.id===detail.output);
  if(i<0)project.assets.unshift(detail.asset);else project.assets[i]=detail.asset;
  const task=detail.task,gap=Object.values(A).find(a=>a.origin==='timeline-gap')?.id;
  let matches=pictureSignature(task.timeline)===pictureSignature(S.shots);
  const existing=S.shots.find(c=>c.id===detail.output);
  if(!matches&&existing)try{
    matches=pictureSignature(artworkSequence(task.timeline,[{start:task.start,end:task.start+existing.duration}],new Map([[0,detail.output]]),gap))===pictureSignature(S.shots);
  }catch(e){}
  if(!matches||task.ratio!==S.ratio||storyboardSourceKey(task.music)!==storyboardSourceKey(S.music))return tell('Original range changed. The burst remains in Media; drag it to the desired position.');
  const run={project:current,original:task.timeline,expected:pictureSignature(S.shots),ratio:S.ratio,music:storyboardSourceKey(S.music),gap,last:0};
  hide();if(!await burstPlace(run,detail))tell('Cannot place this range. The video remains in Media.');
}
Object.assign(handlers,{burst:burstPanel,burstStop,burstFinalize,burstJob});
