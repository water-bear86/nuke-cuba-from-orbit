'use strict';
// One non-expiring, private record per settled match. The caller obtains the
// result, wallet and digest from the trusted ledger, never the request body.
const {randomUUID}=require('node:crypto');
const {isAddress}=require('@solana/addresses');
const {getTransactionDecoder}=require('@solana/transactions');
const bs58=require('bs58').default;
const retryMs=5000;
const terminal=status=>status==='confirmed'||status==='failed';
const view=({status,signature})=>({status,signature});

function check(ok,message,status=503){
  if(!ok)throw Object.assign(Error(message),{status});
}

function signed({wire,signature}){
  try{
    if(typeof wire!=='string'||wire.length>1644)return false;
    const data=Buffer.from(wire,'base64');
    if(data.length>1232||data.toString('base64')!==wire)return false;
    const tx=getTransactionDecoder().decode(data);
    const first=Object.values(tx.signatures)[0];
    return !!first&&bs58.encode(first)===signature;
  }catch{return false}
}

function validMemo(text,digest){
  return typeof text==='string'&&text.length<=400&&text.startsWith('NCFO3:result:')&&
    !/[^ -~]/.test(text)&&text.includes(digest);
}

async function issue({store,issuer,id,digest,owner,uri,name,resultMemo}){
  check(typeof id==='string'&&/^[0-9a-f]{24}$/.test(id)&&
    typeof digest==='string'&&/^[0-9a-f]{64}$/.test(digest)&&
    typeof owner==='string'&&isAddress(owner),'Invalid trophy record.',400);
  check(validMemo(resultMemo,digest),'Invalid trophy result memo.',400);
  const key='trophy-'+id;
  const bind=(value,expected)=>{
    check(value&&value.id===id&&value.digest===digest&&value.owner===owner&&
      (!expected||expected===value.signature),'Trophy record conflict.',409);
    check(typeof value.signature==='string'&&
      (terminal(value.status)||(value.status==='pending'&&signed(value))),
      'Invalid persisted trophy.');
    return value;
  };
  let saved=await store.read(key);
  if(saved==null){
    // Concurrent prepares are harmless. Only one signed transaction can ever
    // win create, and no process may send its own losing candidate.
    const tx=await issuer.prepare({owner,uri,name,digest,resultMemo});
    check(tx&&signed(tx),'Invalid signed trophy.');
    const candidate={id,digest,owner,status:'pending',signature:tx.signature,wire:tx.wire};
    try{
      await store.create(key,candidate);
      saved=candidate;
    }catch{
      // A collision or an ambiguous write must resolve to a durable record.
      saved=await store.read(key);
      check(saved!=null,'Trophy storage unavailable.');
    }
  }
  bind(saved);
  if(terminal(saved.status))return view(saved);
  const {signature,wire}=saved;
  let state;
  try{state=await issuer.status(signature)}catch{return view(saved)}
  if(terminal(state)){
    // The storage adapter may replay this callback on a version conflict.
    // Persist terminal results monotonically and discard the signed wire.
    const result=await store.update(key,current=>{
      bind(current,signature);
      if(terminal(current.status))return current;
      return {id,digest,owner,signature,status:state};
    });
    return view(bind(result,signature));
  }
  if(state==='pending'&&typeof issuer.expired==='function'&&
    await issuer.expired(wire,[...(saved.retired||[]),signature])){
    // The finalized tree and both history APIs agree that every earlier
    // signature is absent. A failed check leaves the same bytes in place.
    const fresh=await issuer.prepare({owner,uri,name,digest,resultMemo});
    check(signed(fresh)&&fresh.signature!==signature,'Invalid replacement trophy.');
    await store.update(key,current=>{
      bind(current,signature);
      check(current.status==='pending'&&current.wire===wire,'Trophy changed during renewal.');
      return {...current,wire:fresh.wire,signature:fresh.signature,
        retired:[...(current.retired||[]),signature],nextSend:0};
    });
    // Never broadcast a candidate that lost the conditional storage write.
    return issue({store,issuer,id,digest,owner,uri,name,resultMemo});
  }
  if(state!=='pending'||saved.nextSend>Date.now())return view(saved);

  // A short lease collapses simultaneous requests. If a sender disappears
  // after acquiring it, a later retry can broadcast only the same bytes.
  const sender=randomUUID(),now=Date.now();
  const claimed=await store.update(key,current=>{
    bind(current,signature);
    if(terminal(current.status)||current.nextSend>now)return current;
    check(current.wire===wire,'Trophy record conflict.',409);
    return {...current,sender,nextSend:now+retryMs};
  });
  bind(claimed,signature);
  if(claimed.status==='pending'&&claimed.sender===sender){
    try{await issuer.send({wire,signature})}catch(error){
      // Delivery is ambiguous. Only finalized status can resolve the record.
      console.warn('Trophy mint broadcast deferred',
        ['rate-limit','preflight','blockhash','http','invalid-response'].includes(error?.rpcKind)?
          error.rpcKind:'unavailable');
    }
  }
  return view(claimed);
}
module.exports={issue,validMemo};
