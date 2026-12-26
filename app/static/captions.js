'use strict';
// Caption display follows timeline time, independently of the current picture clip.
const captionDefaults = {
  visible:true, burnIn:false, size:4.5, color:'#ffffff', family:'sans', bold:true, italic:false,
  outline:1.5, outlineColor:'#000000', backgroundColor:'#000000', backgroundOpacity:55,
  mode:'line', accentColor:'#baff66', entrance:'none', entranceMs:240,
  x:50, y:94, pulse:0, wander:0, rotation:0, scaleJitter:0, seed:42,
};
const captionFamilies = {
  sans:'Arial, Helvetica, sans-serif', serif:'Georgia, "Times New Roman", serif',
  mono:'"Courier New", Courier, monospace',
};
const captionOptions = () => ({...captionDefaults,...S?.captionStyle});
const usableCaptions = () => S?.storyboard?.captions?.length && storyboardSourceMatches(S.storyboard.source)
  ? S.storyboard.captions : [];
const captionMotionKeys=['pulse','wander','rotation','scaleJitter'];
const captionModes=[['line','Full caption'],['word','One word at a time'],['karaoke','Highlight current word'],['build','Reveal word by word'],['build_left','Reveal word by word · fixed left']];
const captionEntrances=[['none','None'],['fade','Fade in'],['pop','Pop / overshoot'],['rise','Rise'],['slide','Slide in'],['spin','Spin in']];
const ccClip=(x,a=0,b=1)=>Math.max(a,Math.min(x,b));
const ccEase=x=>{const t=ccClip(x);return t*t*(3-2*t);};
function captionRandom(seed,ms,index,channel){
  let x=(seed^Math.imul(ms,0x9e3779b1)^Math.imul(index+2,0x85ebca6b)^Math.imul(channel+1,0xc2b2ae35))>>>0;
  x=Math.imul(x^(x>>>16),0x7feb352d)>>>0;
  x=Math.imul(x^(x>>>15),0x846ca68b)>>>0;
  return ((x^(x>>>16))>>>0)/4294967296*2-1;
}
function captionVolume(clips,assets,t){
  function peak(at){
    if(at<0)return 0;
    let cursor=0;
    for(const clip of clips){
      if(at<cursor+clip.duration){
        const asset=assets[clip.id],values=asset?.peaks||[],duration=asset?.duration;
        if(!values.length||!duration||!asset.sound)return 0;
        const time=clip.start+(at-cursor)*(clip.speed||1);
        const k=ccClip(time/duration*values.length-.5,0,values.length-1),j=Math.floor(k);
        return ccClip((values[j]+(values[Math.min(j+1,values.length-1)]-values[j])*(k-j))/100);
      }
      cursor+=clip.duration;
    }
    return 0;
  }
  return [.4,.25,.16,.1,.06,.03].reduce((v,w,i)=>v+w*peak(t-i/24),0);
}
function captionStyledPosition(style){
  return style.mode==='build_left'||style.x!==50||style.y!==94||style.entrance!=='none'||captionMotionKeys.some(k=>style[k]);
}
function captionFrame(row,frame,style,volume=0){
  const t=frame/24,tokens=row.text.match(/\S+|\s+/gu)||[],n=tokens.filter(w=>!/^\s+$/u.test(w)).length||1;
  const fraction=ccClip((t-row.start)/Math.max(.001,row.end-row.start)),word=Math.min(n-1,Math.floor(fraction*n));
  const wordProgress=ccClip(fraction*n-word),mode=style.mode,segments=[],fixed=mode==='build_left';
  let suffix='';
  if(mode==='line')segments.push([row.text,false]);
  else{
    let index=-1;
    for(const token of tokens){
      if(!/^\s+$/u.test(token)){
        index++;
        if(mode==='word'&&index===word){segments.push([token,false]);break;}
        if((mode==='build'||fixed)&&index>word)break;
        if(mode!=='word')segments.push([token,index===word]);
      }else if(mode!=='word'&&!((mode==='build'||fixed)&&index>=word))segments.push([token,false]);
    }
  }
  if(fixed)suffix=row.text.slice(segments.map(s=>s[0]).join('').length);
  const rowMs=Math.floor(row.start*1000+.5),interpolation=ccEase(wordProgress/.48);
  const target=channel=>{
    const a=captionRandom(style.seed,rowMs,word-1,channel),b=captionRandom(style.seed,rowMs,word,channel);
    return a+(b-a)*interpolation;
  };
  const v=ccClip(volume),energy=.18+.82*v;
  let x=style.x+style.wander*energy*target(0),y=style.y+style.wander*energy*target(1),
      rotation=style.rotation*energy*target(2),
      scale=(1+style.pulse/100*.9*v)*(1+style.scaleJitter/100*.55*energy*target(3)),opacity=1;
  const byWord=mode==='word'||mode==='build',
        onset=byWord?row.start+(row.end-row.start)*word/n:row.start,
        duration=(row.end-row.start)/(byWord?n:1),
        p=ccClip((t-onset+1/24)/Math.min(style.entranceMs/1000,Math.max(1/24,duration*.7))),eased=ccEase(p);
  if(style.entrance==='fade')opacity=eased;
  else if(style.entrance==='pop'){scale*=.55+.45*eased+.27*Math.sin(Math.PI*p)*(1-p);opacity=Math.min(1,p*3);}
  else if(style.entrance==='rise'){y+=8*(1-eased);opacity=Math.min(1,p*2);}
  else if(style.entrance==='slide'){x-=15*(1-eased);opacity=Math.min(1,p*2);}
  else if(style.entrance==='spin'){rotation+=55*(1-eased);scale*=.65+.35*eased;opacity=Math.min(1,p*2);}
  return {segments,suffix,word,x:ccClip(x,5,95),y:ccClip(y,8,97),scale:ccClip(scale,.35,2.65),rotation,opacity};
}
function paintCaption(el,row,frame,style,volume=0){
  if(!row){if(!el.hidden||el.dataset.captionKey){el.hidden=true;el.replaceChildren();delete el.dataset.captionKey;}return;}
  const data=captionFrame(row,frame,style,volume);
  const key=JSON.stringify([style.mode,data.segments,data.suffix]);
  // Rebuild only when text or highlighted word changes; avoid layout churn per frame.
  if(el.dataset.captionKey!==key){
    el.replaceChildren(...data.segments.map(([text,active])=>{
      if(!active)return document.createTextNode(text);
      const span=document.createElement('span');span.className='captionActiveWord';span.textContent=text;return span;
    }));
    if(data.suffix){const span=document.createElement('span');span.style.visibility='hidden';span.textContent=data.suffix;el.append(span);}
    el.dataset.captionKey=key;
  }
  el.classList.toggle('captionFixedLeft',style.mode==='build_left');
  el.classList.toggle('captionMotion',captionStyledPosition(style));
  el.style.setProperty('--cc-x',data.x/100);
  el.style.setProperty('--cc-y',data.y/100);
  el.style.setProperty('--cc-scale',Math.round(data.scale*100)/100);
  el.style.setProperty('--cc-rotation',data.rotation.toFixed(1)+'deg');
  el.style.opacity=data.opacity;
  el.hidden=false;
}
let visibleCaptionRows = [],visibleCaptionStyle=captionDefaults;
function captionAt(rows,t) {
  // Find the first end greater than t. Captions are saved in order, nonoverlapping.
  let low=0,high=rows.length;
  while(low<high) {const mid=(low+high)>>1;if(rows[mid].end<=t)low=mid+1;else high=mid;}
  const row=rows[low];
  return row&&row.start<=t ? row : null;
}
function captionAppearance(el,style) {
  el.style.setProperty('--cc-size',style.size);
  el.style.setProperty('--cc-color',style.color);
  el.style.setProperty('--cc-accent',style.accentColor);
  el.style.setProperty('--cc-family',captionFamilies[style.family]||captionFamilies.sans);
  el.style.setProperty('--cc-weight',style.bold?'700':'400');
  el.style.setProperty('--cc-italic',style.italic?'italic':'normal');
  el.style.setProperty('--cc-outline',style.outline/7.2);
  el.style.setProperty('--cc-edge',style.outlineColor);
  el.style.setProperty('--cc-background',style.backgroundColor+Math.round(style.backgroundOpacity*2.55).toString(16).padStart(2,'0'));
  el.classList.toggle('captionBox',style.backgroundOpacity>0);
}
function syncCaptions(force=false) {
  const el=$('#captionOverlay'), toggle=$('#captionToggle');
  if(force) {
    const style=captionOptions();
    const rows=usableCaptions();
    captionAppearance(el,style);
    visibleCaptionRows=style.visible?rows:[];
    visibleCaptionStyle=style;
    toggle.classList.toggle('on',style.visible&&!!rows.length);
    toggle.setAttribute('aria-pressed',String(style.visible&&!!rows.length));
    toggle.title=!S.storyboard?.captions?.length?'Show captions · generate or import captions':
      !rows.length?'Review caption timings':style.visible?'Hide captions':'Show captions';
  }
  const frame=Math.floor(pos*24+1e-7),row=captionAt(visibleCaptionRows,frame/24),style=visibleCaptionStyle;
  const volume=row&&captionMotionKeys.some(k=>style[k])?captionVolume(S.music,A,frame/24):0;
  paintCaption(el,row,frame,style,volume);
}
function toggleCaptions() {
  if(!S.storyboard?.captions?.length) {
    return storyboardPanel(null,true);
  }
  if(!usableCaptions().length) {
    tell('Review timings for the changed soundtrack before showing captions.');
    return storyboardPanel(null,true);
  }
  edit(captionOptions().visible?'Hid captions':'Showed captions',()=>{
    S.captionStyle={...captionOptions(),visible:!captionOptions().visible};
  });
}
function captionSettings() {
  stop();
  const draft=captionOptions(), rows=usableCaptions();
  const shot=S.shots[indexAt(pos)], asset=shot&&A[shot.id];
  const sample=captionAt(rows,pos)||rows[0]||{start:0,end:3,text:'Your lyrics appear here'};
  const [rw,rh]=S.ratio.split(':').map(Number), demoWidth=Math.min(420,330*rw/rh);
  const range=(id,label,value,min,max,step,unit)=>`<label class="captionRange"><span>${label} <output for="${id}">${value}${unit}</output></span><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
  const colour=(id,label,value)=>`<label class="captionColour">${label}<input id="${id}" type="color" value="${value}"></label>`;
  const check=(id,label,value)=>`<label class="captionCheck"><input type="checkbox" id="${id}" ${value?'checked':''}>${label}</label>`;
  const select=(id,label,opts,value)=>`<label>${label}<select id="${id}">${opts.map(([v,n])=>`<option value="${v}" ${value===v?'selected':''}>${n}</option>`).join('')}</select></label>`;
  // Keep the preview and the common controls visible; advanced controls are grouped.
  show('Caption appearance',`<form class="stack" id="captionStyleForm">
    <div class="captionStyleLayout">
      <div class="captionStylePreview">
        <div class="captionDemo" id="captionDemo" style="--demo-ratio:${S.ratio.replace(':',' / ')};--demo-width:${demoWidth}px">${asset?`<img src="${file(asset.id,true)}" alt="">`:''}<div class="captionOverlay" id="captionDemoText">${esc(sample.text)}</div></div>
        <div class="row captionDemoMeta"><span class="small">Drag to position text</span><button type="button" class="outline compact" id="ccReplay">${icon('Repeat2')}Replay</button></div>
        <div class="captionChecks">${check('ccVisible','Preview captions',draft.visible)}${check('ccBurn','Burn into MP4 by default',draft.burnIn)}</div>
        ${!rows.length?`<p class="small">${S.storyboard?.captions?.length?'Soundtrack changed. Review the saved times in Captions.':'Sample caption · add timed captions to use it in the project.'}</p>`:''}
      </div>
      <div class="captionStyleFields">
        <div class="captionControls">
          ${select('ccMode','Display',captionModes,draft.mode)}
          ${select('ccEntrance','Entrance animation',captionEntrances,draft.entrance)}
          ${range('ccEntranceMs','Entrance duration',draft.entranceMs,80,800,20,' ms')}
          ${colour('ccAccent','Current word colour',draft.accentColor)}
          ${select('ccFamily','Font',[['sans','Sans serif'],['serif','Serif'],['mono','Monospace']],draft.family)}
          <div class="captionChecks fontFlags">${check('ccBold','Bold',draft.bold)}${check('ccItalic','Italic',draft.italic)}</div>
          ${range('ccSize','Text size',draft.size,2,12,.5,'%')}${colour('ccColor','Text colour',draft.color)}
        </div>
        <p class="small" id="ccWordNote">Word timing is distributed across each caption interval, not forced-aligned.</p>
        <details class="captionSection" open>
          <summary>Position and sound motion</summary>
          <div class="captionControls">
            ${range('ccX','Horizontal',draft.x,8,92,1,'%')}${range('ccY','Vertical',draft.y,12,96,1,'%')}
            ${range('ccPulse','Volume pulse',draft.pulse,0,100,5,'%')}${range('ccWander','Random position',draft.wander,0,40,1,'%')}
            ${range('ccRotation','Random rotation',draft.rotation,0,90,5,'°')}${range('ccScaleJitter','Random scale',draft.scaleJitter,0,100,5,'%')}
            <label>Motion seed<input id="ccSeed" type="number" min="0" max="4294967295" step="1" value="${draft.seed}"></label>
            <button type="button" class="outline compact" id="ccShuffle">${icon('Repeat2')}Randomise</button>
          </div>
          <div class="captionMotionPresets"><button type="button" class="outline compact" data-caption-motion="none">Still</button><button type="button" class="outline compact" data-caption-motion="pulse">Pulse</button><button type="button" class="outline compact" data-caption-motion="kinetic">Kinetic</button><button type="button" class="outline compact" data-caption-motion="wild">Wild</button></div>
          <p class="small">Motion follows the edited soundtrack's relative volume. Position, angle and scale change smoothly between words.</p>
        </details>
        <details class="captionSection">
          <summary>Outline and background</summary>
          <div class="captionControls">
            ${range('ccOutline','Outline width',draft.outline,0,6,.5,' px')}${colour('ccEdge','Outline colour',draft.outlineColor)}
            ${range('ccOpacity','Background opacity',draft.backgroundOpacity,0,100,5,'%')}${colour('ccBg','Background colour',draft.backgroundColor)}
          </div>
        </details>
      </div>
    </div>
    <div class="actions captionStyleActions"><button type="button" id="ccReset" class="subtle">Reset style</button><div class="spacer"></div><button type="button" data-act="close" class="outline">Cancel</button><button class="primary" type="submit">Apply</button></div>
  </form>`,true);
  const read=()=>({
    visible:$('#ccVisible').checked,burnIn:$('#ccBurn').checked,
    family:$('#ccFamily').value,bold:$('#ccBold').checked,italic:$('#ccItalic').checked,
    size:+$('#ccSize').value,color:$('#ccColor').value,outline:+$('#ccOutline').value,
    outlineColor:$('#ccEdge').value,backgroundOpacity:+$('#ccOpacity').value,backgroundColor:$('#ccBg').value,
    mode:$('#ccMode').value,accentColor:$('#ccAccent').value,entrance:$('#ccEntrance').value,
    entranceMs:+$('#ccEntranceMs').value,x:+$('#ccX').value,y:+$('#ccY').value,pulse:+$('#ccPulse').value,
    wander:+$('#ccWander').value,rotation:+$('#ccRotation').value,scaleJitter:+$('#ccScaleJitter').value,
    seed:$('#ccSeed').valueAsNumber,
  });
  const fields={ccSize:'size',ccColor:'color',ccOutline:'outline',ccEdge:'outlineColor',ccOpacity:'backgroundOpacity',ccBg:'backgroundColor',
    ccMode:'mode',ccAccent:'accentColor',ccEntrance:'entrance',ccEntranceMs:'entranceMs',ccX:'x',ccY:'y',ccPulse:'pulse',
    ccWander:'wander',ccRotation:'rotation',ccScaleJitter:'scaleJitter',ccSeed:'seed',ccFamily:'family'};
  const units={ccSize:'%',ccOutline:' px',ccOpacity:'%',ccEntranceMs:' ms',ccX:'%',ccY:'%',ccPulse:'%',ccWander:'%',ccRotation:'°',ccScaleJitter:'%'};
  let demoStart=performance.now(), raf=0, style=read();
  const demo=$('#captionDemo'),demoText=$('#captionDemoText'),form=$('#captionStyleForm');
  // Loop the selected event, using its original timeline audio envelope. The picture is intentionally still.
  const first=Math.ceil(sample.start*24-1e-7),length=Math.max(1,Math.ceil(sample.end*24-1e-7)-first);
  function draw(now) {
    const frame=first+(Math.floor(Math.max(0,now-demoStart)*24/1000)%length);
    const volume=captionMotionKeys.some(k=>style[k])?captionVolume(S.music,A,frame/24):0;
    paintCaption(demoText,sample,frame,style,volume);
  }
  function preview(replay=false){
    style=read();
    if(!Number.isInteger(style.seed)||style.seed<0||style.seed>4294967295)style.seed=42;
    captionAppearance(demoText,style);
    for(const [id,unit] of Object.entries(units))$(`output[for="${id}"]`).textContent=$('#'+id).value+unit;
    $('#ccWordNote').hidden=style.mode==='line';
    $('#ccAccent').disabled=!['karaoke','build','build_left'].includes(style.mode);
    $('#ccEntranceMs').disabled=style.entrance==='none';
    if(replay)demoStart=performance.now();
    draw(performance.now());
  }
  form.oninput=e=>{if(e.target.id==='ccMode'&&$('#ccMode').value==='build_left'&&style.mode!=='build_left'&&style.x===50)$('#ccX').value=8;preview(['ccMode','ccEntrance'].includes(e.target.id));};
  $('#ccReplay').onclick=()=>preview(true);
  $('#ccShuffle').onclick=()=>{$('#ccSeed').value=crypto.getRandomValues(new Uint32Array(1))[0];preview(true);};
  const motion={none:[0,0,0,0],pulse:[65,0,0,0],kinetic:[50,14,25,45],wild:[85,32,75,90]};
  for(const b of form.querySelectorAll('[data-caption-motion]'))b.onclick=()=>{
    const v=motion[b.dataset.captionMotion];
    ['ccPulse','ccWander','ccRotation','ccScaleJitter'].forEach((id,i)=>$('#'+id).value=v[i]);preview(true);
  };
  function place(e){
    const r=demo.getBoundingClientRect();
    $('#ccX').value=Math.round(ccClip((e.clientX-r.left)/r.width*100,8,92));
    $('#ccY').value=Math.round(ccClip((e.clientY-r.top)/r.height*100,12,96));
    preview();
  }
  demo.onpointerdown=e=>{
    if(e.button!==0)return;
    demo.setPointerCapture(e.pointerId);place(e);
  };
  demo.onpointermove=e=>{if(demo.hasPointerCapture(e.pointerId))place(e);};
  $('#ccReset').onclick=()=>{
    for(const [id,k] of Object.entries(fields))$('#'+id).value=captionDefaults[k];
    $('#ccBold').checked=captionDefaults.bold;$('#ccItalic').checked=captionDefaults.italic;preview(true);
  };
  form.onsubmit=e=>{
    e.preventDefault();
    const saved=read();
    if(!Number.isInteger(saved.seed)||saved.seed<0||saved.seed>4294967295){$('#ccSeed').reportValidity();return;}
    hide();edit('Changed caption appearance',()=>{S.captionStyle=saved;});tell('Caption appearance saved.');
  };
  function animate(now){draw(now);raf=requestAnimationFrame(animate);}
  preview(true);raf=requestAnimationFrame(animate);
  cleanup=()=>cancelAnimationFrame(raf);
}
function captionExportOption() {
  const rows=usableCaptions(), has=!!S.storyboard?.captions?.length;
  if(!has)return '';
  if(!rows.length)return '<p class="note">Caption timings no longer match the soundtrack. Review them in Captions to include captions.</p>';
  const count=rows.filter(c=>c.start<total()).length;
  if(!count)return '';
  return `<label class="captionCheck exportCaptionOption"><input id="exportCaptions" type="checkbox" ${captionOptions().burnIn?'checked':''}>Burn in ${count} timed captions using the saved appearance</label>`;
}
Object.assign(handlers,{captions:toggleCaptions,captionSettings});

// Caption events use the same timeline coordinates as video and music. Their
// editing remains available when the on-video CC overlay has been switched off.
function captionTrack(len) {
  const laneEl=$('#captionLane'), label=$('#captionTrackLabel');
  const saved=S.storyboard?.captions||[];
  const shown=!!S.music.length||!!saved.length;
  laneEl.hidden=label.hidden=!shown;
  $('#studio').classList.toggle('hasCaptionTrack',shown);
  if(!shown) { laneEl.replaceChildren(); return; }
  if(saved.length&&!storyboardSourceMatches(S.storyboard.source)) {
    laneEl.innerHTML='<button class="captionEmpty" data-act="manageCaptions">Soundtrack changed · review caption timing</button>';
    return;
  }
  if(!saved.length) {
    laneEl.innerHTML='<button class="captionEmpty" data-act="manageCaptions">Generate captions from audio or add manually</button>';
    return;
  }
  laneEl.innerHTML=saved.map((c,i)=>{
    const description=storyboardTime(c.start)+'–'+storyboardTime(c.end)+'s · '+c.text;
    return `<button class="captionEvent${c.estimated?' estimated':''}" style="left:${100*c.start/len}%;width:${100*(c.end-c.start)/len}%" data-act="editTimelineCaption" data-caption-index="${i}" title="${esc(description)}" aria-label="Edit caption: ${esc(description)}">${esc(c.text)}</button>`;
  }).join('');
}
function addTimelineCaption() {
  if(!S.music.length) return tell('Add a soundtrack before adding captions.');
  const draft=storyboardDraft();
  if(!storyboardSourceMatches(draft.source)) {
    if(draft.captions.length) return storyboardPanel(null,true);
    draft.source=storyboardSource();
  }
  const existing=captionAt(draft.captions,pos);
  if(existing) return timelineCaptionEditor(draft.captions.indexOf(existing));
  if(draft.captions.length>=600) return tell('Use up to 600 captions.');
  const duration=storyboardLength(draft.source);
  const start=Math.round(pos*1000)/1000;
  const index=draft.captions.findIndex(c=>c.start>start);
  const at=index<0?draft.captions.length:index;
  const end=Math.min(duration,draft.captions[at]?.start??duration,start+3);
  if(end-start<.0499) return tell('Move the playhead into a gap of at least 0.05 seconds.');
  timelineCaptionEditor(at,{draft,row:{start,end,text:'',estimated:false}});
}
function timelineCaptionEditor(index, addition=null) {
  const draft=addition?.draft||storyboardDraft();
  if(!storyboardSourceMatches(draft.source)) return storyboardPanel(null,true);
  const rows=draft.captions, row=addition?.row||rows[index];
  if(!row) return;
  const pid=project.id, previous=rows[index-1], next=rows[index+(addition?0:1)];
  const earliest=previous?.end??0, latest=next?.start??storyboardLength(draft.source);
  stop();
  seek(row.start,false);
  show(addition?'Add caption':'Edit caption',`<form id="timelineCaptionForm" class="stack">
    <div class="row captionEditorActions"><button type="button" class="outline" data-act="manageCaptions">${icon('AudioLines')}Generate / manage captions</button></div>
    <label>Caption text<textarea id="timelineCaptionText" maxlength="600" rows="4" required placeholder="Enter lyric or caption">${esc(row.text)}</textarea></label>
    <div class="captionTimes">
      <label>Start (seconds)<input id="timelineCaptionStart" type="number" step=".001" min="${earliest}" max="${latest}" value="${storyboardTime(row.start)}" required></label>
      <label>End (seconds)<input id="timelineCaptionEnd" type="number" step=".001" min="${earliest}" max="${latest}" value="${storyboardTime(row.end)}" required></label>
    </div>
    <p class="small">${row.estimated?'Estimated timing · ':''}Edits update the captions and preview, not existing storyboard images.</p>
    <div id="timelineCaptionError" class="small danger" role="alert" hidden></div>
    <div class="actions">${addition?'':'<button type="button" class="subtle danger" id="deleteTimelineCaption">Delete</button>'}<div class="spacer"></div><button type="button" class="outline" data-act="close">Cancel</button><button type="submit" class="primary">Save caption</button></div>
  </form>`);
  const form=$('#timelineCaptionForm'), input=$('#timelineCaptionText'), error=$('#timelineCaptionError');
  input.focus();
  input.select();
  function commit(label) {
    if(project.id!==pid) return;
    hide();
    edit(label,()=>{ S.storyboard=draft; });
    flush().catch(report);
  }
  form.onsubmit=e=>{
    e.preventDefault();
    const start=+$('#timelineCaptionStart').value, end=+$('#timelineCaptionEnd').value, text=input.value.trim();
    if(!text||![start,end].every(Number.isFinite)||start<earliest-1e-6||end>latest+1e-6||end-start<.04999) {
      error.textContent='Enter text and non-overlapping times at least 0.05 seconds apart.';
      error.hidden=false; return;
    }
    const edited={start,end,text,estimated:row.estimated&&start===row.start&&end===row.end};
    rows.splice(index,addition?0:1,edited);
    commit(addition?'Added caption':'Edited caption');
    seek(start,false);
  };
  form.onkeydown=e=> {
    if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)) { e.preventDefault(); form.requestSubmit(); }
  };
  if(!addition) $('#deleteTimelineCaption').onclick=()=>{
    rows.splice(index,1); commit('Deleted caption');
    tell('Caption deleted · Undo to restore.');
  };
}
Object.assign(handlers,{
  addTimelineCaption,
  manageCaptions:()=>storyboardPanel(null,true),
  editTimelineCaption:target=>timelineCaptionEditor(+target.dataset.captionIndex),
});
