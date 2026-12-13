const puppeteer=require('puppeteer-core');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:1300,height:1000});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');
 await (await p.$('#filePng')).uploadFile('/tmp/nb/out.jpg');await (await p.$('#fileJson')).uploadFile('/tmp/nb/man.json');await sleep(200);
 await p.click('#pkGo');await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);
 const cv=await p.$('#imCanvas');await cv.scrollIntoView();
 const at=async(x,y)=>{const bb=await cv.boundingBox();const c=await p.evaluate(()=>({...GSM.imData.cam,W:document.querySelector('#imCanvas').width}));const k=bb.width/c.W;return [bb.x+(x-c.x)*c.s*k,bb.y+(y-c.y)*c.s*k]};
 const blob=(k)=>p.evaluate(k=>{const d=GSM.imData,j=d.assign[k],b=d.blobs[j];return j<0?null:{j,f:[b.fx,b.fy,b.fw,b.fh],b:[b.x,b.y,b.w,b.h],img:d.rows[k].img&&d.rows[k].img.width+'x'+d.rows[k].img.height}},k);
 const drag=async(x0,y0,x1,y1)=>{const a=await at(x0,y0),c=await at(x1,y1);await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(...c,{steps:6});await p.mouse.up();await sleep(1500)};
 const sel=async(k)=>{const B=await blob(k);await p.mouse.click(...await at(B.f[0]+B.f[2]/2,B.f[1]+B.f[3]/2));await sleep(300);return B};
 let B=await sel(2);console.log('A start',JSON.stringify(B));
 // A: enlarge right edge into neighbor
 await drag(B.f[0]+B.f[2],B.f[1]+B.f[3]/2,B.f[0]+B.f[2]+60,B.f[1]+B.f[3]/2);console.log('A wide',JSON.stringify(await blob(2)));
 console.log('btns visible',await p.evaluate(()=>!document.querySelector('#imFrameBtns').hidden));
 await p.click('#imFitBtn');await sleep(2500);console.log('A fit',JSON.stringify(await blob(2)));
 // B: cut figure
 B=await blob(2);await drag(B.f[0]+B.f[2],B.f[1]+B.f[3],B.f[0]+B.f[2]-50,B.f[1]+B.f[3]-80);console.log('B cut',JSON.stringify(await blob(2)));
 await p.click('#imFitBtn');await sleep(2500);console.log('B fit',JSON.stringify(await blob(2)));
 // C: move frame half onto neighbour then fit
 B=await blob(2);await drag(B.f[0]+B.f[2]/2,B.f[1]+B.f[3]/2,B.f[0]+B.f[2]/2+70,B.f[1]+B.f[3]/2);console.log('C moved',JSON.stringify(await blob(2)));
 await p.click('#imFitBtn');await sleep(2500);console.log('C fit',JSON.stringify(await blob(2)));
 // D: auto frame fit for several
 for(const k of [0,5,11]){await sel(k);await p.click('#imFitBtn');await sleep(2000);console.log('D',k,JSON.stringify(await blob(k)));}
 await p.screenshot({path:'/tmp/fit1.png'});
 // zoom buttons + pinch simulation
 await p.click('#imZoomIn');await sleep(200);console.log('zoom',await p.$eval('#imZoomTxt',e=>e.textContent));
 await p.evaluate(()=>{const cv=document.querySelector('#imCanvas'),r=cv.getBoundingClientRect();const ev=(t,id,x,y)=>cv.dispatchEvent(new PointerEvent(t,{pointerId:id,pointerType:'touch',clientX:r.left+x,clientY:r.top+y,bubbles:true,cancelable:true}));
  ev('pointerdown',11,300,300);ev('pointerdown',12,400,300);for(let i=1;i<=5;i++){ev('pointermove',11,300-i*20,300);ev('pointermove',12,400+i*20,300);}ev('pointerup',11,200,300);ev('pointerup',12,500,300);});
 await sleep(300);console.log('pinch',await p.$eval('#imZoomTxt',e=>e.textContent));
 await p.screenshot({path:'/tmp/fit2.png'});
 await p.click('#imFull');await sleep(600);console.log('full',await p.evaluate(()=>[document.querySelector('#imStage').classList.contains('full'),document.querySelector('#imCanvas').width,document.querySelector('#imCanvas').height]));
 await p.screenshot({path:'/tmp/fit3.png'});
 await p.click('#imFull');await sleep(600);console.log('unfull',await p.evaluate(()=>[document.querySelector('#imStage').classList.contains('full'),document.querySelector('#imCanvas').width]));
 console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
