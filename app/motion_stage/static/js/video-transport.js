// Local-file transport. Camera audio is never routed to the speakers.
export function videoTime(seconds){const s=Math.max(0,Math.floor(Number.isFinite(seconds)?seconds:0));const h=Math.floor(s/3600),m=Math.floor(s/60)%60;return (h?`${h}:${String(m).padStart(2,'0')}`:String(m))+':'+String(s%60).padStart(2,'0');}
export function transportState(video){const duration=Number.isFinite(video.duration)&&video.duration>0?video.duration:0;return {playing:!video.paused&&!video.ended,muted:video.muted||video.volume===0,volume:video.volume,duration,time:Math.min(duration,Math.max(0,video.currentTime||0))};}
export function bindVideoTransport(video,controls,{isFile,onError=console.error}={}){
 const {host,play,mute,seek,volume,time,slow,loop}=controls;let scrubbing=false,lastVolume=1;
 function sync(){const active=isFile();host.hidden=!active;if(!active){scrubbing=false;return;}const s=transportState(video);if(loop){const label=video.loop?'Disable video loop':'Enable video loop';loop.title=label;loop.setAttribute('aria-label',label);loop.setAttribute('aria-pressed',String(!!video.loop));}const label=s.playing?'Pause video':'Play video';play.title=label;play.setAttribute('aria-label',label);play.dataset.playing=String(s.playing);const sound=s.muted?'Unmute video':'Mute video';mute.title=sound;mute.setAttribute('aria-label',sound);mute.setAttribute('aria-pressed',String(s.muted));seek.disabled=!s.duration;seek.max=String(s.duration||1);if(!scrubbing)seek.value=String(s.time);volume.value=String(video.volume);if(slow&&globalThis.document?.activeElement!==slow)slow.value=String(Math.round(100/(video.playbackRate||1))/100);time.textContent=`${videoTime(scrubbing?Number(seek.value):s.time)} / ${videoTime(s.duration)}`;}
 const fail=e=>{console.error('[video] Transport failed',e);onError(e);sync();};
 play.onclick=async()=>{if(!isFile())return;try{if(video.paused||video.ended){if(video.ended)video.currentTime=0;await video.play();}else video.pause();}catch(e){fail(e);}sync();};
 if(loop)loop.onclick=()=>{if(isFile()){video.loop=!video.loop;sync();video.dispatchEvent(new Event('personas-loopchange'));}};
 mute.onclick=()=>{if(!isFile())return;if(video.muted||video.volume===0){if(video.volume===0)video.volume=lastVolume||1;video.muted=false;}else{lastVolume=video.volume;video.muted=true;}sync();};
 volume.oninput=()=>{if(!isFile())return;video.volume=Math.max(0,Math.min(1,Number(volume.value)));video.muted=video.volume===0;if(video.volume>0)lastVolume=video.volume;sync();};
 if(slow)slow.onchange=()=>{if(!isFile())return;try{const factor=Number(slow.value);if(!Number.isFinite(factor)||factor<1||factor>16)throw Error('Slow factor must be 1–16');video.playbackRate=1/factor;video.preservesPitch=true;console.info('[video] Slow motion',{factor,playbackRate:video.playbackRate});}catch(e){fail(e);}slow.value=String(Math.round(100/(video.playbackRate||1))/100);sync();};
 seek.oninput=()=>{if(!isFile()||seek.disabled)return;scrubbing=true;time.textContent=`${videoTime(Number(seek.value))} / ${videoTime(video.duration)}`;};
 seek.onchange=()=>{if(isFile()&&!seek.disabled){try{video.currentTime=Math.max(0,Math.min(video.duration,Number(seek.value)));}catch(e){fail(e);}}scrubbing=false;sync();};
 seek.onblur=()=>{if(scrubbing){scrubbing=false;sync();}};
 for(const name of ['loadedmetadata','durationchange','timeupdate','play','playing','pause','ended','volumechange','ratechange','seeked','emptied'])video.addEventListener(name,sync);
 sync();return {sync};
}
