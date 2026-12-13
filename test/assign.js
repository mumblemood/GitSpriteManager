const puppeteer=require('puppeteer-core'),fs=require('fs');const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{const vw=+(process.argv[2]||1300),vh=+(process.argv[3]||1000);
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:vw,height:vh});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');
 await (await p.$('#filePng')).uploadFile('/tmp/nb/out.jpg');await (await p.$('#fileJson')).uploadFile('/tmp/nb/man.json');await sleep(200);
 await p.click('#pkGo');await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);
 const cv=await p.$('#imCanvas');await cv.scrollIntoView();
 const at=async(x,y)=>{const bb=await cv.boundingBox();const c=await p.evaluate(()=>({...GSM.imData.cam,W:document.querySelector('#imCanvas').width}));const k=bb.width/c.W;return [bb.x+(x-c.x)*c.s*k,bb.y+(y-c.y)*c.s*k]};
 const B=await p.evaluate(()=>{const d=GSM.imData,b=d.blobs[d.assign[2]];return [b.fx,b.fy,b.fw,b.fh]});
 await p.mouse.click(...await at(B[0]+B[2]/2,B[1]+B[3]/2));await sleep(500);
 await p.click('#imFull');await sleep(800);await p.screenshot({path:`/tmp/as_full_${vw}.png`});
 console.log('full geom',await p.evaluate(()=>['#fpPrev','#imCanvas','#imMissing','#fpBody','.fph'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return s+':'+Math.round(r.top)+'-'+Math.round(r.bottom)+' w'+Math.round(r.width)}).join(' ')));
 // fbtns position inside canvas?
 console.log('fbtns',await p.evaluate(()=>{const r=document.querySelector('#imFrameBtns').getBoundingClientRect();return Math.round(r.top)+','+Math.round(r.left)}));
 await p.click('#imFull');await sleep(500);
 // assign to
 await p.click('#imAssignTo');await p.waitForSelector('#dlgAssign[open]');await sleep(500);
 console.log('as cards',await p.$$eval('#asGrid .card',c=>c.length),await p.$eval('#asInfo',e=>e.textContent));
 await p.type('#asSearch','zwerg_schmied');await sleep(600);console.log('search',await p.$$eval('#asGrid .card .nm',c=>c.map(x=>x.textContent)));
 await p.screenshot({path:`/tmp/as_pick_${vw}.png`});
 await p.click('#asGrid .card');await sleep(2500);
 console.log('assigned',await p.evaluate(()=>{const d=GSM.imData;const k=d.man.sprites.findIndex(s=>s.pfad.endsWith('zwerg_schmied.png'));return [k,d.assign[k],d.assign[2],d.rows[k]&&d.rows[k].img&&d.rows[k].img.width+'x'+d.rows[k].img.height,d.man.sprites.length]}));
 console.log('title',await p.$eval('#fpTitle',e=>e.textContent));
 console.log('errors',errs);await b.close();})();
