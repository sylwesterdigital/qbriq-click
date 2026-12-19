'use strict';
// Caption display follows timeline time, independently of the current picture clip.
const captionDefaults = {
  visible:true, burnIn:false, size:4.5, color:'#ffffff', family:'sans', bold:true, italic:false,
  outline:1.5, outlineColor:'#000000', backgroundColor:'#000000', backgroundOpacity:55,
};
const captionFamilies = {
  sans:'Arial, Helvetica, sans-serif', serif:'Georgia, "Times New Roman", serif',
  mono:'"Courier New", Courier, monospace',
};
const captionOptions = () => ({...captionDefaults,...S?.captionStyle});
const usableCaptions = () => S?.storyboard?.captions?.length && storyboardSourceMatches(S.storyboard.source)
  ? S.storyboard.captions : [];
let visibleCaptionRows = [];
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
    toggle.classList.toggle('on',style.visible&&!!rows.length);
    toggle.setAttribute('aria-pressed',String(style.visible&&!!rows.length));
    toggle.title=!S.storyboard?.captions?.length?'Show captions · generate or import captions':
      !rows.length?'Review caption timings':style.visible?'Hide captions':'Show captions';
  }
  const row=captionAt(visibleCaptionRows,pos);
  const text=row?.text||'';
  if(el.textContent!==text)el.textContent=text;
  el.hidden=!row;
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
  const sample=captionAt(rows,pos)?.text||rows[0]?.text||'Your lyrics appear here';
  const [rw,rh]=S.ratio.split(':').map(Number), demoWidth=Math.min(360,220*rw/rh);
  const range=(id,label,value,min,max,step,unit)=>`<label class="captionRange"><span>${label} <output for="${id}">${value}${unit}</output></span><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
  const colour=(id,label,value)=>`<label class="captionColour">${label}<input id="${id}" type="color" value="${value}"></label>`;
  const check=(id,label,value)=>`<label class="captionCheck"><input type="checkbox" id="${id}" ${value?'checked':''}>${label}</label>`;
  show('Caption appearance',`<form class="stack" id="captionStyleForm">
    <div class="captionDemo" style="--demo-ratio:${S.ratio.replace(':',' / ')};--demo-width:${demoWidth}px">${asset?`<img src="${file(asset.id,true)}" alt="">`:''}<div class="captionOverlay" id="captionDemoText">${esc(sample)}</div></div>
    ${!rows.length?`<p class="small">${S.storyboard?.captions?.length?'The soundtrack changed. Review the saved timing in Captions.':'Click the Captions track to generate or add timed captions.'}</p>`:''}
    <div class="captionChecks">${check('ccVisible','Show on video preview',draft.visible)}${check('ccBurn','Include in MP4 by default',draft.burnIn)}</div>
    <div class="captionControls">
      <label>Font<select id="ccFamily">${[['sans','Sans serif'],['serif','Serif'],['mono','Monospace']].map(([v,n])=>`<option value="${v}" ${draft.family===v?'selected':''}>${n}</option>`).join('')}</select></label>
      <div class="captionChecks fontFlags">${check('ccBold','Bold',draft.bold)}${check('ccItalic','Italic',draft.italic)}</div>
      ${range('ccSize','Text size',draft.size,2,9,.5,'%')}${colour('ccColor','Text colour',draft.color)}
      ${range('ccOutline','Outline width',draft.outline,0,6,.5,' px')}${colour('ccEdge','Outline colour',draft.outlineColor)}
      ${range('ccOpacity','Background opacity',draft.backgroundOpacity,0,100,5,'%')}${colour('ccBg','Background colour',draft.backgroundColor)}
    </div>
    <div class="actions"><button type="button" id="ccReset" class="subtle">Reset style</button><div class="spacer"></div><button type="button" data-act="close" class="outline">Cancel</button><button class="primary" type="submit">Apply</button></div>
  </form>`);
  const read=()=>({
    visible:$('#ccVisible').checked,burnIn:$('#ccBurn').checked,
    family:$('#ccFamily').value,bold:$('#ccBold').checked,italic:$('#ccItalic').checked,
    size:+$('#ccSize').value,color:$('#ccColor').value,outline:+$('#ccOutline').value,
    outlineColor:$('#ccEdge').value,backgroundOpacity:+$('#ccOpacity').value,backgroundColor:$('#ccBg').value,
  });
  function preview() {
    const s=read();
    captionAppearance($('#captionDemoText'),s);
    for(const [id,unit] of [['ccSize','%'],['ccOutline',' px'],['ccOpacity','%']])
      $(`output[for="${id}"]`).textContent=$('#'+id).value+unit;
  }
  const form=$('#captionStyleForm');
  form.oninput=preview;
  $('#ccReset').onclick=()=>{
    const d=captionDefaults;
    $('#ccFamily').value=d.family;
    for(const [id,v] of Object.entries({ccSize:d.size,ccColor:d.color,ccOutline:d.outline,ccEdge:d.outlineColor,ccOpacity:d.backgroundOpacity,ccBg:d.backgroundColor}))$('#'+id).value=v;
    $('#ccBold').checked=d.bold;$('#ccItalic').checked=d.italic;
    preview();
  };
  form.onsubmit=e=>{
    e.preventDefault();
    const style=read();
    hide();
    edit('Changed caption appearance',()=>{S.captionStyle=style;});
    tell('Caption appearance saved.');
  };
  preview();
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
