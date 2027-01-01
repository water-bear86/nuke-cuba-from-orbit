'use strict';
// Node 22+ WebCrypto. No RPC, wallet, or transaction submission.
const assert=require('node:assert/strict');
const {verify,createPublicKey}=require('node:crypto');
const {readFileSync}=require('node:fs');
const load=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'));
const {compileTransaction,getTransactionEncoder}=load('@solana/transactions');
const {appendTransactionMessageInstructions,createTransactionMessage,setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash}=load('@solana/transaction-messages');
const {AccountRole}=load('@solana/instructions');
const bs58=load('bs58').default;
const TurnKey=require('../dist/turn-key.js');
const memoProgram='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const key=n=>bs58.encode(Buffer.alloc(32,n));
const host=key(1),guest=key(2),id='f'.repeat(24),commitment='c'.repeat(64);

const saved=new Map();
global.indexedDB=require('./turn-key-storage.cjs')(saved);
function deposit(memo,program=memoProgram){
  let msg=setTransactionMessageFeePayer(host,createTransactionMessage({version:'legacy'}));
  msg=setTransactionMessageLifetimeUsingBlockhash({blockhash:key(4),lastValidBlockHeight:10n},msg);
  const accounts=[host,guest].map(address=>({address,role:AccountRole.WRITABLE_SIGNER}));
  const instructions=[{programAddress:key(3),accounts,data:Buffer.alloc(29)},
    {programAddress:program,accounts:[],data:Buffer.from(memo)}];
  return getTransactionEncoder().encode(compileTransaction(appendTransactionMessageInstructions(instructions,msg)));
}
(async()=>{
  const a=await TurnKey.open(host),b=await TurnKey.open(guest);
  assert.notEqual(a.publicKey,b.publicKey);
  assert.equal(saved.get(host).privateKey.extractable,false);
  const reloaded=await TurnKey.open(host,a.publicKey);
  assert.equal(reloaded.publicKey,a.publicKey);
  await assert.rejects(TurnKey.open(guest,a.publicKey));
  await assert.rejects(TurnKey.open(key(7),b.publicKey));
  assert.equal(saved.size,2);
  const turnKeys=[a.publicKey,b.publicKey],players=[{wallet:host},{wallet:guest}];
  const room={id,seat:0,turnKeys,commitment,players,mode:'sol',round:7};
  const memo=['NCFO3',id,commitment,...turnKeys].join(':');
  const wire=deposit(memo),before=Uint8Array.from(wire);
  TurnKey.review(wire,room,room,a.publicKey);
  assert.deepEqual(wire,before);
  const guestRoom={...room,seat:1};
  TurnKey.review(wire,guestRoom,guestRoom,b.publicKey);
  for(const seat of [0,1]){
    const signed=wire.slice();
    signed.fill(1,1+seat*64,1+(seat+1)*64);
    TurnKey.checkApproval(wire,signed,seat);
    assert.throws(()=>TurnKey.checkApproval(wire,signed,1-seat),/Missing entry signature/);
    signed[130]^=1;
    assert.throws(()=>TurnKey.checkApproval(wire,signed,seat),/wallet changed/);
    assert.throws(()=>TurnKey.checkApproval(wire,wire.slice(0,-1),seat),/wallet changed/);
  }
  assert.throws(()=>TurnKey.review(wire,room,room,b.publicKey));
  assert.throws(()=>TurnKey.review(wire,room,{...room,turnKeys:turnKeys.slice().reverse()},a.publicKey));
  for(const bad of [wire.slice(1),wire.slice(0,-1),deposit(memo,key(5)),deposit(memo+'!'),
    deposit(memo.replace(commitment,'d'.repeat(64))),deposit(memo.replace(a.publicKey,b.publicKey))]){
    assert.throws(()=>TurnKey.review(bad,room,room,a.publicKey));
  }

  // Reload before play, then remove storage to prove a swing only uses the warm key.
  const challenge=readFileSync(require.resolve('../dist/challenges.js'),'utf8');
  const Lobby=Function('window','TurnKey',challenge+'\nreturn ChallengeLobby;')({
    addEventListener(){},dispatchEvent(){}
  },TurnKey);
  const lobby=Object.create(Lobby.prototype);
  lobby.calibrate=async()=>({offset:0,rtt:1});
  lobby.play=async()=>{};
  await lobby.rankedPlay(room);
  delete global.indexedDB;
  lobby.request=(action,body)=>{assert.equal(action,'swing');return body};
  const pub=createPublicKey({format:'der',type:'spki',key:Buffer.concat([
    Buffer.from('302a300506032b6570032100','hex'),bs58.decode(a.publicKey)])});
  const pitch={id:'test',ball:{id:0}};
  for(const move of [null,'','bunt','left','right']){
    const body=await lobby.sendSwing(room,pitch,move);
    const msg=JSON.stringify(['nuke-cuba-from-orbit/turn/v3',id,7,0,'test',move]);
    assert(verify(null,Buffer.from(msg),pub,Buffer.from(body.turnSignature,'base64')));
  }
  const legacy=await lobby.sendSwing({...room,turnKeys:undefined},pitch,null);
  assert.equal(legacy.turnSignature,undefined);
  await assert.rejects(TurnKey.open(host));
  console.log('PASS persisted non-exportable Ed25519 keys, deposit memo checks and all signed moves');
})().catch(err=>{console.error(err);process.exitCode=1});
