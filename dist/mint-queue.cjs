'use strict';
// Private durable queue. The browser sees only public receipt hashes, never
// an instruction to sign, player credentials or unsent transaction bytes.
const {publication,confirmedMint,issuer,tree}=require('./publication.cjs');
const {check,rpc}=require('./transfers.cjs');
const {example}=require('./mainnet-replay.cjs');
const demo=require('./walkoff-mint.json');
const key='trophy-queue-v1';
const validDigest=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
function queue(store,referee,request=rpc,delegate=issuer){
  async function add(receipt,digest,payout){
    if(!referee||receipt.scoring!==3||receipt.mode!=='sol'||!payout)return;
    const done=await store.read('trophy-'+receipt.id);
    if(done)return;
    await store.update(key,prior=>{
      const tasks=prior||{};
      if(!tasks[digest])tasks[digest]={id:receipt.id,payout};
      return tasks;
    });
  }
  async function list(){
    check(referee,'Ranked issuance offline.',503);
    const hashes=Object.keys(await store.read(key)||{}).filter(validDigest);
    const offset=Math.floor(Date.now()/60000)*16%Math.max(1,hashes.length);
    return {referee,issuer:delegate,tree,digests:hashes.slice(offset).concat(hashes.slice(0,offset)).slice(0,16)};
  }
  async function status(receipt,digest){
    if(digest===example.digest)return demo;
    const saved=await store.read('trophy-'+receipt.id);
    if(saved&&saved.digest===digest){
      const {signature,status,assetId,slot}=saved;
      return {digest,status,signature,assetId,slot};
    }
    const queued=referee&&receipt.scoring===3&&receipt.mode==='sol'&&(await store.read(key))?.[digest];
    return {digest,status:queued?'queued':'unavailable'};
  }
  async function complete(digest,signature){
    check(referee&&validDigest(digest)&&typeof signature==='string'&&
      /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature),'Invalid mint confirmation.');
    const job=(await store.read(key))?.[digest];
    check(job,'Unknown trophy request.',404);
    const receipt=await store.read('proof-'+digest);
    const record=await store.read('proof-turns-'+digest);
    check(receipt?.mode==='sol'&&receipt.scoring===3&&receipt.id===job.id&&record?.payout===job.payout,'Unconfirmed result.',409);
    const spec=await publication(digest,{receipt,...record},referee,request,delegate);
    const mint=await confirmedMint(spec,signature,request,delegate);
    const output={digest,status:'confirmed',...mint};
    await store.update('trophy-'+receipt.id,current=>{
      check(!current||(current.signature===mint.signature&&current.digest===digest),'Conflicting mint.',409);
      return {id:receipt.id,owner:spec.owner,...output};
    });
    await store.update(key,prior=>{
      if(prior)delete prior[digest];
      return prior||{};
    });
    return output;
  }
  return {list,complete,add,status};
}
module.exports={queue};
