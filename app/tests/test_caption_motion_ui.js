/* Exercise real caption settings markup, event handlers, drag anchor and save/preview state offline. */
const fs=require('fs'),vm=require('vm'),path=require('path'),assert=require('assert/strict');
const nodes=new Map(), buttons=['none','pulse','kinetic','wild'].map(k=>({dataset:{captionMotion:k}}));
const make=(id,value='')=>{
 const n={id,value,checked:false,dataset:{},hidden:false,disabled:false,children:[],style:{setProperty(k,v){this[k]=v}},
   classList:{toggle(k,on){this[k]=!!on}},replaceChildren(...children){this.children=children;},
   append(child){this.children.push(child);},setAttribute(){},reportValidity(){return false;},querySelectorAll(){return buttons;},
   getBoundingClientRect(){return {left:10,top:20,width:200,height:300}},
   setPointerCapture(id){this.pointer=id},hasPointerCapture(id){return this.pointer===id;}};
 Object.defineProperty(n,'valueAsNumber',{get(){return n.value===''?NaN:Number(n.value)}});
 nodes.set(id,n);return n;
};
make('#captionOverlay');make('#captionToggle');
let markup='',saved=null,cancelled=0;
const c={console,Math,JSON,performance:{now:()=>1000},crypto:{getRandomValues:a=>{a[0]=42;return a;}},
 requestAnimationFrame:()=>8,cancelAnimationFrame:()=>cancelled++,cleanup:()=>{},
 S:{ratio:'9:16',shots:[],music:[{id:'song',start:0,duration:3}],storyboard:{source:[],captions:[{start:0,end:3,text:'Silver sky burns'}]}},
 A:{song:{duration:3,sound:true,peaks:[10,20,50,90]}},pos:1.25,handlers:{},$:id=>nodes.get(id),
 esc:s=>String(s),icon:()=>'',stop:()=>{},indexAt:()=>-1,file:()=>'',storyboardSourceMatches:()=>true,
 document:{createTextNode:text=>({textContent:text}),createElement:()=>({textContent:'',className:'',style:{}})},
 tell:()=>{},edit:(label,fn)=>{fn();saved=c.S.captionStyle;c.syncCaptions(true);},
 hide:()=>c.cleanup(),show:(title,html)=>{
   markup=html;
   for(const m of html.matchAll(/<input\b[^>]*\bid="([^"]+)"[^>]*>/g)){
     const n=make('#'+m[1],m[0].match(/\bvalue="([^"]*)"/)?.[1]||'');
     n.checked=/\bchecked\b/.test(m[0]);
   }
   for(const m of html.matchAll(/<select id="([^"]+)">([\s\S]*?)<\/select>/g)){
     make('#'+m[1],m[2].match(/value="([^"]+)" selected/)?.[1]||m[2].match(/value="([^"]+)"/)?.[1]||'');
   }
   for(const m of html.matchAll(/<output for="([^"]+)"/g))make('output[for="'+m[1]+'"]');
   for(const m of html.matchAll(/\bid="([^"]+)"/g))if(!nodes.has('#'+m[1]))make('#'+m[1]);
 }};
vm.createContext(c);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../static/captions.js'),'utf8'),c);
c.captionSettings();
const node=id=>nodes.get('#'+id);
assert.match(markup,/Kinetic/);assert.match(markup,/Random scale/);
assert.equal(node('ccAccent').disabled,true);
node('ccMode').value='karaoke';
node('captionStyleForm').oninput({target:{id:'ccMode'}});
assert.equal(node('ccAccent').disabled,false);
node('ccEntrance').value='pop';
node('captionStyleForm').oninput({target:{id:'ccEntrance'}});
assert.equal(node('ccEntranceMs').disabled,false);
buttons.find(b=>b.dataset.captionMotion==='wild').onclick();
assert.equal(node('ccPulse').value,85);assert.equal(node('ccRotation').value,75);
node('captionDemo').onpointerdown({button:0,pointerId:4,clientX:90,clientY:200});
assert.equal(node('ccX').value,40);assert.equal(node('ccY').value,60);
node('ccAccent').value='#00ff00';
node('captionStyleForm').oninput({target:{id:'ccAccent'}});
node('captionStyleForm').onsubmit({preventDefault(){}});
assert.equal(saved.mode,'karaoke');assert.equal(saved.entrance,'pop');
assert.equal(saved.pulse,85);assert.equal(saved.x,40);assert.equal(saved.y,60);
assert.equal(saved.accentColor,'#00ff00');assert.equal(cancelled,1);
assert.equal(node('captionOverlay').hidden,false);
assert.equal(node('captionOverlay').children.find(x=>x.className==='captionActiveWord').textContent,'sky');
assert.equal(node('captionOverlay').style['--cc-accent'],'#00ff00');
c.captionSettings();node('ccReset').onclick();
assert.equal(node('ccMode').value,'line');assert.equal(node('ccPulse').value,0);
assert.equal(node('ccY').value,94);
console.log('Caption controls, live highlighting, motion shortcuts, drag, apply and reset passed.');

node('ccMode').value='build_left';node('captionStyleForm').oninput({target:{id:'ccMode'}});
assert.equal(node('ccX').value,8);assert.equal(node('captionDemoText').classList.captionFixedLeft,true);
assert.equal(node('captionDemoText').children.map(x=>x.textContent).join(''),'Silver sky burns');
assert.equal(node('captionDemoText').children.at(-1).style.visibility,'hidden');
