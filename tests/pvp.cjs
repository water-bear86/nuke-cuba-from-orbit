const assert=require('node:assert/strict');
const {generateKeyPairSync,sign}=require('node:crypto');
const {createRequire}=require('node:module');
const serverRequire=createRequire(require.resolve('../dist/showdown.cjs'));
const bs58=serverRequire('bs58').default;
const {handler}=require('../dist/showdown.cjs');
const Duel=require('../dist/duel.js');
const {getTransactionDecoder}=serverRequire('@solana/transactions');
const {getCompiledTransactionMessageDecoder}=serverRequire('@solana/transaction-messages');

const map=new Map();
const store={
  async create(key,v){map.set(key,structuredClone(v))},
  async read(key){return structuredClone(map.get(key))},
  async update(key,fn){const v=await fn(await this.read(key));await this.create(key,v);return v}
};
let now=100000000,transfers=0,paid=false;
const run=handler(store,async(method,params)=>{
  if(method==='getBlockHeight')return 200;
  if(method==='getLatestBlockhash')return {value:{blockhash:bs58.encode(Buffer.alloc(32,4)),lastValidBlockHeight:320}};
  if(method==='sendTransaction'){transfers++;return 'sent'}
  if(method==='getSignatureStatuses')return {value:[paid?{err:null,confirmationStatus:'confirmed'}:null]};
  throw Error(method)
},()=>now);
const request=(id,action,extra={})=>run({action,name:id,...extra},id);
const host='Ace',guest='Junior';
const zero=Array(6).fill(null);
function swings(seed,num){
 const game=new Duel(seed);
 return zero.map((_,i)=>{const p=game.pitch();return i<num?[Math.round(p.duration*1000),'']:null});
}
function login(id,key){
 const msg='nukecubafromorbit.com\nSign in for Devnet PvP. No transfer.\n'+id+'\n'+now;
 return {wallet:bs58.encode(key.publicKey.export({type:'spki',format:'der'}).subarray(-32)),
   time:now,signature:sign(null,Buffer.from(msg),key.privateKey).toString('base64')};
}
(async()=>{
 let match=await request(host,'create',{mode:'free'});
 const room=match.id;
 await assert.rejects(request(guest,'join',{room}),/Waiting/);
 await assert.rejects(request(host,'submit',{room,inputs:zero}),/too soon/);
 now+=21000;
 await assert.rejects(request(host,'submit',{room,inputs:[1]}),/Invalid round/);
 const first=await request(host,'submit',{room,inputs:swings(match.seed,2),score:9000});
 assert.equal(first.players[0].score.feet,950);assert.equal(first.seed,undefined);
 await assert.rejects(request(host,'join',{room}),/another player/);
 assert.equal((await request(guest,'status',{room})).seed,undefined);
 const b=await request(guest,'join',{room});assert.equal(b.seed,match.seed);
 await assert.rejects(request('Third','join',{room}),/took/);
 await assert.rejects(request('Third','submit',{room,inputs:zero}),/spectator/);
 now+=20000;
 assert.equal((await request(guest,'submit',{room,inputs:swings(b.seed,4)})).winner,1);
 assert.equal((await request(host,'submit',{room,inputs:swings(b.seed,6)})).winner,1);
 await assert.rejects(request(host,'prepare',{room}),/settle/);
 let hill=await request(host,'hill');now+=18000;
 const climb=(id,turn,n)=>request(id,'climb',{...turn,inputs:swings(turn.seed,n)});
 assert.equal((await climb(host,hill,3)).champ.name,'ACE');
 assert.equal((await climb(host,hill,6)).plays,1);
 let turn=await request(guest,'hill');now+=18000;
 assert.equal((await climb(guest,turn,3)).champ.defenses,1);
 turn=await request(guest,'hill');now+=18000;
 assert.equal((await climb(guest,turn,4)).champ.name,'JUNIOR');
 now+=86400000;assert.equal((await request(host,'lobby')).champ,null);
 console.log('PASS two players, rules, ties on hill, duplicate scores, timeouts and daily reset');
 const k0=generateKeyPairSync('ed25519'),k1=generateKeyPairSync('ed25519');
 await assert.rejects(request(host,'create',{mode:'sol',login:login(guest,k0)}),/signature/);
 const created=await request(host,'create',{mode:'sol',login:login(host,k0)});
 const arg={room:created.id};now+=18000;
 await request(host,'submit',{...arg,inputs:swings(created.seed,2)});
 await assert.rejects(request(guest,'join',{...arg,login:login(guest,k0)}),/different wallet/);
 await request(guest,'join',{...arg,login:login(guest,k1)});now+=18000;
 await request(guest,'submit',{...arg,inputs:zero});
 await assert.rejects(request(host,'prepare',arg),/losing wallet/);
 const prep=await request(guest,'prepare',arg),tx=Buffer.from(prep.transaction,'base64');
 const decoded=getTransactionDecoder().decode(tx),msg=getCompiledTransactionMessageDecoder().decode(decoded.messageBytes);
 assert.equal(msg.staticAccounts[0],login(guest,k1).wallet);
 assert.equal(msg.staticAccounts[1],login(host,k0).wallet);
 assert.equal(Buffer.from(msg.instructions[0].data).readBigUInt64LE(4),10000000n);
 assert.equal(msg.instructions.length,2);
 assert(Buffer.from(msg.instructions[1].data).toString().includes(created.id));
 const wrong=Buffer.from(tx);wrong[120]^=1;
 await assert.rejects(request(guest,'send',{...arg,signed:wrong.toString('base64')}),/Wrong transfer/);
 await assert.rejects(request(guest,'send',{...arg,signed:tx.toString('base64')}),/Wrong signer/);
 assert.equal(transfers,0);
 const sig=sign(null,tx.subarray(65),k1.privateKey);sig.copy(tx,1);
 const sent=await request(guest,'send',{...arg,signed:tx.toString('base64')});
 assert.equal(sent.signature,bs58.encode(sig));assert.equal(transfers,1);
 assert(!(await request(guest,'receipt',{...arg,signature:sent.signature})).paid);
 paid=true;
 assert.equal((await request(guest,'receipt',{...arg,signature:sent.signature})).paid,sent.signature);
 assert.equal((await request(guest,'prepare',arg)).transaction,undefined);
 console.log('PASS Devnet wallet authentication, payment amount, match memo, recipient and signature checks using simulated RPC');
})().catch(e=>{console.error(e);process.exitCode=1});
