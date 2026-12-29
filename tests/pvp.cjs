'use strict';
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign}=require('node:crypto');
const load=require('node:module').createRequire(require.resolve('../dist/showdown.cjs'));
const bs58=load('bs58').default;
const {LiteSVM,FailedTransactionMetadata}=require('litesvm');
const {getTransactionDecoder,getTransactionEncoder}=load('@solana/transactions');
const {getCompiledTransactionMessageDecoder}=load('@solana/transaction-messages');
const {handler}=require('../dist/showdown.cjs');
const {BOOK,HOUR,empty,reconcile,settle}=require('../dist/crown.cjs');
const {ENTRY,PRIZE,POT,HOUSE,GENESIS}=require('../dist/transfers.cjs');
const Duel=require('../dist/duel.js');
const accounts=new Map(),vm=new LiteSVM(),records=new Map();
function account(id){
 if(!accounts.has(id)){
   const pair=generateKeyPairSync('ed25519');
   const wallet=bs58.encode(pair.publicKey.export({type:'spki',format:'der'}).subarray(-32));
   if(id!=='Vault')vm.airdrop(wallet,100_000_000_000n);
   accounts.set(id,{key:pair.privateKey,wallet});
 }
 return accounts.get(id);
}
const balance=id=>Number(vm.getBalance(account(id).wallet)||0);
let now=100000000,network=GENESIS,txCount=0,offline=false;
const store={
 async read(k){return structuredClone(records.get(k))},
 async create(k,v){records.set(k,structuredClone(v))},
 async update(k,fn){const value=await fn(await this.read(k));await this.create(k,value);return value}
};
const rpc=async(method,params)=>{
 if(method==='getGenesisHash')return network;
 if(method==='getBlockHeight')return 21;
 if(method==='getLatestBlockhash')return {value:{blockhash:vm.latestBlockhash(),lastValidBlockHeight:180}};
 if(method==='getSignatureStatuses'){
   const receipt=vm.getTransaction(params[0][0]);
   return {value:[receipt?{confirmationStatus:'finalized',err:receipt instanceof FailedTransactionMetadata?'failed':null}:null]};
 }
 if(method==='sendTransaction'){
   const [wire]=params;
   if(offline)throw Error('Simulated outage');
   const tx=getTransactionDecoder().decode(Buffer.from(wire,'base64'));
   const meta=vm.sendTransaction(tx);
   assert(!(meta instanceof FailedTransactionMetadata),String(meta.err?.())+' '+JSON.stringify(meta.meta?.().logs()));
   txCount++;return bs58.encode(Object.values(tx.signatures)[0]);
 }
 throw Error(method);
};
const vault=account('Vault').key.export({format:'der',type:'pkcs8'}).toString('base64');
const game=handler(store,rpc,()=>now,vault);
const call=(id,action,data={})=>game({name:id,action,...data},id);
const board=()=>call('Ace','lobby');
const tick=()=>call('cron','tick');
const book=()=>records.get(BOOK);
function login(id,as=id){
 const {wallet,key}=account(as);
 const msg=Buffer.from('nukecubafromorbit.com\nSign in for Devnet PvP. No transfer.\n'+id+'\n'+now);
 return {wallet,time:now,signature:sign(null,msg,key).toString('base64')};
}
function swings(round,n){
 const game=new Duel(round.seed,round.round>0);
 return Array.from({length:game.limit},(_,i)=>{const pitch=game.pitch();return i<n?[Math.round(pitch.duration*1000),'']:null});
}
function signEntry(view,id){
 const tx=getTransactionDecoder().decode(Buffer.from(view.entry,'base64'));
 const {wallet,key}=account(id),msg=getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
 assert.equal(msg.instructions.length,3);
 const dest=account('Vault').wallet;
 for(let i=0;i<2;i++){
   const ix=msg.instructions[i];
   assert.equal(Number(Buffer.from(ix.data).readBigUInt64LE(4)),ENTRY);
   assert.equal(msg.staticAccounts[ix.accountIndices[1]],dest);
 }
 const signed={...tx,signatures:{...tx.signatures,[wallet]:sign(null,tx.messageBytes,key)}};
 return {mode:'sol',room:view.id,blockhash:view.fundingId,signed:Buffer.from(getTransactionEncoder().encode(signed)).toString('base64')};
}
async function fund(a,b,bid){
 const mode='sol';
 const opened=bid||await call(a,'create',{mode,login:login(a)});
 const room=opened.id,join={mode,room,login:login(b)};
 const guest=await call(b,'join',join);
 const host=await call(a,'status',{room});
 const x=signEntry(host,a),y=signEntry(guest,b);
 await assert.rejects(call(a,'sign',y),/Wrong signer/);
 const wrong=Buffer.from(x.signed,'base64');wrong[wrong.length-1]^=1;
 await assert.rejects(call(a,'sign',{...x,signed:wrong.toString('base64')}),/Wrong entry/);
 const before=balance('Vault');
 const half=await call(a,'sign',x);assert.equal(half.seed,undefined);
 assert.equal(balance('Vault'),before);
 assert.equal((await call(b,'sign',y)).phase,'confirm');
 const play=await call(a,'status',{room});
 assert.equal(play.phase,'play');
 assert.equal(balance('Vault'),before+ENTRY*2);
 return play;
}
async function duel(a,b,winner,bid){
 const v=await fund(a,b,bid),arg={room:v.id,mode:'sol'};
 now+=41000;
 const prior=balance(winner);
 await call(a,'submit',{...arg,inputs:swings(v,Number(winner===a))});
 await call(b,'submit',{...arg,inputs:swings(v,Number(winner===b))});
 const done=await call(a,'status',arg);
 assert.equal(done.winner,winner===a?0:1);
 assert(done.paid);
 assert.equal(balance(winner),prior+PRIZE);
 const count=txCount;await call(a,'submit',{...arg,inputs:[]});
 assert.equal(txCount,count);
 return v;
}
(async()=>{
 const rolling=empty();
 const scoreWin=(name,t)=>settle(rolling,{phase:'play',winner:0,id:'game'+t,ended:t*60000,
   players:[{name,wallet:name,id:'owner'+name}]});
 scoreWin('Ace',1);scoreWin('Blue',10);scoreWin('Blue',20);
 scoreWin('Ace',30);scoreWin('Ace',40);scoreWin('Blue',50);
 assert.equal(rolling.king.name,'Ace');
 reconcile(rolling,75*60000);
 assert.equal(rolling.king.name,'Blue');assert.equal(rolling.king.since,61*60000);
 assert.equal(rolling.king.owner,'ownerBlue');assert.equal(rolling.pot,POT*6);
 reconcile(rolling,165*60000);assert.equal(rolling.king,null);
 assert.equal(rolling.last.name,'Blue');assert.equal(rolling.last.at,160*60000);
 assert.equal(Object.keys(rolling.jobs).length,7);
 console.log('PASS rolling lead changes while players are offline, exact hold time and one pot');
 const host='Ace',guest='Junior';
 const match=await call(host,'create',{mode:'free'}),room=match.id;
 await assert.rejects(call(guest,'join',{room}),/Waiting/);
 await assert.rejects(call(host,'submit',{room,inputs:[]}),/too soon/);
 now+=21000;
 await assert.rejects(call(host,'submit',{room,inputs:[1]}),/Invalid round/);
 const first=await call(host,'submit',{room,inputs:swings(match,2),score:9000});
 assert.equal(first.players[0].score.feet,950);
 assert.equal((await call(guest,'status',{room})).seed,undefined);
 const second=await call(guest,'join',{room});
 assert.equal(match.seed,second.seed);
 await assert.rejects(call('Third','join',{room}),/took/);
 await assert.rejects(call('Third','submit',{room,inputs:[]}),/spectator/);
 now+=20000;
 let ot=await call(guest,'submit',{room,inputs:swings(second,2)});
 assert.equal(ot.round,1);assert.equal(ot.winner,undefined);
 for(let round=1;round<=22;round++){
   assert.equal(ot.round,round);assert.equal((await call(host,'status',{room})).seed,ot.seed);
   now+=5000;
   const a=await call(host,'submit',{room,round,inputs:[null]});
   assert(a.players[0].ready);assert.equal(a.seed,undefined);
   const b=await call(guest,'submit',{room,round,inputs:swings(ot,round===22?1:0)});
   const retry=await call(guest,'submit',{room,round,inputs:swings(ot,1)});
   assert.equal(b.round,retry.round);
   ot=b;
 }
 assert.equal(ot.winner,1);assert.equal(ot.players[1].score.feet,1425);
 assert.equal((await board()).king,null);
 console.log('PASS 22 consecutive extra innings, stale submissions, spectators and free play isolation');
 await assert.rejects(call(host,'create',{mode:'sol',login:login(guest)}),/signature/);
 await assert.rejects(call(host,'create',{mode:'sol',login:login(host),price:500}),/fixed/);
 const open=await call(host,'create',{mode:'sol',login:login(host)});
 await assert.rejects(call(guest,'join',{room:open.id,mode:'sol',login:login(guest,host)}),/different wallet/);
 network='not-devnet';
 await assert.rejects(call(guest,'join',{room:open.id,mode:'sol',login:login(guest)}),/identity/);
 network=GENESIS;
 await duel(host,guest,host,open);
 const original=await board();
 assert(original.king.mine);assert.equal(original.king.ends,now+HOUR);assert.equal(original.pot,POT);
 assert.equal(book().house,HOUSE);assert.equal(PRIZE+POT+HOUSE,ENTRY*2);
 const bid=await call('Batter','bid',{reign:original.king.id,login:login('Batter'),mode:'sol'});
 await assert.rejects(call(guest,'join',{room:bid.id,login:login(guest),mode:'sol'}),/reigning king/);
 assert.equal((await board()).bids.length,1);now+=301000;await tick();
 assert.equal((await board()).bids.length,0);assert.equal(txCount,2);
 await duel(guest,'Other',guest);
 assert.equal((await board()).king.ends,original.king.ends);
 await duel(guest,'Other',guest);
 let h=await board();assert.equal(h.king.name,'JUNIOR');assert.equal(h.king.wins,2);
 assert.equal(h.pot,3*POT);
 const accepted=await call('Batter','bid',{mode:'sol',login:login('Batter'),reign:h.king.id});
 await duel('Batter',guest,'Batter',accepted);
 h=await board();assert.equal(h.king.name,'BATTER');assert.equal(h.king.ends,now+HOUR);
 const defense=await call('Other','bid',{mode:'sol',login:login('Other'),reign:h.king.id});
 await duel('Other','Batter','Batter',defense);
 assert.equal((await board()).king.ends,h.king.ends);
 assert.equal((await board()).pot,5*POT);
 console.log('PASS atomic deposits, fixed share, win-count takeover, ignored bids, king-only acceptance and defense');
 const prior=balance('Batter');now=h.king.ends-1;await tick();assert.equal(balance('Batter'),prior);
 now+=1;offline=true;await tick();assert.equal(book().king,null);
 assert.equal(book().pot,0);assert.equal(balance('Batter'),prior);offline=false;
 await tick();await tick();await tick();
 assert.equal(balance('Batter'),prior+5*POT);
 assert.equal(book().house,5*HOUSE);
 assert.equal(balance('Vault'),5*HOUSE-6*5000);
 assert((await board()).last.paid);assert.equal((await board()).leaders.length,0);
 console.log('PASS automatic offline jackpot, retry after outage, no duplicate transfers and exact balances including fees');
 const overtime=await fund('Jade','Velvet');
 now+=35000;
 const arg={mode:'sol',room:overtime.id,inputs:swings(overtime,1)};
 await call('Jade','submit',arg);
 const extra=await call('Velvet','submit',arg);
 assert.equal(extra.round,1);assert.equal(book().pot,0);
 now+=5500;await call('Jade','submit',{...arg,round:1,inputs:[null]});
 await call('Velvet','submit',{...arg,round:1,inputs:swings(extra,1)});
 assert.equal((await board()).king.name,'VELVET');assert.equal(book().pot,POT);
 assert.equal((await call('Velvet','status',arg)).winner,1);
 console.log('PASS funded sudden death, one buy-in and one payout');
 const delayed=await fund('Jack','Rose'),submission={mode:'sol',room:delayed.id,inputs:Array(6).fill(null)};
 now+=28000;await call('Jack','submit',submission);await call('Rose','submit',submission);
 now+=20000;await call('Rose','submit',{...submission,round:1,inputs:[null]});
 now+=299999;assert.equal((await call('Jack','status',submission)).winner,undefined);
 now++;await tick();const ended=await call('Jack','status',submission);
 assert(ended.forfeit);assert.equal(ended.winner,1);
 assert.equal((await call('Jack','submit',{...submission,round:1,inputs:[null]})).winner,1);
 assert.equal((await board()).pot,POT*2);
 console.log('PASS no early timeout, missing player forfeits and late replies cannot change winner');
})().catch(e=>{console.error(e);process.exitCode=1});
