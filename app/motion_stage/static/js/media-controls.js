// One source of truth for the preview controls. Labels describe the next action.
export function mediaControls({camera=false,mic=false,micPending=false,caption=false,source=null,cameraPending=false,combined=false}={}){
 const toggle=(name,on,pending=false,disabled=false)=>({on,pending,disabled,label:pending?`Cancel ${name} startup`: `${on?'Disable':'Enable'} ${name}`});
 return {
  camera:toggle('camera',camera,cameraPending,combined),
  mic:toggle('microphone',mic,micPending&&!mic,combined),
  caption:toggle('captions',caption,false,!mic&&!caption),
  file:{on:source==='video',disabled:combined,label:source==='video'?'Stop video playback':'Open video file'},
  primary:{visible:!camera&&source!=='video',label:combined?'Cancel device request':cameraPending?'Cancel camera startup':mic||micPending?'Enable camera':'Enable camera & microphone'}
 };
}
