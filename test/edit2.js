const puppeteer=require('puppeteer-core');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const vw=+(process.argv[2]||1300),vh=+(process.argv[3]||1000);
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:vw,height:vh});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');
 await (await p.$('#filePng')).uploadFile('/tmp/nb/out.jpg');await (await p.$('#fileJson')).uploadFile('/tmp/nb/man.json');await sleep(200);
 await p.click('#pkGo');await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);
 await p.screenshot({path:`/tmp/f_${vw}_1.png`});
 if(vw<800){console.log('errors',errs);await b.close();return;}
 const cv=await p.$('#imCanvas');
 const at=async(x,y)=>{const bb=await cv.boundingBox();const {f,V,W}=await p.evaluate(()=>({f:GSM.imData.cf,V:GSM.imData.view,W:document.querySelector('#imCanvas').width}));const s=bb.width/W*f;return [bb.x+(x-V.x)*s,bb.y+(y-V.y)*s]};
 const blob=(k)=>p.evaluate(k=>{const d=GSM.imData,j=d.assign[k],b=d.blobs[j];return j<0?null:{j,fx:b.fx,fy:b.fy,fw:b.fw,fh:b.fh,x:b.x,y:b.y,w:b.w,h:b.h,img:d.rows[k].img&&d.rows[k].img.width+'x'+d.rows[k].img.height}},k);
 let b0=await blob(2);console.log('start',JSON.stringify(b0),'view',JSON.stringify(await p.evaluate(()=>GSM.imData.view)));
 // shrink frame so figure is cut, then Einpassen
 let [cx,cy]=await at(b0.fx+b0.fw/2,b0.fy+b0.fh/2);await p.mouse.click(cx,cy);await sleep(300);
 let [hx,hy]=await at(b0.fx+b0.fw,b0.fy+b0.fh);let [tx,ty]=await at(b0.fx+b0.fw-40,b0.fy+b0.fh-60);
 await p.mouse.move(hx,hy);await p.mouse.down();await p.mouse.move(tx,ty,{steps:6});await p.mouse.up();await sleep(1500);
 console.log('cut',JSON.stringify(await blob(2)));
 await p.click('#imFitBtn');await sleep(2500);console.log('fit',JSON.stringify(await blob(2)));
 // height override
 await p.$eval('#imSelH',e=>{e.value='40';e.dispatchEvent(new Event('change'))});await sleep(1500);console.log('h40',JSON.stringify(await blob(2)));
 // unassign then delete free frame
 const n0=await p.evaluate(()=>GSM.imData.blobs.length);
 await p.select('#imSelK','-1');await sleep(1200);
 await p.click('#imDelBtn');await sleep(1200);
 console.log('deleted',n0,'->',await p.evaluate(()=>GSM.imData.blobs.length),await p.evaluate(()=>GSM.imData.assign.join(',')),await p.$eval('#imMissing',e=>e.innerText));
 // fixed height for all
 await p.select('#imSize','fest');await p.$eval('#imFixH',e=>{e.value='44';e.dispatchEvent(new Event('change'))});await sleep(1500);
 console.log('fest',await p.evaluate(()=>GSM.imData.rows.map(r=>r.img?r.img.height:'-').join(',')));
 // cut slider
 const px=async()=>p.evaluate(()=>GSM.imData.blobs.reduce((s,b)=>s+b.n,0)+' out '+GSM.imData.rows.reduce((s,r)=>{if(!r.img)return s;let n=0;for(let i=3;i<r.img.data.length;i+=4)if(r.img.data[i])n++;return s+n},0));
 console.log('n50',await px());
 for(const v of ['50','10','30','70','90','100','0']){await p.$eval('#imCutVal',(e,v)=>{e.value=v;e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))},v);await sleep(3000);console.log('n'+v,await px(),await p.$eval('#imCutTxt',e=>e.textContent));}
 // scrollbar drag
 const bar=await p.$('#imBar');const bb=await bar.boundingBox();console.log('bar',JSON.stringify(bb),await p.evaluate(()=>document.querySelector('#imBar').hidden));
 await p.mouse.move(bb.x+10,bb.y+20);await p.mouse.down();await p.mouse.move(bb.x+10,bb.y+bb.height-5,{steps:5});await p.mouse.up();await sleep(300);
 console.log('scrollTop',await p.evaluate(()=>[document.querySelector('#dlgImport').scrollTop,document.querySelector('#dlgImport').scrollHeight-document.querySelector('#dlgImport').clientHeight]));
 await p.screenshot({path:`/tmp/f_${vw}_2.png`});
 await p.click('#imCancel');await sleep(300);console.log('closed',await p.evaluate(()=>!document.querySelector('#dlgImport').open));
 console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
