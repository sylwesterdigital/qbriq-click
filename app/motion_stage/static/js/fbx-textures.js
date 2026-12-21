// Resolve only user-selected resources; never fetch paths embedded in an FBX.
const imageTypes={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',bmp:'image/bmp'};
export const textureType=name=>imageTypes[name.split('.').pop().toLowerCase()]||'';
export function normalizedPath(value){let s=String(value).replace(/\\/g,'/');try{s=decodeURIComponent(s)}catch{}return s.replace(/\\/g,'/').split('/').filter(p=>p&&p!=='.').join('/').normalize('NFC');}
export const texturePath=f=>normalizedPath(f.webkitRelativePath||f.assetPath||f.name);
export function textureEntry(file){return {path:texturePath(file),file};}
export function findTexture(request,entries){const path=normalizedPath(request),lower=path.toLowerCase(),base=lower.split('/').pop();const paths=entries.map(e=>[e,normalizedPath(e.path).toLowerCase()]);let hits=paths.filter(([,p])=>p===lower);if(!hits.length){const suffix=paths.map(([e,p])=>{const a=lower.split('/'),b=p.split('/');let n=0;while(n<a.length&&n<b.length&&a[a.length-1-n]===b[b.length-1-n])n++;return [e,n]});const best=Math.max(0,...suffix.map(x=>x[1]));if(best>0)hits=suffix.filter(x=>x[1]===best);}return hits.length===1?{entry:hits[0][0]}:{reason:hits.length?'ambiguous':'missing',candidates:hits.map(x=>x[0].path),filename:base};}
// A folder may contain other models and unrelated images. Repair only unresolved references.
export function selectRepairTextures(files,report){
 const entries=Array.from(files).filter(f=>textureType(f.name)).map(textureEntry);
 const wanted=new Map();const unresolved=[];
 for(const item of report?.missing||[]){const match=findTexture(item.request,entries);if(match.entry)wanted.set(match.entry.path.toLowerCase(),match.entry);else unresolved.push({request:item.request,...match});}
 return {entries:[...wanted.values()],unresolved,scanned:entries.length};
}
const placeholder='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
export async function parseTexturedFBX(data,entries,{LoadingManager,FBXLoader,timeout=30000,urlApi=URL,logger=console}={}){
 const manager=new LoadingManager(),urls=new Map(),owned=new Set(),resolved=new Map(),missing=new Map(),errors=[];let done;const completed=new Promise(r=>done=r);manager.onLoad=done;
 manager.onError=url=>{errors.push([...urls].find(([,v])=>v===url)?.[0]|| (url.startsWith('data:')?'embedded image':url));logger.warn('[fbx-textures] Image decoding failed',errors.at(-1));};
 manager.setURLModifier(request=>{if(/^(blob:|data:)/i.test(request)){if(request.startsWith('blob:'))owned.add(request);return request;}const match=findTexture(request,entries);if(!match.entry){if(!missing.has(request)){missing.set(request,match);logger.warn('[fbx-textures] '+match.reason,request,match.candidates);}return placeholder;}const {path,file}=match.entry;if(!urls.has(path)){const url=urlApi.createObjectURL(new Blob([file],{type:textureType(path)}));urls.set(path,url);owned.add(url);}resolved.set(request,path);logger.info('[fbx-textures] Resolved',request,'→',path);return urls.get(path);});
 const sentinel='personas-fbx-parse';let timer,root;
 try{manager.itemStart(sentinel);try{root=new FBXLoader(manager).parse(data,'');}finally{manager.itemEnd(sentinel);}await Promise.race([completed,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('FBX textures timed out while decoding.')),timeout))]);return {root,report:{resolved:[...resolved.entries()],missing:[...missing.entries()].map(([request,m])=>({request,...m})),errors}};}finally{clearTimeout(timer);for(const url of owned)urlApi.revokeObjectURL(url);}
}
