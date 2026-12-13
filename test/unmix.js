const puppeteer=require('puppeteer-core'),fs=require('fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:1300,height:1000});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');
 await (await p.$('#filePng')).uploadFile('/tmp/nb/out.jpg');await (await p.$('#fileJson')).uploadFile('/tmp/nb/man.json');await sleep(200);
 await p.click('#pkGo');await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);
 const dump=async(tag)=>{const r=await p.evaluate(async()=>{const out=[];for(const r of GSM.imData.rows){if(r.img)out.push(btoa(String.fromCharCode(...new Uint8Array(await (await PNG.encode(r.img)).arrayBuffer?.() ?? await PNG.encode(r.img)))));}return out});r.forEach((x,i)=>fs.writeFileSync(`/tmp/um/${tag}_${i}.png`,Buffer.from(x,'base64')));};
 fs.mkdirSync('/tmp/um',{recursive:true});
 console.log('txt',await p.$eval('#imUnmixTxt',e=>e.textContent));
 await dump('on35');
 await p.click('#imUnmix');await sleep(1500);await dump('off');
 await p.click('#imUnmix');await p.$eval('#imUnmixVal',e=>{e.value='15';e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))});await sleep(1500);await dump('on15');
 await p.screenshot({path:'/tmp/um/dlg.png'});
 console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
