'use strict';
// A separate, server-operated vault for test tokens only. Never use a
// production wallet here. Only sign withdrawals computed by the game ledger.
const {createPrivateKey,createPublicKey,sign,verify}=require('node:crypto');
const {address}=require('@solana/addresses');
const {AccountRole}=require('@solana/instructions');
const {compileTransaction,getTransactionEncoder,getTransactionDecoder}=require('@solana/transactions');
const {createTransactionMessage,setTransactionMessageFeePayer,setTransactionMessageLifetimeUsingBlockhash,appendTransactionMessageInstructions}=require('@solana/transaction-messages');
const bs58=require('bs58').default;

const ENTRY=1_000_000_000,PRIZE=1_500_000_000,POT=(ENTRY*2-PRIZE)*70/100,HOUSE=ENTRY*2-PRIZE-POT;
const GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const SYSTEM='11111111111111111111111111111111',MEMO='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
function check(ok,message,status=400){if(!ok)throw Object.assign(new Error(message),{status})}
function walletKey(wallet){
  check(typeof wallet==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet),'Connect a Devnet wallet.');
  const raw=Buffer.from(bs58.decode(wallet));
  check(raw.length===32,'Invalid wallet.');
  return createPublicKey({format:'der',type:'spki',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw])});
}
function prove(login,id,now){
  const {wallet,time,signature}=login||{};
  check(Number.isSafeInteger(time)&&Math.abs(now-time)<120000,'Please sign in again.');
  check(typeof signature==='string'&&signature.length<110,'Invalid wallet proof.');
  const msg=Buffer.from('nukecubafromorbit.com\nSign in for Devnet PvP. No transfer.\n'+id+'\n'+time);
  check(verify(null,msg,walletKey(wallet),Buffer.from(signature,'base64')),'Wallet signature failed.',403);
  return wallet;
}
async function rpc(method,params){
  const res=await fetch('https://api.devnet.solana.com',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(6000)});
  const json=await res.json();
  check(res.ok&&json.result!=null,'Devnet unavailable. Try again shortly.',503);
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
  instructions.push({programAddress:address(MEMO),data:Buffer.from('PvP / Devnet / '+label)});
  return compileTransaction(appendTransactionMessageInstructions(instructions,msg));
}
const encode=tx=>Buffer.from(getTransactionEncoder().encode(tx)).toString('base64');
function treasury(request=rpc,key=process.env.PVP_DEVNET_KEY){
  if(!key)return null;
  const secret=createPrivateKey({key:Buffer.from(key,'base64'),type:'pkcs8',format:'der'});
  const vault=bs58.encode(createPublicKey(secret).export({type:'spki',format:'der'}).subarray(-32));
  let checked=false;
  async function network(){
    if(checked)return;
    check(await request('getGenesisHash',[])===GENESIS,'Devnet identity check failed.',503);
    checked=true;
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
    const tx=compile([{from:vault,to:job.to,amount:job.amount}],hash,job.kind+' '+job.id);
    const sig=sign(null,tx.messageBytes,secret);
    return {hash,sig:bs58.encode(sig),wire:encode({...tx,signatures:{[vault]:sig}})};
  }
  // Always persist the signed bytes before sending. A retry submits exactly
  // those bytes until finalized expiry and a fresh history check rule them out.
  async function advance(tx){
    await network();
    const status=async()=>(await request('getSignatureStatuses',[[tx.sig],{searchTransactionHistory:true}])).value[0];
    const state=await status();
    if(state)return state.confirmationStatus==='finalized'?(state.err?'failed':'paid'):'pending';
    if(await height()>tx.hash.lastValidBlockHeight)return (await status())?'pending':'failed';
    await request('sendTransaction',[tx.wire,{encoding:'base64',preflightCommitment:'confirmed',maxRetries:3}]);
    return 'pending';
  }
  return {vault,latest,height,authorize,advance,withdrawal,entry:room=>encode(deposit(room))};
}
module.exports={ENTRY,PRIZE,POT,HOUSE,GENESIS,check,prove,treasury,rpc};
