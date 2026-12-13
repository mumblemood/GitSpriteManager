const puppeteer=require('puppeteer-core');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:1300,height:1000});const errs=[];p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 // filters
 const opts=await p.$$eval('#fGebiet option',o=>o.length);const ro=await p.$$eval('#fRolle option',o=>o.slice(0,8).map(x=>x.textContent));console.log('gebiete',opts,'rollen',ro);
 await p.select('#fRolle','f:diener');await sleep(500);console.log('diener',await p.$eval('#viewTitle',e=>e.textContent),await p.$$eval('#grid .card',c=>c.length));
 const g=await p.$$eval('#fGebiet option',o=>o.map(x=>x.value).filter(v=>v==='gruft'||v==='zwergenmine'));console.log('has',g);
 await p.select('#fGebiet','gruft');await sleep(500);console.log('diener+gruft',await p.$eval('#viewTitle',e=>e.textContent),await p.$$eval('#grid .card .nm',c=>c.map(x=>x.textContent).slice(0,8)));
 await p.select('#fRolle','');await sleep(400);console.log('gruft',await p.$$eval('#grid .card',c=>c.length));
 await p.screenshot({path:'/tmp/h_filter.png'});
 await p.select('#fGebiet','');
 // menu
 await p.click('#btnMenu');await sleep(200);await p.screenshot({path:'/tmp/h_menu.png'});console.log('menu',await p.$$eval('#menu button',b=>b.map(x=>x.textContent+(x.disabled?'(x)':''))));
 await p.click('#btnMenu');
 // edit: pick some figures
 await p.evaluate(()=>{const paths=[...GSM.S.sprites.keys()].filter(x=>/figuren\/(haendlerin|herold|koenig_osric|zwerg_schmied)\.png$|items\/[^/]+\.png$/.test(x)).slice(0,8);paths.forEach(x=>GSM.S.picked.add(x));});
 await p.evaluate(()=>document.querySelector('#btnSelNone')&&0);
 await p.evaluate(()=>{document.querySelector('#btnEdit').disabled=false});
 await p.click('#btnEdit');await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);
 console.log('edit info',await p.$eval('#imInfo',e=>e.innerText.slice(0,200)));
 console.log('changed',await p.evaluate(()=>GSM.imData.rows.map(r=>r.path.split('/').pop()+':'+(r.imgChanged?'CHANGED':'same')+':'+(r.img&&r.img.width+'x'+r.img.height)).join(' ')));
 await p.screenshot({path:'/tmp/h_edit.png'});
 // select first frame, check sticky preview & dashed
 const cv=await p.$('#imCanvas');
 const at=async(x,y)=>{const bb=await cv.boundingBox();const c=await p.evaluate(()=>({...GSM.imData.cam,W:document.querySelector('#imCanvas').width}));const k=bb.width/c.W;return [bb.x+(x-c.x)*c.s*k,bb.y+(y-c.y)*c.s*k]};
 const B=await p.evaluate(()=>{const b=GSM.imData.blobs[0];return [b.fx,b.fy,b.fw,b.fh]});
 await cv.scrollIntoView();await p.mouse.click(...await at(B[0]+B[2]/2,B[1]+B[3]/2));await sleep(500);
 await p.$eval('#fpBody .srow[data-id=outline] input',e=>{e.value='100';e.dispatchEvent(new Event('input'))});await sleep(2000);
 console.log('after outline',await p.evaluate(()=>GSM.imData.rows.map(r=>r.imgChanged?'C':'-').join('')));
 // scroll down into sliders, check preview sticks
 await p.evaluate(()=>{const d=document.querySelector('#dlgImport');const el=document.querySelector('#fpBody .sgroups');d.scrollTop+= el.getBoundingClientRect().top-200;});await sleep(300);
 console.log('prev top',await p.evaluate(()=>document.querySelector('#fpPrev').getBoundingClientRect().top),'fh',await p.evaluate(()=>getComputedStyle(document.querySelector('#dlgImport')).getPropertyValue('--fh')));
 await p.screenshot({path:'/tmp/h_sticky.png'});
 await p.click('#imGo');await sleep(500);console.log('pending',await p.evaluate(()=>GSM.S.pendImg.size));
 // backup current folder
 const client=await p.target().createCDPSession();await client.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:'/tmp/dl'}).catch(()=>client.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:'/tmp/dl'}));
 await p.click('#btnMenu');await p.click('#btnBackup');await sleep(300);await p.click('#bkGo');await sleep(6000);
 console.log('status',await p.$eval('#status',e=>e.textContent));
 console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
