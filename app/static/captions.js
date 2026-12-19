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
    toggle.title=!S.storyboard?.captions?.length?'Show captions · add captions in Storyboard':
      !rows.length?'Review caption timings in Storyboard':style.visible?'Hide captions':'Show captions';
  }
  const row=captionAt(visibleCaptionRows,pos);
  const text=row?.text||'';
  if(el.textContent!==text)el.textContent=text;
  el.hidden=!row;
}
function toggleCaptions() {
  if(!S.storyboard?.captions?.length) {
    tell('Transcribe, import or add captions in Storyboard first.');
    return storyboardPanel();
  }
  if(!usableCaptions().length) {
    tell('Review timings for the changed soundtrack before showing captions.');
    return storyboardPanel();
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
    ${!rows.length?`<p class="small">${S.storyboard?.captions?.length?'The soundtrack changed. Review the saved caption timing in Storyboard.':'Add timed captions in Storyboard to see them over the video.'}</p>`:''}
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
  if(!rows.length)return '<p class="note">Caption timings no longer match the soundtrack. Review them in Storyboard to include captions.</p>';
  const count=rows.filter(c=>c.start<total()).length;
  if(!count)return '';
  return `<label class="captionCheck exportCaptionOption"><input id="exportCaptions" type="checkbox" ${captionOptions().burnIn?'checked':''}>Burn in ${count} timed captions using the saved appearance</label>`;
}
Object.assign(handlers,{captions:toggleCaptions,captionSettings});
