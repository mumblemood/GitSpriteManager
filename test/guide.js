// Export mit Zielrahmen, "KI" skaliert nicht ganzzahlig und speichert JPG, Import über Rahmen
const puppeteer=require('puppeteer-core'),fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
require('/home/claude/gsm/png.js');
const DL='/tmp/gsmdl2';fs.rmSync(DL,{recursive:true,force:true});fs.mkdirSync(DL);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:1300,height:1000});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 const cdp=await p.target().createCDPSession();await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:DL});
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 // Figuren wählen: barde, buerger, echse_kind, alte_1 (varianten), zwerg_schmied, monster_troll(frei)
 const want=['figuren/barde.png','figuren/buerger.png','figuren/echse_kind.png','figuren/varianten/alte_1.png','figuren/zwerg_schmied.png','figuren/monster_troll.png'].map(x=>'packs/beispiel_pack/'+x);
 await p.evaluate(w=>{w.forEach(x=>GSM.S.picked.add(x))},want);
 await p.evaluate(()=>document.getElementById('btnExport').disabled=false);
 await p.click('#btnExport');await p.waitForSelector('#dlgExport[open]');await sleep(1200);
 console.log('guide',await p.$eval('#exGuide',e=>e.checked),await p.$eval('#exInfo',e=>e.textContent));
 await p.screenshot({path:'/tmp/shot_g_export.png'});
 await p.click('#exGo');await sleep(2500);
 const files=fs.readdirSync(DL);const pf=files.find(f=>f.endsWith('.png')),jf=files.find(f=>f.endsWith('.json'));
 const man=JSON.parse(fs.readFileSync(path.join(DL,jf)));
 console.log(man.raster,man.sprites.map(s=>s.pfad.split('/').pop()+' '+s.rasse+'/'+s.alter+' ziel '+s.zielhoehe));
 // KI-Simulation: 3.7x, JPG
 execFileSync('python3',['-c',`
from PIL import Image
im=Image.open('${DL}/${pf}').convert('RGB');im=im.resize((int(im.width*3.7),int(im.height*3.7)),Image.NEAREST);im.save('/tmp/gsmdl2/ki.jpg',quality=82)`]);
 for(const [f,label] of [['/tmp/gsmdl2/ki.jpg','jpg'],[path.join(DL,pf),'png']]){
  await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');await (await p.$('#filePng')).uploadFile(f);await sleep(300);await p.click('#pkGo');
  await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);
  console.log(label,await p.$eval('#imMode',e=>e.value),await p.$eval('#imInfo',e=>e.innerText.replace(/\s+/g,' ')));
  console.log(await p.evaluate(()=>GSM.imData.rows.map(r=>r.path.split('/').pop()+' '+(r.img?r.img.width+'x'+r.img.height:'-')+' vorher '+(r.before?r.before.width+'x'+r.before.height:'-'))));
  await p.screenshot({path:'/tmp/shot_g_import_'+label+'.png'});
  if(label==='jpg'){ // Ergebnis-Montage
   const imgs=await p.evaluate(()=>GSM.imData.rows.map(r=>r.img?{w:r.img.width,h:r.img.height,d:Array.from(r.img.data)}:null));
   const S=4,out=PNG.blank(1000,300);let x=0;for(const im of imgs){if(!im)continue;for(let yy=0;yy<im.h*S;yy++)for(let xx=0;xx<im.w*S;xx++){const i=((yy/S|0)*im.w+(xx/S|0))*4;if(im.d[i+3]&&x+xx<1000)out.data.set(im.d.slice(i,i+4),((yy+300-im.h*S-4)*1000+x+xx)*4)}x+=im.w*S+8}
   for(let i=0;i<out.data.length;i+=4)if(!out.data[i+3])out.data.set([38,34,52,255],i);fs.writeFileSync('/tmp/mk/guide_res.png',await PNG.encode(out));
  }
  await p.click('#imCancel');await sleep(300);
 }
 console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
