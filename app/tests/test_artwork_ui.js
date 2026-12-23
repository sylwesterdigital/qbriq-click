/* Offline interaction with the real artwork panel and API error handling. */
const fs=require('fs'),vm=require('vm'),path=require('path'),assert=require('assert/strict');
const nodes=new Map();
function node(value=''){
 return {value,children:[],disabled:false,isConnected:true,hidden:false,open:false,textContent:'',
   append(...children){this.children.push(...children)},replaceChildren(...children){this.children=children},
   click(){return this.onclick?.()},remove(){}};
}
let responses=[],calls=[];
const c={console,FormData:class{},project:{id:'p',assets:[]},A:{},
 document:{createElement:()=>node()},$:id=>nodes.get(id),esc:String,
 storyboardLength:()=>9,mediaBin:()=>{},refreshStorage:()=>{},
 show:(title,markup)=>{
   nodes.clear();
   for(const m of markup.matchAll(/id="([^"]+)"/g))nodes.set('#'+m[1],node());
   nodes.get('#artSource').value='all';
 },
 api:async(route,method,data)=>{
   calls.push({route,method,data});
   const r=responses.shift();if(r instanceof Error)throw r;return r;
 }};
vm.createContext(c);
const source=fs.readFileSync(path.join(__dirname,'../static/storyboard.js'),'utf8');
vm.runInContext(source.slice(source.indexOf('function artworkPanel('),source.indexOf('// Context-sensitive image director')),c);
const n=id=>nodes.get('#'+id);
const draft={group:1,captions:[{start:0,text:'router'},{start:3,text:'bear'},{start:6,text:'forest'}]};
const item={title:'Router',source:'https://example.org/router',image:'https://api.openverse.org/v1/images/a/thumb/',token:'token',license:'CC0',repository:'Openverse',collection:'flickr',relevance:8};
(async()=>{
 c.artworkPanel(draft);
 n('artSource').value='openverse';
 responses=[{query:'wifi router',queries:['wifi router','wireless router'],items:[],errors:['openverse: HTTP 429 · retry in 60s'],unavailable:true}];
 await n('artSearch').onclick();
 assert.equal(calls[0].data.source,'openverse');
 assert.match(n('artStatus').textContent,/not a zero-match/);
 assert.equal(n('artDiagnostics').open,true);
 assert.match(n('artLog').children.at(-1).textContent,/HTTP 429/);
 assert.equal(n('artAlternatives').children.length,2);
 calls=[];
 responses=[{query:'router',items:[],errors:['openverse: HTTP 429'],unavailable:true}];
 await n('artAuto').onclick();
 assert.equal(calls.length,1);
 assert.match(n('artStatus').textContent,/All selected sources are unavailable/);
 assert.equal(n('artApply').disabled,true);
 calls=[];
 const err=Object.assign(Error('Storage busy (HTTP 503)'),{status:503});
 responses=[{query:'router',items:[item],errors:[]},{id:'asset',attribution:item},err];
 await n('artAuto').onclick();
 assert.equal(calls.length,3);
 assert.equal(c.project.assets.length,1);
 assert.equal(n('artApply').disabled,false);
 assert.match(n('artStatus').textContent,/1\/3 scenes selected.*HTTP 503/);
 assert.equal(n('artDiagnostics').open,true);
 const studio=fs.readFileSync(path.join(__dirname,'../static/studio.js'),'utf8');
 vm.runInContext(studio.slice(studio.indexOf('async function api('),studio.indexOf('function tell(')),c);
 c.fetch=async()=>({ok:false,status:503,headers:{get:()=>null},json:async()=>({error:'Workspace database is busy'})});
 await assert.rejects(c.api('/api/projects/p/jobs'),e=>e.status===503&&/Workspace database is busy.*HTTP 503/.test(e.message));
 c.fetch=async()=>({ok:false,status:503,headers:{get:()=>null},json:async()=>{throw Error('HTML')}});
 await assert.rejects(c.api('/api/projects/p/jobs'),e=>e.status===503&&/deployment logs/.test(e.message));
 console.log('Artwork UI and HTTP failure handling passed');
})().catch(e=>{console.error(e);process.exitCode=1});
