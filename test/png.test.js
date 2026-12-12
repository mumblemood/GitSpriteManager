const fs=require('fs'),path=require('path'),crypto=require('crypto');
require(path.join(__dirname,'..','png.js'));
const files=process.argv.slice(2);
(async()=>{
 for(const f of files){
  try{
   const img=await PNG.decode(fs.readFileSync(f));
   const h=crypto.createHash('sha256').update(img.data).digest('hex').slice(0,16);
   const re=await PNG.decode(await PNG.encode(img,{test:'ä✓'}));
   const ok=PNG.same(img,re)&&Buffer.compare(Buffer.from(img.data),Buffer.from(re.data))===0&&re.texts.test==='ä✓';
   console.log(f,img.width+'x'+img.height,h,ok?'RT-OK':'RT-FAIL');
  }catch(e){console.log(f,'ERR',e.message)}
 }
})();
