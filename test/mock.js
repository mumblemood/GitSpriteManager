// Nachgebaute GitHub-API auf Basis von git-Plumbing, für Tests.
const http=require('http'),fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
const GIT=process.argv[2], APP=process.argv[3], PORT=+process.argv[4]||8765;
const git=(args,input)=>execFileSync('git',['--git-dir',GIT,...args],{input,maxBuffer:1<<28});
const gs=(a,i)=>git(a,i).toString().trim();
const send=(res,code,body,type='application/json')=>{res.writeHead(code,{'Content-Type':type,'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'x-ratelimit-remaining','x-ratelimit-remaining':'4999'});res.end(typeof body==='string'||Buffer.isBuffer(body)?body:JSON.stringify(body));};
const log=[];
http.createServer(async(req,res)=>{
 if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,PATCH'});return res.end();}
 const u=new URL(req.url,'http://x');
 if(u.pathname.startsWith('/app/')){const f=path.join(APP,u.pathname.slice(5));try{return send(res,200,fs.readFileSync(f),f.endsWith('.js')?'text/javascript':'text/html');}catch{return send(res,404,'nf','text/plain')}}
 if(u.pathname==='/_log')return send(res,200,log);
 let body='';for await(const c of req)body+=c;const B=body?JSON.parse(body):null;
 log.push(req.method+' '+u.pathname);
 const raw=(req.headers.accept||'').includes('raw');
 if(u.pathname==='/user')return send(res,200,{login:'tester'});
 if(/^\/repos\/[^/]+\/[^/]+$/.test(u.pathname))return send(res,200,{default_branch:'main'});
 const m=u.pathname.match(/^\/repos\/[^/]+\/[^/]+\/(.*)$/);if(!m)return send(res,404,{message:'Not Found'});
 const p=m[1];
 try{
  let x;
  if(req.method==='GET'&&(x=p.match(/^git\/ref\/heads\/(.+)$/))){try{return send(res,200,{object:{sha:gs(['rev-parse','--verify','refs/heads/'+decodeURIComponent(x[1])])}})}catch{return send(res,404,{message:'Not Found'})}}
  if(req.method==='GET'&&(x=p.match(/^git\/commits\/(\w+)$/)))return send(res,200,{sha:x[1],tree:{sha:gs(['rev-parse',x[1]+'^{tree}'])}});
  if(req.method==='GET'&&(x=p.match(/^git\/trees\/(\w+)$/))){
   const tree=gs(['ls-tree','-r',x[1]]).split('\n').map(l=>{const[a,pp]=l.split('\t');const[mode,type,sha]=a.split(' ');return{path:pp,mode,type,sha}});
   return send(res,200,{sha:x[1],tree,truncated:false});}
  if(req.method==='GET'&&(x=p.match(/^git\/blobs\/(\w+)$/)))return send(res,200,git(['cat-file','blob',x[1]]),'application/octet-stream');
  if(req.method==='GET'&&(x=p.match(/^contents\/(.+)$/))){try{return send(res,200,git(['cat-file','blob',u.searchParams.get('ref')+':'+decodeURIComponent(x[1])]),'application/octet-stream')}catch{return send(res,404,{message:'Not Found'})}}
  if(req.method==='POST'&&p==='git/blobs')return send(res,201,{sha:gs(['hash-object','-w','--stdin'],Buffer.from(B.content,'base64'))});
  if(req.method==='POST'&&p==='git/trees'){
   const idx='/tmp/mockidx'+Date.now();const env={...process.env,GIT_INDEX_FILE:idx};
   const g2=(a,i)=>execFileSync('git',['--git-dir',GIT,...a],{input:i,env}).toString().trim();
   g2(['read-tree',B.base_tree]);
   for(const e of B.tree){const sha=e.sha||g2(['hash-object','-w','--stdin'],Buffer.from(e.content));g2(['update-index','--add','--cacheinfo',e.mode+','+sha+','+e.path]);}
   const t=g2(['write-tree']);fs.unlinkSync(idx);return send(res,201,{sha:t});}
  if(req.method==='POST'&&p==='git/commits')return send(res,201,{sha:gs(['-c','user.name=t','-c','user.email=t@t','commit-tree',B.tree,...B.parents.flatMap(q=>['-p',q]),'-m',B.message])});
  if(req.method==='POST'&&p==='git/refs'){git(['update-ref',B.ref,B.sha]);return send(res,201,{ref:B.ref,object:{sha:B.sha}});}
  if(req.method==='PATCH'&&(x=p.match(/^git\/refs\/heads\/(.+)$/))){const r='refs/heads/'+decodeURIComponent(x[1]);const old=gs(['rev-parse',r]);try{git(['merge-base','--is-ancestor',old,B.sha])}catch{return send(res,422,{message:'Update is not a fast forward'})}git(['update-ref',r,B.sha]);return send(res,200,{object:{sha:B.sha}});}
  return send(res,404,{message:'Not Found '+p});
 }catch(e){return send(res,500,{message:String(e.message).slice(0,300)})}
}).listen(PORT,()=>console.log('mock on',PORT));
