// Exercise the actual timeline, context menu, keyboard and undo/redo functions offline.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert/strict');
const src = fs.readFileSync(path.join(__dirname,'../static/timeline.js'),'utf8');
const studio = fs.readFileSync(path.join(__dirname,'../static/studio.js'),'utf8');
const html = fs.readFileSync(path.join(__dirname,'../static/index.html'),'utf8');
const nodes = new Map(), events = {}, messages = [], edits = [];
const node = id => {
  if (!nodes.has(id)) nodes.set(id,{hidden:false,textContent:'',style:{},dataset:{},
    setAttribute(k,v){this[k]=v}, replaceChildren(){this.innerHTML=''},
    getBoundingClientRect(){return {left:0,width:1000}},offsetHeight:100,offsetWidth:200});
  return nodes.get(id);
};
const c = {structuredClone, console, navigator:{platform:'MacIntel'}, $:node, $$:()=>[],
  document:{addEventListener(k,v){events[k]=v},activeElement:null},
  window:{getSelection:()=>({isCollapsed:true})},innerWidth:1200,innerHeight:800,
  audio:node('audio'), project:{id:'project'}, modal:{open:false}, handlers:{},
  pos:0, lane:'video', selected:0, imageDirectorMode:'selection', imageDirectorKey:'',
  undo:[],redo:[],dirty:false,lastEdit:'',editTime:0,
  stop(){},paint(){},buttons(){}, schedule:label=>edits.push(label), tell:m=>messages.push(m),
  esc:s=>s, icon:()=>'', clamp:(v,l,h)=>Math.min(h,Math.max(l,v)),
  report:e=>{throw e}, getTimelineGap:async()=>{c.A.gap={id:'gap',kind:'image',name:'Gap',duration:0};return 'gap'}
};
const sum=rows=>rows.reduce((n,r)=>n+r.duration,0);
c.total=()=>sum(c.S.shots); c.track=()=>sum(c.S.music);
c.span=()=>Math.max(1,c.total(),c.track());c.startOf=(i,list=c.S.shots)=>sum(list.slice(0,i));
c.seek=t=>{c.pos=t};
vm.createContext(c);
const run = code=>vm.runInContext(code,c);
const slice=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b));
run(slice("'use strict';","function findAt("));
run(slice("function highlightClips()","function validRange("));
run(slice("const modLabel =","document.addEventListener('pointerdown'"));
run(studio.slice(studio.indexOf('function edit(label'),studio.indexOf('function buttons()')));
run("Object.assign(handlers,{copy:copyClip,paste:pasteClip,pasteMode:togglePasteMode});");
run(src.slice(src.indexOf("document.addEventListener('keydown'")));
const plain=o=>JSON.parse(JSON.stringify(o));
const still=(id,duration)=>({id,start:0,duration});
const film={id:'v',start:4,duration:6,speed:1.5,fit:'cover'};
const music={id:'m',start:1,duration:25,speed:1};
const caps={captions:[{start:1,end:2,text:'caption'}]};
function fixture(shots=[still('a',2),film,still('b',3)],musicRows=[music]){
  c.A={a:{id:'a',kind:'image',duration:0,name:'A'},b:{id:'b',kind:'image',duration:0,name:'B'},
       v:{id:'v',kind:'video',duration:30,name:'Movie'},m:{id:'m',kind:'audio',duration:60,name:'Music'}};
  c.S={shots:structuredClone(shots),music:structuredClone(musicRows),storyboard:structuredClone(caps),prompt:'',cue:0,guide:false};
  c.undo=[];c.redo=[];c.dirty=false;edits.length=0;messages.length=0;
  run('resetTimeline();syncPasteMode()');
}
const select=(i,shift=false,which='video')=>c.selectElement({dataset:which==='audio'?{music:String(i)}:{shot:String(i)}},{shiftKey:shift,clientX:0,detail:0});
const indices=()=>plain(run('[...multiClips]'));
const ids=()=>Array.from(c.S.shots,x=>x.id);
const menu=()=>node('#clipMenu').innerHTML;
const key=k=>{let prevented=false;events.keydown({key:k,metaKey:true,ctrlKey:false,target:{closest:()=>null},preventDefault(){prevented=true}});assert.ok(prevented);};
(async()=>{
  assert.match(html,/id="pasteModeToggle" data-act="pasteMode" aria-pressed="false"/);
  fixture();assert.equal(node('#pasteModeToggle').textContent,'Paste: Append');
  assert.match(html,/<details id="placementSettings"/);
  node('#assetPlacement').value='append';node('#assetPlacementLength').value='custom';c.syncPlacementControls();
  assert.equal(node('#placementLengthRow').hidden,true);assert.equal(node('#placementSecondsRow').hidden,true);
  node('#assetPlacement').value='overwrite';c.syncPlacementControls();
  assert.equal(node('#placementLabel').textContent,'Add: Overwrite');assert.equal(node('#placementSecondsRow').hidden,false);
  node('#assetPlacementLength').value='frame';c.syncPlacementControls();assert.equal(node('#placementSecondsRow').hidden,true);
  // Asset overwrite preserves all time outside the range, including source offsets.
  fixture(); const original=plain(c.S.shots); c.pos=3;
  node('#assetPlacement').value='overwrite';node('#assetPlacementLength').value='frame';
  c.placeVisualAsset('b','contain');
  assert.equal(c.S.shots[2].duration,.042);assert.equal(c.S.shots[3].start,5.563);
  assert.equal(Math.round(c.total()*1000),11000);assert.deepEqual(plain(c.S.music),[music]);
  c.travel(c.undo,c.redo,'Undo');assert.deepEqual(plain(c.S.shots),original);
  select(1);node('#assetPlacement').value='replace';c.placeVisualAsset('b','contain');
  assert.deepEqual(plain(c.S.shots[1]),{id:'b',start:0,duration:6,fit:'cover'});
  assert.equal(c.total(),11);
  fixture();node('#assetPlacement').value='overwrite';node('#assetPlacementLength').value='custom';node('#assetPlacementSeconds').value='4';c.pos=1;
  c.placeVisualAsset('b','contain');assert.deepEqual(ids(),['a','b','v','b']);assert.equal(c.S.shots[2].start,8.5);assert.equal(c.total(),11);
  fixture();node('#assetPlacement').value='ripple';node('#assetPlacementLength').value='custom';node('#assetPlacementSeconds').value='1';c.pos=3;
  c.placeVisualAsset('b','contain');assert.equal(c.total(),12);assert.equal(c.S.shots[3].start,5.5);
  fixture();node('#assetPlacement').value='overwrite';node('#assetPlacementLength').value='custom';node('#assetPlacementSeconds').value='99';c.pos=1;
  c.placeVisualAsset('b','contain');assert.deepEqual(plain(c.S.shots),original);assert.equal(edits.length,0);
  node('#assetPlacement').value='append';
  // Reverse Shift range, and context menu on any selected clip preserves it.
  select(2);select(0,true);assert.deepEqual(indices(),[0,1,2]);
  node('#sequence').oncontextmenu({target:{closest:()=>({dataset:{shot:'1'}})},preventDefault(){},clientX:1,clientY:10});
  assert.deepEqual(indices(),[0,1,2]);assert.match(menu(),/Copy 3 clips/);
  key('c');assert.match(messages.at(-1),/3 clips copied/);
  // Original can change after copying; copied values remain as captured.
  c.S.shots[1].fit='contain';c.S.shots[1].start=5;
  c.pos=1;c.lane='audio';c.selected=0;key('v');await Promise.resolve();
  assert.deepEqual(ids(),['a','v','b','a','v','b']);
  assert.deepEqual(plain(c.S.shots[4]),film);
  assert.equal(c.pos,11);assert.equal(c.lane,'video');assert.deepEqual(indices(),[3,4,5]);
  assert.equal(edits.length,1);assert.deepEqual(plain(c.S.music),[music]);assert.deepEqual(plain(c.S.storyboard),caps);
  c.travel(c.undo,c.redo,'Undo');assert.deepEqual(ids(),['a','v','b']);assert.equal(c.lane,'audio');
  c.travel(c.redo,c.undo,'Redo');assert.deepEqual(ids(),['a','v','b','a','v','b']);assert.deepEqual(indices(),[3,4,5]);
  // New project defaults to append and clears the clipboard.
  fixture();assert.equal(run('clipCopy'),null);
  select(0);select(2,true);c.copyClip();c.togglePasteMode();
  assert.equal(node('#pasteModeToggle').textContent,'Paste: Insert');assert.equal(node('#pasteModeToggle')['aria-pressed'],'true');
  c.pos=4.345;await c.pasteClip();
  assert.deepEqual(ids(),['a','v','a','v','b','v','b']);
  assert.deepEqual(plain(c.S.shots[1]),{...film,duration:2.345});
  assert.deepEqual(plain(c.S.shots[5]),{...film,start:7.518,duration:3.655});
  assert.equal(c.pos,4.345);assert.deepEqual(indices(),[2,3,4]);assert.equal(edits.length,1);
  assert.deepEqual(plain(c.S.music),[music]);assert.deepEqual(plain(c.S.storyboard),caps);
  // At a cut no split and repeated paste is allowed.
  fixture();select(2);c.copyClip();c.togglePasteMode();c.pos=2;await c.pasteClip();
  assert.deepEqual(ids(),['a','b','v','b']);c.pos=0;await c.pasteClip();assert.deepEqual(ids(),['b','a','b','v','b']);
  // A later empty picture region is a gap, not a silent append at the old end.
  fixture();select(0);c.copyClip();c.togglePasteMode();c.pos=18;await c.pasteClip();
  assert.deepEqual(ids(),['a','v','b','gap','a']);assert.equal(c.S.shots[3].duration,7);assert.equal(c.pos,18);
  // Reject a stale asynchronous gap operation if the user seeks while it is preparing.
  fixture();select(0);c.copyClip();c.togglePasteMode();c.pos=18;
  const getGap=c.getTimelineGap;let resolveGap;c.getTimelineGap=()=>new Promise(resolve=>{resolveGap=resolve});
  const pending=c.pasteClip();c.pos=19;resolveGap('gap');await pending;c.getTimelineGap=getGap;
  assert.deepEqual(ids(),['a','v','b']);assert.match(messages.at(-1),/Timeline changed/);
  // Too-small fragments, unavailable assets, and group limits are atomic.
  fixture();select(0);select(1,true);c.copyClip();c.togglePasteMode();c.pos=2.02;await c.pasteClip();
  assert.deepEqual(ids(),['a','v','b']);assert.equal(edits.length,0);assert.match(messages.at(-1),/0.1 s/);
  delete c.A.a;await c.pasteClip();assert.match(messages.at(-1),/no longer available/);
  fixture(Array.from({length:1199},()=>still('a',.5)));select(0);select(1,true);c.copyClip();await c.pasteClip();
  assert.equal(c.S.shots.length,1199);assert.equal(edits.length,0);assert.match(messages.at(-1),/1200 clips/);
  fixture([still('a',700)]);select(0);c.copyClip();await c.pasteClip();assert.equal(c.S.shots.length,1);assert.equal(edits.length,0);
  // Audio uses its own track and minimum; picture and captions do not move.
  fixture([still('a',5)],[{id:'m',start:1,duration:1},{id:'m',start:5,duration:1,speed:2}]);
  select(0,false,'audio');select(1,true,'audio');c.copyClip();c.togglePasteMode();c.pos=1.015;await c.pasteClip();
  assert.deepEqual(plain(c.S.music),[{id:'m',start:1,duration:1},{id:'m',start:5,duration:.015,speed:2},
    {id:'m',start:1,duration:1},{id:'m',start:5,duration:1,speed:2},{id:'m',start:5.03,duration:.985,speed:2}]);
  assert.deepEqual(ids(),['a']);assert.deepEqual(plain(c.S.storyboard),caps);c.pos=4.5;await c.pasteClip();assert.match(messages.at(-1),/beyond the music track/);
  // A structural single-clip edit invalidates other index-based selections.
  fixture();select(0);select(2,true);c.reorder('video',2,0);assert.deepEqual(indices(),[0]);c.copyClip();
  assert.equal(run('clipCopy.clips.length'),1);
  console.log('Batch clipboard, mode, context menu, keyboard, exact insert, gaps, limits, and undo/redo passed');
})().catch(e=>{console.error(e);process.exitCode=1});
