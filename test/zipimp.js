const puppeteer=require('puppeteer-core'),fs=require('fs'),path=require('path');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 const zf=fs.readdirSync('/tmp/dl').find(f=>f.endsWith('.zip'));
 await (await p.$('#fileZip')).uploadFile(path.join('/tmp/dl',zf));await sleep(5000);
 console.log(await p.$eval('#status',e=>e.textContent),await p.evaluate(()=>[GSM.S.pendImg.size,[...GSM.S.pendImg.keys()]]));
 console.log('errors',errs);await b.close();
})();
