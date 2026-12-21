// Browser-local workspace; large binary assets belong in IndexedDB, not localStorage.
export class WorkspaceCache {
 constructor({onError=console.warn}={}){this.onError=onError;this.connection=null;this.pending=0;}
 async db(){if(!this.connection){this.connection=new Promise((resolve,reject)=>{const r=indexedDB.open('qbriq-motion-workspace',1);r.onupgradeneeded=()=>r.result.createObjectStore('assets');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Workspace database blocked'));});this.connection.catch(()=>{this.connection=null;});}return this.connection;}
 async request(scope,kind,mode,value){const db=await this.db();return new Promise((resolve,reject)=>{const tx=db.transaction('assets',mode),store=tx.objectStore('assets'),key=scope+':'+kind;const req=mode==='readonly'?store.get(key):value==null?store.delete(key):store.put(value,key);tx.oncomplete=()=>resolve(req.result);tx.onabort=tx.onerror=()=>reject(tx.error||req.error||Error('Workspace transaction failed'));});}
 get(scope,kind){return this.request(scope,kind,'readonly');}
 set(scope,kind,value){this.pending++;return this.request(scope,kind,'readwrite',value).catch(e=>{console.warn('[workspace] Cache write failed',kind,e);this.onError(e);}).finally(()=>this.pending--);}
 state(scope,kind){try{return JSON.parse(localStorage.getItem('qbriq-motion-workspace:'+scope+':'+kind)||'null');}catch(e){console.warn('[workspace] State read failed',e);return null;}}
 saveState(scope,kind,value){try{localStorage.setItem('qbriq-motion-workspace:'+scope+':'+kind,JSON.stringify(value));}catch(e){console.warn('[workspace] State write failed',e);this.onError(e);}}
}
export function videoSnapshot(video){return {time:Number.isFinite(video.currentTime)?video.currentTime:0,loop:!!video.loop,muted:!!video.muted,volume:video.volume,rate:video.playbackRate};}
export function applyVideoSnapshot(video,state={}){video.loop=!!state.loop;video.volume=Number.isFinite(state.volume)?Math.min(1,Math.max(0,state.volume)):1;video.muted=!!state.muted;video.defaultMuted=video.muted;video.playbackRate=Number.isFinite(state.rate)?Math.min(1,Math.max(1/16,state.rate)):1;video.currentTime=Math.min(Math.max(0,Number(state.time)||0),Number.isFinite(video.duration)?Math.max(0,video.duration-.001):0);}
