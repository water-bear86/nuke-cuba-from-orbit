'use strict';
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign}=require('node:crypto');
const load=require('node:module').createRequire(require.resolve('../dist/showdown.cjs'));
const bs58=load('bs58').default;
const {LiteSVM,FailedTransactionMetadata}=require('litesvm');
const {getTransactionDecoder,getTransactionEncoder}=load('@solana/transactions');
const {getCompiledTransactionMessageDecoder}=load('@solana/transaction-messages');
const {handler}=require('../dist/showdown.cjs');
const {BOOK,empty,reconcile,settle}=require('../dist/crown.cjs');
const {ENTRY,PRIZE,HOUSE,GENESIS,treasury}=require('../dist/transfers.cjs');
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
 if(method==='getMinimumBalanceForRentExemption')return 890880;
 if(method==='getBalance')return {value:Number(vm.getBalance(params[0])||0)};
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
 const msg=Buffer.from('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+id+'\n'+now);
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
async function atBat(id,room,round,hits){
 const mode='sol';
 const length=round?1:6;
 let view;
 for(let index=0;index<length;index++){
   const turn={mode,room,round,index};
   view=await call(id,'pitch',turn);
   assert.equal(view.seed,undefined);
   const {id:pitchId,start,ball}=view.turn.pitch;
   const body={...turn,pitchId,move:index<hits?'':null};
   if(index===0){
     assert.equal((await call(id,'pitch',turn)).turn.pitch.id,pitchId);
     await assert.rejects(call(id,'swing',body),/Wait/);
     await assert.rejects(call(id,'swing',{...body,ms:50}),/Live swings/);
     await assert.rejects(call(id,'swing',{...body,pitchId:'stale'}),/Wrong pitch/);
   }
   now=start+Math.round(ball.duration*1000);
   view=await call(id,'swing',body);
   assert.equal(view.call.id,pitchId);
   const replay=await call(id,'swing',body);
   assert.deepEqual(view.players,replay.players);
   if(index+1<length)assert.equal(view.turn.index,index+1);
 }
 return view;
}
async function duel(a,b,winner,bid){
 const v=await fund(a,b,bid),arg={room:v.id,mode:'sol'};
 now+=41000;
 const prior=balance(winner);
 await assert.rejects(call(a,'submit',{...arg,inputs:swings(v,6)}),/require live/);
 await atBat(a,v.id,0,Number(winner===a));
 await atBat(b,v.id,0,Number(winner===b));
 const done=await call(a,'status',arg);
 assert.equal(done.winner,winner===a?0:1);
 assert(done.paid);
 assert.equal(balance(winner),prior+PRIZE);
 const count=txCount;await call(a,'status',arg);
 assert.equal(txCount,count);
 return v;
}
(async()=>{
 assert.equal(PRIZE,1940000000);assert.equal(HOUSE,60000000);
 assert.equal(HOUSE*100,ENTRY*2*3);
 const closed=handler(store,rpc,()=>now,null);
 assert.equal((await closed({action:'lobby'},'A')).enabled,false);
 await assert.rejects(closed({action:'create',mode:'sol'},'A'),/closed/);
 const lobby=await board();
 assert.equal(lobby.network,'solana:mainnet');
 assert.deepEqual(lobby.terms,{entry:ENTRY,prize:PRIZE,house:HOUSE});
 await assert.rejects(call('Xx','create',{mode:'sol',network:'solana:devnet'}),/Mainnet only/);
 assert.equal(GENESIS,'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
 assert(!('pot' in lobby));
 await assert.rejects(call('Ace','create',{mode:'sol',pot:1}),/fixed/);
 const race=empty();
 const record=(name,loser,t,bid)=>settle(race,{phase:'play',winner:0,id:'game'+race.total,ended:t*60000,bid,
   players:[name,loser].map(n=>({name:n,wallet:n,id:'owner'+n}))});
 record('Ace','Vic',1);record('Ace','Vic',2);record('Ace','Vic',3);
 record('Blue','Pip',4);record('Blue','Pip',5);
 const former=race.king.id;record('Cat','Ace',6,former);
 assert.equal(race.king.name,'Blue');assert.equal(race.king.since,360000);
 assert.equal(race.streaks.Ace,undefined);assert.equal(race.streaks.Cat.streak,1);
 record('Ace','Cat',7);record('Ace','Cat',8);
 assert.equal(race.streaks.Ace.streak,2);assert.equal(race.king.name,'Blue');
 record('Ace','Cat',8);assert.equal(race.king.name,'Ace');
 record('Ace','Cat',9);
 const title=race.king.id;
 reconcile(race,10*86400000);
 assert.equal(race.king.id,title);assert.equal(race.streaks.Ace.streak,4);
 assert.equal(Object.keys(race.jobs).length,10);
 assert(Object.values(race.jobs).every(j=>j.kind==='duel'&&j.amount===PRIZE));
 assert(!('ends' in race.king));assert(!('pot' in race));
 // High lifetime wins must never outrank a longer unbroken run.
 for(let t=1;t<=10;t++){
   record('Cat','Vic',15000+t*2);
   record('Vic','Cat',15001+t*2);
 }
 assert.equal(race.king.name,'Ace');assert.equal(race.streaks.Cat,undefined);
 console.log('PASS Mainnet only, 3% fee, most consecutive wins, third-party succession and no timed reset');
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
 network='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
 await assert.rejects(call(guest,'join',{room:open.id,mode:'sol',login:login(guest)}),/identity/);
 network=GENESIS;
 await duel(host,guest,host,open);
 const original=await board();
 assert(original.king.mine);assert.equal(original.king.since,now);assert.equal(original.king.streak,1);
 assert.equal(book().house,HOUSE);assert.equal(PRIZE+HOUSE,ENTRY*2);
 const bid=await call('Batter','bid',{reign:original.king.id,login:login('Batter'),mode:'sol'});
 await assert.rejects(call(guest,'join',{room:bid.id,login:login(guest),mode:'sol'}),/reigning king/);
 assert.equal((await board()).bids.length,1);now+=301000;await tick();
 assert.equal((await board()).bids.length,0);assert.equal(txCount,2);
 await duel(guest,'Other',guest);
 assert.equal((await board()).king.since,original.king.since);
 await duel(guest,'Other',guest);
 let h=await board();assert.equal(h.king.name,'JUNIOR');assert.equal(h.king.streak,2);
 assert.equal(h.total,3);
 const accepted=await call('Batter','bid',{mode:'sol',login:login('Batter'),reign:h.king.id});
 await duel('Batter',guest,'Batter',accepted);
 h=await board();assert.equal(h.king.name,'ACE');assert.equal(h.king.since,now);
 assert.equal(h.leaders.some(x=>x.name==='JUNIOR'),false);
 const defense=await call('Other','bid',{mode:'sol',login:login('Other'),reign:h.king.id});
 await duel('Other',host,host,defense);
 assert.equal((await board()).king.since,h.king.since);
 assert.equal((await board()).total,5);
 assert.equal((await board()).king.streak,2);
 console.log('PASS atomic deposits, fixed share, streak takeover, ignored bids, king-only acceptance and defense');
 const prior=balance(host),beforeClock=txCount;
 now+=86400000*2;await tick();await tick();
 assert.equal(balance(host),prior);assert.equal(txCount,beforeClock);
 assert.equal(book().house,5*HOUSE);
 assert.equal(balance('Vault'),5*HOUSE-5*5000);
 assert.equal((await board()).king.id,h.king.id);
 console.log('PASS no bonus transfer or reset after two days and exact balance including fees');
 const overtime=await fund('Jade','Velvet');
 now+=35000;
 const arg={mode:'sol',room:overtime.id};
 await atBat('Jade',overtime.id,0,1);
 const extra=await atBat('Velvet',overtime.id,0,1);
 assert.equal(extra.round,1);assert.equal(book().total,5);
 now+=5500;await atBat('Jade',overtime.id,1,0);
 const beforePayout=balance('Velvet');
 offline=true;
 await atBat('Velvet',overtime.id,1,1);
 assert.equal(balance('Velvet'),beforePayout);
 offline=false;await tick();await tick();await tick();
 assert.equal(balance('Velvet'),beforePayout+PRIZE);
 assert.equal((await board()).king.name,'ACE');assert.equal(book().total,6);
 assert.equal((await call('Velvet','status',arg)).winner,1);
 console.log('PASS funded sudden death, one buy-in and one payout');
 const delayed=await fund('Jack','Rose'),submission={mode:'sol',room:delayed.id,inputs:Array(6).fill(null)};
 now+=28000;await atBat('Jack',delayed.id,0,0);await atBat('Rose',delayed.id,0,0);
 now+=20000;await atBat('Rose',delayed.id,1,0);
 now+=299999;assert.equal((await call('Jack','status',submission)).winner,undefined);
 now++;await tick();const ended=await call('Jack','status',submission);
 assert(ended.forfeit);assert.equal(ended.winner,1);
 assert.equal((await call('Jack','swing',{...submission,round:1,index:0})).winner,1);
 assert.equal((await board()).total,7);
 console.log('PASS no early timeout, missing player forfeits and late replies cannot change winner');
 const feeWallet=account('House').wallet;
 const bank=treasury(rpc,vault,feeWallet);
 await assert.rejects(bank.withdrawal({kind:'crown',amount:PRIZE,to:feeWallet}),/Invalid settlement/);
 const due={...empty(),rooms:{pending:{phase:'play'}}};
 await assert.rejects(bank.ready(due),/reserve/);
 await bank.ready(empty());
 const priorFee=balance('House'),priorPrize=balance('Ace');
 vm.airdrop(bank.vault,2000000000n);
 const payment=await bank.withdrawal({to:account('Ace').wallet,amount:PRIZE,kind:'duel',id:'fee-test'});
 await bank.advance(payment);assert.equal(await bank.advance(payment),'paid');
 assert.equal(balance('House')-priorFee,HOUSE);assert.equal(balance('Ace')-priorPrize,PRIZE);
 assert.equal(await bank.advance({...payment,sig:bs58.encode(Buffer.alloc(64,7)),hash:{lastValidBlockHeight:0}}),'review');
 console.log('PASS separate 3% house payment, retained reserves and ambiguous payout protection');
})().catch(e=>{console.error(e);process.exitCode=1});
