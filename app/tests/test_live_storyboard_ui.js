/* Offline execution of the actual live controller, polling path and artwork panel. */
const fs=require('fs'),vm=require('vm'),path=require('path'),assert=require('assert/strict');
const story=fs.readFileSync(path.join(__dirname,'../static/storyboard.js'),'utf8');
const studio=fs.readFileSync(path.join(__dirname,'../static/studio.js'),'utf8');
const nodes=new Map();
const node=(value='')=>({value,hidden:true,textContent:'',children:[],isConnected:true,disabled:false,
  append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items},remove(){},click(){return this.onclick?.()}});
const $=id=>nodes.get(id);
const bar=node(),label=node(),scroll=Object.assign(node(),{scrollWidth:1200,clientWidth:300,scrollLeft:0});
nodes.set('#liveStoryboardBar',bar);nodes.set('#liveStoryboardStatus',label);nodes.set('#scroll',scroll);
let edits=[],seeks=[],messages=[],saves=0,popups=0,details=0,responses=[],statusList=[],detail,assetList=[],artworkCalls=[];
const fixtureMusic=[{id:'music',start:0,duration:24}],captions=[
  {start:2,end:5,text:'router'},{start:8,end:10,text:'forest'},{start:16,end:20,text:'bear'}];
const plan=[{start:0,duration:8},{start:8,duration:8},{start:16,duration:8}];
const project={id:'p',assets:[],jobs:[]};
const c={console,JSON,Map,Set,structuredClone,FormData,Blob,URL,AbortController,setTimeout,clearTimeout,
  $,project,S:{shots:[],music:structuredClone(fixtureMusic),ratio:'16:9',storyboard:{captions:structuredClone(captions)}},A:{},
  handlers:{},modal:{open:false},body:{dataset:{}},playing:false,trimDrag:null,deriving:false,
  document:{createElement:()=>node(),activeElement:null},imageDirectorMode:'selection',imageDirectorKey:'',
  pos:0,selected:-1,lane:'video',multiClips:new Set(),selectionAnchor:-1,zoom:3,span:()=>24,
  pictureIndexAtHead:()=>0,stop:()=>{c.playing=false},seek:n=>{c.pos=n;seeks.push(n)},timecode:n=>String(n),
  tell:m=>messages.push(m),report:e=>messages.push(e.message),edit:(label,fn)=>{edits.push({label,before:structuredClone(c.S.shots)});fn()},
  flush:async()=>{saves++},jobsUI:()=>{},mediaBin:()=>{},refreshStorage:()=>{},pending:new Set(['j']),
  pollTimer:null,pollFailures:0,planPoll:()=>{},activeJob:()=>statusList.find(j=>!['completed','failed'].includes(j.status)),
  storyboardKinds:['storyboard'],storyboardPanel:async()=>{popups++},endpoint:s=>'/api/projects/p'+(s||''),
  api:async(route,method,data)=>{
    if(route.endsWith('/jobs'))return {items:structuredClone(statusList)};
    if(route.endsWith('/storyboard')){details++;return structuredClone(detail);}
    if(route.endsWith('/timeline-gap'))return {id:'gap',kind:'image',origin:'timeline-gap'};
    if(route.includes('/artwork/')){artworkCalls.push({route,method,data});const r=responses.shift();if(r instanceof Error)throw r;return r;}
    return {assets:assetList};
  },storyboardLength:()=>24,esc:String,file:id=>'/api/media/'+id+'?thumb',
  show:(title,markup)=>{
    c.modal.open=true;
    for(const m of markup.matchAll(/id="([^"]+)"/g))nodes.set('#'+m[1],node());
    nodes.get('#artSource').value='all';
  },
  hide:()=>{c.modal.open=false;for(const [id,n] of nodes)if(id.startsWith('#art'))n.isConnected=false;}
};
vm.createContext(c);
// Load production helpers, not a second implementation of placement.
vm.runInContext(story.slice(story.indexOf('const storyboardSourceKey'),story.indexOf('const storyboardTime')),c);
vm.runInContext(story.slice(story.indexOf('const pictureSignature'),story.indexOf('// Apply one image atomically')),c);
vm.runInContext(story.slice(story.indexOf('function artworkSequence('),story.indexOf('// Context-sensitive image director')),c);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../static/artwork-browser.js'),'utf8'),c);
vm.runInContext(studio.slice(studio.indexOf('async function poll()'),studio.indexOf('async function queue(')),c);
const current=()=>vm.runInContext('liveStoryboard',c);
function begin(kind='ai'){vm.runInContext(`liveStoryboard=makeLiveStoryboard('${kind}');liveStoryboard.id='j'`,c);return current();}
const shot=(id,duration,start=0,speed=1)=>({id,duration,start,speed});
function reset(shots=[]){
 if(current())c.finishLiveStoryboard(current());
 c.S.shots=structuredClone(shots);c.S.music=structuredClone(fixtureMusic);c.S.storyboard.captions=structuredClone(captions);
 c.S.ratio='16:9';c.project=project;project.jobs=[];project.assets=[];
 c.A={old:{id:'old',kind:'video'},tail:{id:'tail',kind:'image'}};
 c.modal.open=false;c.playing=false;c.trimDrag=null;c.pending=new Set(['j']);c.pollFailures=0;
 edits=[];seeks=[];messages=[];saves=0;popups=0;details=0;statusList=[];assetList=[];artworkCalls=[];
 scroll.scrollLeft=0;
}
function update(ids,status='waiting',kind='image',scenes=plan){
 statusList=[{id:'j',kind:'storyboard',status,output:ids.at(-1)||null,message:ids.length+' ready'}];
 detail={id:'j',kind:'storyboard',status,ratio:c.S.ratio,source:fixtureMusic,plan:scenes,result:{images:ids}};
 assetList=[...Object.values(c.A),...ids.map(id=>({id,kind}))];
}
async function main(){
 // Existing footage spans the new scenes and extends beyond the soundtrack.
 reset([shot('old',27,10,1.5),shot('tail',3)]);begin();
 update(['a']);await c.poll();
 assert.deepEqual(Array.from(c.S.shots,x=>x.id),['a','old','tail']);
 assert.equal(c.S.shots[1].start,22);assert.equal(c.S.shots[1].duration,19);
 assert.deepEqual(seeks,[2]);assert.equal(edits.length,1);assert.equal(saves,1);assert.equal(bar.hidden,false);
 await c.poll();assert.equal(edits.length,1);assert.equal(details,1);
 // A polling interval may return several finished images. Placement and following
 // remain sequential; a completed job does not open the old results modal.
 update(['a','b','c'],'completed');await c.poll();
 assert.deepEqual(seeks,[2,8,16]);assert.deepEqual(Array.from(c.S.shots,x=>x.id),['a','b','c','old','tail']);
 assert.equal(c.S.shots[3].start,46);assert.equal(c.S.shots[3].duration,3);
 assert.deepEqual(c.S.music,fixtureMusic);assert.deepEqual(c.S.storyboard.captions,captions);
 assert.equal(edits.length,3);assert.equal(saves,3);assert.equal(popups,0);assert.equal(bar.hidden,true);assert.equal(current(),null);
 assert.equal(c.pending.size,0);assert.ok(scroll.scrollLeft>0);
 // A modal/playing transport delays placement even after completion.
 reset();begin();c.modal.open=true;update(['a','b'],'completed','video',plan.slice(0,2));
 await c.poll();assert.equal(edits.length,0);assert.ok(current());assert.equal(popups,0);
 c.modal.open=false;c.playing=true;await c.poll();assert.equal(edits.length,0);
 c.playing=false;await c.poll();assert.deepEqual(seeks,[2,8]);assert.equal(current(),null);assert.equal(popups,0);
 // Failure retains and places committed prefix; no popup or resubmission.
 reset();begin();update(['a'],'failed');await c.poll();
 assert.deepEqual(Array.from(c.S.shots,x=>x.id),['a']);assert.equal(current(),null);assert.match(messages.at(-1),/stopped.*1 scenes placed/);
 // A later edit/undo is never overwritten by a subsequent result.
 reset();begin();update(['a']);await c.poll();c.S.shots[0].duration=7;
 update(['a','b'],'completed');await c.poll();assert.equal(c.S.shots[0].duration,7);assert.equal(edits.length,1);assert.equal(popups,0);assert.equal(current(),null);
 // Stop means stop following, not cancel a paid batch.
 reset();begin();update(['a']);await c.poll();c.handlers.stopLiveStoryboard();
 update(['a','b'],'completed');await c.poll();assert.equal(edits.length,1);assert.equal(popups,0);assert.equal(current(),null);
 // The standard review-first path and single-image workflow are untouched.
 reset();update(['a'],'failed');await c.poll();assert.equal(popups,1);assert.equal(edits.length,0);
 // A sparse artwork result leaves a black prefix gap and doesn't shift the caption.
 reset();let run=begin('artwork');c.A.b={id:'b',kind:'image'};
 const ranges=plan.map(x=>({start:x.start,end:x.start+x.duration}));
 await c.applyLiveScene(run,ranges,1,'b','cover');
 assert.deepEqual(Array.from(c.S.shots,x=>[x.id,x.duration]),[['gap',8],['b',8]]);
 assert.equal(c.S.shots[1].fit,'cover');assert.deepEqual(seeks,[8]);
 c.finishLiveStoryboard(run);assert.equal(bar.hidden,true);
 // Run the real automatic artwork panel with live mode, including a missing match.
 reset();artworkCalls=[];
 const item=(id,title)=>({title,source:'https://example.org/'+id,image:'https://example.org/'+id+'.jpg',token:id,license:'CC0',repository:'Openverse',relevance:8});
 const first=item('a','Router'),third=item('c','Bear');
 responses=[{query:'router',items:[first],errors:[]},{id:'a',kind:'image',attribution:first},
  {query:'forest',items:[],errors:[]},{query:'bear',items:[third],errors:[]},{id:'c',kind:'image',attribution:third}];
 c.artworkPanel({group:1,captions,source:fixtureMusic},true);
 assert.equal($('#artPlacement').value,'live');
 $('#artFallback').value='strict';
 await $('#artAuto').onclick();
 assert.deepEqual(Array.from(c.S.shots,x=>x.id),['a','gap','c']);assert.deepEqual(seeks,[2,16]);
 assert.equal(c.S.shots[0].fit,'cover');assert.equal(c.modal.open,false);assert.equal(current(),null);
 assert.equal(artworkCalls.length,5);assert.equal(popups,0);
 // Repair only the tagged black spacer, split it at caption boundaries.
 reset([shot('old',4,10,1.5),shot('gap',8),shot('tail',12)]);
 c.A.gap={id:'gap',kind:'image',origin:'timeline-gap'};
 c.A.tail.name='Intentional black image';
 const expectedGaps=c.artworkGapScenes(c.S.shots,c.A,[{start:0,end:8},{start:8,end:16},{start:16,end:24}],['router','forest','bear'],24);
 assert.deepEqual(JSON.parse(JSON.stringify(expectedGaps)),[{start:4,end:8,query:'router'},{start:8,end:12,query:'forest'}]);
 const repaired=item('repair','Router artwork');
 responses=[{query:'router',items:[repaired],errors:[]},{id:'repair',kind:'image',origin:'artwork',attribution:repaired},
   {query:'forest',items:[],errors:[]},{query:'router',items:[repaired],errors:[]}];
 c.artworkPanel({group:1,captions,source:fixtureMusic},true,true);
 assert.equal($('#artFallback').value,'broaden');
 await $('#artAuto').onclick();
 assert.deepEqual(Array.from(c.S.shots,x=>x.id),['old','repair','gap','tail']);
 assert.equal(c.S.shots[0].duration,4);assert.equal(c.S.shots[0].start,10);assert.equal(c.S.shots[0].speed,1.5);
 assert.equal(c.S.shots.at(-1).duration,12);assert.equal(c.S.shots[1].duration,4);assert.equal(c.S.shots[2].duration,4);
 assert.match(messages.at(-1),/1\/2 artwork scenes placed/);
 assert.equal(artworkCalls.filter(x=>x.route.endsWith('/import')).length,1);
 // A subsequent repair cannot select artwork that already appears in the cut.
 const existing=structuredClone(c.S.shots);
 const fresh=item('fresh','Forest');
 responses=[{query:'forest',items:[repaired,fresh],errors:[]},{id:'fresh',kind:'image',origin:'artwork',attribution:fresh}];
 c.artworkPanel({group:1,captions,source:fixtureMusic},false,true);
 await $('#artAuto').onclick();await $('#artApply').onclick();
 assert.deepEqual(Array.from(c.S.shots,x=>x.id),['old','repair','fresh','tail']);
 assert.deepEqual(JSON.parse(JSON.stringify(c.S.shots[0])),existing[0]);assert.deepEqual(JSON.parse(JSON.stringify(c.S.shots[1])),existing[1]);assert.deepEqual(JSON.parse(JSON.stringify(c.S.shots[3])),existing[3]);
 // Placement itself must reject an attempted overwrite or duplicate, regardless of search.
 assert.throws(()=>c.artworkSequence(c.S.shots,[{start:0,end:4}],new Map([[0,'fresh']]),null,'cover',true),/cannot replace existing footage/);
 assert.throws(()=>c.artworkSequence(existing,[{start:8,end:12}],new Map([[0,'repair']]),null,'cover',true),/already on the timeline/);
 c.A.short={id:'short',kind:'video',duration:1};
 assert.throws(()=>c.artworkSequence(existing,[{start:8,end:12}],new Map([[0,'short']]),null,'cover',true),/too short/);
 // Different source records that resolve to the same imported asset are rejected.
 reset([shot('tail',8),shot('gap',8),shot('old',8,2)]);
 c.A.gap={id:'gap',kind:'image',origin:'timeline-gap'};
 const alias=item('alias','Alias'), alternative=item('alternative','Alternative');
 responses=[{query:'forest',items:[alias,alternative],errors:[]},{id:'tail',kind:'image',origin:'artwork',attribution:alias},{id:'alternative',kind:'image',origin:'artwork',attribution:alternative}];
 c.artworkPanel({group:1,captions,source:fixtureMusic},false,true);
 await $('#artAuto').onclick();await $('#artApply').onclick();
 assert.deepEqual(Array.from(c.S.shots,x=>x.id),['tail','alternative','old']);
 // A weak but licensed repository result is used when there is no stronger candidate.
 reset([shot('gap',24)]);c.A.gap={id:'gap',kind:'image',origin:'timeline-gap'};
 const weak={...item('weak','Landscape'),relevance:0};
 responses=[{query:'forest',items:[weak],errors:[]},{id:'weak',kind:'image',origin:'artwork',attribution:weak}];
 c.artworkPanel({group:1,captions:[{start:0,end:24,text:'forest'}],source:fixtureMusic},true,true);
 await $('#artAuto').onclick();
 assert.deepEqual(Array.from(c.S.shots,x=>x.id),['weak']);assert.match(messages.at(-1),/1 fallback matches/);
 // Empty single-scene search uses visual direction rather than ending at a black frame.
 reset([shot('gap',24)]);c.A.gap={id:'gap',kind:'image',origin:'timeline-gap'};
 const neutral=item('neutral','Abstract texture');
 responses=[{query:'unmatched',items:[],errors:[]},{query:'abstract texture',items:[neutral],errors:[]},{id:'neutral',kind:'image',origin:'artwork',attribution:neutral}];
 c.artworkPanel({group:1,captions:[{start:0,end:24,text:'unmatched'}],source:fixtureMusic,style:'abstract texture'},true,true);
 await $('#artAuto').onclick();
 assert.deepEqual(Array.from(c.S.shots,x=>x.id),['neutral']);
 assert.equal(artworkCalls[1].data.query,'abstract texture');assert.match(messages.at(-1),/1 fallback matches/);
 // An uncovered soundtrack tail is included, but intentional black image pixels are not inspected.
 const tailGaps=c.artworkGapScenes([shot('tail',10)],{tail:{kind:'image'}},[{start:0,end:24}],['forest'],24);
 assert.deepEqual(JSON.parse(JSON.stringify(tailGaps)),[{start:10,end:24,query:'forest'}]);
 // Review repair must not overwrite existing footage or change the soundtrack.
 reset([shot('old',8,3,1.5),shot('gap',8),shot('tail',8)]);
 c.A.gap={id:'gap',kind:'image',origin:'timeline-gap'};
 const review=item('review','Forest');
 responses=[{query:'forest',items:[review],errors:[]},{id:'review',kind:'image',origin:'artwork',attribution:review}];
 c.artworkPanel({group:1,captions,source:fixtureMusic},false,true);
 await $('#artAuto').onclick();
 assert.deepEqual(Array.from(c.S.shots,x=>x.id),['old','gap','tail']);
 await $('#artApply').onclick();
 assert.deepEqual(Array.from(c.S.shots,x=>x.id),['old','review','tail']);
 assert.equal(c.S.shots[0].start,3);assert.equal(c.S.shots[0].speed,1.5);
 assert.deepEqual(c.S.music,fixtureMusic);assert.equal(edits.length,1);
 $('#artRepair').onclick();
 assert.match($('#artStatus').textContent,/No black placeholders/);
 // If the cut changes while repair is open, no search or replacement may begin.
 reset([shot('gap',24)]);c.A.gap={id:'gap',kind:'image',origin:'timeline-gap'};
 c.artworkPanel({group:1,captions,source:fixtureMusic},false,true);c.S.shots=[shot('tail',24)];
 await $('#artAuto').onclick();assert.match(messages.at(-1),/Timeline changed/);
 assert.equal(artworkCalls.length,0);
 // Refresh only selected existing clips, including a one-frame cut elsewhere.
 reset([shot('tail',.042),shot('old',7.958,3,1.5),shot('tail',8),shot('old',8,12,1)]);
 const prior=structuredClone(c.S.shots), replacement=item('replacement','Forest');
 const selectedScenes=c.artworkSelectionScenes(c.S.shots,[2],[{start:0,end:8},{start:8,end:16},{start:16,end:24}],['router','forest','bear']);
 assert.deepEqual(JSON.parse(JSON.stringify(selectedScenes)),[{start:8,end:16,query:'forest'}]);
 responses=[{query:'forest',items:[replacement],errors:[]},{id:'replacement',kind:'image',origin:'artwork',attribution:replacement}];
 c.artworkPanel({group:1,captions,source:fixtureMusic},false,false,null,[2]);
 assert.equal($('#artFitExisting').disabled,true);
 await $('#artAuto').onclick();await $('#artApply').onclick();
 assert.deepEqual(JSON.parse(JSON.stringify(c.S.shots.slice(0,2))),prior.slice(0,2));
 assert.equal(c.S.shots[2].id,'replacement');assert.equal(c.S.shots[2].duration,8);
 assert.deepEqual(JSON.parse(JSON.stringify(c.S.shots[3])),prior[3]);
 assert.equal(c.pos,8);assert.deepEqual(c.S.music,fixtureMusic);
 reset([shot('tail',24)]);
 c.artworkPanel({group:1,captions,source:fixtureMusic},false,false,null,[0]);
 c.S.shots=[shot('old',24)];
 await $('#artAuto').onclick();assert.equal(artworkCalls.length,0);assert.match(messages.at(-1),/Timeline changed/);
 console.log('PASS: live AI and artwork placement, preview following, multi-result polling, safe pause, stop, failure, review, sparse ranges, framing and preserved footage.');
}
main().catch(e=>{console.error(e);process.exitCode=1});
