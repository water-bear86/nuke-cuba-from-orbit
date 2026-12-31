'use strict';
// Real game, private storage boundary, V2 transaction and public metadata.
// RPC and Blob are local fixtures, and the key exists for this test only.
const assert=require('node:assert/strict');
const {createHash,generateKeyPairSync,sign}=require('node:crypto');
const load=require('node:module').createRequire(require.resolve('../dist/results.cjs'));
const {results,configuration,verifyMatch,metadata}=load('./results.cjs');
const {art}=load('./trophy-art.cjs');
const {GENESIS}=load('./transfers.cjs');
const {issuer}=load('./bubblegum.cjs');
const {start,submit,summary}=load('./rounds.cjs');
const {BOOK}=load('./crown.cjs');
const {createUmi}=load('@metaplex-foundation/umi-bundle-defaults');
const {getTreeConfigAccountDataSerializer,MPL_BUBBLEGUM_PROGRAM_ID,Version,DecompressibleState,
  getMintV2InstructionDataSerializer}=load('@metaplex-foundation/mpl-bubblegum');
const bs58=load('bs58').default;
const umi=createUmi('https://rpc.invalid');
const key=umi.eddsa.generateKeypair();
const random=()=>umi.eddsa.generateKeypair().publicKey;
const seen=[],rows=new Map();
const clone=structuredClone;
const store={
  async create(k,v){assert(!rows.has(k));rows.set(k,clone(v))},
  async read(k){return clone(rows.get(k))},
  async update(k,fn){const v=await fn(await store.read(k));rows.set(k,clone(v));return v}
};
let final=false;
async function rpc(op,args){
  if(op==='getGenesisHash')return GENESIS;
  if(op==='getAccountInfo'){
    const bytes=getTreeConfigAccountDataSerializer().serialize({treeCreator:key.publicKey,treeDelegate:key.publicKey,
      isPublic:false,version:Version.V2,totalMintCapacity:16384n,numMinted:10n,isDecompressible:DecompressibleState.Disabled});
    return {value:{owner:MPL_BUBBLEGUM_PROGRAM_ID,data:[Buffer.from(bytes).toString('base64'),'base64']}};
  }
  if(op==='getLatestBlockhash')return {value:{blockhash:random()}};
  if(op==='getSignatureStatuses')return {value:[final?{confirmationStatus:'finalized',err:null}:null]};
  if(op==='sendTransaction'){
    const tx=umi.transactions.deserialize(Buffer.from(args[0],'base64'));
    seen.push(tx);
    return bs58.encode(tx.signatures[0]);
  }
  throw Error(op);
}
const service=issuer({rpc,tree:random(),secret:Buffer.from(key.secretKey).toString('base64')});
const proofs=results(store,{issuer:service,free:true});
const id='f1'.repeat(12),session='ab'.repeat(32);
const winnerKey=generateKeyPairSync('ed25519');
const wallet=bs58.encode(winnerKey.publicKey.export({format:'der',type:'spki'}).subarray(-32));
const room={id,mode:'sol',phase:'play',deposit:'funded',players:[
  {name:'FUDEL',id:session,wallet},{name:'TREMP',id:'loser',wallet:random()}]};
