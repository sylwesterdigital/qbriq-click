// Fit the decoded frame, not a preset camera aspect ratio. All dimensions are CSS pixels.
export function previewGeometry(videoWidth,videoHeight,stageWidth,stageHeight,manualWidth=null,kind='video',limits={}){
 const w=Math.max(1,stageWidth||1),h=Math.max(1,stageHeight||1);
 const ratio=videoWidth>0&&videoHeight>0?videoWidth/videoHeight:4/3;
 const chrome=16;
 const widthLimit=Math.min(Number(limits.width)||640,w*(w<=600?.92:.60));
 const maxPanel=Math.max(1,Math.min(w-24,widthLimit+chrome)),minPanel=Math.min(218,maxPanel);
 // Reserve room for the floating panel title and the playback controls.
 const maxFrameHeight=Math.max(1,Math.min(Number(limits.height)||420,h*.58,h-Math.min(w<=850?255:225,h*.48)));
 const preferredHeight=Math.min(maxFrameHeight,h*(kind==='video'?.40:kind==='camera'?.34:.30));
 const auto=Math.min(w*(w<=600?.88:.38),preferredHeight*ratio+chrome,400+chrome);
 const panelWidth=Math.min(maxPanel,Math.max(minPanel,manualWidth??auto));
 const surfaceMaxWidth=Math.max(1,Math.min(panelWidth-chrome,maxFrameHeight*ratio));
 return {ratio,panelWidth,surfaceMaxWidth,maxFrameHeight};
}

export function bindPreviewLayout({video,preview,surface,panel,stage,handle,onChange=()=>{}}){
 let source=null,cameraMirror=true,fileMirror=false,manualWidth=null,drag=null,moved=false,limits={width:640,height:420};
 function update(){
  const active=source==='camera'||source==='video';
  const g=previewGeometry(active?video.videoWidth:0,active?video.videoHeight:0,stage.clientWidth,stage.clientHeight,manualWidth,source,limits);
  panel.style.width=`${g.panelWidth}px`;
  surface.style.aspectRatio=String(g.ratio);
  surface.style.maxWidth=`${g.surfaceMaxWidth}px`;
  if(panel.style.left){panel.style.left=`${Math.max(0,Math.min(stage.clientWidth-panel.offsetWidth,parseFloat(panel.style.left)||0))}px`;}
  if(panel.style.top){panel.style.top=`${Math.max(0,Math.min(stage.clientHeight-panel.offsetHeight,parseFloat(panel.style.top)||0))}px`;}
  return g;
 }
 function setSource(next,camera=true,file=false){
  const changed=source!==next;source=next;cameraMirror=camera;fileMirror=file;
  preview.classList.toggle('mirror',source==='video'?fileMirror:cameraMirror);
  if(changed)update();
 }
 function state(){return {manualWidth,width:limits.width,height:limits.height};}
 function configure(next={},notify=true){limits={width:Math.max(120,Math.min(1600,Number(next.width)||640)),height:Math.max(100,Math.min(1000,Number(next.height)||420))};manualWidth=Number.isFinite(next.manualWidth)?next.manualWidth:null;update();if(notify)onChange(state());}
 function reset(){manualWidth=null;update();onChange(state());}
 for(const event of ['loadedmetadata','resize','emptied'])video.addEventListener(event,update);
 new ResizeObserver(update).observe(stage);
 handle.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.stopPropagation();drag={x:e.clientX,width:panel.getBoundingClientRect().width};moved=false;handle.setPointerCapture(e.pointerId);});
 handle.addEventListener('pointermove',e=>{if(!drag)return;const delta=e.clientX-drag.x;if(Math.abs(delta)>3)moved=true;if(moved){manualWidth=drag.width+delta;update();onChange(state());}});
 for(const name of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(name,()=>{drag=null;});
 handle.addEventListener('click',()=>{if(!moved)reset();moved=false;});
 handle.addEventListener('keydown',e=>{e.stopPropagation();if(['ArrowLeft','ArrowRight','Home'].includes(e.key)){e.preventDefault();if(e.key==='Home')reset();else{manualWidth=panel.getBoundingClientRect().width+(e.key==='ArrowRight'?24:-24);update();onChange(state());}}});
 update();return {setSource,reset,update,configure,state};
}
