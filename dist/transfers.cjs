'use strict';
// The referee co-signs results. Only the immutable match program owns the stakes.
const {createHash,createPrivateKey,createPublicKey,sign,verify}=require('node:crypto');
const {address,getProgramDerivedAddress,isAddress,isOffCurveAddress}=require('@solana/addresses');
const {AccountRole}=require('@solana/instructions');
const {compileTransaction,getTransactionEncoder,getTransactionDecoder}=require('@solana/transactions');
const {createTransactionMessage,setTransactionMessageFeePayer,setTransactionMessageLifetimeUsingBlockhash,appendTransactionMessageInstructions}=require('@solana/transaction-messages');
const bs58=require('bs58').default;

const turns=require('./turn-proof.cjs');
const Stakes=require('./stakes.js');
const Orbital=require('./orbital.js');
const GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const SYSTEM='11111111111111111111111111111111';
function check(ok,message,status=400){if(!ok)throw Object.assign(new Error(message),{status})}
const INVALID_WALLET='This address cannot sign as a player. Switch to a funded Mainnet wallet.';
function checkPlayerWallet(wallet,{house,referee,program}){
  check(wallet!==house,'This is the fee wallet. Switch to a different funded Mainnet account.');
  check(wallet!==referee,'This is the referee wallet. Switch to a different funded Mainnet account.');
  check(wallet!==program&&wallet!==SYSTEM,'This is a program address. Switch to a funded Mainnet wallet.');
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
  if(!res.ok||json?.result==null){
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
const BINARY='bae9b05bf1ae5d9cf74e3cec9daa895087ad20410528f83665be2467a5c8682a';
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
async function verifyProgram(request,program){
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
  const end=45+11784;
  check(data[12]===0&&data.length>=end&&!data.subarray(end).some(Boolean)&&
    createHash('sha256').update(data.subarray(45,end)).digest('hex')===BINARY,
    'Escrow is upgradable or does not match the reviewed build.',503);
}
function identity({id,refundAt,stake}){
  return Buffer.from(Orbital.call('rules.identity',{id,refundAt,stake}));
}
async function derive(room){
  const seeds=[Buffer.from('duel'),identity(room),...room.players.map(p=>bs58.decode(p.wallet)),bs58.decode(room.referee)];
  const [key]=await getProgramDerivedAddress({programAddress:address(room.program),seeds});
  return key;
}
function compile(room,op,payer,hash,{replay=false}={}){
  const role=AccountRole,settle=op===1||op===2;
  const meta=(key,role)=>({address:address(key),role});
  const accounts=[meta(room.escrow,role.WRITABLE),
    ...room.players.map((p,i)=>meta(p.wallet,op===0||op===i+1?role.WRITABLE_SIGNER:role.WRITABLE)),
    meta(room.referee,settle?role.READONLY_SIGNER:role.READONLY),
    meta(FEE_ADDRESS,settle?role.WRITABLE:role.READONLY),meta(SYSTEM,role.READONLY)];
  let msg=setTransactionMessageFeePayer(address(payer),createTransactionMessage({version:'legacy'}));
  msg=setTransactionMessageLifetimeUsingBlockhash(hash,msg);
  const data=Buffer.concat([Buffer.from([op]),identity(room)]);
  const instructions=[{programAddress:address(room.program),accounts,data}];
  if(room.scoring===3&&op===0)instructions.push(turns.memoIx(turns.fundingMemo(room)));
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
function escrow(request=rpc,key,house,program){
  if(!key||!program||house!==FEE_ADDRESS)return null;
  const secret=createPrivateKey({key:Buffer.from(key,'base64'),type:'pkcs8',format:'der'});
  const referee=bs58.encode(createPublicKey(secret).export({type:'spki',format:'der'}).subarray(-32));
  check(secret.asymmetricKeyType==='ed25519'&&new Set([SYSTEM,house,referee,address(program)]).size===4,'Invalid referee or program.',503);
  const ready=()=>verifyProgram(request,program);
  const lobbyReady=briefly(ready,60000);
  const costs=briefly(async()=>{
    const [block,reserve]=await Promise.all([
      request('getLatestBlockhash',[{commitment:'finalized'}]),
      request('getMinimumBalanceForRentExemption',[0,{commitment:'confirmed'}])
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
    const [entry,claim]=await Promise.all([quote(0),quote(1)]);
    return {entry,claim,reserve};
  },10000);
  async function checkFunds(wallet,stake,host){
    check(typeof host==='boolean'&&Stakes.valid(stake),'Invalid entry.');
    checkPlayerWallet(wallet,{house,referee,program});
    await mainnet(request);
    const [account,{entry,claim,reserve}]=await Promise.all([
      request('getBalance',[wallet,{commitment:'confirmed'}]),costs()
    ]);
    return Orbital.call('rules.funds',{stake,balance:account?.value,reserve,claim,entry:host?entry:0});
  }
  async function latest(){
    await ready();
    return (await request('getLatestBlockhash',[{commitment:'finalized'}])).value;
  }
  const height=()=>request('getBlockHeight',[{commitment:'finalized'}]);
  async function prepare(r,now){
    r.program=program;r.referee=referee;r.refundAt=Math.floor(now/1000)*1000+86400000;
    r.escrow=await derive(r);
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
  async function offer(r,i,now){
    const op=result(r,i,now),hash=await latest();
    let replay=false;
    if(op!==3&&r.scoring===3&&!r.forfeit&&r.played?.length<=64){
      const {receipt}=Orbital.call('league.summary',{room:r,id:'',now:0});
      const {mainnetReplay}=require('./mainnet-replay.cjs');
      // A failed comparison is a hard stop. An unavailable read-only verifier
      // must never trap a winner's funds inside the original escrow.
      try{await mainnetReplay(receipt,turns.digest(receipt),request);replay=true}
      catch(e){if(e.status!==503&&!['TimeoutError','AbortError','TypeError','SyntaxError'].includes(e.name))throw e}
    }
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
  async function advance(tx){
    let stage='network';
    try{
      await mainnet(request);
      const status=async()=>{
        stage='status';
        return (await request('getSignatureStatuses',[[tx.sig],{searchTransactionHistory:true}])).value[0];
      };
      const state=await status();
      if(state)return state.confirmationStatus==='finalized'?(state.err?'failed':'paid'):'pending';
      stage='height';
      if(await height()>tx.hash.lastValidBlockHeight){
        if(await status())return 'pending';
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
  return {referee,program,house,ready,lobbyReady,checkFunds,latest,height,prepare,authorize,advance,offer,claim,entry:r=>encode(deposit(r))};
}
module.exports={GENESIS,FEE_ADDRESS,check,checkPlayerWallet,prove,escrow,rpc,verifyProgram,derive,encode,compile};
