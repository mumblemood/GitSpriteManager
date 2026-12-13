const puppeteer=require('puppeteer-core');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const vw=+(process.argv[2]||1300),vh=+(process.argv[3]||1000);
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:vw,height:vh,hasTouch:vw<800});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');
 await (await p.$('#filePng')).uploadFile('/tmp/nb/out.jpg');await (await p.$('#fileJson')).uploadFile('/tmp/nb/man.json');await sleep(200);
 await p.click('#pkGo');await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);
 const cv=await p.$('#imCanvas');await cv.scrollIntoView();
 const at=async(x,y)=>{const bb=await cv.boundingBox();const c=await p.evaluate(()=>({...GSM.imData.cam,W:document.querySelector('#imCanvas').width}));const k=bb.width/c.W;return [bb.x+(x-c.x)*c.s*k,bb.y+(y-c.y)*c.s*k]};
 const blob=(k)=>p.evaluate(k=>{const d=GSM.imData,j=d.assign[k],b=d.blobs[j];return {f:[b.fx,b.fy,b.fw,b.fh],b:[b.x,b.y,b.w,b.h],n:b.n,img:d.rows[k].img&&d.rows[k].img.width+'x'+d.rows[k].img.height}},k);
 // geisterkapitaen (k=0) has sword detached?
 for (const k of [0,2]) {
  let B=await blob(k);await p.mouse.click(...await at(B.f[0]+B.f[2]/2,B.f[1]+B.f[3]/2));await sleep(300);
  await p.click('#imFitBtn');await sleep(2000);
  console.log(k,'fit',JSON.stringify(await blob(k)),'panel',await p.evaluate(()=>!document.querySelector('#imFitPanel').hidden));
  for (const [id,v] of [['fpParts','0'],['fpParts','100'],['fpTol','10'],['fpTol','90'],['fpPad','0'],['fpPad','100']]) {
   await p.$eval('#'+id,(e,v)=>{e.value=v;e.dispatchEvent(new Event('input'))},v);await sleep(1800);
   console.log(' ',id,v,JSON.stringify(await blob(k)),await p.$eval('#'+id+'Txt',e=>e.textContent));
  }
  for (const id of ['fpParts','fpTol']) {await p.$eval('#'+id,e=>{e.value='50';e.dispatchEvent(new Event('input'))});await sleep(1500);}
  await p.$eval('#fpPad',e=>{e.value='15';e.dispatchEvent(new Event('input'))});await sleep(1800);
 }
 await (await p.$('#imStage')).screenshot({path:`/tmp/fp_${vw}.png`});
 console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
