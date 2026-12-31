'use strict';
const {get,put,BlobPreconditionFailedError}=require('@vercel/blob');
const {handler,tag,check}=require('../showdown.cjs');
const {BOOK}=require('../crown.cjs');
const {configuration,results}=require('../results.cjs');
const prefix=process.env.VERCEL_ENV==='production'?'pvp/v2/':'pvp/preview-v2/';
const filename=key=>prefix+key+'.json';
async function load(key){
  const result=await get(filename(key),{access:'private',useCache:false});
  if(!result)return {};
  return {data:await new Response(result.stream).json(),etag:result.blob.etag};
}
const write=(key,data,etag)=>put(filename(key),JSON.stringify(data),{
  access:'private',contentType:'application/json',addRandomSuffix:false,...(key===BOOK||/^(proof|trophy)-/.test(key)?{}:{ttlDays:3}),
  ...(etag?{allowOverwrite:true,ifMatch:etag}:{allowOverwrite:false})
});
const production=process.env.VERCEL_ENV==='production';
const store={
  create:write,
  async read(key){return (await load(key)).data},
  async update(key,fn){
    for(let attempt=0;attempt<5;attempt++){
      const {data,etag}=await load(key);
      // Polls should not contend with shots or payments just to update the clock.
      const snapshot=v=>JSON.stringify(v&&key===BOOK?{...v,at:0}:v);
      const before=snapshot(data),updated=await fn(data);
      if(snapshot(updated)===before)return updated;
      try{await write(key,updated,etag);return updated}
      catch(e){
        if(!(e instanceof BlobPreconditionFailedError)&&!(!etag&&/already exists/i.test(e.message)))throw e;
      }
    }
    check(false,'Someone else just finished. Retry.',409);
  }
};
let config;
try{config=configuration()}catch{console.error('Trophy configuration invalid. Minting disabled.')}
const proofs=results(store,config);
const run=handler(store,undefined,Date.now,production?process.env.PVP_REFEREE_KEY:undefined,production?process.env.PVP_HOUSE_ADDRESS:undefined,production?process.env.PVP_ESCROW_PROGRAM:undefined);
module.exports=async function pvp(req,res){
  res.setHeader('Cache-Control','private, no-store');
  try{
    if(req.method==='GET'){
      if(req.query?.publisher==='1'&&production&&config?.referee){
        const status=await require('../trophy-delegate.cjs').publicStatus(store,config.referee);
        return res.status(200).json(status);
      }
      if(['proof','metadata','card','replay','turns','ranked','trophy','mintQueue'].some(k=>Object.hasOwn(req.query||{},k)))return await proofs.serve(req.query,res);
      check(process.env.CRON_SECRET&&req.headers.authorization==='Bearer '+process.env.CRON_SECRET,'Private route.',401);
      const hill=await run({action:'tick'},'cron');
      try{await proofs.settle()}catch{console.warn('Trophy processing deferred')}
      if(production&&config?.referee&&process.env.TROPHY_WRAP_KEY){
        try{
          const report=await require('../trophy-delegate.cjs').cron({store,referee:config.referee});
          console.info('Hosted trophy check',JSON.stringify(report));
        }catch{console.error('Hosted trophy check deferred')}
      }
      console.info('Match settlements checked',hill.enabled?'Mainnet':'entries closed');
      return res.status(200).json({ok:true});
    }
    check(req.method==='POST','Use POST.',405);
    check(req.headers['content-type']?.startsWith('application/json'),'Expected JSON.');
    check(!req.headers.origin||new URL(req.headers.origin).host===req.headers.host,'Wrong origin.',403);
    const token=req.headers['x-player'];
    check(typeof token==='string'&&/^[a-f0-9]{64}$/.test(token),'Open a new session.');
    const body=req.body;
    check(body&&typeof body==='object'&&JSON.stringify(body).length<=3500,'Invalid request.');
    check(body.action!=='tick','Private route.',403);
    const id=tag(token);
    if(body.action==='trophy')return res.status(200).json(await proofs.claim(body,id,Date.now()));
    if(body.action==='trophyStatus')return res.status(200).json(await proofs.refresh(body.digest));
    res.status(200).json(await proofs.present(await run(body,id)));
  }catch(e){
    if(!e.status)console.error('PvP request failed',e.name,e.code||'');
    res.status(e.status||503).json({error:e.status?e.message:'Server busy. Please retry.'});
  }
};
