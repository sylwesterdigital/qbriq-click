/* Direct, user-initiated public repository access. No cookies, API keys, proxy or no-CORS tricks. */
const artworkBrowserCooldown=new Map(), artworkBrowserImageCooldown=new Map();
const artworkBrowserApiHosts=new Set(['commons.wikimedia.org','api.openverse.org','api.artic.edu','openaccess-api.clevelandart.org','api.wellcomecollection.org']);
const artworkBrowserImageHosts=new Set(['upload.wikimedia.org','www.artic.edu','api.artic.edu','images.metmuseum.org','cdn.loc.gov','tile.loc.gov','images.nypl.org','iiif.nypl.org','live.staticflickr.com','ids.si.edu','api.openverse.org','openaccess-cdn.clevelandart.org','iiif.wellcomecollection.org']);
const artworkBrowserMimes=new Set(['image/jpeg','image/png','image/webp']);
function artworkBrowserURL(value,image=false){
  try{
    const u=new URL(value),hosts=image?artworkBrowserImageHosts:artworkBrowserApiHosts;
    if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||!hosts.has(u.hostname))return false;
    return !image||u.hostname!=='api.openverse.org'||/^\/v1\/images\/[a-fA-F0-9-]{36}\/thumb\/$/.test(u.pathname);
  }catch(_){return false;}
}
function artworkBrowserError(message,status=0,retry=0){
  const e=Error(message);e.status=status;e.retryAfter=retry;return e;
}
function artworkBrowserRetry(response){
  const raw=response.headers.get('Retry-After');
  if(!raw)return 0;
  const seconds=Number(raw);
  return Number.isFinite(seconds)?Math.max(0,seconds):Math.max(0,(Date.parse(raw)-Date.now())/1000)||0;
}
async function artworkBrowserRead(url,limit,image=false,signal=null){
  if(!artworkBrowserURL(url,image))throw Error('Unapproved repository destination.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),image?25000:14000);
  const abort=()=>controller.abort();
  if(signal?.aborted)abort();
  signal?.addEventListener('abort',abort,{once:true});
  try{
    let response;
    try{
      response=await fetch(url,{method:'GET',mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal,redirect:'follow'});
    }catch(e){
      throw Error(e.name==='AbortError'?'Browser request timed out.':'Browser connection/CORS refused. Repository may not permit direct access.');
    }
    if(response.url&&!artworkBrowserURL(response.url,image))throw Error('Repository redirected outside approved hosts.');
    if(!response.ok)throw artworkBrowserError('HTTP '+response.status+({403:' (access refused)',410:' (resource gone)',429:' (rate limited)'}[response.status]||''),response.status,artworkBrowserRetry(response));
    const mime=(response.headers.get('Content-Type')||'').split(';')[0].toLowerCase().trim();
    if(image&&!artworkBrowserMimes.has(mime))throw Error('Repository did not return JPEG, PNG or WebP.');
    if(!image&&mime!=='application/json'&&!mime.endsWith('+json'))throw Error('Repository returned '+(mime||'unknown content type')+', not JSON.');
    if(Number(response.headers.get('Content-Length'))>limit)throw Error('Repository response exceeds size limit.');
    const parts=[];let total=0;
    if(response.body?.getReader){
      const reader=response.body.getReader();
      try{
        for(;;){
          const {done,value}=await reader.read();if(done)break;
          total+=value.byteLength;
          if(total>limit){await reader.cancel();throw Error('Repository response exceeds size limit.');}
          parts.push(value);
        }
      }finally{reader.releaseLock();}
    }else{
      const bytes=await response.arrayBuffer();
      if(bytes.byteLength>limit)throw Error('Repository response exceeds size limit.');
      total=bytes.byteLength;parts.push(bytes);
    }
    if(!total)throw Error('Repository returned an empty response.');
    const blob=new Blob(parts,{type:mime});
    if(image)return blob;
    try{return JSON.parse(await blob.text());}catch(_){throw Error('Invalid repository JSON.');}
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
function artworkBrowserDuration(e){
  if(e.status===429)return Math.min(3600,Math.max(15,e.retryAfter||60));
  if(e.status===401||e.status===403)return 300;
  if(e.status===410)return 3600;
  return 30;
}
function artworkBrowserIdentity(item){
  return [item.image,item.source,item.original_url,item.download_url,item.record_id&&item.repository+':'+item.record_id].filter(Boolean);
}
async function artworkBrowserSearch(pid,plan,trace=()=>{}){
  const normalize='/api/projects/'+pid+'/artwork/browser-results';
  const perSource=await Promise.all((plan.requests||[]).map(async spec=>{
    const prior=artworkBrowserCooldown.get(spec.id),now=Date.now();
    if(prior&&prior.until>now)return {id:spec.id,items:[],error:spec.id+': '+prior.error+' · retry in '+Math.ceil((prior.until-now)/1000)+'s'};
    const items=[];let error='';
    for(const v of (spec.variants||[]).slice(0,plan.probe?1:2)){
      trace(spec.id+' · browser search: '+v.query);
      try{
        const payload=await artworkBrowserRead(v.url,1400*1024);
        const normalized=await api(normalize,'POST',{planToken:plan.planToken,source:spec.id,query:v.query,payload});
        items.push(...normalized.items);
        if(items.some(i=>i.relevance>0))break;
      }catch(e){
        // Respect access refusals and rate limits. No automatic switch to a different connection.
        const wait=artworkBrowserDuration(e);
        artworkBrowserCooldown.set(spec.id,{error:e.message,until:Date.now()+wait*1000});
        error=spec.id+': '+e.message+' · retry in '+wait+'s';
        break;
      }
    }
    if(!error)trace(spec.id+' · '+items.length+' licensed candidates');
    return {id:spec.id,items,error};
  }));
  const items=[],seen=new Set(),errors=perSource.map(r=>r.error).filter(Boolean);
  for(const item of perSource.flatMap(r=>r.items).sort((a,b)=>b.relevance-a.relevance)){
    const ids=artworkBrowserIdentity(item);
    if(ids.some(id=>seen.has(id)))continue;
    ids.forEach(id=>seen.add(id));items.push(item);
    if(items.length>=60)break;
  }
  return {...plan,items:plan.probe?[]:items,errors,sourceStatus:perSource.map(({id,error})=>({id,error})),
    candidateCount:items.length,unavailable:!items.length&&errors.length===perSource.length};
}
async function artworkImportCandidate(pid,item,onProgress=()=>{}){
  const endpoint='/api/projects/'+pid+'/artwork/import';
  if(item.transport!=='browser')return api(endpoint,'POST',{token:item.token});
  const urls=[...new Set([item.download_url,item.fallback_url,item.image].filter(u=>artworkBrowserURL(u,true)))];
  const failures=[];
  for(const url of urls){
    let blob;
    const host=new URL(url).hostname,prior=artworkBrowserImageCooldown.get(host);
    if(prior&&prior.until>Date.now()){failures.push(host+': '+prior.error);continue;}
    try{
      onProgress('Downloading '+item.title+' from '+item.repository+'…');
      blob=await artworkBrowserRead(url,20*1024**2,true);
    }catch(e){
      failures.push(e.message);
      // Do not retry refused or rate-limited requests through alternate paths.
      if([401,403,429].includes(e.status)){artworkBrowserImageCooldown.set(host,{error:e.message,until:Date.now()+artworkBrowserDuration(e)*1000});throw e;}
      continue;
    }
    onProgress('Saving '+item.title+' to project media…');
    const form=new FormData();
    form.append('token',item.token);
    form.append('downloadedUrl',url);
    form.append('file',blob,'artwork.'+({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[blob.type]||'jpg'));
    return api(endpoint,'POST',form);
  }
  throw Error('Image could not be transferred · '+(failures.join('; ')||'no approved image URL'));
}

// Loading remote URLs directly in <img> uses no-CORS mode and may trigger
// Cross-Origin-Resource-Policy blocks. Only attach verified CORS bytes (blob)
// or same-origin project media. Never fall back to an opaque response.
const artworkPreviewLimit=6*1024**2, artworkPreviewCooldown=new Map();
async function artworkPreviewFetch(pid,item,signal){
  if(item.transport!=='browser'){
    const response=await fetch('/api/projects/'+pid+'/artwork/preview',{
      method:'POST',headers:{'Content-Type':'application/json','X-Qbriq':'studio'},
      body:JSON.stringify({token:item.token}),signal,credentials:'same-origin'
    });
    if(!response.ok){
      const detail=await response.json().catch(()=>null);
      throw Error(detail?.error||'Preview unavailable · HTTP '+response.status);
    }
    const type=(response.headers.get('Content-Type')||'').split(';')[0];
    if(!artworkBrowserMimes.has(type)||Number(response.headers.get('Content-Length'))>artworkPreviewLimit)
      throw Error('Invalid Studio preview response.');
    const blob=await response.blob();
    if(!blob.size||blob.size>artworkPreviewLimit)throw Error('Invalid Studio preview size.');
    return blob;
  }
  const urls=[...new Set([item.preview_url,item.image].filter(u=>artworkBrowserURL(u,true)))];
  const failures=[];
  for(const url of urls){
    if(signal?.aborted)throw Error('Preview cancelled.');
    const host=new URL(url).hostname,now=Date.now();
    const prior=[artworkPreviewCooldown.get(host),artworkBrowserImageCooldown.get(host),
      host==='api.openverse.org'?artworkBrowserCooldown.get('openverse'):null].find(p=>p&&p.until>now);
    if(prior){failures.push(prior.error);continue;}
    try{return await artworkBrowserRead(url,artworkPreviewLimit,true,signal);}
    catch(e){
      if(signal?.aborted)throw e;
      failures.push(e.message);
      if([401,403,429].includes(e.status)){
        const cooldown={error:e.message,until:Date.now()+artworkBrowserDuration(e)*1000};
        artworkPreviewCooldown.set(host,cooldown);artworkBrowserImageCooldown.set(host,cooldown);
      }else if(!e.status&&/CORS refused/.test(e.message)){
        artworkPreviewCooldown.set(host,{error:e.message,until:Date.now()+15000});
      }
    }
  }
  throw Error(failures.join(' · ')||'No approved preview URL.');
}
function artworkPreviewGrid(pid,root,onError=()=>{}){
  const entries=new Map(),queue=[];
  let running=0;
  const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(events=>{
    for(const event of events)if(event.isIntersecting){const entry=entries.get(event.target);if(entry)enqueue(entry);}
  },{root,rootMargin:'100px'});
  function release(entry){
    observer?.unobserve(entry.img);
    entry.controller.abort();
    if(entry.url)URL.revokeObjectURL(entry.url);
    entry.img.onerror=null;
    entries.delete(entry.img);
  }
  function clear(){
    for(const entry of entries.values())release(entry);
    queue.length=0;
  }
  function fail(entry,message){
    if(entries.get(entry.img)!==entry)return;
    entry.img.hidden=true;
    entry.label.hidden=false;
    entry.label.textContent='Preview unavailable';
    entry.label.title=message;
    onError(entry.item,message);
  }
  async function pump(){
    while(running<2&&queue.length){
      const entry=queue.shift();
      if(entries.get(entry.img)!==entry||!entry.img.isConnected)continue;
      running++;
      (async()=>{
        try{
          const blob=await artworkPreviewFetch(pid,entry.item,entry.controller.signal);
          if(entries.get(entry.img)!==entry||entry.controller.signal.aborted||!entry.img.isConnected)return;
          entry.url=URL.createObjectURL(blob);
          entry.img.onerror=()=>fail(entry,'Repository returned an unreadable image.');
          entry.img.onload=()=>{if(entries.get(entry.img)===entry)entry.label.hidden=true;};
          entry.img.src=entry.url;
        }catch(e){if(!entry.controller.signal.aborted)fail(entry,e.message);}
        finally{running--;pump();}
      })();
    }
  }
  function enqueue(entry){
    if(entry.queued)return;
    entry.queued=true;observer?.unobserve(entry.img);queue.push(entry);pump();
  }
  return {
    add(img,label,item){
      const entry={img,label,item,controller:new AbortController(),queued:false,url:null};
      entries.set(img,entry);
      if(observer)observer.observe(img);else enqueue(entry);
    },
    local(img,label,src){
      const entry=entries.get(img);if(entry)release(entry);
      img.onload=null;img.hidden=false;label.hidden=true;img.src=src;
    },
    clear,
    dispose(){clear();observer?.disconnect();}
  };
}
