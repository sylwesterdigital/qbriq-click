/* Offline proof that the grid uses CORS image bytes, not a cross-origin img src. */
const fs=require('fs'),vm=require('vm'),path=require('path'),assert=require('assert/strict');
const calls=[], urls=new Map(), revoked=[];
class TestURL extends URL {
 static createObjectURL(blob){const id='blob:test/'+(urls.size+1);urls.set(id,blob);return id;}
 static revokeObjectURL(id){revoked.push(id);}
}
const node=()=>({isConnected:true,hidden:false,textContent:'',src:''});
const context={console,URL:TestURL,AbortController,FormData,Blob,setTimeout,clearTimeout,
 fetch:async(url,opts)=>{calls.push({url,opts});return new Response(new Blob(['JPEG'],{type:'image/jpeg'}),{headers:{'Content-Type':'image/jpeg'}});}};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../static/artwork-browser.js'),'utf8'),context);
const proxy='https://api.openverse.org/v1/images/12345678-1234-1234-1234-123456789abc/thumb/';
const original='https://live.staticflickr.com/a.jpg';
const direct={transport:'browser',preview_url:original,image:proxy,title:'Forest',token:'signed'};
const wait=()=>new Promise(resolve=>setTimeout(resolve,25));
(async()=>{
 const errors=[];
 const grid=context.artworkPreviewGrid('p',node(),(item,error)=>errors.push(error));
 const img=node(), label=node();
 grid.add(img,label,direct);
 await wait();
 assert.equal(calls.length,1);assert.equal(calls[0].url,original);
 assert.equal(calls[0].opts.mode,'cors');assert.equal(calls[0].opts.credentials,'omit');
 assert.match(img.src,/^blob:/);assert.equal(urls.get(img.src).type,'image/jpeg');
 img.onload();assert.equal(label.hidden,true);
 const old=img.src;
 grid.local(img,label,'/api/media/a?thumb');
 assert.equal(img.src,'/api/media/a?thumb');assert.deepEqual(revoked,[old]);
 // A browser CORS refusal gets an explicit card state, without remote embedding
 // or a silent switch to another transport.
 context.fetch=async(url,opts)=>{calls.push({url,opts});throw new TypeError('CORS');};
 const bad=node(),badLabel=node();
 grid.add(bad,badLabel,{...direct,preview_url:'https://iiif.wellcomecollection.org/image/test/default.jpg',image:'https://iiif.wellcomecollection.org/image/test/default.jpg'});
 await wait();
 assert.equal(bad.src,'');assert.equal(bad.hidden,true);
 assert.equal(badLabel.textContent,'Preview unavailable');assert.match(errors.at(-1),/CORS refused/);
 assert.ok(!calls.some(c=>c.url.startsWith('/api/')));
 // Server-selected search uses a signed, same-origin binary endpoint.
 calls.length=0;
 context.fetch=async(url,opts)=>{calls.push({url,opts});return new Response(new Blob(['JPEG'],{type:'image/jpeg'}),{headers:{'Content-Type':'image/jpeg'}});};
 const server=node(),serverLabel=node();
 grid.add(server,serverLabel,{token:'signed-server',image:proxy,title:'Museum'});
 await wait();
 assert.equal(calls[0].url,'/api/projects/p/artwork/preview');
 assert.equal(calls[0].opts.headers['X-Qbriq'],'studio');
 assert.deepEqual(JSON.parse(calls[0].opts.body),{token:'signed-server'});
 assert.match(server.src,/^blob:/);
 const serverURL=server.src;
 grid.dispose();assert.ok(revoked.includes(serverURL));
 // Do not query a rate-limited aggregator for individual thumbnails.
 vm.runInContext("artworkBrowserCooldown.set('openverse',{error:'HTTP 429',until:Date.now()+60000})",context);
 calls.length=0;
 await assert.rejects(context.artworkPreviewFetch('p',{transport:'browser',image:proxy},new AbortController().signal),/HTTP 429/);
 assert.equal(calls.length,0);
 console.log('Artwork thumbnail transport, refusal, rate limit and object URL lifecycle passed');
})().catch(e=>{console.error(e);process.exitCode=1});