const now=1820000000000;
start(room,now-45000);
const game=new (load('./duel.js'))(room.seed);
const shots=Array.from({length:6},()=>[Math.round(game.pitch().duration*1000),'']);
shots[1][1]='bunt';
submit(room,0,{inputs:shots},now-2000);
assert(!summary(room,session,now).receipt);
submit(room,1,{inputs:Array(6).fill(null)},now);
room.phase='final';
const res={setHeader(){},status(n){assert.equal(n,200);return this},send:v=>v,json:v=>v};
(async()=>{
  const old=require('../proofs/examples/overtime.json');
  assert.equal(verifyMatch(old.receipt),old.digest);
  assert.equal(metadata(old.receipt,old.digest).name,'Final Call #4ABEAC993C');
  const oldArt=require('node:fs').readFileSync(require.resolve('../proofs/examples/overtime.svg'),'utf8').trimEnd();
  const oldResult=load('./orbital.js').call('receipt.verify',old.receipt);
  assert.equal(art(old.receipt,old.digest,oldResult.bunts),oldArt);
  assert.deepEqual(configuration({VERCEL_ENV:'preview',CNFT_ENABLED:'1'}),{});
  await proofs.ranked(room);assert.equal(seen.length,0);
  room.paid='settled';
  for(const change of [{refunded:'refund'},{mode:'free'},{phase:'closed'},{played:undefined}]){
    await proofs.ranked({...room,...change});assert.equal(seen.length,0);
  }
  const view=await proofs.present(summary(room,session,now));
  const {receipt,digest}=view;
  assert.match(digest,/^[0-9a-f]{64}$/);
  assert.equal(verifyMatch(receipt),digest);
  assert(!JSON.stringify(receipt).includes(session));assert(!JSON.stringify(receipt).includes(wallet));
  const bad=clone(receipt);
  bad.rounds[0].inputs[0][1]=null;assert.throws(()=>verifyMatch(bad));
  assert.throws(()=>verifyMatch({...receipt,winner:1}));
  assert.throws(()=>verifyMatch({...receipt,rounds:[...receipt.rounds,...receipt.rounds]}));
  assert.throws(()=>verifyMatch({...receipt,extra:true}));
  assert.throws(()=>verifyMatch({...receipt,forfeit:{ended:now,deadline:now}}));
  await store.create(BOOK,{rooms:{[id]:room}});
  await proofs.settle();assert.equal(seen.length,1);
  const {accounts,instructions:[memo,ix]}=seen[0].message;
  const [mint]=getMintV2InstructionDataSerializer().deserialize(ix.data);
  assert.equal(accounts[ix.accountIndexes[4]],wallet);
  assert.equal(mint.assetData.__option,'None');
  assert(Buffer.from(memo.data).toString().includes('sha256='+digest));
  const url=new URL(mint.metadata.uri);
  assert.equal(url.searchParams.get('metadata'),digest);
  const meta=await proofs.serve({metadata:digest},res);
  assert.equal(meta.name,mint.metadata.name);
  assert.equal(meta.name,'Proof of Bunt #'+digest.slice(0,10).toUpperCase());
  assert(Buffer.byteLength(meta.name)<=32);
  const trait=type=>meta.attributes.find(a=>a.trait_type===type)?.value;
  assert.equal(trait('Proof of Bunt'),1);
  assert.equal(trait('Winner’s first bunt'),'Round 1, pitch 2, 24 ft');
  assert.equal(trait('Opponent bunt hits'),undefined);
  assert.equal(new URL(meta.image).searchParams.get('card'),digest);
  assert.equal(createHash('sha256').update(JSON.stringify(meta.receipt)).digest('hex'),digest);
  assert.equal(meta.external_url,'https://www.nukecubafromorbit.com/verify.html?proof='+digest);
  assert.match(await proofs.serve({card:digest},res),/<svg.*PROOF OF BUNT x1/);
  assert.deepEqual(await proofs.serve({proof:digest},res),{receipt,digest});
  await assert.rejects(proofs.serve({proof:'../trophy-'+id},res));
  final=true;await proofs.settle();await proofs.settle();
  const updated=await proofs.present(summary(room,session,now));
  assert.equal(updated.trophy.status,'confirmed');assert(!updated.trophy.wire);
  assert.equal(seen.length,1);
  const fid='b2'.repeat(12);
  const free={...room,id:fid,mode:'free',expires:now+1};
  await store.create('room-'+fid,free);
  assert((await proofs.present(summary(free,session,now))).canClaimTrophy);
  assert(!(await proofs.present(summary(free,'loser',now))).canClaimTrophy);
  const message='nukecubafromorbit.com\nClaim free match trophy. No transfer.\n'+fid+'\n'+wallet+'\n'+now;
  const claim={room:fid,wallet,time:now,signature:sign(null,Buffer.from(message),winnerKey.privateKey).toString('base64')};
  final=false;
  await assert.rejects(proofs.claim(claim,'loser',now));
  const pending=await proofs.claim(claim,session,now);
  assert.equal(pending.status,'pending');assert.equal(seen.length,2);
  final=true;
  assert.equal((await proofs.refresh(verifyMatch(summary(free,session,now).receipt))).status,'confirmed');
  const altered=clone(receipt);altered.players[0].name='FAKE';
  rows.set('proof-'+digest,altered);
  await assert.rejects(proofs.serve({proof:digest},res));
  console.log('PASS end-to-end private match to public archive and signed trophy, gated by payout or winning free session');
})().catch(e=>{console.error(e);process.exitCode=1});
