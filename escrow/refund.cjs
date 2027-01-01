'use strict';
// Standalone recovery via Mainnet RPC. No game API, server identity or private keys.
const {rpc,verifyProgram,derive,compile,encode,check}=require('../dist/transfers.cjs');
const bs58=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'))('bs58').default;
async function recover(escrow,payer,request=rpc){
  check(escrow&&payer,'Usage: node escrow/refund.cjs ESCROW_ADDRESS FEE_PAYER_ADDRESS');
  const {value}=await request('getAccountInfo',[escrow,{commitment:'finalized',encoding:'base64'}]);
  check(value,'Escrow closed or unavailable.');
  const state=Buffer.from(value.data[0],'base64');
  const format=state.subarray(0,4).toString();
  const split=state.length===129&&format==='NCF3';
  check(split||(state.length===128&&format==='NCF2'),'Unrecognized escrow.');
  const paid=split?state[128]:3;
  check([1,2,3].includes(paid),'Invalid deposit mask.');
  const program=value.owner;
  await verifyProgram(request,program,split);
  const pub=offset=>bs58.encode(state.subarray(offset,offset+32));
  const r={escrow,program,id:state.subarray(4,16).toString('hex'),refundAt:Number(state.readBigInt64LE(16))*1000,
    stake:Number(state.readBigUInt64LE(24)),players:[{wallet:pub(32)},{wallet:pub(64)}],referee:pub(96)};
  if(split)r.splitProgram=program;
  check(escrow===await derive(r),'Incorrect match address.');
  if(!split)check(r.players.some(p=>p.wallet===payer),'Use an original player address as fee payer.');
  // A single funded seat is refundable when the five-minute join window
  // closes. The normal full-match deadline applies once both deposits land.
  const opens=r.refundAt-(paid===3?0:86_100_000);
  const recipients=r.players.filter((_,i)=>paid&(1<<i)).map(p=>p.wallet);
  const slot=await request('getSlot',[{commitment:'finalized'}]);
  check((await request('getBlockTime',[slot]))*1000>=opens,'Refunds open at '+new Date(opens).toISOString());
  const {value:hash}=await request('getLatestBlockhash',[{commitment:'finalized'}]);
  return {program,escrow,refundLamportsEach:r.stake,recipients,feePayer:payer,
    ...(split?{paidMask:paid,refundOpensAt:new Date(opens).toISOString(),excessRecipient:recipients[0]}:{}),
    unsignedTransactionBase64:encode(compile(r,3,payer,hash))};
}
if(require.main===module)recover(...process.argv.slice(2,4)).then(result=>console.log(JSON.stringify(result,null,2)))
  .catch(err=>{console.error(err.message);process.exitCode=1});
module.exports=recover;
