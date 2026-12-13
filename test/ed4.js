const puppeteer=require('puppeteer-core');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
 const p=await b.newPage();await p.setViewport({width:1300,height:1000});
 await p.evaluateOnNewDocument(()=>{window.GSM_API='http://localhost:8765';localStorage.setItem('gsm.cfg',JSON.stringify({owner:'mumblemood',repo:'Crownfall',branch:'main',root:'packs/beispiel_pack',remember:true}));localStorage.setItem('gsm.token','x')});
 await p.goto('http://localhost:8765/app/index.html');await p.waitForFunction(()=>GSM.S.head,{timeout:30000});
 await p.evaluate(()=>{const paths=[...GSM.S.sprites.keys()].filter(x=>/figuren\/(haendlerin|herold|koenig_osric|zwerg_schmied)\.png$|items\/[^/]+\.png$/.test(x)).slice(0,8);paths.forEach(x=>GSM.S.picked.add(x));document.querySelector('#btnEdit').disabled=false});
 await p.click('#btnEdit');await p.waitForSelector('#dlgImport[open]',{timeout:30000});await sleep(1500);
 console.log(await p.evaluate(()=>GSM.imData.rows.map(r=>{const A=r.before,B=r.img;if(!A||!B)return '-';let semi=0,cols=new Set();for(let i=0;i<A.data.length;i+=4){if(A.data[i+3]>0&&A.data[i+3]<255)semi++;if(A.data[i+3])cols.add(A.data[i]<<16|A.data[i+1]<<8|A.data[i+2])}
  let diff=0,ex=[];if(A.width===B.width&&A.height===B.height){for(let i=0;i<A.data.length;i+=4){const d=A.data[i+3]!==B.data[i+3]||(A.data[i+3]&&(A.data[i]!==B.data[i]||A.data[i+1]!==B.data[i+1]||A.data[i+2]!==B.data[i+2]));if(d){diff++;if(ex.length<3)ex.push([...A.data.slice(i,i+4)].join(',')+'>'+[...B.data.slice(i,i+4)].join(','))}}}
  return r.path.split('/').pop()+' '+A.width+'x'+A.height+'>'+B.width+'x'+B.height+' semi='+semi+' cols='+cols.size+' diff='+diff+' '+ex.join(' | ')}).join('\n')));
 await b.close();
})();
