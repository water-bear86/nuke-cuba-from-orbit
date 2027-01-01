'use strict';
// Called only by the authenticated production scheduler. The public trophy
// record is created by queue.complete after the finalized leaf is checked.
const {rpc,check}=require('./transfers.cjs');
const {issue}=require('./trophies.cjs');
const {example}=require('./mainnet-replay.cjs');

function journal(store){
  const key=k=>k.replace(/^trophy-/,'trophy-wire-');
  return {
    read:k=>store.read(key(k)),
    create:(k,v)=>store.create(key(k),v),
    update:(k,fn)=>store.update(key(k),fn)
  };
}
function guarded(service,request){
  return {
    async prepare(spec){
      const tx=await service.prepare(spec);
      const balance=(await request('getBalance',[service.address,{commitment:'confirmed'}])).value;
      const v=await service.simulate(tx);
      const after=v?.accounts?.[0]?.lamports;
      check(v?.err===null&&Number.isSafeInteger(balance)&&Number.isSafeInteger(after)&&
        after>=890880&&balance>after&&balance-after<=100000&&Number.isSafeInteger(v.fee)&&
        v.fee>=0&&v.fee<=10000,'Mint budget check failed.',503);
      return tx;
    },
    status:sig=>service.status(sig),
    expired:(wire,signatures)=>service.expired?.(wire,signatures)??false,
    send:tx=>service.send(tx)
  };
}

async function runHosted({store,queue,referee,service,request=rpc}){
  const counts={checked:0,confirmed:0,delayed:0,errors:0};
  let batch;
  try{
    const {digests,issuer,referee:authority,tree}=await queue.list();
    check(issuer===service.address&&authority===referee&&tree===require('./publication.cjs').tree,
      'Wrong trophy signer or tree.');
    const unique=[...new Set(digests)];
    // Rotate within the page so a stalled signature can't block later wins.
    const offset=Math.floor(Date.now()/60000)%Math.max(1,unique.length);
    batch=unique.slice(offset).concat(unique.slice(0,offset)).slice(0,2);
  }catch{counts.errors++;return counts}
  const privateStore=journal(store),issuer=guarded(service,request);
  for(const digest of batch){
    counts.checked++;
    try{
      check(typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest)&&digest!==example.digest,
        'Invalid ranked digest.');
      const [receipt,record]=await Promise.all([store.read('proof-'+digest),store.read('proof-turns-'+digest)]);
      check(referee&&service?.address&&record?.payout&&receipt?.mode==='sol'&&receipt.scoring===3,
        'Missing ranked payout.');
      const spec=await require('./publication.cjs').publication(digest,{...record,receipt},referee,request,service.address);
      check(spec.owner!==service.address&&spec.owner!==referee,'Invalid trophy owner.');
      // An interrupted acknowledgement may leave a completed public record
      // alongside its queue entry. Confirm it again without creating a mint.
      const saved=await store.read('trophy-'+spec.id);
      if(saved)check(saved.digest===digest&&saved.owner===spec.owner&&saved.status==='confirmed',
        'Conflicting trophy record.');
      const result=saved||await issue({...spec,store:privateStore,issuer});
      if(result.status==='confirmed'){
        await queue.complete(digest,result.signature);
        counts.confirmed++;
      }else if(result.status==='pending')counts.delayed++;
      else counts.errors++;
    }catch{counts.errors++}
  }
  return counts;
}
module.exports={runHosted};
