// The decoder assets are pinned to the same three.js release as the import map.
export const DRACO_PATH='https://cdn.jsdelivr.net/npm/three@0.169.0/examples/jsm/libs/draco/gltf/';
export function glbExtensions(data){
 const view=new DataView(data);
 if(view.byteLength<20||view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2)throw Error('Expected a valid glTF 2.0 binary (GLB).');
 const length=view.getUint32(12,true);
 if(view.getUint32(16,true)!==0x4e4f534a||length>view.byteLength-20)throw Error('Invalid GLB JSON chunk.');
 const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,length)).trim());
 return [...new Set([...(doc.extensionsUsed||[]),...(doc.extensionsRequired||[])])];
}
export async function parseGLB(data,{GLTFLoader,DRACOLoader,MeshoptDecoder,timeout=90000}){
 const extensions=glbExtensions(data),loader=new GLTFLoader();let draco,timer;
 console.info('[avatar] GLB extensions',{extensions,bytes:data.byteLength});
 try{
  if(extensions.includes('KHR_draco_mesh_compression')){
   draco=new DRACOLoader();draco.setDecoderPath(DRACO_PATH);draco.setWorkerLimit(2);loader.setDRACOLoader(draco);
   console.info('[avatar] Draco decoder enabled',{path:DRACO_PATH,wasm:typeof WebAssembly==='object'});
  }
  if(extensions.includes('EXT_meshopt_compression')){loader.setMeshoptDecoder(MeshoptDecoder);console.info('[avatar] Meshopt decoder enabled');}
  if(extensions.includes('KHR_texture_basisu'))console.warn('[avatar] KTX2/Basis textures are not supported in this release.');
  const result=await Promise.race([loader.parseAsync(data,''),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('GLB decoding timed out. Check decoder CDN requests in the browser network log.')),timeout);})]);
  console.info('[avatar] GLB decoded',{animations:result.animations?.length||0});return result;
 }catch(e){console.error('[avatar] GLB decode failed',{extensions},e);throw e;}finally{clearTimeout(timer);draco?.dispose();}
}
