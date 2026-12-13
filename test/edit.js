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
 await p.screenshot({path:'/tmp/ed1.png'});
 const cv=await p.$('#imCanvas');
 const geo=async()=>{const bb=await cv.boundingBox();const f=await p.evaluate(()=>GSM.imData.cf);const W=await p.evaluate(()=>document.querySelector('#imCanvas').width);return {bb,s:bb.width/W*f}};
 const at=async(x,y)=>{const {bb,s}=await geo();return [bb.x+x*s,bb.y+y*s]};
 const blob=(k)=>p.evaluate(k=>{const d=GSM.imData,j=d.assign[k],b=d.blobs[j];return j<0?null:{j,fx:b.fx,fy:b.fy,fw:b.fw,fh:b.fh,x:b.x,y:b.y,w:b.w,h:b.h,img:d.rows[k].img&&d.rows[k].img.width+'x'+d.rows[k].img.height}},k);
 let b0=await blob(2);console.log('haendlerin',JSON.stringify(b0));
 await cv.scrollIntoView();
 // select by clicking center
 let [cx,cy]=await at(b0.fx+b0.fw/2,b0.fy+b0.fh/2);await p.mouse.click(cx,cy);await sleep(300);
 console.log('sel',await p.evaluate(()=>GSM.imData.sel),await p.$eval('#imSel',e=>e.innerText.slice(0,60)));
 // drag south-east handle up-left by 40px image to cut legs
 let [hx,hy]=await at(b0.fx+b0.fw,b0.fy+b0.fh);await p.mouse.move(hx,hy);await p.mouse.down();let [tx,ty]=await at(b0.fx+b0.fw,b0.fy+b0.fh-40);await p.mouse.move(tx,ty,{steps:6});await p.mouse.up();await sleep(1500);
 console.log('after resize',JSON.stringify(await blob(2)));
 // move frame right by 10
 b0=await blob(2);[cx,cy]=await at(b0.fx+b0.fw/2,b0.fy+b0.fh/2);await p.mouse.move(cx,cy);await p.mouse.down();[tx,ty]=await at(b0.fx+b0.fw/2+10,b0.fy+b0.fh/2);await p.mouse.move(tx,ty,{steps:4});await p.mouse.up();await sleep(1500);
 console.log('after move',JSON.stringify(await blob(2)));
 // unassign via select, then chip + click
 await p.select('#imSelK','-1');await sleep(1500);
 console.log('missing',await p.$eval('#imMissing',e=>e.innerText));
 await p.click('#imMissing .chip');await sleep(300);
 b0=await p.evaluate(()=>{const b=GSM.imData.blobs[GSM.imData.sel ?? 0];return null});
 const j=await p.evaluate(()=>GSM.imData.blobs.findIndex((b,j)=>GSM.imData.assign.indexOf(j)<0));
 const fb=await p.evaluate(j=>{const b=GSM.imData.blobs[j];return {fx:b.fx,fy:b.fy,fw:b.fw,fh:b.fh}},j);
 [cx,cy]=await at(fb.fx+fb.fw/2,fb.fy+fb.fh/2);await p.mouse.click(cx,cy);await sleep(1500);
 console.log('reassigned',JSON.stringify(await blob(2)),await p.$eval('#imMissing',e=>e.innerText));
 // new frame: unassign again and draw new rect in empty area around the figure
 await p.select('#imSelK','-1');await sleep(1200);await p.click('#imMissing .chip');await sleep(300);
 // draw from empty bg area at top-left corner (0,0)-(40,40)? use around free blob but starting outside
 [cx,cy]=await at(fb.fx-8,fb.fy-8);[tx,ty]=await at(fb.fx+fb.fw+8,fb.fy+fb.fh+8);
 await p.mouse.move(cx,cy);await p.mouse.down();await p.mouse.move(tx,ty,{steps:6});await p.mouse.up();await sleep(1500);
 console.log('new frame',JSON.stringify(await blob(2)),await p.evaluate(()=>GSM.imData.blobs.length));
 await p.screenshot({path:'/tmp/ed2.png'});
 console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
