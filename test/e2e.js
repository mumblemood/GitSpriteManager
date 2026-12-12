const puppeteer=require('puppeteer-core'),fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
require('/home/claude/gsm/png.js');
const DL='/tmp/gsmdl';fs.rmSync(DL,{recursive:true,force:true});fs.mkdirSync(DL);
const GIT='/tmp/mock.git';const gs=a=>execFileSync('git',['--git-dir',GIT,...a]).toString().trim();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const shot=async(p,n)=>p.screenshot({path:'/tmp/shot_'+n+'.png'});
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:1400,height:900});
 const errs=[];p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 const cdp=await p.target().createCDPSession();await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:DL});
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');
 await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 console.log('sprites',await p.evaluate(()=>GSM.S.sprites.size),'dirs',await p.evaluate(()=>GSM.S.dirs.length));
 // Ordner items wählen
 await p.click('button[data-dir="packs/beispiel_pack/items"]');await sleep(1500);await shot(p,'1_items');
 const cards=await p.$$('.card');console.log('cards items',cards.length);
 // Beschreibung für erstes Sprite
 await cards[0].click();await sleep(500);
 await p.type('#dDesc','Testbeschreibung Eins');await p.type('#dTags','item, test');
 console.log('pending',await p.$eval('#pendCount',e=>e.textContent));
 // 3 auswählen
 for(const c of cards.slice(0,3)) await (await c.$('input')).click();
 await p.click('button[data-dir="packs/beispiel_pack/figuren"]');await sleep(1000);
 const fc=await p.$$('.card');for(const c of fc.slice(0,2)) await (await c.$('input')).click();
 console.log('sel',await p.$eval('#selInfo',e=>e.textContent));
 await p.click('#btnExport');await p.waitForSelector('#dlgExport[open]');await sleep(800);if(await p.$eval('#exGuide',e=>e.checked)){await p.click('#exGuide');await sleep(500);}
 console.log('exInfo',await p.$eval('#exInfo',e=>e.textContent));await shot(p,'2_export');
 await p.click('#exGo');await sleep(2500);
 const files=fs.readdirSync(DL);console.log('downloads',files);
 const jf=files.find(f=>f.endsWith('.json')),pf=files.find(f=>f.endsWith('.png'));
 const man=JSON.parse(fs.readFileSync(path.join(DL,jf)));
 const sheet=await PNG.decode(fs.readFileSync(path.join(DL,pf)));
 console.log('sheet',sheet.width,sheet.height,'itxt',!!sheet.texts.gitspritesheet,'desc0',man.sprites[0].beschreibung);
 // "Externe Bearbeitung": Sprite 2 (Index 1) rote Pixel, Beschreibung von Sprite 4 ändern, ohne Manifest im PNG speichern
 const s1=man.sprites[1];for(let y=0;y<4;y++)for(let x=0;x<4;x++){const i=((s1.y+y)*sheet.width+s1.x+x)*4;sheet.data.set([255,0,0,255],i)}
 man.sprites[3].beschreibung='Von extern beschrieben';
 const ed='/tmp/gsmedit';fs.rmSync(ed,{recursive:true,force:true});fs.mkdirSync(ed);
 fs.writeFileSync(ed+'/sheet.png',await PNG.encode(sheet));fs.writeFileSync(ed+'/sheet.json',JSON.stringify(man));
 // Import
 const imp=async()=>{await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');await (await p.$('#filePng')).uploadFile(ed+'/sheet.png');await sleep(200);console.log('pick',await p.$eval('#pkPngName',e=>e.textContent),await p.$eval('#pkList',e=>e.innerText.replace(/\s+/g,' ')),await p.$eval('#pkList input:checked',e=>e.value));await p.click('#pkGo');};await imp();
 await p.waitForSelector('#dlgImport[open]',{timeout:15000});await sleep(800);
 console.log('imInfo',await p.$eval('#imInfo',e=>e.textContent));
 console.log('imItems',await p.$$eval('#imList .it b',es=>es.map(e=>e.textContent)));await shot(p,'3_import');
 await p.click('#imGo');await sleep(800);
 console.log('pending',await p.$eval('#pendCount',e=>e.textContent));
 await p.click('#btnChanges');await p.waitForSelector('#dlgCommit[open]');await sleep(800);await shot(p,'4_commit');
 console.log('msg',await p.$eval('#cmMsg',e=>e.value));
 const before=gs(['rev-parse','main']);
 await p.click('#cmGo');await sleep(4000);
 console.log('status',await p.$eval('#status',e=>e.textContent));
 const after=gs(['rev-parse','main']);console.log('commit moved',before!==after,gs(['log','-1','--format=%s','main']));
 console.log(gs(['diff','--stat',before,after]));
 const img=await PNG.decode(execFileSync('git',['--git-dir',GIT,'cat-file','blob','main:'+s1.pfad]));
 console.log('red pixel ok',[...img.data.slice(0,4)].join(','));
 console.log(gs(['show','main:packs/beispiel_pack/items/'+'sprites.meta.json']));
 console.log('pending after',await p.$eval('#pendCount',e=>e.textContent));
 // Re-Import desselben Sheets -> keine Bildänderung mehr erwartet (Konflikt-Hinweis bei sha)
 await imp();await p.waitForSelector('#dlgImport[open]');await sleep(800);
 console.log('reimport',await p.$eval('#imInfo',e=>e.textContent));
 await p.click('#imCancel');
 await p.click('button[data-dir="packs/beispiel_pack/items"]');await sleep(1200);await shot(p,'5_after');
 await p.setViewport({width:400,height:800});await sleep(300);const c0=await p.$('.card');await c0.click();await sleep(400);
 console.log('mobile detail open',await p.$eval('#detail',e=>getComputedStyle(e).display));await shot(p,'6_mobile');
 await p.click('#dBack');await sleep(300);console.log('after back',await p.$eval('#detail',e=>getComputedStyle(e).display));
 console.log('errors',errs);
 await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
