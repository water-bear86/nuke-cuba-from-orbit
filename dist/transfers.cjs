'use strict';
// Dedicated Mainnet vault. Only sign fixed entries and withdrawals created by the ledger.
const {createPrivateKey,createPublicKey,sign,verify}=require('node:crypto');
const {address}=require('@solana/addresses');
const {AccountRole}=require('@solana/instructions');
const {compileTransaction,getTransactionEncoder,getTransactionDecoder}=require('@solana/transactions');
const {createTransactionMessage,setTransactionMessageFeePayer,setTransactionMessageLifetimeUsingBlockhash,appendTransactionMessageInstructions}=require('@solana/transaction-messages');
const bs58=require('bs58').default;

const ENTRY=1_000_000_000,PRIZE=1_500_000_000,HOUSE=ENTRY*2*3/100,POT=ENTRY*2-PRIZE-HOUSE;
const GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const SYSTEM='11111111111111111111111111111111',MEMO='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
function check(ok,message,status=400){if(!ok)throw Object.assign(new Error(message),{status})}
function walletKey(wallet){
  check(typeof wallet==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet),'Connect a Mainnet wallet.');
  const raw=Buffer.from(bs58.decode(wallet));
  check(raw.length===32,'Invalid wallet.');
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
  const json=await res.json();
  check(res.ok&&json.result!=null,'Mainnet unavailable. Try again shortly.',503);
  return json.result;
}
function compile(transfers,hash,label){
  let msg=setTransactionMessageFeePayer(address(transfers[0].from),createTransactionMessage({version:'legacy'}));
  msg=setTransactionMessageLifetimeUsingBlockhash(hash,msg);
  const instructions=transfers.map(({from,to,amount})=>{
    const data=Buffer.alloc(12);data.writeUInt32LE(2);data.writeBigUInt64LE(BigInt(amount),4);
    return {programAddress:address(SYSTEM),accounts:[{address:address(from),role:AccountRole.WRITABLE_SIGNER},
      {address:address(to),role:AccountRole.WRITABLE}],data};
  });
  instructions.push({programAddress:address(MEMO),data:Buffer.from('PvP / Mainnet / '+label)});
  return compileTransaction(appendTransactionMessageInstructions(instructions,msg));
}
const encode=tx=>Buffer.from(getTransactionEncoder().encode(tx)).toString('base64');
function treasury(request=rpc,key,house){
  if(!key)return null;
  const secret=createPrivateKey({key:Buffer.from(key,'base64'),type:'pkcs8',format:'der'});
  const vault=bs58.encode(createPublicKey(secret).export({type:'spki',format:'der'}).subarray(-32));
  check(secret.asymmetricKeyType==='ed25519','Vault must be Ed25519.',503);
  if(house)walletKey(house);
  check(!house||![SYSTEM,MEMO].includes(house),'Invalid house address.',503);
  async function network(){
    check(await request('getGenesisHash',[])===GENESIS,'Mainnet identity check failed.',503);
  }
  // A separate fee recipient leaves no balance to cover outgoing fees.
  // Preserve the pot and all outstanding player liabilities when admitting a match.
  async function ready(book){
    await network();
    if(!house||house===vault)return;
    const [balance,rent]=await Promise.all([
      request('getBalance',[vault,{commitment:'finalized'}]),
      request('getMinimumBalanceForRentExemption',[0,{commitment:'finalized'}])
    ]);
    const games=Object.values(book.rooms).filter(r=>r.phase==='play').length;
    const jobs=Object.values(book.jobs).filter(j=>!j.paid);
    const due=jobs.reduce((v,j)=>v+j.amount+(j.kind==='duel'?HOUSE:0),book.pot+games*ENTRY*2);
    const reserve=rent+100000*(games+jobs.length+2);
    check(Number.isSafeInteger(due+reserve)&&balance.value>=due+reserve,'Vault fee reserve unavailable.',503);
  }
  async function latest(){
    await network();
    return (await request('getLatestBlockhash',[{commitment:'finalized'}])).value;
  }
  const height=()=>request('getBlockHeight',[{commitment:'finalized'}]);
  function deposit(room){
    return compile(room.players.map(p=>({from:p.wallet,to:vault,amount:ENTRY})),room.funding.hash,'entries '+room.id);
  }
  function authorize(room,seat,wire){
    check(typeof wire==='string'&&wire.length<1400,'Invalid transaction.');
    const expected=deposit(room),who=room.players[seat].wallet;
    let tx;
    try{tx=getTransactionDecoder().decode(Buffer.from(wire,'base64'))}catch{check(false,'Malformed transaction.')}
    check(Buffer.from(tx.messageBytes).equals(Buffer.from(expected.messageBytes)),'Wrong entry transaction.',403);
    const sig=tx.signatures[who];
    check(sig&&verify(null,expected.messageBytes,walletKey(who),sig),'Wrong signer.',403);
    const f=room.funding;
    f.sigs[seat]=bs58.encode(sig);
    if(f.sigs[0]&&f.sigs[1]){
      const signatures=Object.fromEntries(room.players.map((p,i)=>[p.wallet,bs58.decode(f.sigs[i])]));
      f.wire=encode({...expected,signatures});
      f.sig=f.sigs[0];
    }
  }
  async function withdrawal(job){
    const hash=await latest();
    check(job.kind==='duel'?job.amount===PRIZE:job.kind==='crown'&&job.amount>0&&job.amount%POT===0,
      'Invalid settlement.',409);
    const payouts=[{from:vault,to:job.to,amount:job.amount}];
    // Send the optional house cut alongside the prize. A crown never pays a second fee.
    if(job.kind==='duel'&&house&&house!==vault)payouts.push({from:vault,to:house,amount:HOUSE});
    const tx=compile(payouts,hash,job.kind+' '+job.id);
    const sig=sign(null,tx.messageBytes,secret);
    return {hash,withdrawal:true,sig:bs58.encode(sig),wire:encode({...tx,signatures:{[vault]:sig}})};
  }
  // Always persist the signed bytes before sending. A retry submits exactly
  // those bytes until finalized expiry and a fresh history check rule them out.
  async function advance(tx){
    await network();
    const status=async()=>(await request('getSignatureStatuses',[[tx.sig],{searchTransactionHistory:true}])).value[0];
    const state=await status();
    if(state)return state.confirmationStatus==='finalized'?(state.err?'failed':'paid'):'pending';
    if(await height()>tx.hash.lastValidBlockHeight){
      if(await status())return 'pending';
      // Never automatically re-sign an ambiguous Mainnet withdrawal.
      return tx.withdrawal?'review':'failed';
    }
    await request('sendTransaction',[tx.wire,{encoding:'base64',preflightCommitment:'confirmed',maxRetries:3}]);
    return 'pending';
  }
  return {vault,house:house||vault,ready,latest,height,authorize,advance,withdrawal,entry:room=>encode(deposit(room))};
}
module.exports={ENTRY,PRIZE,POT,HOUSE,GENESIS,check,prove,treasury,rpc};
