/* Early diagnostics: runs before module imports; local only. */
(() => {
 const entries=[], max=1000, original={};
 const stringify=v=>{if(v instanceof Error || (v && typeof v==='object' && typeof v.message==='string' && v.name))return {name:v.name,message:v.message,stack:v.stack,constraint:v.constraint}; if(typeof v==='string')return v;try{return JSON.parse(JSON.stringify(v));}catch{return String(v);}};
 let renderPending=false;
 function render(){renderPending=false;const el=document.getElementById('diagnostics-log');if(!el||!document.getElementById('diagnostics')?.open)return;el.replaceChildren(...entries.slice(-300).map(e=>{const row=document.createElement('div');row.className='diag-'+e.level;row.textContent=format(e);return row;}));el.scrollTop=el.scrollHeight;}
 function format(e){return `${e.time} [${e.level.toUpperCase()}] ${e.args.map(v=>typeof v==='string'?v:JSON.stringify(v)).join(' ')}`;}
 function record(level,args){entries.push({time:new Date().toISOString(),level,args:args.map(stringify)});if(entries.length>max)entries.shift();if(!renderPending&&document.getElementById('diagnostics')?.open){renderPending=true;setTimeout(render,100);}}
 for(const level of ['debug','log','info','warn','error']){original[level]=console[level].bind(console);console[level]=(...args)=>{original[level](...args);record(level,args);};}
 window.addEventListener('error',e=>{if(e instanceof ErrorEvent)console.error('[runtime]',e.message,e.filename,e.lineno,e.colno,e.error);else console.error('[resource] Load failed',e.target?.src||e.target?.href||e.target?.tagName);},true);
 window.addEventListener('unhandledrejection',e=>console.error('[promise] Unhandled rejection',e.reason));
 window.addEventListener('securitypolicyviolation',e=>console.error('[security]',e.violatedDirective,e.blockedURI));
 window.personasDiagnostics={entries,render,export:()=>entries.map(format).join('\n'),clear:()=>{entries.length=0;render();}};
 document.addEventListener('DOMContentLoaded',()=>{const $=id=>document.getElementById(id);$('diagnostics-open').onclick=()=>{$('diagnostics').showModal();render();};$('diagnostics-close').onclick=()=>$('diagnostics').close();$('diagnostics-clear').onclick=()=>window.personasDiagnostics.clear();$('diagnostics-download').onclick=()=>{const a=document.createElement('a'),u=URL.createObjectURL(new Blob([window.personasDiagnostics.export()],{type:'text/plain'}));a.href=u;a.download=`personas-diagnostics-${Date.now()}.log`;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};$('diagnostics-copy').onclick=async()=>{try{await navigator.clipboard.writeText(window.personasDiagnostics.export());$('diagnostics-copy').textContent='Copied';}catch(e){console.warn('[diagnostics] Clipboard unavailable; use Download',e);}};console.info('[studio] Document ready',{origin:location.origin,secureContext:isSecureContext,visibility:document.visibilityState,userAgent:navigator.userAgent});});
})();
