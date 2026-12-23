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
async function artworkBrowserRead(url,limit,image=false){
  if(!artworkBrowserURL(url,image))throw Error('Unapproved repository destination.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),image?25000:14000);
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
  }finally{clearTimeout(timer);}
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
