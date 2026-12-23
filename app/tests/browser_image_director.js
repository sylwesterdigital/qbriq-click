/* Browser regression with mocked HTTP and real Studio HTML/JS/CSS. Optional Playwright dev test. */
const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.join(__dirname,'..');
const orig='a'.repeat(32), sibling='b'.repeat(32), generated='c'.repeat(32);
const oldPrompt='Amber light through rain-streaked glass.';
const newPrompt='Same composition; change the light to magenta.';
const model='grok-imagine-image-2.0';
const gen=(prompt)=>({prompt,submittedPrompt:prompt,model,quality:'preview',references:[]});
const asset=(id,name,generation)=>({id,name,kind:'image',duration:0,width:832,height:468,size:50000,file:id+'.jpg',imageGeneration:generation});
let data={id:'p',name:'Image director test',revision:0,state:{prompt:'Video prompt',mode:'create',duration:8,ratio:'16:9',refs:[],song:null,offset:0,cue:0,guide:false,previous:null,music:[],shots:[{id:orig,start:0,duration:8},{id:sibling,start:0,duration:8}]},assets:[asset(orig,'Original still',gen(oldPrompt)),asset(sibling,'Other still'),...Array.from({length:30},(_,i)=>asset('ref'+i,'Source '+i))],jobs:[]};
let submitted, result, errors=[];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.QBRIQ_TEST_CHROMIUM||undefined});
 try {
  const page=await browser.newPage({viewport:{width:1400,height:900}});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.route('**/*',async route=>{
    const req=route.request(), u=new URL(req.url()), p=u.pathname;
    const json=body=>route.fulfill({json:body});
    if(p==='/')return route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(root,'static/index.html'),'utf8').replaceAll('__QBRIQ_VERSION__','0.2.63').replace('<!-- icon-sprite -->',fs.readFileSync(path.join(root,'static/icons.svg'),'utf8'))});
    if(p.startsWith('/static/')){
      const f=path.join(root,p);
      if(fs.existsSync(f))return route.fulfill({path:f});
      return route.fulfill({status:404});
    }
    if(p==='/api/me')return json({user:'local',version:'0.2.63',hasKey:true,hasXaiKey:true,hasOpenaiKey:true,used:100000,limit:10000000});
    if(p==='/api/projects')return json({items:[{id:'p',name:data.name}]});
    if(p==='/api/projects/p'&&req.method()==='PUT'){
      const v=req.postDataJSON();data.state=v.state;data.revision++;return json({revision:data.revision});
    }
    if(p==='/api/projects/p')return json(data);
    if(p.startsWith('/api/media/'))return route.fulfill({path:path.join(root,'demo/0.jpg'),contentType:'image/jpeg'});
    if(p==='/api/projects/p/jobs'&&req.method()==='POST'){
      submitted=req.postDataJSON();
      const t=submitted.clipImage, clip=data.state.shots[t.index], start=data.state.shots.slice(0,t.index).reduce((n,c)=>n+c.duration,0);
      result={id:submitted.id,kind:'storyboard',status:'completed',source:[],draft:{model,quality:submitted.quality},result:{images:[generated]},plan:[{start,duration:clip.duration,text:submitted.imagePrompt,clipImage:{index:t.index,project:data.id,clip,timeline:structuredClone(data.state.shots)}}]};
      data.assets.unshift(asset(generated,'Modified still',gen(submitted.imagePrompt)));
      data.jobs=[{id:submitted.id,kind:'storyboard',status:'completed',model,output:generated,created:Date.now()/1000,price:4,message:'Ready'}];
      return json({id:submitted.id});
    }
    if(p==='/api/projects/p/jobs')return json({items:data.jobs});
    if(p.endsWith('/storyboard')&&result)return json(result);
    return json({});
  });
  await page.goto('http://127.0.0.1:5178/');
  await page.locator('#clipImagePrompt').waitFor();
  assert.equal(await page.locator('#clipImagePrompt').inputValue(),oldPrompt);
  assert.equal(await page.locator('#clipImageModel').inputValue(),model);
  assert.equal(await page.locator('#clipImageQuality').inputValue(),'preview');
  assert.equal(await page.locator('#clipRefPicker').evaluate(e=>e.open),false);
  assert.equal(await page.locator('#clipOtherRefs button').count(),0);
  const compact=await page.evaluate(()=>{
    const area=document.querySelector('#imageDirector').getBoundingClientRect();
    const prompt=document.querySelector('#clipImagePrompt').getBoundingClientRect();
    const action=document.querySelector('#clipImageGenerate').getBoundingClientRect();
    return {prompt:prompt.top>=area.top&&prompt.bottom<=area.bottom,button:action.bottom<=area.bottom,height:area.height};
  });
  assert(compact.prompt,JSON.stringify(compact));
  assert(compact.button,JSON.stringify(compact));
  await page.locator('#clipRefPicker summary').click();
  await page.locator('#clipRefSearch').fill('Source 12');
  assert.equal(await page.locator('#clipOtherRefs button').count(),1);
  await page.locator('#clipOtherRefs button').click();
  assert.equal(await page.locator('#clipRefCount').innerText(),'2 / 5');
  await page.locator('#clipSelectedRefs button').click();
  await page.locator('#clipRefPicker summary').click();
  await page.evaluate(()=>{seek(3);splitClip();});
  assert.equal(await page.evaluate(()=>selected),1);
  assert.equal(await page.locator('#clipImagePrompt').inputValue(),oldPrompt);
  await page.locator('#clipImagePrompt').fill(newPrompt);
  await page.locator('#clipImageGenerate').click();
  await page.locator('#applyStoryboard').waitFor();
  assert.equal(submitted.clipImage.index,1);
  assert.deepEqual(submitted.imageRefs,[orig]);
  assert.equal(submitted.imagePrompt,newPrompt);
  assert.equal(await page.locator('#applyStoryboard').innerText(),'Replace selected section');
  await page.locator('#applyStoryboard').click();
  assert.deepEqual(await page.evaluate(()=>S.shots.map(({id,duration})=>[id,duration])),[[orig,3],[generated,5],[sibling,8]]);
  assert.equal(await page.locator('#clipImagePrompt').inputValue(),newPrompt);
  await page.evaluate(()=>jump(0));
  assert.equal(await page.locator('#clipImagePrompt').inputValue(),oldPrompt);
  await page.evaluate(()=>jump(1));
  assert.equal(await page.locator('#clipImagePrompt').inputValue(),newPrompt);
  await page.evaluate(()=>flush());
  await page.reload();
  await page.locator('#clipImagePrompt').waitFor();
  await page.evaluate(()=>jump(1));
  assert.equal(await page.locator('#clipImagePrompt').inputValue(),newPrompt);
  assert.deepEqual(errors,[]);
  console.log('PASS: compact director, searchable references, prompt recovery, split-only replacement and reload.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
