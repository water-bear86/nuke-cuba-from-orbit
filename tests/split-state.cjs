'use strict';
// Offline fixtures only. Build finalized account and transaction RPC results
// independently, including a refund sponsored by someone outside the match.
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign}=require('node:crypto');
const load=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'));
const {getCompiledTransactionMessageDecoder,getCompiledTransactionMessageEncoder}=load('@solana/transaction-messages');
const bs58=load('bs58').default;
const {readSplit,findRefund}=require('../dist/split-state.cjs');
const {derive,compile}=require('../dist/transfers.cjs');
function fixture(){
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const wallet=bs58.encode(publicKey.export({format:'der',type:'spki'}).subarray(-32));
  return {wallet,privateKey};
}
const address=()=>fixture().wallet;
const program=address(),payer=fixture(),judge=fixture();
const room={program,splitProgram:program,players:[{wallet:address()},{wallet:address()}],referee:judge.wallet,
  stake:50_000_000,id:'dc'.repeat(12),refundAt:1_800_000_000_000};
const system='11111111111111111111111111111111';
async function accountTests(){
  const params=Buffer.alloc(16);
  params.writeBigInt64LE(BigInt(room.refundAt/1000));
  params.writeBigUInt64LE(BigInt(room.stake),8);
  const record=mask=>Buffer.concat([Buffer.from('NCF3'),Buffer.from(room.id,'hex'),params,
    ...room.players.map(p=>bs58.decode(p.wallet)),bs58.decode(judge.wallet),Buffer.from([mask])]);
  const account=(data,patch={})=>({owner:program,executable:false,lamports:2*room.stake,
    data:[data.toString('base64'),'base64'],...patch});
  const rpc=(value,slot=123)=>async(method,[key,opts])=>{
    assert.equal(method,'getAccountInfo');
    assert.equal(key,room.escrow);
    assert.deepEqual(opts,{encoding:'base64',commitment:'finalized',minContextSlot:122});
    return {value,context:{slot}};
  };
  const read=(value,slot)=>readSplit(rpc(value,slot),room,{minContextSlot:122});
  assert.deepEqual(await read(null),{slot:123,mask:0});
  assert.deepEqual(await read(account(Buffer.alloc(0),{owner:system})),{slot:123,mask:0});
  for(const mask of [1,2,3]){
    const principal=mask===3?2*room.stake:room.stake;
    for(const lamports of [principal,principal+2*room.stake]){
      assert.deepEqual(await read(account(record(mask),{lamports})),{slot:123,mask});
    }
    await assert.rejects(read(account(record(mask),{lamports:principal-1})),{status:503});
  }
  for(const offset of [0,4,16,24,32,64,96]){
    const bad=record(3);bad[offset]^=1;
    await assert.rejects(read(account(bad)),{status:503});
  }
  for(const invalid of [undefined,{},account(record(0)),account(record(4)),account(record(3).subarray(0,128)),
    account(record(1),{owner:system}),account(record(1),{executable:true}),account(record(3),{lamports:NaN}),
    account(record(1),{data:['?','base64']}),account(record(1),{owner:address()})]){
    await assert.rejects(read(invalid),{status:503});
  }
  await assert.rejects(read(null,121),{status:503});
  await assert.rejects(read(undefined),{status:503});
  await assert.rejects(readSplit(rpc(null),{...room,escrow:address()}),{status:503});
}

function transaction(op=3,sponsor=payer,edit=()=>{}){
  const wire=compile(room,op,sponsor.wallet,{blockhash:address(),lastValidBlockHeight:250});
  const msg=structuredClone(getCompiledTransactionMessageDecoder().decode(wire.messageBytes));
  edit(msg);
  const raw=getCompiledTransactionMessageEncoder().encode(msg);
  const signature=bs58.encode(sign(null,raw,sponsor.privateKey));
  const header={numRequiredSignatures:msg.header.numSignerAccounts,
    numReadonlySignedAccounts:msg.header.numReadonlySignerAccounts,
    numReadonlyUnsignedAccounts:msg.header.numReadonlyNonSignerAccounts};
  const instructions=msg.instructions.map(ix=>({programIdIndex:ix.programAddressIndex,
    accounts:ix.accountIndices||[],data:bs58.encode(ix.data)}));
  const message={header,instructions,recentBlockhash:msg.lifetimeToken,accountKeys:msg.staticAccounts,
    ...(msg.version===0?{addressTableLookups:[]}: {})};
  const row={signature,slot:412,err:null,confirmationStatus:'finalized'};
  const rawTx={version:msg.version,slot:row.slot,meta:{err:null},transaction:{message,signatures:[signature]}};
  return {row,rawTx};
}
async function refundTests(){
  const lookup=async(...items)=>findRefund(async(method,[key,opts])=>{
    assert.equal(opts.commitment,'finalized');
    if(method==='getSignaturesForAddress'){
      assert.equal(key,room.escrow);assert(opts.limit>0&&opts.limit<=32);
      return items.map(i=>i.row);
    }
    assert.equal(method,'getTransaction');assert.equal(opts.encoding,'json');
    return items.find(i=>i.row.signature===key).rawTx;
  },room);
  const valid=transaction(),v0=transaction(3,judge,msg=>{msg.version=0;msg.addressTableLookups=[]});
  assert.equal(await lookup(valid),valid.row.signature);
  assert.equal(await lookup(v0),v0.row.signature);
  const failed=transaction(),unfinalized=transaction(),spoofed=transaction(),mismatched=transaction(),wrongSlot=transaction();
  failed.rawTx.meta.err='failed';
  unfinalized.row.confirmationStatus='confirmed';
  spoofed.rawTx.transaction.message.recentBlockhash=address();
  mismatched.rawTx.transaction.signatures[0]=valid.row.signature;
  wrongSlot.row.slot++;
  const invalid=[failed,unfinalized,spoofed,mismatched,wrongSlot,transaction(1,judge),
    transaction(3,payer,m=>m.instructions[0].data[1]^=1),
    transaction(3,payer,m=>m.instructions[0].accountIndices.reverse()),
    transaction(3,payer,m=>m.staticAccounts[m.instructions[0].programAddressIndex]=address())];
  assert.equal(await lookup(),null);
  assert.equal(await lookup(...invalid),null);
  assert.equal(await lookup(...invalid,valid),valid.row.signature);
  await assert.rejects(findRefund(async()=>{throw Error('offline')},room),/offline/);
}
(async()=>{
  room.escrow=await derive(room);
  await accountTests();
  await refundTests();
  console.log('PASS finalized split masks, raw account validation, independent signed refunds, stale slots and RPC errors');
})().catch(e=>{console.error(e);process.exitCode=1});
