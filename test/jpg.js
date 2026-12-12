// Import eines JPG-Sheets (weißer und schwarzer Hintergrund, 2x hochskaliert)
const puppeteer=require('puppeteer-core'),fs=require('fs'),{execFileSync}=require('child_process');
require('/home/claude/gsm/png.js');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const ed='/tmp/gsmedit';
 execFileSync('python3',['-c',`
from PIL import Image
im=Image.open('${ed}/sheet.png').convert('RGBA')
for name,bg,sc in [('w',(255,255,255),1),('k',(0,0,0),2)]:
  b=Image.new('RGB',im.size,bg);b.paste(im,(0,0),im);b=b.resize((im.width*sc,im.height*sc),Image.NEAREST);b.save('${ed}/sheet_'+name+'.jpg',quality=85)
`]);
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:1400,height:900});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 for(const n of ['w','k']){
  await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');
  await (await p.$('#filePng')).uploadFile(ed+'/sheet_'+n+'.jpg');await (await p.$('#fileJson')).uploadFile(ed+'/sheet.json');await sleep(200);await p.click('#pkGo');
  await p.waitForSelector('#dlgImport[open]',{timeout:15000});await sleep(1000);
  console.log(n,await p.$eval('#imInfo',e=>e.textContent),await p.$eval('#imClean',e=>e.checked));
  console.log(await p.$$eval('#imList .it .t',es=>es.map(e=>e.textContent.replace(/\s+/g,' ').trim())));
  console.log(await p.evaluate(()=>GSM.imData.rows.map(r=>{if(!r.before)return 'new';const a=r.before.data,b=r.img.data;let t=0,o=0,c=0;for(let i=0;i<a.length;i+=4){if(a[i+3]!==b[i+3]){a[i+3]?t++:o++}else if(a[i+3]&&(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2]))c++}return r.path.split('/').pop()+' lost:'+t+' extra:'+o+' color:'+c+' bg:'+GSM.imData.bg})));await p.screenshot({path:'/tmp/shot_jpg_'+n+'.png'});
  await p.click('#imCancel');await sleep(300);
 }
 console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
