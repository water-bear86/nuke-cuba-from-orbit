'use strict';
const {get,put,BlobPreconditionFailedError}=require('@vercel/blob');
const {handler,tag,check}=require('../showdown.cjs');
const filename=key=>'pvp/v1/'+key+'.json';
async function load(key){
  const result=await get(filename(key),{access:'private',useCache:false});
  if(!result)return {};
  return {data:await new Response(result.stream).json(),etag:result.blob.etag};
}
const write=(key,data,etag)=>put(filename(key),JSON.stringify(data),{
  access:'private',contentType:'application/json',addRandomSuffix:false,ttlDays:3,
  ...(etag?{allowOverwrite:true,ifMatch:etag}:{allowOverwrite:false})
});
const run=handler({
  create:write,
  async read(key){return (await load(key)).data},
  async update(key,fn){
    for(let attempt=0;attempt<5;attempt++){
      const {data,etag}=await load(key);
      const before=JSON.stringify(data),updated=await fn(data);
      if(JSON.stringify(updated)===before)return updated;
      try{await write(key,updated,etag);return updated}
      catch(e){
        if(!(e instanceof BlobPreconditionFailedError)&&!(!etag&&/already exists/i.test(e.message)))throw e;
      }
    }
    check(false,'Someone else just finished. Retry.',409);
  }
});
module.exports=async function pvp(req,res){
  res.setHeader('Cache-Control','private, no-store');
  try{
    check(req.method==='POST','Use POST.',405);
    check(req.headers['content-type']?.startsWith('application/json'),'Expected JSON.');
    check(!req.headers.origin||new URL(req.headers.origin).host===req.headers.host,'Wrong origin.',403);
    const token=req.headers['x-player'];
    check(typeof token==='string'&&/^[a-f0-9]{64}$/.test(token),'Open a new session.');
    const body=req.body;
    check(body&&typeof body==='object'&&JSON.stringify(body).length<=3500,'Invalid request.');
    res.status(200).json(await run(body,tag(token)));
  }catch(e){
    if(!e.status)console.error('PvP request failed',e.name,e.code||'');
    res.status(e.status||503).json({error:e.status?e.message:'Server busy. Please retry.'});
  }
};
