'use strict';
// One growing local video asset, not hundreds of timeline stills.
let burstRun=null;
const burstLimit=2400;
const burstFps=rate=>[24,30,48,60,120,240].find(n=>n>=rate);
// The Image Director owns the source, prompt, quality and influence. Burst only
// adds sequence-specific controls; switching modes never rebuilds that form.
let burstDirector=null, burstSubmitting=null, burstContinuation=null, continuationBusy=null;
function currentBurstContinuation(){
  return imageDirectorMode==='continuation'&&burstContinuation?.project===project?burstContinuation:null;
}
function refreshContinuationAction(asset){
  const button=$('#continueBurst');
  if(!button)return;
  button.hidden=!(storyLocalAvailable()&&asset?.kind==='video');
  button.disabled=!!activeJob()||continuationBusy===project;
  button.textContent=continuationBusy===project?'Extracting last frame…':'Continue from last frame';
}
async function openBurstContinuation(){
  if(!storyLocalAvailable())return tell('DreamShaper must be ready on this Mac.');
  if(activeJob()||continuationBusy===project||deriving)return tell('Wait for the current job to finish.');
  stop();
  const index=pictureIndexAtHead(),clip=S.shots[index],asset=clip&&A[clip.id];
  if(asset?.kind!=='video')return tell('Select a video clip first.');
  const current=project,signature=pictureSignature(S.shots),
    end=roundTime(clipStart(index,'video')+clip.duration),
    sourceEnd=Math.round(Math.min(asset.duration,clip.start+clip.duration*(clip.speed||1))*1e6)/1e6;
  if(end>1199.9)return tell('The timeline has no room for a continuation.');
  continuationBusy=current;refreshContinuationAction(asset);
  try{
    const frame=await derivedMedia(current,{id:clip.id,operation:'last-frame',start:sourceEnd});
    if(!frame||project!==current)return;
    if(pictureSignature(S.shots)!==signature||pictureIndexAtHead()!==index)
      return tell('Clip changed. Last frame saved in Media; select the source clip again.');
    const recipe={model:'local-dreamshaper-7-lcm',quality:'preview',frequency:2,unit:'fps',
      continuity:'previous',localStrength:.15,localGuidance:4,...frame.burstRecipe};
    if(!recipe.prompt)recipe.prompt=asset.imageGeneration?.prompt||S.prompt||'Continue the same subject and scene with subtle motion.';
    const rate=recipe.unit==='interval'?1/recipe.frequency:recipe.frequency;
    const duration=Math.max(.1,Math.floor(Math.min(clip.duration,1200-end,burstLimit/Math.max(.02,rate))*1000)/1000);
    burstContinuation={project:current,signature,end,duration,frame,recipe,name:asset.name};
    imageDirectorMode='continuation';imageDirectorKey='';stop();
    seek(end,false);
    if(window.innerWidth<=800)$('#director').scrollIntoView({block:'nearest',behavior:'smooth'});
  }catch(e){report(e);}
  finally{if(continuationBusy===current)continuationBusy=null;if(project===current)refreshContinuationAction(A[S.shots[pictureIndexAtHead()]?.id]);}
}
function burstDirectorMarkup(atHead,continuation=null){
  return `<div id="clipBurstMode" class="burstMode" role="group" aria-label="Generate still or burst" hidden>
    <button type="button" id="burstStillMode" aria-pressed="true">Still</button>
    <button type="button" id="burstSequenceMode" aria-pressed="false">${icon('Film')} Burst</button>
  </div>
  <div id="clipBurstSettings" class="burstInline" hidden>
    <div class="burstGrid"><label>Frequency<input id="burstFrequency" type="number" min=".02" max="240" step="any" value="2"></label><label>Unit<select id="burstUnit"><option value="fps">Images / sec</option><option value="interval">Sec / image</option></select></label></div>
    <label class="burstRefMode">Reference<select id="burstContinuity"><option value="anchor">Fixed source</option><option value="previous">Previous frame</option></select></label>
    <details id="burstAdvanced" class="imageRefPicker"><summary>Range &amp; options</summary>
      <div class="burstAdvancedGrid">
        <label ${continuation?'hidden':''}>Timeline range<select id="burstScope">${atHead?'':'<option value="clip">Selected clip</option>'}<option value="head">From playhead</option><option value="test">IN / OUT range</option><option value="custom">Custom</option></select></label>
        <div id="burstCustomRange" class="burstGrid" hidden><label>Start (s)<input id="burstStart" type="number" min="0" max="1199.9" step=".001"></label><label>Duration (s)<input id="burstDuration" type="number" min=".1" max="1200" step=".001"></label></div>
        <label>Seed<input id="burstSeed" type="number" min="0" max="4294967295" step="1" placeholder="Random"></label>
        <label class="burstFollow"><input id="burstLive" type="checkbox" checked> Place &amp; follow timeline</label>
        <small>Native MP4 up to 240 fps; project exports 24 fps. Stop keeps completed frames.</small>
      </div>
    </details>
    <small id="burstEstimate" role="status" aria-live="polite"></small>
    <small id="burstRangeLabel" class="burstRangeLabel"></small>
  </div>`;
}
function burstDirectorCurrent(){
  const d=burstDirector;
  return d&&d.project===project&&d.button===$('#clipImageGenerate')&&$('#clipBurstMode')?d:null;
}
function burstDirectorActive(){const d=burstDirectorCurrent();return !!(d?.enabled&&storyLocal(d.model.value)&&storyLocalAvailable());}
function bindBurstDirector({atHead,model,quality,selection,button,continuation=null}){
  const d={project,atHead,model,quality,selection,button,enabled:!!continuation,continuation,range:null};
  burstDirector=d;
  const change=mode=>{d.enabled=mode;refreshBurstDirector();};
  $('#burstStillMode').onclick=()=>change(false);
  $('#burstSequenceMode').onclick=()=>change(true);
  $('#burstScope').value=atHead?'head':'clip';
  if(continuation){
    const r=continuation.recipe;
    $('#burstUnit').value=r.unit||'fps';$('#burstFrequency').value=String(r.frequency||2);
    $('#burstContinuity').value=r.continuity||'previous';
    $('#burstSeed').value=Number.isInteger(r.seed)?String(r.seed):'';
    $('#burstFrequency').min=$('#burstUnit').value==='fps'?.02:1/240;
    $('#burstFrequency').max=$('#burstUnit').value==='fps'?240:50;
  }
  $('#burstUnit').onchange=()=>{
    const unit=$('#burstUnit').value, f=$('#burstFrequency');
    f.min=unit==='fps'?.02:1/240; f.max=unit==='fps'?240:50;
    // Preserve the actual cadence when switching units.
    if(Number.isFinite(f.valueAsNumber)&&f.valueAsNumber>0)f.value=String(1/f.valueAsNumber);
    refreshBurstDirector();
  };
  for(const id of ['burstFrequency','burstContinuity','burstScope','burstStart','burstDuration','burstSeed','burstLive'])
    $('#'+id).oninput=()=>refreshBurstDirector();
  $('#burstScope').onchange=()=>refreshBurstDirector();
  $('#clipImagePrompt').addEventListener('input',()=>refreshBurstDirector());
  refreshBurstDirector();
}
function burstScopeRange(d){
  const scope=$('#burstScope').value;
  if(scope==='custom')return {start:roundTime($('#burstStart').valueAsNumber),duration:roundTime($('#burstDuration').valueAsNumber)};
  if(scope==='test'){
    const r=readExportRange();
    return r?{start:roundTime(r.start/24),duration:roundTime(r.frames/24)}:null;
  }
  if(scope==='clip'){
    const i=pictureIndexAtHead(),clip=S.shots[i];
    return clip?{start:roundTime(clipStart(i,'video')),duration:clip.duration}:null;
  }
  const start=d.continuation?d.continuation.end:roundTime(pos), duration=d.atHead?roundTime($('#headImageDuration').valueAsNumber):roundTime(Math.max(.1,Math.min(S.duration||8,1200-start)));
  return {start,duration};
}
function burstDirectorValues(d){
  const range=burstScopeRange(d), f=$('#burstFrequency').valueAsNumber, unit=$('#burstUnit').value,
    rate=unit==='fps'?f:1/f, count=range?Math.ceil(range.duration*rate-1e-9):0,
    seed=$('#burstSeed').value, refs=d.selection(),prompt=$('#clipImagePrompt').value.trim();
  let error='';
  if(d.continuation&&d.continuation.signature!==pictureSignature(S.shots))error='Source clip changed. Reopen continuation.';
  else if(!range)error='Set IN / OUT markers or choose another range.';
  else if(!Number.isFinite(range.start)||!Number.isFinite(range.duration)||range.start<0||range.duration<.1||range.start+range.duration>1200.00001)error='Choose a valid range of at least 0.1 s.';
  else if(!Number.isFinite(rate)||rate<.02||rate>240)error='Use 0.02–240 images/sec or up to 50 sec/image.';
  else if(count>burstLimit)error=count.toLocaleString()+' images · maximum '+burstLimit.toLocaleString()+'.';
  else if(refs.length!==1||!A[refs[0]]||A[refs[0]].kind!=='image'||A[refs[0]].origin==='timeline-gap')error='Choose one reference image above.';
  else if(!prompt)error='Enter a prompt above.';
  else if(seed!==''&&(!Number.isInteger(Number(seed))||Number(seed)<0||Number(seed)>4294967295))error='Choose a valid integer seed.';
  else try{artworkSequence(S.shots,[{start:range.start,end:range.start+range.duration}],new Map([[0,'generated']]),null);}catch(e){error=e.message;}
  return {range,f,unit,rate,count,fps:burstFps(rate),seed:seed===''?null:Number(seed),reference:refs[0],prompt,error};
}
function refreshBurstDirector(){
  const d=burstDirectorCurrent();if(!d)return;
  const available=storyLocal(d.model.value)&&storyLocalAvailable();
  $('#clipBurstMode').hidden=!available;
  if(!available)d.enabled=false;
  const on=available&&d.enabled;
  $('#burstStillMode').setAttribute('aria-pressed',String(!on));
  $('#burstSequenceMode').setAttribute('aria-pressed',String(on));
  $('#clipBurstSettings').hidden=!on;
  const submitting=burstSubmitting===project, switched=d.wasOn!==on, wasSubmitting=d.wasSubmitting;
  d.wasOn=on;d.wasSubmitting=submitting;
  $('#burstStillMode').disabled=$('#burstSequenceMode').disabled=submitting;
  if(!on){
    // Do not overwrite the normal still-generation button during its async queue.
    if(switched||wasSubmitting||submitting){
      d.button.textContent=submitting?'Queuing burst…':d.atHead?'Generate image':'Generate variation';
      d.button.disabled=!!activeJob()||!d.model.value||submitting;
    }
    $('#clipPlacementHint').hidden=false;
    return;
  }
  $('#clipPlacementHint').hidden=true;
  const scope=$('#burstScope'),custom=scope.value==='custom';
  // Keep the actual range visible in the estimate; only expose time inputs
  // when custom is selected. Remember the previous range as the custom default.
  $('#burstCustomRange').hidden=!custom;
  if(!custom){
    const r=burstScopeRange(d);
    if(r){$('#burstStart').value=String(r.start);$('#burstDuration').value=String(r.duration);}
  }
  const v=burstDirectorValues(d);
  const estimate=$('#burstEstimate'); estimate.classList.toggle('err',!!v.error);
  estimate.textContent=v.error||v.count.toLocaleString()+' images · '+v.range.duration.toFixed(2)+'s · '+v.fps+' fps MP4';
  const rangeLabel=$('#burstRangeLabel'),defaultScope=d.atHead?'head':'clip';
  const overwrites=!!(d.continuation&&v.range&&S.shots.reduce((n,c)=>n+c.duration,0)>v.range.start+.001);
  rangeLabel.hidden=scope.value===defaultScope&&!overwrites;
  rangeLabel.textContent=v.range&&Number.isFinite(v.range.start)&&Number.isFinite(v.range.duration)?timecode(v.range.start)+' – '+timecode(v.range.start+v.range.duration):'';
  if(overwrites)rangeLabel.textContent+=' · replaces following footage';
  $('#burstRangeLabel').title='Native burst video up to 240 fps; project export is 24 fps. Stop keeps completed frames.';
  d.button.disabled=!!v.error||!!activeJob()||submitting;
  d.button.textContent=submitting?'Queuing burst…':d.continuation?'Generate continuation':'Generate burst';
}
async function queueDirectorBurst(){
  const d=burstDirectorCurrent();if(!d||!burstDirectorActive()||d.button.disabled||activeJob()||burstSubmitting===project)return;
  stop();if(d!==burstDirectorCurrent())return;
  const v=burstDirectorValues(d);
  if(v.error){refreshBurstDirector();return;}
  const current=project,snapshot=structuredClone(S.shots),music=storyboardSourceKey(S.music),ratio=S.ratio,
    follow=$('#burstLive').checked;
  const payload={kind:'burst',id:uid(),timeline:snapshot,start:v.range.start,duration:v.range.duration,
    frequency:v.f,unit:v.unit,reference:v.reference,prompt:v.prompt,quality:d.quality.value,
    continuity:$('#burstContinuity').value,...readLocalControls('clip'),seed:v.seed};
  burstSubmitting=current;refreshBurstDirector();
  try{
    await flush();
    if(project!==current)return;
    if(pictureSignature(S.shots)!==pictureSignature(snapshot)||storyboardSourceKey(S.music)!==music||S.ratio!==ratio)
      throw Error('Timeline changed while queuing. Check the range and try again.');
    const run={project:current,original:snapshot,expected:pictureSignature(snapshot),music,ratio,follow,last:0,gap:null};
    const r=await api(endpoint('/jobs'),'POST',{...payload,revision:current.revision});
    if(project!==current)return;
    run.id=r.id;burstRun=run;pending.add(r.id);
    tell('Burst queued. Stop keeps completed frames.');await poll();
  }catch(e){report(e);}
  finally{if(burstSubmitting===current)burstSubmitting=null;if(project===current)updateImageDirectorJob();}
}
function burstClear(){
  burstRun=null;
  const bar=$('#burstBar');if(bar)bar.hidden=true;
  $('#studio')?.classList?.remove('hasBurst');
}
function burstJobUI(){
  const bar=$('#burstBar');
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
Object.assign(handlers,{continueBurst:openBurstContinuation,burstStop,burstFinalize,burstJob});
