const puppeteer=require('puppeteer-core'),fs=require('fs'),{execFileSync}=require('child_process');
require('/home/claude/gsm/png.js');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const GIT='/tmp/mock.git';const gs=a=>execFileSync('git',['--git-dir',GIT,...a]).toString().trim();
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:1300,height:1000});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');
 await (await p.$('#filePng')).uploadFile('/tmp/nb/out.jpg');await (await p.$('#fileJson')).uploadFile('/tmp/nb/man.json');await sleep(200);
 let t=Date.now();await p.click('#pkGo');await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);console.log('ms',Date.now()-t);
 console.log(await p.$eval('#imInfo',e=>e.innerText),await p.$eval('#imMode',e=>e.value));
 console.log('rowsizes',await p.evaluate(()=>GSM.imData.rows.map(r=>r.path.split('/').pop()+' '+(r.img?r.img.width+'x'+r.img.height:'-')).join(' | ')));console.log(await p.$$eval('#imList .it .t',es=>es.map(e=>e.innerText.replace(/\s+/g,' ').slice(0,140))));
 await p.screenshot({path:'/tmp/shot_free1.png',fullPage:false});
 console.log('assign',await p.evaluate(()=>GSM.imData.assign.join(',')));console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
