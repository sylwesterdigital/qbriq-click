/* Offline regression for timeline markers, real frontend functions and queued export payload. */
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert/strict');
const src=fs.readFileSync(path.join(__dirname,'../static/creative.js'),'utf8');
const studio=fs.readFileSync(path.join(__dirname,'../static/studio.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../static/index.html'),'utf8');
const nodes=new Map(), classes=new Map();
let width=1200,left=-200,total=20,span=60,stopCalls=0,hiddenCalls=0,payload=null;
function node(id){if(!nodes.has(id))nodes.set(id,{
  id,hidden:false,disabled:false,checked:false,style:{setProperty(k,v){this[k]=v}},dataset:{id:'request'},
  classList:{toggle(k,v){classes.set(k,v)}},setAttribute(k,v){this[k]=v},
  events:{},addEventListener(k,fn){this.events[k]=fn},focus(){},setPointerCapture(id){this.capture=id},
  hasPointerCapture(id){return this.capture===id},releasePointerCapture(){this.capture=undefined},
  getBoundingClientRect(){return {left,width}},scrollIntoView(){},textContent:''
});return nodes.get(id)}
const c={structuredClone,console,handlers:{},project:{id:'a',revision:12},S:{ratio:'9:16',exportStyle:{preset:'clean'}},pos:12,$:id=>nodes.get(id)??null,total:()=>total,span:()=>span,clamp:(x,l,h)=>Math.max(l,Math.min(h,x)),stop:()=>stopCalls++,hide:()=>{hiddenCalls++;for(const id of ['#exportRangeSummary','#exportRangeLength','#editExportRange','#fullExportRange','#submitJob','#exportSummaryFormat','#exportCaptions'])nodes.delete(id)},window:{innerWidth:1400},edit:(label,fn)=>fn(),flush:async()=>{},endpoint:x=>'/api/projects/a'+x,api:async(url,method,body)=>{assert.equal(method,'POST');payload=body;return {id:'job'}},cents:()=>0,pending:new Set(),poll:async()=>{}};
for(const id of ['#studio','#exportRangeToggle','#exportRangeLane','#exportRangeOverlay','#exportRangeLabel','#exportTimelineIn','#exportTimelineOut','#exportInNeedle','#exportOutNeedle','#sequence','#timeline'])node(id);
vm.createContext(c);
vm.runInContext(src,c);
vm.runInContext(studio.slice(studio.indexOf('async function queue(kind)'),studio.indexOf('function review(kind)')),c);
function plain(o){return JSON.parse(JSON.stringify(o))}
function pointer(h,event,clientX){h.events[event]({button:0,isPrimary:true,pointerId:9,clientX,preventDefault(){},stopPropagation(){}})}
function dialog(){
 for(const id of ['#exportRangeSummary','#exportRangeLength','#editExportRange','#fullExportRange','#submitJob','#exportSummaryFormat','#exportCaptions'])node(id);
 c.refreshExportDialog();
}
(async()=>{
 assert.ok(html.indexOf('id="exportInNeedle"')>html.indexOf('id="sequence"'));
 assert.ok(html.indexOf('id="exportOutNeedle"')<html.indexOf('id="ruler"'));
 assert.doesNotMatch(c.exportRangeUI(),/type="range"/);
 c.syncExportRangeTimeline();
 assert.equal(c.readExportRange(),null);
 assert.equal(node('#exportRangeLane').hidden,true);
 // Adding shots before first range activation uses the actual new picture length.
 total=30;
 c.handlers.toggleExportRange();
 assert.deepEqual(plain(c.readExportRange()),{start:0,frames:720});
 assert.equal(node('#exportRangeLane').hidden,false);
 assert.equal(classes.get('hasExportRange'),true);
 assert.equal(node('#exportRangeOverlay').style.width,'50%','picture spans half of music-length timeline');
 const inH=node('#exportInNeedle'),outH=node('#exportOutNeedle');
 // Zoomed, scrolled coordinates: pointer begins 8px right of the marker. Moving 200px gives 10 seconds.
 pointer(inH,'pointerdown',left+8);
 pointer(inH,'pointermove',left+208);
 pointer(inH,'pointerup',left+208);
 assert.deepEqual(plain(c.readExportRange()),{start:240,frames:480});
 const outX=left+width/2;
 pointer(outH,'pointerdown',outX-5);
 pointer(outH,'pointermove',outX-5-160);
 pointer(outH,'pointerup',outX-5-160);
 assert.deepEqual(plain(c.readExportRange()),{start:240,frames:288});
 assert.equal(c.pos,12,'range drag must not move playhead');
 assert.equal(stopCalls,2);
 assert.equal(inH['aria-valuenow'],'240');
 assert.equal(outH['aria-valuenow'],'528');
 assert.equal(node('#exportTimelineIn').textContent,'IN  00:10.00');
 assert.equal(node('#exportTimelineOut').textContent,'OUT 00:22.00');
 // Keyboard actions use playhead, clamp and preserve integer frames.
 c.handlers.exportIn();
 assert.deepEqual(plain(c.readExportRange()),{start:288,frames:240});
 outH.events.keydown({key:'ArrowRight',shiftKey:false,preventDefault(){},stopPropagation(){}});
 assert.deepEqual(plain(c.readExportRange()),{start:288,frames:241});
 c.setExportMarker('start',99999);
 assert.deepEqual(plain(c.readExportRange()),{start:528,frames:1});
 c.setExportMarker('end',-99999);
 assert.deepEqual(plain(c.readExportRange()),{start:528,frames:1});
 c.setExportMarker('start',240);c.setExportMarker('end',528);
 // Rendering treatment and captions survive closing the export dialog to adjust needles.
 dialog();node('#exportCaptions').checked=true;
 vm.runInContext("finishDraft={...finishPresets.redline,preset:'redline',seed:42}",c);
 c.refreshExportDialog();
 assert.match(node('#exportSummaryFormat').textContent,/1080p/);
 assert.match(node('#exportRangeSummary').textContent,/00:10.00.*00:22.00/);
 assert.equal(node('#submitJob').textContent,'Test Export MP4');
 c.handlers.adjustExportRange();
 assert.equal(hiddenCalls,1);
 assert.equal(vm.runInContext('exportReviewDraft.style.preset',c),'redline');
 assert.equal(vm.runInContext('exportReviewDraft.burn',c),true);
 assert.deepEqual(plain(c.readExportRange()),{start:240,frames:288});
 // Exact frame snapshot goes through the real queue function, not dialog sliders.
 dialog();await c.queue('export');
 assert.deepEqual(plain(payload.exportRange),{start:240,frames:288});
 assert.equal(payload.creative.preset,'redline');
 // Full export leaves the cut unset, and toggling range back on restores the previous selection.
 dialog();c.handlers.fullExportRange();
 assert.equal(c.readExportRange(),null);
 assert.equal(node('#submitJob').textContent,'Export MP4');
 assert.equal(node('#exportRangeLane').hidden,true);
 c.handlers.toggleExportRange();
 assert.deepEqual(plain(c.readExportRange()),{start:240,frames:288});
 // Shortening the picture clamps to its actual length, not the soundtrack.
 total=15;c.syncExportRangeTimeline();
 assert.deepEqual(plain(c.readExportRange()),{start:240,frames:120});
 c.project={id:'b'};c.syncExportRangeTimeline();
 assert.equal(c.readExportRange(),null,'other project cannot inherit markers');
 c.handlers.toggleExportRange();total=0;c.syncExportRangeTimeline();
 assert.equal(c.readExportRange(),null);
 assert.equal(node('#exportRangeToggle').disabled,true);
 // Reopen the new continuous director controls and confirm they survive the same job snapshot.
 c.icon=()=>'';c.S={ratio:'9:16',exportStyle:{preset:'continuum_loom',memory:2.5,motion:.75,fidelity:40,reactivity:80,seed:64}};
 const markup=c.creativeExportUI();
 for(const m of markup.matchAll(/id="([^"]+)"/g)){
   const n=node('#'+m[1]);
   Object.defineProperty(n,'valueAsNumber',{configurable:true,get(){return Number(this.value)}});
 }
 c.initCreativeExport();
 assert.equal(node('#finishContinuum').hidden,false);
 assert.equal(node('#customiseFinish').hidden,true);
 assert.equal(node('#cont_memory').value,2.5);
 node('#cont_memory').value=2.75;
 node('#cont_fidelity').value=20;
 node('#finishOptions').oninput();
 assert.equal(c.readCreativeExport().memory,2.75);
 assert.equal(c.readCreativeExport().fidelity,20);
 assert.equal(c.readCreativeExport().reactivity,80);
 node('#cont_motion').value=9;
 node('#finishOptions').oninput();
 assert.throws(()=>c.readCreativeExport(),/out of range/);
 node('#exportPreset').value='clean';
 node('#exportPreset').onchange();
 assert.equal(node('#finishContinuum').hidden,true);
 console.log('PASS: timeline range coordinates, zoom/scroll, pointer capture, frame keys, treatment draft, queued snapshot, full export and project isolation.');
})().catch(e=>{console.error(e);process.exitCode=1});
