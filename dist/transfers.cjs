'use strict';
// The referee co-signs results. Only the immutable match program owns the stakes.
const {createHash,createPrivateKey,createPublicKey,sign,verify}=require('node:crypto');
const {address,getProgramDerivedAddress,isAddress,isOffCurveAddress}=require('@solana/addresses');
const {AccountRole}=require('@solana/instructions');
const {compileTransaction,getTransactionEncoder,getTransactionDecoder}=require('@solana/transactions');
const {createTransactionMessage,setTransactionMessageFeePayer,setTransactionMessageLifetimeUsingBlockhash,appendTransactionMessageInstructions,getCompiledTransactionMessageDecoder}=require('@solana/transaction-messages');
const bs58=require('bs58').default;

const turns=require('./turn-proof.cjs');
const {readSplit,findRefund}=require('./split-state.cjs');
const Stakes=require('./stakes.js');
const Orbital=require('./orbital.js');
const GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const SYSTEM='11111111111111111111111111111111';
function check(ok,message,status=400){if(!ok)throw Object.assign(new Error(message),{status})}
const INVALID_WALLET='This address cannot sign as a player. Switch to a funded Mainnet wallet.';
function checkPlayerWallet(wallet,{house,referee,program,splitProgram}){
  check(wallet!==house,'This is the fee wallet. Switch to a different funded Mainnet account.');
  check(wallet!==referee,'This is the referee wallet. Switch to a different funded Mainnet account.');
  check(wallet!==program&&wallet!==splitProgram&&wallet!==SYSTEM,'This is a program address. Switch to a funded Mainnet wallet.');
  check(typeof wallet==='string'&&isAddress(wallet)&&!isOffCurveAddress(wallet),INVALID_WALLET);
}
function walletKey(wallet){
  check(typeof wallet==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet),INVALID_WALLET);
  const raw=Buffer.from(bs58.decode(wallet));
  check(raw.length===32,INVALID_WALLET);
  return createPublicKey({format:'der',type:'spki',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw])});
}
function prove(login,id,now){
  const {wallet,time,signature}=login||{};
  check(Number.isSafeInteger(time)&&Math.abs(now-time)<120000,'Please sign in again.');
  check(typeof signature==='string'&&signature.length<110,'Invalid wallet proof.');
  const msg=Buffer.from('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+id+'\n'+time);
  check(verify(null,msg,walletKey(wallet),Buffer.from(signature,'base64')),'Wallet signature failed.',403);
  return wallet;
}
async function rpc(method,params){
  const url=new URL(process.env.PVP_MAINNET_RPC||'https://api.mainnet-beta.solana.com');
  check(url.protocol==='https:','RPC must use HTTPS.',503);
  const res=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(6000)});
  const json=await res.json().catch(e=>{
    if(e?.name==='SyntaxError')return null;
    throw e;
  });
  // The finalized history legitimately returns a JSON null for a wire
  // that never landed. Transport errors and absent fields remain errors.
  if(res.ok&&method==='getTransaction'&&json?.result===null&&!json.error)return null;
  if(!res.ok||json?.result==null||json.error){
    // RPC errors can contain the wire, account addresses and program logs.
    // Retain only a fixed category, never response text or the endpoint.
    const error=json?.error;
    const rpcKind=res.status===429?'rate-limit':!res.ok?'http':
      error?.data?.err==='BlockhashNotFound'?'blockhash':
      error?.code===-32002?'preflight':error?.code===-32003?'signature':
      error?.code===-32005?'node-behind':error?'rpc':'invalid-response';
    throw Object.assign(Error('Mainnet unavailable. Try again shortly.'),{status:503,rpcKind});
  }
  return json.result;
}
const FEE_ADDRESS='7kr6QQYM4aTQNindD5XwEGYpUS3cv5UyUx22ReYen9Q';
const BUDGET='ComputeBudget111111111111111111111111111111';
const LIGHTHOUSE='L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95';
// Cap wallet-added priority fees at 0.005 SOL. The player is the sole signer
// and fee payer; the referee never signs or pays for an entry deposit.
const MAX_PRIORITY_FEE=5000000n;
const BINARY='bae9b05bf1ae5d9cf74e3cec9daa895087ad20410528f83665be2467a5c8682a';
const SPLIT_BINARY='810ef443afc9f13e2d980b60d5af28c17fa2231b7cc62d50699bc61fcefb93c5';
const LOADER='BPFLoaderUpgradeab1e11111111111111111111111';
const encode=tx=>Buffer.from(getTransactionEncoder().encode(tx)).toString('base64');
// Only coalesce simultaneous requests, never reuse an earlier balance or
// completed identity check for a new financial decision.
const pendingNetworks=new WeakMap();
function mainnet(request){
  if(!pendingNetworks.has(request)){
    const pending=Promise.resolve().then(()=>request('getGenesisHash',[]))
      .then(hash=>check(hash===GENESIS,'Mainnet identity check failed.',503))
      .finally(()=>pendingNetworks.delete(request));
    pendingNetworks.set(request,pending);
  }
  return pendingNetworks.get(request);
}
function briefly(load,ms){
  let task,until=0;
  return ()=>{
    if(!task||Date.now()>=until){
      until=Infinity;
      task=load().then(value=>{until=Date.now()+ms;return value},err=>{task=null;throw err});
    }
    return task;
  };
}
async function verifyProgram(request,program,split=false){
  await mainnet(request);
  const load=async (key,type)=>{
    const {value}=await request('getAccountInfo',[key,{commitment:'finalized',encoding:'base64'}]);
    const buf=Buffer.from(value?.data?.[0]||'','base64');
    check(value?.owner===LOADER&&value.executable===(type===2)&&buf.length>=36&&buf.readUInt32LE()===type,
      'Unknown escrow program.',503);
    return buf;
  };
  const info=await load(program,2);
  const data=await load(bs58.encode(info.subarray(4,36)),3);
  // Loader v3 reserves the entire 45-byte metadata header even after finalization.
  const end=45+(split?12648:11784);
  check(data[12]===0&&data.length>=end&&!data.subarray(end).some(Boolean)&&
    createHash('sha256').update(data.subarray(45,end)).digest('hex')===(split?SPLIT_BINARY:BINARY),
    'Escrow is upgradable or does not match the reviewed build.',503);
}
function identity({id,refundAt,stake}){
  return Buffer.from(Orbital.call('rules.identity',{id,refundAt,stake}));
}
async function derive(room){
  const seeds=[Buffer.from(room.splitProgram?'duel3':'duel'),identity(room),...room.players.map(p=>bs58.decode(p.wallet)),bs58.decode(room.referee)];
  const [key]=await getProgramDerivedAddress({programAddress:address(room.program),seeds});
  return key;
}
function compile(room,op,payer,hash,{replay=false}={}){
  const role=AccountRole,settle=op===1||op===2;
  const split=!!room.splitProgram;
  check(split?room.program===room.splitProgram&&[1,2,3,4,5].includes(op):[0,1,2,3].includes(op),'Wrong escrow version.');
  const signs=i=>split?op===4+i:op===0||op===i+1;
  const meta=(key,role)=>({address:address(key),role});
  const accounts=[meta(room.escrow,role.WRITABLE),
    ...room.players.map((p,i)=>meta(p.wallet,signs(i)?role.WRITABLE_SIGNER:role.WRITABLE)),
    meta(room.referee,settle?role.READONLY_SIGNER:role.READONLY),
    meta(FEE_ADDRESS,settle?role.WRITABLE:role.READONLY),meta(SYSTEM,role.READONLY)];
  let msg=setTransactionMessageFeePayer(address(payer),createTransactionMessage({version:'legacy'}));
  msg=setTransactionMessageLifetimeUsingBlockhash(hash,msg);
  const data=Buffer.concat([Buffer.from([op]),identity(room)]);
  const instructions=[{programAddress:address(room.program),accounts,data}];
  if(room.scoring===3&&(op===0||op===4||op===5))instructions.push(turns.memoIx(turns.fundingMemo(room)));
  if(room.scoring===3&&settle){
    const {receipt}=Orbital.call('league.summary',{room,id:'',now:0});
    const evidence=turns.evidence(room,receipt);
    check(op===receipt.winner+1,'Result differs from the signed game.',409);
    instructions.push(turns.memoIx(turns.resultMemo(evidence)));
    if(replay){
      check(!receipt.forfeit&&receipt.rounds.length<=64,'Invalid replay length.');
      instructions.push(require('./mainnet-replay.cjs').instruction(receipt.rounds));
    }
  }
  const tx=compileTransaction(appendTransactionMessageInstructions(instructions,msg));
  check(getTransactionEncoder().encode(tx).length<=1232,'Game data exceeds the transaction limit.');
  return tx;
}
function signature(expected,wire,who){
  check(typeof wire==='string'&&wire.length<=1644,'Invalid transaction.');
  let tx;
  try{tx=getTransactionDecoder().decode(Buffer.from(wire,'base64'))}catch{check(false,'Malformed transaction.')}
  check(Buffer.from(tx.messageBytes).equals(Buffer.from(expected.messageBytes)),'Wrong escrow transaction. The signed message changed. Refresh and check your wallet fee settings.',403);
  const sig=tx.signatures[who];
  check(sig&&verify(null,expected.messageBytes,walletKey(who),sig),'Wrong signer. Switch to the wallet that entered this match.',403);
  return sig;
}
// One payer owns the entire split-entry signature. Compare the resolved
// instructions, permissions and lifetime, allowing wallets to reorder keys,
// re-encode as v0 without lookup tables, refresh the blockhash, add bounded
// compute budget instructions or append read-only Lighthouse assertion guards.
// Never rewrite signed bytes.
function validateEntryMessage(expected,raw,{allowBlockhashChange=false}={}){
  const bad=(ok,reason='message')=>{
    if(!ok)throw Object.assign(new Error('Wrong escrow transaction. Recheck the stake and wallet fee settings.'),{status:403,entryReason:reason});
  };
  const decode=bytes=>getCompiledTransactionMessageDecoder().decode(bytes);
  const want=decode(expected.messageBytes),msg=decode(raw);
  bad(msg.version==='legacy'||(msg.version===0&&!(msg.addressTableLookups?.length)),'version');
  bad(allowBlockhashChange?typeof msg.lifetimeToken==='string'&&isAddress(msg.lifetimeToken):msg.lifetimeToken===want.lifetimeToken,'blockhash');
  const keys=msg.staticAccounts,base=want.staticAccounts;
  const writableCount=keys.length-msg.header.numReadonlyNonSignerAccounts;
  bad(base.length===8&&keys[0]===base[0]&&msg.header.numSignerAccounts===1&&
    msg.header.numReadonlySignerAccounts===0&&writableCount>=3&&writableCount<=keys.length&&
    new Set(keys).size===keys.length&&
    base.every((key,i)=>keys.includes(key)&&(keys.indexOf(key)<writableCount)===(i<3)),'accounts');
  const baseSet=new Set(base),extraWritable=new Set(keys.slice(0,writableCount).filter(k=>!baseSet.has(k)));
  const core=[],allowedExtras=new Set(),memWrite=new Map(),memClose=new Map();
  let price,limit,heap,loaded,guards=0;
  for(const [ixIndex,ix] of msg.instructions.entries()){
    const program=keys[ix.programAddressIndex];
    if(program===BUDGET){
      bad(!ix.accountIndices?.length,'budget');
      const data=Buffer.from(ix.data||[]);
      if(data[0]===1&&data.length===5&&heap===undefined){
        heap=data.readUInt32LE(1);bad(heap>0&&heap<=262144&&heap%1024===0,'budget');
      }else if(data[0]===2&&data.length===5&&limit===undefined){
        limit=data.readUInt32LE(1);bad(limit>0&&limit<=1400000,'budget');
      }else if(data[0]===3&&data.length===9&&price===undefined){
        price=data.readBigUInt64LE(1);
      }else if(data[0]===4&&data.length===5&&loaded===undefined){
        loaded=data.readUInt32LE(1);bad(loaded>0&&loaded<=67108864,'budget');
      }else bad(false,'budget');
      allowedExtras.add(BUDGET);
      continue;
    }
    if(program===LIGHTHOUSE){
      // Permit Lighthouse assertion guards (2..17) and paired MemoryWrite (0) /
      // MemoryClose (1) on temporary non-base memory accounts injected by wallets.
      const data=Buffer.from(ix.data||[]);
      const disc=data[0];
      bad(guards<8&&data.length>=2&&disc<=17,'lighthouse');
      guards++;
      allowedExtras.add(LIGHTHOUSE);
      let touchedMem=false;
      for(const n of ix.accountIndices||[]){
        bad(Number.isInteger(n)&&n>=0&&n<keys.length,'lighthouse');
        const key=keys[n];
        if(disc===0||disc===1){
          bad(key===keys[0]||key===SYSTEM||key===LIGHTHOUSE||!baseSet.has(key),'lighthouse');
          if(extraWritable.has(key)){
            touchedMem=true;
            (disc===0?memWrite:memClose).set(key,ixIndex);
          }
        }
        allowedExtras.add(key);
      }
      if(disc===0||disc===1)bad(touchedMem,'lighthouse');
      continue;
    }
    core.push(ix);
  }
  for(const key of extraWritable){
    bad(memWrite.has(key)&&memClose.has(key)&&memClose.get(key)>memWrite.get(key),'lighthouse');
  }
  const nonBudget=core.length+guards;
  const effectiveLimit=BigInt(limit??Math.min(1400000,200000*nonBudget));
  bad((price??0n)*effectiveLimit<=MAX_PRIORITY_FEE*1000000n,'fee');
  bad(core.length===2&&keys.every(k=>baseSet.has(k)||allowedExtras.has(k)),'core');
  for(const [i,ix] of core.entries()){
    const ref=want.instructions[i],indices=ix.accountIndices||[],accounts=ref.accountIndices||[];
    bad(keys[ix.programAddressIndex]===base[ref.programAddressIndex]&&indices.length===accounts.length&&
      indices.every((n,j)=>keys[n]===base[accounts[j]])&&Buffer.from(ix.data||[]).equals(Buffer.from(ref.data)),'core');
  }
  return {blockhash:msg.lifetimeToken};
}
function escrow(request=rpc,key,house,program,splitProgram){
  if(!key||!program||house!==FEE_ADDRESS)return null;
  const secret=createPrivateKey({key:Buffer.from(key,'base64'),type:'pkcs8',format:'der'});
  const referee=bs58.encode(createPublicKey(secret).export({type:'spki',format:'der'}).subarray(-32));
  check(secret.asymmetricKeyType==='ed25519'&&new Set([SYSTEM,house,referee,address(program)]).size===4,'Invalid referee or program.',503);
  if(splitProgram)check(new Set([SYSTEM,house,referee,program,address(splitProgram)]).size===5,'Invalid split program.',503);
  const ready=()=>verifyProgram(request,program);
  // Only the finalized, immutable program and a complete fee quote are reusable.
  // Player funds, network identity and the referee balance are checked live.
  const pinned=briefly(()=>verifyProgram(request,splitProgram,true),60000);
  const rentFloor=briefly(()=>request('getMinimumBalanceForRentExemption',[0,{commitment:'confirmed'}]),0);
  const splitReady=async()=>{
    check(splitProgram,'Split payments unavailable.',503);
    const [,balance,rent]=await Promise.all([mainnet(request),
      request('getBalance',[referee,{commitment:'confirmed'}]),rentFloor(),pinned()]);
    check(Number.isSafeInteger(rent)&&rent>0&&Number.isSafeInteger(balance?.value)&&balance.value>=rent+50000,
      'Automatic payouts need a network fee top-up. New entries paused.',503);
  };
  const lobbyReady=briefly(splitProgram?splitReady:ready,60000);
  const costs=briefly(async()=>{
    const [block,reserve]=await Promise.all([
      request('getLatestBlockhash',[{commitment:'finalized'}]),
      rentFloor()
    ]);
    check(Number.isSafeInteger(reserve)&&reserve>0&&block?.value?.blockhash,'Cannot price this entry. Try again.',503);
    // Quote the unsigned escrow messages with placeholder seats. Their keys
    // have no bearing on the fees. Nothing is signed or submitted here.
    const players=['host','guest'].map(label=>({wallet:bs58.encode(createHash('sha256').update('quote-'+label).digest())}));
    const sample={id:'0'.repeat(24),players,stake:Stakes.defaultEntry};
    await prepare(sample,Date.now());
    const quote=async op=>{
      const tx=compile(sample,op,players[0].wallet,block.value);
      const wire=Buffer.from(tx.messageBytes).toString('base64');
      const fee=(await request('getFeeForMessage',[wire,{commitment:'confirmed'}]))?.value;
      check(Number.isSafeInteger(fee)&&fee>0,'Cannot price this entry. Try again.',503);
      return fee;
    };
    if(splitProgram){
      sample.program=sample.splitProgram=splitProgram;
      sample.escrow=await derive(sample);
      return {entry:await quote(4),claim:0,reserve};
    }
    const [entry,claim]=await Promise.all([quote(0),quote(1)]);
    return {entry,claim,reserve};
  },10000);
  async function checkFunds(wallet,stake,host){
    check(typeof host==='boolean'&&Stakes.valid(stake),'Invalid entry.');
    checkPlayerWallet(wallet,{house,referee,program,splitProgram});
    await mainnet(request);
    const [account,{entry,claim,reserve}]=await Promise.all([
      request('getBalance',[wallet,{commitment:'confirmed'}]),costs()
    ]);
    return Orbital.call('rules.funds',{stake,balance:account?.value,reserve,claim,entry:splitProgram||host?entry:0});
  }
  async function latest(){
    await ready();
    return (await request('getLatestBlockhash',[{commitment:'finalized'}])).value;
  }
  const height=()=>request('getBlockHeight',[{commitment:'finalized'}]);
  async function prepare(r,now){
    if(r.splitProgram){
      check(r.splitProgram===splitProgram,'Split program unavailable.',503);
      await splitReady();
      r.entries=[null,null];
    }
    r.program=r.splitProgram||program;r.referee=referee;r.refundAt=Math.floor(now/1000)*1000+86400000;
    if(r.splitProgram)r.expires=r.refundAt-86100000;
    r.escrow=await derive(r);
  }
  async function verifyRoom(r){
    check(splitProgram&&r.splitProgram===splitProgram&&r.program===splitProgram&&r.referee===referee&&
      r.scoring===3&&r.players.length===2&&Stakes.valid(r.stake)&&r.escrow===await derive(r),'Split escrow mismatch.',409);
  }
  async function prepareEntry(r,i){
    await verifyRoom(r);
    const payer=r.players[i].wallet;
    const [,,{value:hash}]=await Promise.all([splitReady(),checkFunds(payer,r.stake,true),
      request('getLatestBlockhash',[{commitment:'confirmed'}])]);
    check(hash?.blockhash&&Number.isSafeInteger(hash.lastValidBlockHeight),'Cannot prepare entry.',503);
    const tx=compile(r,4+i,payer,hash);
    r.entryOffers??=[null,null];r.entryOffers[i]=hash;
    return {wire:encode(tx),blockhash:hash.blockhash};
  }
  async function submitEntry(r,i,body){
    await verifyRoom(r);
    const hash=r.entryOffers?.[i],who=r.players[i].wallet;
    check(hash&&hash.blockhash===body.blockhash,'Entry expired. Pay again with a fresh quote.',409);
    const wire=body.signed;
    check(typeof wire==='string'&&wire.length<=1644,'Invalid transaction.');
    let tx,entryMeta;
    try{
      const bytes=Buffer.from(wire,'base64');
      check(bytes[0]===1&&bytes.length<=1232&&bytes.toString('base64')===wire,'Invalid entry.');
      tx=getTransactionDecoder().decode(bytes);
      check(encode(tx)===wire,'Invalid entry.');
      entryMeta=validateEntryMessage(compile(r,4+i,who,hash),tx.messageBytes,{allowBlockhashChange:true});
    }catch(e){if(e.status)throw e;check(false,'Malformed payment.')}
    const sig=tx.signatures[who];
    check(sig&&verify(null,tx.messageBytes,walletKey(who),sig),'Wrong signer. Use your player wallet.',403);
    const changedBlockhash=entryMeta.blockhash!==hash.blockhash;
    const [heightNow,blockhashValid]=await Promise.all([
      request('getBlockHeight',[{commitment:'confirmed'}]),
      changedBlockhash?request('isBlockhashValid',[entryMeta.blockhash,{commitment:'confirmed'}]):null,
      checkFunds(who,r.stake,true),pinned()
    ]);
    if(changedBlockhash)check(blockhashValid?.value===true,'Entry expired. Try again.',409);
    else check(Number.isSafeInteger(heightNow)&&heightNow<=hash.lastValidBlockHeight,'Entry expired. Try again.',409);
    r.entries[i]={wire,hash,sig:bs58.encode(sig),...(changedBlockhash?{blockhash:entryMeta.blockhash}:{})};
    r.entryOffers[i]=null;
  }
  // Only stored results or a matured refund can choose this instruction.
  // Players supply neither the recipient nor a transaction for the referee.
  async function settleSplit(r,now){
    await verifyRoom(r);
    const paid=r.entries.filter(e=>e?.finalized).length;
    check(!r.paid&&!r.refunded&&!r.payout&&now>=r.refundAt-86100000&&paid>0&&
      r.entries.every(e=>!e||e.finalized),'Settlement unavailable.',409);
    const refund=paid===1||now>=r.refundAt;
    check(refund?['expired','final'].includes(r.phase):
      r.phase==='final'&&[0,1].includes(r.winner)&&r.deposit===r.entries[0]?.sig,'No verified result.',409);
    await verifyProgram(request,splitProgram,true);
    const {mask}=await readSplit(request,r);
    if(!mask){
      // Anyone can sponsor an eligible refund. A missing account by itself
      // is never evidence of either success or failure.
      const sig=refund&&await findRefund(request,r);
      check(sig,'Waiting for a finalized escrow receipt.',503);
      r.refunded=sig;
      r.expires=now+3*86400000;
      return;
    }
    const recorded=r.entries.reduce((bits,e,i)=>bits|(e?.finalized?1<<i:0),0);
    check(mask===recorded||(now>=r.refundAt&&mask===3),'Waiting for both payment records.',503);
    const op=refund?3:r.winner+1;
    const replay=await replayFor(r,op);
    const {value:hash}=await request('getLatestBlockhash',[{commitment:'confirmed'}]);
    const tx=compile(r,op,referee,hash,{replay});
    check(Object.keys(tx.signatures).length===1&&Object.hasOwn(tx.signatures,referee),'Invalid automatic payment.');
    const sig=sign(null,tx.messageBytes,secret);
    r.payout={op,hash,sig:bs58.encode(sig),wire:encode({...tx,signatures:{[referee]:sig}})};
  }
  const deposit=r=>compile(r,0,r.players[0].wallet,r.funding.hash);
  function authorize(r,i,wire){
    const tx=deposit(r),f=r.funding;
    f.sigs[i]=bs58.encode(signature(tx,wire,r.players[i].wallet));
    if(f.sigs.every(Boolean)){
      const signatures=Object.fromEntries(r.players.map((p,j)=>[p.wallet,bs58.decode(f.sigs[j])]));
      f.wire=encode({...tx,signatures});f.sig=f.sigs[0];
    }
  }
  function result({deposit,paid,refunded,payout,refundAt,phase,winner},seat,now){
    return Orbital.call('rules.settlement',{deposit,paid,refunded,payout,refundAt,phase,winner,seat,now});
  }
  async function replayFor(r,op){
    let replay=false;
    if(op!==3&&r.scoring===3&&!r.forfeit&&r.played?.length<=64){
      const {receipt}=Orbital.call('league.summary',{room:r,id:'',now:0});
      const {mainnetReplay}=require('./mainnet-replay.cjs');
      // A failed comparison is a hard stop. An unavailable read-only verifier
      // must never trap a winner's funds inside the original escrow.
      try{await mainnetReplay(receipt,turns.digest(receipt),request);replay=true}
      catch(e){if(e.status!==503&&!['TimeoutError','AbortError','TypeError','SyntaxError'].includes(e.name))throw e}
    }
    return replay;
  }
  async function offer(r,i,now){
    const op=result(r,i,now),hash=await latest();
    const replay=await replayFor(r,op);
    const tx=compile(r,op,r.players[i].wallet,hash,{replay});
    const signatures={...tx.signatures};
    if(op!==3)signatures[referee]=sign(null,tx.messageBytes,secret);
    return {op,hash,replay,wire:encode({...tx,signatures})};
  }
  function claim(r,i,now,wire){
    const op=result(r,i,now),offer=r.offers?.[i];
    check(offer&&op===offer.op,'Refresh the settlement.',409);
    const who=r.players[i].wallet;
    const tx=compile(r,op,who,offer.hash,{replay:offer.replay===true});
    const sig=signature(tx,wire,who);
    const signatures={[who]:sig};
    if(op!==3)signatures[referee]=sign(null,tx.messageBytes,secret);
    r.payout={op,hash:offer.hash,sig:bs58.encode(sig),wire:encode({...tx,signatures})};
    delete r.offers;
  }
  // Two room polls can land together. Share only outstanding work on the
  // same signed payment. Never reuse a previous poll's decision.
  const checking=new Map();
  function advance(tx,room,entrySeat){
    if(!room?.splitProgram)return advanceOnce(tx,room,entrySeat);
    const id=JSON.stringify([room.id,entrySeat,tx.sig]);
    if(!checking.has(id))checking.set(id,advanceOnce(tx,room,entrySeat).finally(()=>checking.delete(id)));
    return checking.get(id);
  }
  // Resolve both seats in one RPC, preserving the position of null results.
  // A missing row is a transport failure, not a declined payment.
  const lookups=new Map();
  function signatureStatus(sig,history){
    return new Promise((resolve,reject)=>{
      let batch=lookups.get(history);
      if(!batch||batch.length>=256){
        batch=[];
        lookups.set(history,batch);
        queueMicrotask(async()=>{
          if(lookups.get(history)===batch)lookups.delete(history);
          try{
            const {value}=await request('getSignatureStatuses',[batch.map(x=>x.sig),{searchTransactionHistory:history}]);
            check(Array.isArray(value)&&value.length===batch.length,'Missing signature status.',503);
            batch.forEach((x,i)=>x.resolve(value[i]));
          }catch(error){for(const x of batch)x.reject(error)}
        });
      }
      batch.push({sig,resolve,reject});
    });
  }
  async function advanceOnce(tx,room,entrySeat){
    let stage='network';
    try{
      await mainnet(request);
      const status=async(history=true)=>{
        stage='status';
        const value=await signatureStatus(tx.sig,history);
        check(value===null||value&&Object.hasOwn(value,'err'),'Invalid signature status.',503);
        return value;
      };
      const state=await status(!room?.splitProgram);
      if(state)return state.confirmationStatus==='finalized'?(state.err===null?'paid':'failed'):'pending';
      stage='height';
      const current=await height();
      check(Number.isSafeInteger(current)&&Number.isSafeInteger(tx.hash?.lastValidBlockHeight),'Missing block height.',503);
      if(current>tx.hash.lastValidBlockHeight){
        if(await status())return 'pending';
        if(tx.blockhash&&tx.blockhash!==tx.hash.blockhash){
          const valid=await request('isBlockhashValid',[tx.blockhash,{commitment:'finalized'}]);
          if(valid?.value!==false)return 'pending';
        }
        if(room?.splitProgram){
          // A lagging signature index must not turn a funded seat into a
          // second payment prompt. Check the finalized account and actual
          // signed transaction before forgetting an expired blockhash.
          await verifyRoom(room);
          const slot=await request('getSlot',[{commitment:'finalized'}]);
          const {mask}=await readSplit(request,room,{minContextSlot:slot});
          // A finalized one-sided pot after blockhash expiry is conclusive
          // for its empty seat. A history outage must not delay this refund.
          if(entrySeat!==undefined&&mask!==0&&!(mask&(1<<entrySeat)))return 'failed';
          stage='history';
          const receipt=await request('getTransaction',[tx.sig,{encoding:'base64',commitment:'finalized',maxSupportedTransactionVersion:0}]);
          if(receipt){
            check(receipt.transaction?.[0]===tx.wire&&receipt.meta&&Object.hasOwn(receipt.meta,'err'),'Unverified payment history.',503);
            return receipt.meta.err?'failed':'paid';
          }
          if(entrySeat!==undefined?(mask&(1<<entrySeat)):!mask){
            // A direct, verified refund can be reconciled by settleSplit
            // after the pending sponsored transaction is cleared.
            if(tx.op===3&&!mask&&await findRefund(request,room))return 'failed';
            return 'pending';
          }
        }
        return 'failed';
      }
      stage='send';
      await request('sendTransaction',[tx.wire,{encoding:'base64',preflightCommitment:'confirmed',maxRetries:3}]);
      return 'pending';
    }catch(e){
      const kind=['TimeoutError','AbortError'].includes(e?.name)?'timeout':e?.rpcKind;
      throw Object.assign(Error('Mainnet settlement deferred.'),{status:503,stage,kind});
    }
  }
  return {referee,program,house,splitProgram,splitReady,prepareEntry,submitEntry,settleSplit,ready,lobbyReady,checkFunds,latest,height,prepare,authorize,advance,offer,claim,entry:r=>encode(deposit(r))};
}
module.exports={GENESIS,FEE_ADDRESS,check,checkPlayerWallet,prove,escrow,rpc,verifyProgram,derive,encode,compile,validateEntryMessage};
