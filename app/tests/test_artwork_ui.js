/* Offline interaction with the real artwork panel and API error handling. */
const fs=require('fs'),vm=require('vm'),path=require('path'),assert=require('assert/strict');
const nodes=new Map();
function node(value=''){
 return {value,children:[],disabled:false,isConnected:true,hidden:false,open:false,textContent:'',
   append(...children){this.children.push(...children)},replaceChildren(...children){this.children=children},
   click(){return this.onclick?.()},remove(){}};
}
let responses=[],calls=[];
const c={console,FormData,Blob,URL,AbortController,setTimeout,clearTimeout,project:{id:'p',assets:[]},A:{},
 document:{createElement:()=>node()},$:id=>nodes.get(id),esc:String,
 storyboardLength:()=>9,mediaBin:()=>{},refreshStorage:()=>{},file:id=>'/api/media/'+id+'?thumb',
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
vm.runInContext(fs.readFileSync(path.join(__dirname,'../static/artwork-browser.js'),'utf8'),c);
const source=fs.readFileSync(path.join(__dirname,'../static/storyboard.js'),'utf8');
vm.runInContext(source.slice(source.indexOf('function artworkGapScenes('),source.indexOf('// Context-sensitive image director')),c);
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
 // Probe a known keyword without changing the selected scene or applying irrelevant results.
 calls=[];
 responses=[{query:'forest',items:[],errors:['openverse: HTTP 403'],candidateCount:0,sourceStatus:[{id:'openverse',error:'openverse: HTTP 403'}],proxyConfigured:true,unavailable:true}];
 await n('artProbe').onclick();
 assert.equal(calls[0].data.probe,true);
 assert.equal(calls[0].data.query,'forest');
 assert.match(n('artStatus').textContent,/0 \/ 1 repositories responded/);
 assert.equal(n('artManual'),undefined);
 assert.equal(n('artFile'),undefined);
 assert.match(n('artLog').children.at(-1).textContent,/outbound proxy/);
 // Scene replacement keywords survive changes in selection and are reused by automatic search.
 c.artworkPanel({group:1,captions:[{start:0,text:'Marrriiiiiinnnnnnaaaaaaaa nananananaaaaa'},{start:3,text:'forest'},{start:6,text:'night train'}]});
 calls=[];
 responses=[{query:'forest',queries:['forest'],items:[],errors:[],hint:'Using a nearby caption.'}];
 await n('artSearch').onclick();
 assert.deepEqual(Array.from(calls[0].data.context),['forest','night train']);
 n('artQuery').value='polar teddy bear';n('artQuery').oninput();
 n('artScene').value='1';n('artScene').onchange();n('artScene').value='0';n('artScene').onchange();
 assert.equal(n('artQuery').value,'polar teddy bear');
 calls=[];
 responses=[{query:'polar teddy bear',items:[],errors:['openverse: HTTP 403'],unavailable:true}];
 await n('artAuto').onclick();
 assert.equal(calls[0].data.query,'polar teddy bear');
 assert.equal(calls[0].data.context,undefined);
 // Full direct browser search -> normalise -> automatic image upload -> selected scene.
 c.artworkPanel({group:1,captions:[{start:0,text:'forest'}]});
 assert.equal(n('artConnection').value,'browser');
 assert.equal(n('artFit').value,'cover');
 const browserItem={...item,title:'Forest',transport:'browser',image:'https://upload.wikimedia.org/thumb.jpg',download_url:'https://upload.wikimedia.org/original.jpg'};
 const raw={query:{pages:[]}};
 const plan={transport:'browser',query:'forest',queries:['forest'],sourceCount:1,planToken:'plan',requests:[{id:'commons',variants:[{query:'forest',url:'https://commons.wikimedia.org/w/api.php?origin=*'}]}]};
 calls=[];let remote=[];
 c.fetch=async(url,options)=>{
   remote.push({url,options});
   assert.equal(options.mode,'cors');assert.equal(options.credentials,'omit');
   return url.includes('w/api.php')?new Response(JSON.stringify(raw),{headers:{'Content-Type':'application/json'}}):
     new Response(new Blob(['jpeg bytes'],{type:'image/jpeg'}),{headers:{'Content-Type':'image/jpeg'}});
 };
 responses=[plan,{items:[browserItem]},{id:'browserasset',kind:'image',attribution:{...browserItem,importedFrom:{browserTransfer:true}}}];
 await n('artAuto').onclick();
 assert.equal(calls[0].data.transport,'browser');
 assert.equal(calls[1].route,'/api/projects/p/artwork/browser-results');
 assert.deepEqual(JSON.parse(JSON.stringify(calls[1].data.payload)),raw);
 assert.equal(calls[2].route,'/api/projects/p/artwork/import');
 assert.equal(calls[2].data.get('token'),'token');
 assert.equal(calls[2].data.get('downloadedUrl'),browserItem.download_url);
 assert.equal(await calls[2].data.get('file').text(),'jpeg bytes');
 assert.equal(remote.length,2);
 assert.equal(n('artApply').disabled,false);
 assert.match(n('artStatus').textContent,/1\/1 scenes selected/);
 assert.ok(c.project.assets.some(a=>a.id==='browserasset'));
 // Existing artwork can be reframed without searching again or replacing shots.
 c.S={shots:[{id:'browserasset',start:0,duration:3},{id:'other',start:0,duration:6}]};
 c.A.browserasset.origin='artwork';
 c.A.other={kind:'image'};
 c.setClipFraming=(indices,mode)=>{for(const i of indices)c.S.shots[i].fit=mode;};
 c.artworkPanel({group:1,captions:[{start:0,text:'forest'}]});
 assert.equal(n('artFitExisting').disabled,false);
 n('artFit').value='contain';n('artFitExisting').onclick();
 assert.equal(c.S.shots[0].fit,'contain');assert.equal(c.S.shots[1].fit,undefined);
 // A refused direct API is not rerouted to the Studio server or queried again on cooldown.
 calls=[];remote=[];
 c.fetch=async(url,options)=>{remote.push({url,options});return new Response('',{status:403});};
 const denied=await c.artworkBrowserSearch('p',plan);
 assert.equal(denied.unavailable,true);assert.match(denied.errors[0],/HTTP 403/);
 const cooled=await c.artworkBrowserSearch('p',plan);
 assert.equal(cooled.unavailable,true);assert.equal(remote.length,1);assert.equal(calls.length,0);
 // A server-only repository remains available through explicitly selected server transport.
 n('artConnection').value='server';n('artConnection').onchange();
 n('artSource').value='met';
 responses=[{query:'forest',items:[],errors:[]}];
 await n('artSearch').onclick();
 assert.equal(calls[0].data.transport,'server');
 const studio=fs.readFileSync(path.join(__dirname,'../static/studio.js'),'utf8');
 vm.runInContext(studio.slice(studio.indexOf('async function api('),studio.indexOf('function tell(')),c);
 c.fetch=async()=>({ok:false,status:503,headers:{get:()=>null},json:async()=>({error:'Workspace database is busy'})});
 await assert.rejects(c.api('/api/projects/p/jobs'),e=>e.status===503&&/Workspace database is busy.*HTTP 503/.test(e.message));
 c.fetch=async()=>({ok:false,status:503,headers:{get:()=>null},json:async()=>{throw Error('HTML')}});
 await assert.rejects(c.api('/api/projects/p/jobs'),e=>e.status===503&&/deployment logs/.test(e.message));
 console.log('Artwork UI and HTTP failure handling passed');
})().catch(e=>{console.error(e);process.exitCode=1});
