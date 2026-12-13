const puppeteer=require('puppeteer-core');const fs=require('fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const tag=process.argv[2]||'a';
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:1300,height:1000});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x');localStorage.setItem('gsm.set',JSON.stringify({colors:80,cut:50}))});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 await p.click('#btnImport');await p.waitForSelector('#dlgPick[open]');
 await (await p.$('#filePng')).uploadFile('/tmp/nb/out.jpg');await (await p.$('#fileJson')).uploadFile('/tmp/nb/man.json');await sleep(200);
 await p.click('#pkGo');await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);
 console.log('G',await p.evaluate(()=>JSON.stringify(GSM.G||null)), await p.$$eval('#imGlobal .srow',es=>es.map(e=>e.dataset.id+':'+(e.classList.contains('grey')?'g':'X')+':'+e.querySelector('input').value).join(' ')));
 const setG=async(id,v)=>{await p.$eval(`#imGlobal .srow[data-id=${id}] input`,(e,v)=>{e.value=v;e.dispatchEvent(new Event('input'))},v);await sleep(3000)};
 const stat=()=>p.evaluate(()=>GSM.imData.rows.map(r=>{const im=r.img;if(!im)return null;let mag=0,n=0,dk=0;const s=new Set();for(let i=0;i<im.data.length;i+=4)if(im.data[i+3]){n++;s.add(im.data[i]<<16|im.data[i+1]<<8|im.data[i+2]);const[R,G,B]=[im.data[i],im.data[i+1],im.data[i+2]];if(R>120&&B>120&&G<90&&R-G>70&&B-G>70)mag++;}return mag+'/'+n+'/'+s.size}).join(' '));
 for(const v of (process.argv[3]||'50,20,0').split(',')){await setG('cut',v);console.log('cut',v,await p.$eval('#imGlobal .srow[data-id=cut] .sval',e=>e.textContent),await stat());
  const png=await p.evaluate(()=>{const rows=GSM.imData.rows.filter(r=>r.img);const W=rows.reduce((s,r)=>s+r.img.width+4,0),H=Math.max(...rows.map(r=>r.img.height));const c=document.createElement('canvas');c.width=W*4;c.height=H*4;const x=c.getContext('2d');x.fillStyle='#3a3a4a';x.fillRect(0,0,c.width,c.height);x.imageSmoothingEnabled=false;let ox=0;for(const r of rows){const t=document.createElement('canvas');t.width=r.img.width;t.height=r.img.height;t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.img.data),r.img.width,r.img.height),0,0);x.drawImage(t,ox*4,0,r.img.width*4,r.img.height*4);ox+=r.img.width+4}return c.toDataURL()});
  fs.writeFileSync(`/tmp/cut_${tag}_${v}.png`,Buffer.from(png.split(',')[1],'base64'));}
 console.log('errors',errs);await b.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
