const puppeteer=require('puppeteer-core'),fs=require('fs'),{execFileSync}=require('child_process');
require('/home/claude/gsm/png.js');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const GIT='/tmp/mock.git';const gs=a=>execFileSync('git',['--git-dir',GIT,...a]).toString().trim();
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:1300,height:1000});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');
 await (await p.$('#filePng')).uploadFile('/tmp/mk/gem.jpg');await (await p.$('#fileJson')).uploadFile('/tmp/mk/man.json');await sleep(200);
 let t=Date.now();await p.click('#pkGo');await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);console.log('ms',Date.now()-t);
 console.log(await p.$eval('#imInfo',e=>e.innerText),await p.$eval('#imMode',e=>e.value));
 console.log('rowsizes',await p.evaluate(()=>GSM.imData.rows.map(r=>r.path.split('/').pop()+' '+(r.img?r.img.width+'x'+r.img.height:'-')).join(' | ')));console.log(await p.$$eval('#imList .it .t',es=>es.map(e=>e.innerText.replace(/\s+/g,' ').slice(0,140))));
 await p.screenshot({path:'/tmp/shot_free1.png',fullPage:false});
 await p.$eval('#dlgImport .rev',e=>e.scrollTop=400);await sleep(200);await p.screenshot({path:'/tmp/shot_free2.png'});
 // Neu zuordnen: Sprite 0 auf Figur 2 setzen -> Sprite 1 verliert Figur 2
 await p.select('#imList select[data-k="0"]','2');await sleep(1500);
 console.log('after reassign',await p.evaluate(()=>GSM.imData.assign.join(',')));
 await p.select('#imList select[data-k="0"]','0');await sleep(800);await p.select('#imList select[data-k="2"]','2');await sleep(1500);
 console.log('restored',await p.evaluate(()=>GSM.imData.assign.join(',')));
 await p.click('#imGo');await sleep(800);console.log('pending',await p.$eval('#pendCount',e=>e.textContent));
 await p.click('#btnChanges');await p.waitForSelector('#dlgCommit[open]');await sleep(500);const before=gs(['rev-parse','main']);await p.click('#cmGo');await sleep(5000);
 console.log(await p.$eval('#status',e=>e.textContent));console.log(gs(['diff','--stat',before,'main']));
 const im=await PNG.decode(execFileSync('git',['--git-dir',GIT,'cat-file','blob','main:packs/beispiel_pack/figuren/echse_krieger.png']));console.log('echse_krieger',im.width,im.height);
 fs.writeFileSync('/tmp/mk/committed_echse.png',execFileSync('git',['--git-dir',GIT,'cat-file','blob','main:packs/beispiel_pack/figuren/echse_krieger.png']));
 console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
