'use strict';
const blob=require('@vercel/blob');
const {setTimeout:wait}=require('node:timers/promises');
const {BOOK}=require('./crown.cjs');

function storage(production,api=blob,pause=wait){
  const prefix=production?'pvp/v2/':'pvp/preview-v2/';
  const filename=key=>prefix+key+'.json';
  const durable=key=>key===BOOK||/^(proof|trophy)-/.test(key);
  const group=key=>key===BOOK?'board':key.split('-')[0];
  const snapshot=(key,v)=>JSON.stringify(v&&key===BOOK?{...v,at:0}:v);
  const options={access:'private',useCache:false,headers:{'Accept-Encoding':'identity'}};
  async function load(key){
    // A compressed response may carry a weak ETag that cannot be used for If-Match.
    const result=await api.get(filename(key),options);
    if(!result)return {};
    const data=await new Response(result.stream).json();
    return {data,etag:result.blob.etag,exists:true};
  }
  const write=(key,data,etag)=>api.put(filename(key),JSON.stringify(data),{
    access:'private',contentType:'application/json',addRandomSuffix:false,...(durable(key)?{}:{ttlDays:3}),
    ...(etag?{allowOverwrite:true,ifMatch:etag}:{allowOverwrite:false})
  });
  function busy(key,reason){
    console.warn('PvP update deferred',group(key),reason);
    throw Object.assign(Error('Match is updating. Check the board before retrying.'),{status:409,code:'PVP_BUSY'});
  }
  // Only queue local writers after they actually collide. First attempts,
  // independent keys and read-only polls never wait on another player's RPC.
  const pending=new Map();
  async function update(key,fn){
    const started=Date.now();
    let previous,release;
    try{
      for(let attempt=0;attempt<9;attempt++){
        if(attempt){
          if(Date.now()-started>9500)break;
          if(!release){
            const ahead=pending.get(key);
            const turn=new Promise(resolve=>{release=()=>{if(pending.get(key)===turn)pending.delete(key);resolve()}});
            pending.set(key,turn);
            if(ahead)await ahead;
          }
          const jitter=Math.min(320,20*2**(attempt-1));
          await pause(Math.floor(jitter*(.5+Math.random())));
          if(Date.now()-started>10000)break;
        }
        const {data,etag,exists}=await load(key);
        const before=snapshot(key,data),updated=await fn(data);
        if(snapshot(key,updated)===before)return updated;
        if(exists&&!etag)busy(key,'missing version');
        let version=etag;
        if(exists&&(etag.startsWith('W/')||etag===previous)){
          // Metadata must identify the SAME bytes we read. Never rebase a
          // proposed update on a newer version without rerunning the transition.
          const meta=await api.head(filename(key));
          if(!meta.etag||meta.etag.startsWith('W/'))busy(key,'invalid version');
          if(meta.etag!==etag.replace(/^W\//,''))continue;
          version=meta.etag;
        }
        try{await write(key,updated,version);return updated}
        catch(e){
          if(!(e instanceof api.BlobPreconditionFailedError)&&!(!exists&&/already exists/i.test(e.message)))throw e;
          previous=etag;
        }
      }
      busy(key,'version conflict');
    }finally{release?.()}
  }
  // Pitch and swing reducers are local, deterministic on the supplied
  // snapshot and never broadcast. Neighbouring turns can therefore share
  // one versioned write. No wallet, join, settlement or unrelated storage
  // request waits behind this queue. Each caller gets its own transition.
  let turns=[],writing=false;
  async function flushTurns(){
    if(writing)return;
    writing=true;
    try{
      while(turns.length){
        const batch=turns.splice(0,32);
        let outcomes;
        try{
          await update(BOOK,async current=>{
            // A conflicting writer invalidates every provisional result.
            outcomes=[];
            for(const item of batch){
              try{
                current=await item.apply(current);
                outcomes.push({value:current});
              }catch(error){outcomes.push({error})}
            }
            return current;
          });
          batch.forEach((item,i)=>{
            const result=outcomes[i];
            if('error' in result)item.reject(result.error);
            else item.resolve(result.value);
          });
        }catch(error){for(const item of batch)item.reject(error)}
      }
    }finally{writing=false}
  }
  function play(apply){
    return new Promise((resolve,reject)=>{
      turns.push({apply,resolve,reject});
      if(!writing&&turns.length===1)setTimeout(flushTurns,4);
    });
  }
  return {create:(key,data)=>write(key,data),async read(key){return (await load(key)).data},update,play};
}
module.exports={storage};
