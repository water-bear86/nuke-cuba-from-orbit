'use strict';
// Standalone recovery via Mainnet RPC. No game API, server identity or private keys.
const {rpc,verifyProgram,derive,compile,encode,check}=require('../dist/transfers.cjs');
const bs58=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'))('bs58').default;
async function recover(escrow,payer,request=rpc){
  check(escrow&&payer,'Usage: node escrow/refund.cjs ESCROW_ADDRESS FEE_PAYER_ADDRESS');
  const {value}=await request('getAccountInfo',[escrow,{commitment:'finalized',encoding:'base64'}]);
  check(value,'Escrow closed or unavailable.');
  const state=Buffer.from(value.data[0],'base64');
  check(state.length===128&&state.subarray(0,4).toString()==='NCF2','Unrecognized escrow.');
  const program=value.owner;
  await verifyProgram(request,program);
  const pub=offset=>bs58.encode(state.subarray(offset,offset+32));
  const r={escrow,program,id:state.subarray(4,16).toString('hex'),refundAt:Number(state.readBigInt64LE(16))*1000,
    stake:Number(state.readBigUInt64LE(24)),players:[{wallet:pub(32)},{wallet:pub(64)}],referee:pub(96)};
  check(escrow===await derive(r),'Incorrect match address.');
  check(r.players.some(p=>p.wallet===payer),'Use an original player address as fee payer.');
  const slot=await request('getSlot',[{commitment:'finalized'}]);
  check((await request('getBlockTime',[slot]))*1000>=r.refundAt,'Refunds open at '+new Date(r.refundAt).toISOString());
  const {value:hash}=await request('getLatestBlockhash',[{commitment:'finalized'}]);
  return {program,escrow,refundLamportsEach:r.stake,recipients:r.players.map(p=>p.wallet),feePayer:payer,
    unsignedTransactionBase64:encode(compile(r,3,payer,hash))};
}
if(require.main===module)recover(...process.argv.slice(2,4)).then(result=>console.log(JSON.stringify(result,null,2)))
  .catch(err=>{console.error(err.message);process.exitCode=1});
module.exports=recover;
