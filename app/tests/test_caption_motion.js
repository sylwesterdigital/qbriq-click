/* Evaluate real frontend caption math without network or browser dependencies. */
const fs=require('fs'),vm=require('vm'),path=require('path');
const source=fs.readFileSync(path.join(__dirname,'../static/captions.js'),'utf8');
const context={handlers:{}};
vm.createContext(context);
vm.runInContext(source,context);
const data=JSON.parse(fs.readFileSync(0,'utf8'));
const output=data.cases.map(c=>{
  const volume=context.captionVolume(data.clips,data.assets,c.frame/24);
  return {volume,frame:context.captionFrame(data.row,c.frame,c.style,volume)};
});
process.stdout.write(JSON.stringify(output));
