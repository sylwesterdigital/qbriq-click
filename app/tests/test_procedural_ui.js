/* Production placement functions, synthetic editor state. */
const fs=require('fs'),vm=require('vm'),path=require('path'),assert=require('assert/strict');
const src=fs.readFileSync(path.join(__dirname,'../static/procedural.js'),'utf8');
const old={id:'original',start:0,duration:8},score={id:'song',start:0,duration:20};
const c={console,handlers:{},project:{id:'p'},S:{ratio:'9:16',shots:[old],music:[score]},
  A:{original:{kind:'image'},generated:{id:'generated',kind:'video',duration:3},gap:{kind:'image'}},
  lane:"video",selected:0,pos:0,multiClips:new Set([0]),selectionAnchor:0,imageDirectorMode:'selection',imageDirectorKey:'old',
  pictureSignature:clips=>JSON.stringify(clips.map(x=>[x.id,+x.start,+x.duration,x.speed||1])),
  usableCaptions:()=>[{text:'BEAT',start:1,end:2}],getTimelineGap:async()=> 'gap',
  modal:{open:false},body:{dataset:{}},hide(){},stop(){},edit:(label,fn)=>fn(),tell(){},timecode:n=>String(n)};
vm.createContext(c);vm.runInContext(src,c);
(async()=>{
  const task={project:'p',ratio:'9:16',timeline:[old],music:[score],settings:{captions:true},
    captions:[{start:1,end:2,text:'BEAT'}],start:10,duration:3,index:2,
    placement:[old,{slot:'gap',start:0,duration:2},{slot:'generated',start:0,duration:3}]};
  const result={status:'completed',output:'generated',task};
  assert.equal(c.proceduralTargetMatches(task),true);
  assert.equal(await c.placeProcedural(result),true);
  assert.deepEqual(JSON.parse(JSON.stringify(c.S.shots)),[old,{id:'gap',start:0,duration:2},{id:'generated',start:0,duration:3}]);
  assert.equal(c.pos,10);assert.equal(c.selected,2);
  assert.deepEqual(c.S.music,[score]);assert.equal(await c.placeProcedural(result),false);
  c.S.shots=[old];c.S.music=[{...score,start:1}];
  assert.equal(await c.placeProcedural(result),false);
  c.S.music=[score];c.project.id='other';
  assert.equal(await c.placeProcedural(result),false);
  console.log('PASS: safe automatic procedural placement, preserved soundtrack, stale range guard.');
})().catch(e=>{console.error(e);process.exitCode=1});
