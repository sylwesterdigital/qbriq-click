/* Execute production burst placement against editable timeline snapshots. */
const fs=require('fs'),vm=require('vm'),path=require('path'),assert=require('assert/strict');
const story=fs.readFileSync(path.join(__dirname,'../static/storyboard.js'),'utf8');
const source=fs.readFileSync(path.join(__dirname,'../static/burst.js'),'utf8');
const shot=(id,duration,start=0)=>({id,duration,start});
const project={id:'p',assets:[],jobs:[]};
const calls=[],seeks=[],messages=[];
const c={console,structuredClone,Map,Set,JSON,project,S:{shots:[shot('old',10),shot('tail',2)],music:[],ratio:'16:9'},
  A:{old:{kind:'image'},tail:{kind:'video'},v:{kind:'video',duration:4}},handlers:{},modal:{open:false},
  playing:false,trimDrag:null,deriving:false,selected:-1,lane:'video',pos:0,multiClips:new Set(),selectionAnchor:-1,
  imageDirectorMode:'',imageDirectorKey:'',pictureIndexAtHead:()=>1,roundTime:n=>Math.round(n*1000)/1000,
  stop:()=>{},edit:(_,fn)=>fn(),followLiveScene:n=>seeks.push(n),flush:async()=>{},tell:m=>messages.push(m),
  report:e=>messages.push(e.message),endpoint:s=>'/api/projects/p'+s,poll:async()=>{},mediaBin:()=>{},
  api:async(url,method,body)=>{calls.push({url,method,body});return detail},$:()=>undefined};
vm.createContext(c);
vm.runInContext(story.slice(story.indexOf('const storyboardSourceKey'),story.indexOf('const storyboardTime')),c);
vm.runInContext(story.slice(story.indexOf('const pictureSignature'),story.indexOf('// Apply one image atomically')),c);
vm.runInContext(story.slice(story.indexOf('function artworkSequence'),story.indexOf('// The live controller')),c);
vm.runInContext(source,c);
const run={project,original:structuredClone(c.S.shots),expected:vm.runInContext('pictureSignature(S.shots)',c),music:vm.runInContext('storyboardSourceKey(S.music)',c),ratio:'16:9',follow:true,last:0};
const task={start:2,duration:4,rateNumerator:2,rateDenominator:1};
let detail={asset:{id:'v',kind:'video',duration:1,burstFrames:2},output:'v',task,result:{duration:1,published:2}};
async function main(){
  assert.equal(await c.burstPlace(run,detail),true);
  assert.deepEqual(Array.from(c.S.shots,s=>[s.id,s.duration]),[['old',2],['v',1],['old',7],['tail',2]]);
  assert.equal(seeks.at(-1),2.5);
  detail={...detail,asset:{...detail.asset,duration:4,burstFrames:8},result:{duration:4,published:8}};
  assert.equal(await c.burstPlace(run,detail),true);
  assert.deepEqual(Array.from(c.S.shots,s=>[s.id,s.duration]),[['old',2],['v',4],['old',4],['tail',2]]);
  assert.equal(seeks.at(-1),5.5);
  c.S.shots[0].duration=1.5;
  assert.equal(await c.burstPlace(run,detail),false);
  await c.burstStop({dataset:{job:'j'}});
  assert.equal(calls.at(-1).url,'/api/projects/p/jobs/j/burst/stop');assert.equal(calls.at(-1).method,'POST');
  console.log('Burst growing clip, original footage, playhead, edit guard and stop verified');
}
main().catch(e=>{console.error(e);process.exit(1)});
