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
const Stakes=require('../dist/stakes.js');
const {entry:ENTRY,prize:PRIZE,house:HOUSE}=Stakes.terms(1_000_000_000);
const {GENESIS,FEE_ADDRESS,escrow,compile,encode}=require('../dist/transfers.cjs');
const Duel=require('../dist/duel.js');
const engine=require('../dist/orbital.js');
const verify=result=>engine.call('receipt.verify',result.receipt);
const accounts=new Map(),vm=new LiteSVM(),records=new Map();
function account(id){
 if(!accounts.has(id)){
   const pair=generateKeyPairSync('ed25519');
   const wallet=bs58.encode(pair.publicKey.export({type:'spki',format:'der'}).subarray(-32));
   if(!['Referee','Program','Loader','Poor','Split','SplitLoader'].includes(id))vm.airdrop(wallet,100_000_000_000n);
   accounts.set(id,{key:pair.privateKey,wallet});
 }
 return accounts.get(id);
}
const balance=id=>Number(vm.getBalance(account(id).wallet)||0);
let now=100000000,network=GENESIS,txCount=0,offline=false,blockHeight=21;
const store={
 async read(k){return structuredClone(records.get(k))},
 async create(k,v){records.set(k,structuredClone(v))},
 async update(k,fn){const value=await fn(await this.read(k));await this.create(k,value);return value}
};
const program=account('Program').wallet,loader=account('Loader').wallet;
const binary=require('node:fs').readFileSync(require('node:path').join(__dirname,'../escrow/target/sbpfv3-solana-solana/release/orbital_escrow.so'));
vm.addProgram(program,binary);
const replayProgram=require('../dist/mainnet-replay.cjs').program;
const replayPath=require('node:path').join(__dirname,'../escrow/target/lean/verifier.so');
const verifier=require('node:fs').existsSync(replayPath)?require('node:fs').readFileSync(replayPath):null;
if(verifier)vm.addProgram(replayProgram,verifier);
function syncClock(){
 const clock=vm.getClock();clock.unixTimestamp=BigInt(Math.floor(now/1000));vm.setClock(clock);
}
const rawBalance=w=>Number(vm.getBalance(w)||0);
let mutable=false;
const rpc=async(method,params)=>{
 if(method==='simulateTransaction'){
   const tx=getTransactionDecoder().decode(Buffer.from(params[0],'base64'));
   assert.equal(params[1].sigVerify,false);
   const key=Object.keys(tx.signatures)[0];
   vm.airdrop(key,3000000n);
   vm.withSigverify(false);
   try{
     const result=vm.simulateTransaction(tx);
     assert(!(result instanceof FailedTransactionMetadata));
     return {context:{slot:123},value:{err:null,logs:result.meta().logs()}};
   }finally{vm.withSigverify(true)}
 }
 if(method==='getAccountInfo'){
   if(verifier&&params[0]==='gy3XhHdQ3zBarXpMzhHZaaeqjHDydb7dVtQUTskNxvF'){
     const bytes=Buffer.concat([Buffer.alloc(45),verifier]);bytes[0]=3;
     return {context:{slot:123},value:{owner:'BPFLoaderUpgradeab1e11111111111111111111111',data:[bytes.toString('base64'),'base64']}};
   }
   const isProgram=params[0]===program;
   if(!isProgram&&params[0]!==loader){
     const acc=vm.getAccount(params[0]);
     return {context:{slot:123},value:acc?.exists?{owner:acc.programAddress,lamports:Number(acc.lamports),executable:acc.executable,data:[Buffer.from(acc.data).toString('base64'),'base64']}:null};
   }
   const buf=isProgram?Buffer.concat([Buffer.from([2,0,0,0]),bs58.decode(loader)]):Buffer.concat([Buffer.alloc(45),binary]);
   if(!isProgram){buf[0]=3;buf[12]=+mutable}
   return {value:{owner:'BPFLoaderUpgradeab1e11111111111111111111111',executable:isProgram,data:[buf.toString('base64'),'base64']}};
 }
 if(method==='getSlot')return 123;
 if(method==='getBlockTime')return Math.floor(now/1000);
 if(method==='getGenesisHash')return network;
 if(method==='getBlockHeight')return blockHeight;
 if(method==='getFeeForMessage')return {value:10000};
 if(method==='getMinimumBalanceForRentExemption')return 890880;
 if(method==='getBalance')return {value:Number(vm.getBalance(params[0])||0)};
 if(method==='getLatestBlockhash')return {value:{blockhash:vm.latestBlockhash(),lastValidBlockHeight:blockHeight+159}};
 if(method==='getSignatureStatuses'){
   return {value:params[0].map(signature=>{
     const receipt=vm.getTransaction(signature);
     return receipt?{confirmationStatus:'finalized',err:receipt instanceof FailedTransactionMetadata?'failed':null}:null;
   })};
 }
 if(method==='sendTransaction'){
   const [wire]=params;
   if(offline)throw Error('Simulated outage');
   const tx=getTransactionDecoder().decode(Buffer.from(wire,'base64'));
   syncClock();
   const meta=vm.sendTransaction(tx);
   if(meta instanceof FailedTransactionMetadata)console.error(String(meta.err()),meta.meta().logs());
   assert(!(meta instanceof FailedTransactionMetadata),String(meta.err?.())+' '+JSON.stringify(meta.meta?.().logs()));
   txCount++;return bs58.encode(Object.values(tx.signatures)[0]);
 }
 throw Error(method);
};
const referee=account('Referee').key.export({format:'der',type:'pkcs8'}).toString('base64');
let game=handler(store,rpc,()=>now,referee,FEE_ADDRESS,program);
function turnBody(id,action,data){
 if(['create','bid','challenge','join'].includes(action))return {turnKey:account('key-'+id).wallet};
 if(action!=='swing')return {};
 const payload=JSON.stringify(['nuke-cuba-from-orbit/turn/v3',data.room,data.round,data.index,data.pitchId,data.move]);
 return {turnSignature:sign(null,Buffer.from(payload),account('key-'+id).key).toString('base64')};
}
const call=(id,action,data={})=>game({name:id,action,...turnBody(id,action,data),...(data.mode==='sol'&&['create','bid','join'].includes(action)?{stake:ENTRY}:{}),...data},id);
const board=()=>call('Ace','lobby');
const tick=()=>call('cron','tick');
const book=()=>records.get(BOOK);
function login(id,as=id){
 const {wallet,key}=account(as);
 const msg=Buffer.from('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+id+'\n'+now);
 return {wallet,time:now,signature:sign(null,msg,key).toString('base64')};
}
function swings(round,n){
 const game=new Duel(round.seed,round.round>0,round.scoring);
 return Array.from({length:game.limit},(_,i)=>{const pitch=game.pitch();return i<n?[Math.round(pitch.duration*1000),'']:null});
}
function checkFreeClock(){
 // At +192 ms, rounding before contact gives a hit the legacy clock would miss.
 const seed=42,room='a1'.repeat(12);
 const turn=new Duel(seed,false,3),legacy=new Duel(seed);
 const shots=[[1642,'bunt'],null,null,[1548,'left'],null,null];
 for(const shot of shots){
   const pitch=turn.pitch(),old=legacy.pitch();
   if(!shot){turn.take();continue}
   const flight=turn.swing(pitch,...shot);
   if(pitch.id===3){
     assert.equal(pitch.duration,1.356);
     assert.equal(flight.feet,134);
     assert.equal(legacy.swing(old,...shot),null);
     assert.equal(turn.swing(pitch,1549,'left'),null);
   }
   turn.land(flight);
 }
 assert.deepEqual(turn.inputs,shots);
 assert.equal(turn.feet,158);
 const free=(current,id,now,body)=>engine.call('league.free',{current,id,uid:room,now,seed,body:{room,mode:'free',...body}});
 let match=free(null,'a',0,{action:'create',name:'ALICE'});
 match=free(match,'a',11000,{action:'submit',inputs:turn.inputs,scoring:1});
 match=free(match,'b',11000,{action:'join',name:'BOB'});
 match=free(match,'b',22000,{action:'submit',inputs:Array(6).fill(null)});
 const result=engine.call('league.summary',{room:match,id:'b',now:22000});
 assert.equal(result.players[0].score.feet,turn.feet);
 assert.deepEqual(verify(result).bunts[0],{count:1,first:{round:1,pitch:1,feet:24}});
 assert.deepEqual(engine.call('game.score_v3',result.receipt),{scores:[158,0],winner:0});
 const {scoring,...unversioned}=result.receipt;
 assert.equal(scoring,3);
 assert.throws(()=>verify({receipt:unversioned}));
 assert.throws(()=>verify({receipt:{...unversioned,scoring:4}}));
 assert.throws(()=>verify({receipt:{...result.receipt,mode:'sol',scoring:4}}));
}
function signEntry(view,id){
 const tx=getTransactionDecoder().decode(Buffer.from(view.entry,'base64'));
 const {wallet,key}=account(id),msg=getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
 assert.equal(msg.instructions.length,view.scoring===3?2:1);
 if(view.scoring===3){
   const memo=msg.instructions[1];
   assert.equal(msg.staticAccounts[memo.programAddressIndex],'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
   assert.equal(Buffer.from(memo.data).toString(),'NCFO3:'+view.id+':'+view.commitment+':'+view.turnKeys.join(':'));
   require('../dist/turn-key.js').review(Buffer.from(view.entry,'base64'),view,view,account('key-'+id).wallet);
 }
 const ix=msg.instructions[0];
 assert.equal(msg.staticAccounts[ix.programAddressIndex],program);
 assert.equal(msg.staticAccounts[ix.accountIndices[0]],view.escrow);
 assert.equal(msg.staticAccounts[ix.accountIndices[4]],FEE_ADDRESS);
 assert.equal(ix.data[0],0);
 assert.equal(ix.data.length,29);
 assert.equal(Number(Buffer.from(ix.data).readBigUInt64LE(21)),view.terms.entry);
 const signed={...tx,signatures:{...tx.signatures,[wallet]:sign(null,tx.messageBytes,key)}};
 return {mode:'sol',room:view.id,blockhash:view.fundingId,signed:Buffer.from(getTransactionEncoder().encode(signed)).toString('base64')};
}
async function fund(a,b,bid,stake=bid?.terms.entry??ENTRY){
 const mode='sol';
 const opened=bid||await call(a,'create',{mode,stake,login:login(a)});
 const room=opened.id,join={mode,room,stake,login:login(b)};
 assert.deepEqual(opened.terms,Stakes.terms(stake));
 const mismatch=stake===ENTRY?Stakes.min:ENTRY;
 await assert.rejects(call(b,'join',{...join,stake:mismatch}),/posted stake/);
 const guest=await call(b,'join',join);
 const host=await call(a,'status',{room});
 assert.deepEqual(host.terms,guest.terms);assert.deepEqual(host.terms,opened.terms);
 const x=signEntry(host,a),y=signEntry(guest,b);
 await assert.rejects(call(a,'sign',{...x,stake:mismatch}),/fixed/);
 await assert.rejects(call(a,'sign',y),/Wrong signer/);
 const wrong=Buffer.from(x.signed,'base64');wrong[wrong.length-1]^=1;
 await assert.rejects(call(a,'sign',{...x,signed:wrong.toString('base64')}),/Wrong escrow/);
 const before=balance(a),other=balance(b);
 const half=await call(a,'sign',x);assert.equal(half.seed,undefined);
 assert.equal(balance(a),before);assert.equal(rawBalance(host.escrow),0);
 assert.equal((await call(b,'sign',y)).phase,'confirm');
 const play=await call(a,'status',{room});
 assert.equal(play.phase,'play');
 assert.equal(rawBalance(host.escrow),stake*2);assert.equal(balance(b),other-stake);assert.equal(balance(a),before-stake-10000);assert.equal(balance('Referee'),0);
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
   if(!index&&view.scoring===3)await assert.rejects(call(id,'swing',{...body,turnSignature:Buffer.alloc(64).toString('base64')}),/signature/);
   view=await call(id,'swing',body);
   assert.equal(view.call.id,pitchId);
   const replay=await call(id,'swing',body);
   assert.deepEqual(view.players,replay.players);
   if(index+1<length)assert.equal(view.turn.index,index+1);
 }
 return view;
}
async function collect(id,arg,signer=id){
 const o=await call(id,'prepareClaim',arg);
 const tx=getTransactionDecoder().decode(Buffer.from(o.claim,'base64'));
 const {wallet,key}=account(signer);
 assert.equal(o.claimOp,o.canRefund?3:o.winner+1);
 if(!o.canRefund)assert(tx.signatures[account('Referee').wallet]);
 else assert.equal(Object.keys(tx.signatures).length,1);
 const signed=encode({...tx,signatures:{...tx.signatures,[wallet]:sign(null,tx.messageBytes,key)}});
 await call(id,'claim',{...arg,signed});
 return call(id,'status',arg);
}
async function duel(a,b,winner,bid,stake){
 const v=await fund(a,b,bid,stake),arg={room:v.id,mode:'sol'};
 now+=41000;
 const prior=balance(winner);
 await assert.rejects(call(a,'submit',{...arg,inputs:swings(v,6)}),/require live/);
 await atBat(a,v.id,0,Number(winner===a));
 await atBat(b,v.id,0,Number(winner===b));
 const done=await call(a,'status',arg);
 assert.equal(done.winner,winner===a?0:1);
 assert.deepEqual(done.receipt.players.map(p=>p.name),[a,b]);
 assert(!done.paid);
 await assert.rejects(call(winner===a?b:a,'prepareClaim',arg),/Only the winner/);
 const cut=rawBalance(FEE_ADDRESS);
 assert((await collect(winner,arg)).paid);
 assert.equal(balance(winner),prior+v.terms.prize-10000);
 assert.equal(rawBalance(FEE_ADDRESS),cut+v.terms.house);
 assert.equal(rawBalance(v.escrow),0);assert.equal(balance('Referee'),0);
 await assert.rejects(call(winner,'prepareClaim',arg),/No open/);
 const count=txCount;await call(a,'status',arg);
 assert.equal(txCount,count);
 return v;
}
(async()=>{
 checkFreeClock();
 assert.equal(PRIZE,1940000000);assert.equal(HOUSE,60000000);
 assert.equal(HOUSE*100,ENTRY*2*3);
 const closed=handler(store,rpc,()=>now,null);
 assert.equal((await closed({action:'lobby'},'A')).enabled,false);
 await assert.rejects(closed({action:'create',mode:'sol'},'A'),/closed/);
 const lobby=await board();
 assert.equal(lobby.network,'solana:mainnet');
 assert.deepEqual(lobby.terms,{entry:ENTRY,prize:PRIZE,house:HOUSE});
 assert.deepEqual(lobby.stakes.presets,[10000000,50000000,100000000,250000000,500000000,1000000000,5000000000]);
 for(const raw of ['0','0.0099','1e-2','-1','0.12345','5.0001','1.1.1','', ' NaN '])assert.equal(Stakes.parse(raw),null);
 assert.equal(Stakes.parse('.0123'),12300000);assert.equal(Stakes.parse('0,1234'),123400000);
 for(let n=Stakes.min;n<=Stakes.max;n+=Stakes.step){
   assert.equal(Stakes.parse(Stakes.format(n)),n);
   const {prize,house}=Stakes.terms(n);
   assert.equal(prize+house,n*2);assert.equal(house*100,n*6);assert(Number.isSafeInteger(prize));
 }
 for(const stake of [undefined,null,true,'1',0,-100000,9999999,10000001,1.5,5000100000,Number.MAX_SAFE_INTEGER]){
   await assert.rejects(call('Ace','create',{mode:'sol',stake,login:login('Ace')}),/Choose/);
 }
 await assert.rejects(call('Xx','create',{mode:'sol',network:'solana:devnet'}),/Mainnet only/);
 assert.equal(GENESIS,'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
 assert(!('pot' in lobby));
 await assert.rejects(call('Ace','create',{mode:'sol',pot:1}),/fixed/);
 const race=empty();
 const record=(name,loser,t,bid)=>settle(race,{phase:'play',stake:t%2?Stakes.min:Stakes.max,winner:0,id:'game'+race.total,ended:t*60000,bid,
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
 assert.equal(race.total,10);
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
 assert.equal(match.scoring,3);
 await assert.rejects(call(guest,'join',{room}),/Waiting/);
 await assert.rejects(call(host,'submit',{room,inputs:[]}),/too soon/);
 now+=21000;
 await assert.rejects(call(host,'submit',{room,inputs:[1]}),/Invalid round/);
 const first=await call(host,'submit',{room,inputs:swings(match,2),score:9000});
 assert.equal(first.players[0].score.feet,950);
 assert.equal((await call(guest,'status',{room})).seed,undefined);
 await assert.rejects(call(guest,'join',{room,name:'aCE'}),/different player name/);
 const second=await call(guest,'join',{room});
 assert.equal(second.scoring,3);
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
 assert.equal(verify(ot).history.length,23);assert.equal(verify(ot).winner,1);
 assert.equal(ot.receipt.scoring,3);
 assert.deepEqual(ot.receipt.players.map(p=>p.name),[host,guest]);
 const duplicate=structuredClone(ot.receipt);duplicate.players[1].name='acE';
 assert.throws(()=>verify({receipt:duplicate}),/distinct names/);
 assert.deepEqual(engine.call('game.score_v3',ot.receipt),{scores:[950,1425],winner:1});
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
 let h=await board();assert.equal(h.king.name,'Junior');assert.equal(h.king.streak,2);
 assert.equal(h.total,3);
 const accepted=await call('Batter','bid',{mode:'sol',login:login('Batter'),reign:h.king.id});
 await duel('Batter',guest,'Batter',accepted);
 h=await board();assert.equal(h.king.name,'Ace');assert.equal(h.king.since,now);
 assert.equal(h.leaders.some(x=>x.name==='Junior'),false);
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
 assert.equal(rawBalance(FEE_ADDRESS),5*HOUSE);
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
 await collect('Velvet',arg);
 offline=false;await tick();await tick();await tick();
 assert.equal(balance('Velvet'),beforePayout+PRIZE-10000);
 assert.equal((await board()).king.name,'Ace');assert.equal(book().total,6);
 const settled=await call('Velvet','status',arg);
 assert.equal(settled.winner,1);assert.equal(verify(settled).winner,1);
 const proofApi=require('../dist/results.cjs').results(store);
 const turns=require('../dist/turn-proof.cjs');
 const copy=structuredClone(settled.turnProof);
 const archived=await proofApi.present(settled);
 const published=await proofApi.serve({turns:archived.digest},{setHeader(){},status(n){assert.equal(n,200);return this},json:x=>x});
 assert.deepEqual(published,{receipt:settled.receipt,proof:copy,payout:settled.paid});
 const wager=book().rooms[settled.id];
 const changed=structuredClone(wager);
 changed.attestations[0][0][0][1]='right';
 assert.throws(()=>turns.evidence(changed,settled.receipt),/signature/);
 assert.throws(()=>turns.evidence({...wager,entropy:'00'.repeat(32)},settled.receipt),/mismatch/);
 const fakeTime=structuredClone(wager);fakeTime.attestations[0][0][0][3]++;
 assert.throws(()=>turns.evidence(fakeTime,settled.receipt),/mismatch/);
 const logs=vm.getTransaction(settled.paid).logs();
 assert(logs.some(line=>line.includes(turns.resultMemo(copy))));
 if(verifier)assert(logs.includes('Program '+replayProgram+' success'),logs.join('\n'));
 assert(vm.getTransaction(wager.deposit).logs().some(line=>line.includes(copy.memo)));
 console.log('PASS wallet-approved commitment, signed turns, archived proof, tamper rejection and settlement memo');
 console.log('PASS funded sudden death, one buy-in and one payout');
 const delayed=await fund('Jack','Rose',null,123400000),submission={mode:'sol',room:delayed.id,inputs:Array(6).fill(null)};
 now+=28000;await atBat('Jack',delayed.id,0,0);await atBat('Rose',delayed.id,0,0);
 now+=20000;await atBat('Rose',delayed.id,1,0);
 now+=299999;assert.equal((await call('Jack','status',submission)).winner,undefined);
 now++;await tick();const ended=await call('Jack','status',submission);
 assert(verify(ended).forfeit);assert.equal(verify(ended).winner,1);
 assert(ended.forfeit);assert.equal(ended.winner,1);
 assert.equal((await call('Jack','swing',{...submission,round:1,index:0})).winner,1);
 assert.equal((await board()).total,7);
 console.log('PASS no early timeout, missing player forfeits and late replies cannot change winner');
 const bank=escrow(rpc,referee,FEE_ADDRESS,program);
 mutable=true;
 await assert.rejects(bank.ready(),/upgradable/);assert.equal((await handler(store,rpc,()=>now,referee,FEE_ADDRESS,program)({action:'lobby'},'Ace')).enabled,false);
 mutable=false;
 const gameRoom=book().rooms[delayed.id];
 async function send(r,op,payer,ids){
   const tx=compile(r,op,account(payer).wallet,await bank.latest());
   const signatures={...tx.signatures};
   for(const id of ids)signatures[account(id).wallet]=sign(null,tx.messageBytes,account(id).key);
   syncClock();
   return vm.sendTransaction({...tx,signatures});
 }
 const before=rawBalance(gameRoom.escrow);
 assert(await send({...gameRoom,stake:Stakes.max},2,'Rose',['Rose','Referee']) instanceof FailedTransactionMetadata);
 assert.equal(rawBalance(gameRoom.escrow),before);
 assert(await send(gameRoom,3,'Jack',['Jack']) instanceof FailedTransactionMetadata);
 await assert.rejects(send(gameRoom,1,'Jack',['Jack']),/differs from the signed game/);
 await assert.rejects(send(gameRoom,2,'Rose',['Rose']),/missing signatures/);
 const hijack={...gameRoom,players:[{...gameRoom.players[0],wallet:account('Bad').wallet},gameRoom.players[1]]};
 assert(await send(hijack,2,'Rose',['Rose','Referee']) instanceof FailedTransactionMetadata);
 assert.equal(rawBalance(gameRoom.escrow),before);
 const poor={stake:ENTRY,id:'d'.repeat(24),players:[account('Jack'),account('Poor')]};
 await bank.prepare(poor,now);
 const initial=balance('Jack');
 assert(await send(poor,0,'Jack',['Jack','Poor']) instanceof FailedTransactionMetadata);
 assert.equal(balance('Jack'),initial-10000);assert.equal(rawBalance(poor.escrow),0);
 const fees=rawBalance(FEE_ADDRESS),jack=balance('Jack'),rose=balance('Rose');
 now=gameRoom.refundAt+1000;vm.expireBlockhash();
 const recovery=await require('../escrow/refund.cjs')(gameRoom.escrow,account('Jack').wallet,rpc);
 assert.equal(recovery.refundLamportsEach,123400000);
 assert.equal(recovery.unsignedTransactionBase64,encode(compile(gameRoom,3,account('Jack').wallet,await bank.latest())));
 const restore=await call('ReturnJack','presence',{mode:'sol',login:login('ReturnJack','Jack')});
 const row=restore.latest.find(x=>x.id===gameRoom.id);
 assert.equal(row.settlement,'refund');assert.equal(row.recovered,true);
 const refunded=await collect('ReturnJack',{mode:'sol',room:gameRoom.id},'Jack');
 assert(refunded.refunded);assert.equal(balance('Jack'),jack+123400000-5000);
 assert.equal(balance('Rose'),rose+123400000);assert.equal(rawBalance(FEE_ADDRESS),fees);
 assert.equal(rawBalance(gameRoom.escrow),0);
 assert(await send(gameRoom,2,'Rose',['Rose','Referee']) instanceof FailedTransactionMetadata);
 console.log('PASS immutable build gate, no referee balance, atomic rollback, bad signer, substitution, refund without referee and no double spend');
 const reign=(await board()).king.id;
 const offer=await call('Tiny','bid',{mode:'sol',stake:Stakes.min,login:login('Tiny'),reign});
 assert.equal((await board()).bids[0].terms.entry,Stakes.min);
 await duel('Tiny','Ace','Tiny',offer);
 let n=0;
 for(const stake of [...Stakes.presets,123400000,4999900000]){
   const offered=await call('Gator','create',{mode:'sol',login:login('Gator'),stake});
   const list=(await board()).open.find(o=>o.id===offered.id);
   assert.equal(list.terms.entry,stake);assert.equal(list.terms.prize,stake*194/100);
   await duel('Gator','Crow','Crow',offered);
   assert.equal(book().streaks[account('Crow').wallet].streak,++n);
 }
 assert.equal((await board()).king.streak,n);
 assert.equal(book().house,rawBalance(FEE_ADDRESS));
 console.log('PASS all 49,901 sizes, matching bids, host and guest payouts, stake substitution, custom refunds and equal streak credit');
 {
 const returning=await fund('Penny','Nickel',null,Stakes.min),room=returning.id;
 const resume=await call('NewBrowser','presence',{mode:'sol',login:login('NewBrowser','Penny')});
 assert.equal(resume.own[0].recovered,true);
 const recovered=await call('NewBrowser','status',{mode:'sol',room});
 assert.equal(recovered.turn,undefined);assert.equal(recovered.turnKeys,undefined);
 const msg=engine.call('rooms.show',{data:recovered});
 assert.match(msg.body,/browser where you entered/);
 assert(!msg.buttons.some(([action])=>action==='play'));
 now+=41000;await atBat('Penny',room,0,1);await atBat('Nickel',room,0,0);
 const winnerBoard=await call('NewBrowser','lobby');
 assert.equal(winnerBoard.latest[0].settlement,'claim');
 const page=engine.call('board.render',winnerBoard);
 assert.match(page,/Winnings ready/);assert.match(page,/0[.]0194 SOL/);
 assert.equal(engine.call('rooms.fight',{info:winnerBoard,dataset:{room}}).action,'open');
 const original=balance('Penny');
 assert((await collect('NewBrowser',{mode:'sol',room},'Penny')).paid);
 assert.equal(balance('Penny'),original+Stakes.terms(Stakes.min).prize-10000);
 assert.equal(rawBalance(returning.escrow),0);
 assert(!(await call('NewBrowser','lobby')).latest[0].settlement);
 console.log('PASS wallet recovery after browser change for V3 winner and refund, with signed LiteSVM payouts');
 }
 {
 const a='Copper',b='Silver',mode='sol',stake=Stakes.min;
 const room=(await call(a,'create',{mode,stake,login:login(a)})).id;
 const guest=await call(b,'join',{mode,stake,room,login:login(b)});
 const host=await call(a,'status',{mode,room});
 const first=signEntry(host,a),second=signEntry(guest,b);
 const before=[balance(a),balance(b),txCount];
 const flags=row=>[row.signed,row.otherSigned,row.fundingRenewed];
 const own=async id=>(await call(id,'lobby')).own.find(row=>row.id===room);
 assert.deepEqual(flags(await call(a,'sign',first)),[true,false,false]);
 assert.deepEqual(flags(await own(a)),[true,false,false]);
 assert.deepEqual(flags(await own(b)),[false,true,false]);
 const ready=await call(b,'preflight',{mode,room,blockhash:guest.fundingId});
 assert.deepEqual(flags(ready),[false,true,false]);
 // The second wallet was open long enough for its previously valid message to expire.
 blockHeight=book().rooms[room].funding.hash.lastValidBlockHeight+1;
 vm.expireBlockhash();
 const fresh=await call(b,'sign',second);
 assert.equal(fresh.phase,'sign');
 assert.notEqual(fresh.fundingId,guest.fundingId);
 assert.deepEqual(flags(fresh),[false,false,true]);
 assert.deepEqual(flags(await own(a)),[false,false,true]);
 assert.deepEqual(flags(await own(b)),[false,false,true]);
 await assert.rejects(call(a,'sign',first),/Refresh before signing/);
 await call(b,'sign',signEntry(fresh,b));
 const retry=await call(a,'status',{mode,room});
 assert.deepEqual(flags(retry),[false,true,true]);
 assert.equal(retry.fundingId,fresh.fundingId);
 assert.deepEqual([balance(a),balance(b),txCount],before);
 assert.equal(rawBalance(host.escrow),0);
 const confirm=await call(a,'sign',signEntry(retry,a));
 assert.equal(confirm.phase,'confirm');assert.equal(confirm.fundingRenewed,undefined);
 const playing=await call(b,'status',{mode,room});
 assert.equal(playing.phase,'play');assert.equal(playing.otherSigned,undefined);
 assert.equal(rawBalance(host.escrow),2*stake);
 assert.deepEqual([balance(a),balance(b),txCount],[before[0]-stake-10000,before[1]-stake,before[2]+1]);
 console.log('PASS expired wallet approval clears both signatures, fresh approvals fund exactly once and unlock play');
 }
 {
 const splitProgram=account('Split').wallet,splitLoader=account('SplitLoader').wallet;
 const splitBin=require('node:fs').readFileSync(require('node:path').join(__dirname,'../escrow/split/target/sbpfv3-solana-solana/release/orbital_split.so'));
 vm.addProgram(splitProgram,splitBin);
 let missingStatus=false,transactionHistory=null;
 const splitRpc=async(method,args)=>{
   if(missingStatus&&method==='getSignatureStatuses')return {value:args[0].map(()=>null)};
   if(missingStatus&&method==='getTransaction')return transactionHistory;
   if(method==='getAccountInfo'&&[splitProgram,splitLoader].includes(args[0])){
     const executable=args[0]===splitProgram;
     const bytes=executable?Buffer.concat([Buffer.from([2,0,0,0]),bs58.decode(splitLoader)]):Buffer.concat([Buffer.alloc(45),splitBin]);
     if(!executable)bytes[0]=3;
     return {value:{owner:'BPFLoaderUpgradeab1e11111111111111111111111',executable,data:[bytes.toString('base64'),'base64']}};
   }
   if(method==='getFeeForMessage')return {value:5000};
   return rpc(method,args);
 };
 const makeGame=()=>handler(store,splitRpc,()=>now,referee,FEE_ADDRESS,program,splitProgram);
 game=makeGame();
 assert.equal((await board()).enabled,false);
 vm.airdrop(account('Referee').wallet,2000000n);
 game=makeGame();
 assert.equal((await board()).enabled,true);
 const mode='sol',stake=Stakes.min;
 async function pair(a,b){
   const room=(await call(a,'create',{mode,stake,login:login(a)})).id;
   const guest=await call(b,'join',{mode,stake,room,login:login(b)});
   assert.equal(guest.splitProgram,splitProgram);
   return guest;
 }
 async function submit(id,room,modify){
   const offer=await call(id,'preflight',{mode,room});
   let tx=getTransactionDecoder().decode(Buffer.from(offer.entry,'base64'));
   if(modify)tx=modify(tx);
   const {key,wallet}=account(id);
   assert.deepEqual(Object.keys(tx.signatures),[wallet]);
   const signed=encode({...tx,signatures:{[wallet]:sign(null,tx.messageBytes,key)}});
   const payment={mode,room,blockhash:offer.fundingId,signed};
   const pending=await call(id,'sign',payment);
   assert.equal(pending.entryStates[pending.seat],'pending');
   return payment;
 }
 // Verify real-world wallet mutations (priority fee > 0.0001 SOL, Lighthouse guard,
 // v0 encoding and wallet-refreshed blockhash) are accepted by submitEntry.
 {
   const {getCompiledTransactionMessageEncoder}=load('@solana/transaction-messages');
   const {validateEntryMessage}=require('../dist/transfers.cjs');
   const wRoom=await pair('Wally','Wendy');
   const offer=await call('Wendy','preflight',{mode,room:wRoom.id});
   const orig=getTransactionDecoder().decode(Buffer.from(offer.entry,'base64'));
   const msg=getCompiledTransactionMessageDecoder().decode(orig.messageBytes);
   const budgetIdx=msg.staticAccounts.length;
   msg.staticAccounts.push('ComputeBudget111111111111111111111111111111');
   const lhIdx=msg.staticAccounts.length;
   msg.staticAccounts.push('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95');
   msg.header.numReadonlyNonSignerAccounts+=2;
   const priceData=Buffer.alloc(9);priceData[0]=3;priceData.writeBigUInt64LE(500000n,1);
   msg.instructions.unshift({programAddressIndex:budgetIdx,accountIndices:[],data:priceData});
   msg.instructions.push({programAddressIndex:lhIdx,accountIndices:[0],data:Buffer.from([4,0,1,0])});
   const v0Bytes=getCompiledTransactionMessageEncoder().encode({...msg,version:0,addressTableLookups:[]});
   validateEntryMessage(orig,v0Bytes);
   const freshHash=account('FreshBlockhash').wallet;
   const refreshedBytes=getCompiledTransactionMessageEncoder().encode({...msg,version:0,addressTableLookups:[],lifetimeToken:freshHash});
   assert.throws(()=>validateEntryMessage(orig,refreshedBytes),/Wrong escrow/);
   assert.equal(validateEntryMessage(orig,refreshedBytes,{allowBlockhashChange:true}).blockhash,freshHash);
   // Verify submitEntry checks isBlockhashValid for wallet-refreshed blockhashes.
   let blockhashValidResult=false;
   const checkGame=handler(store,async(method,args)=>{
     if(method==='isBlockhashValid'){
       assert.equal(args[0],freshHash);
       return {value:blockhashValidResult};
     }
     return splitRpc(method,args);
   },()=>now,referee,FEE_ADDRESS,program,splitProgram);
   const {key:wKey,wallet:wWallet}=account('Wendy');
   const refreshedWire=encode({messageBytes:refreshedBytes,signatures:{[wWallet]:sign(null,refreshedBytes,wKey)}});
   await assert.rejects(checkGame({action:'sign',mode,room:wRoom.id,blockhash:offer.fundingId,signed:refreshedWire},'Wendy'),/Entry expired/);
   blockhashValidResult=true;
   // Also confirm an unmodified ComputeBudget-only fee above 0.0001 SOL passes LiteSVM end to end.
   const cbMsg=getCompiledTransactionMessageDecoder().decode(orig.messageBytes);
   const cbIdx=cbMsg.staticAccounts.length;
   cbMsg.staticAccounts.push('ComputeBudget111111111111111111111111111111');
   cbMsg.header.numReadonlyNonSignerAccounts++;
   cbMsg.instructions.unshift({programAddressIndex:cbIdx,accountIndices:[],data:priceData});
   const cbBytes=getCompiledTransactionMessageEncoder().encode(cbMsg);
   const cbWire=encode({messageBytes:cbBytes,signatures:{[wWallet]:sign(null,cbBytes,wKey)}});
   const cbRes=await checkGame({action:'sign',mode,room:wRoom.id,blockhash:offer.fundingId,signed:cbWire},'Wendy');
   assert.equal(cbRes.entryStates[1],'pending');
   const cbPaid=await checkGame({action:'status',mode,room:wRoom.id},'Wendy');
   assert.equal(cbPaid.entryStates[1],'paid');
   await call('Wally','cancel',{mode,room:wRoom.id}).catch(()=>{});
   now+=301000;vm.expireBlockhash();
   await tick();await tick();await tick();
   console.log('PASS wallet-added ComputeBudget (>0.0001 SOL), Lighthouse guard, v0 and refreshed blockhash validation');
 }
 const a='Jake',b='Jane',guest=await pair(a,b),room=guest.id;
 const house=rawBalance(FEE_ADDRESS),before=[balance(a),balance(b),txCount],fees=balance('Referee');
 const payment=await submit(b,room);
 blockHeight+=200;vm.expireBlockhash();now+=100000;
 game=makeGame();
 missingStatus=true;
 const delayed=await call(b,'status',{mode,room});
 assert.deepEqual(delayed.entryStates,['unpaid','pending']);
 transactionHistory={transaction:[payment.signed,'base64'],meta:{err:null}};
 const first=await call(b,'sign',payment);
 missingStatus=false;
 assert.deepEqual(first.entryStates,['unpaid','paid']);
 assert.equal(rawBalance(guest.escrow),stake);
 assert.equal(txCount,before[2]+1);
 assert.equal(first.phase,'sign');
 assert.equal(balance(b),before[1]-stake-5000);
 await submit(a,room);
 const play=await call(a,'status',{room,mode});
 assert.equal(play.phase,'play');
 assert.equal(rawBalance(guest.escrow),2*stake);
 assert.equal(balance(a),before[0]-stake-5000);
 now+=41000;
 await atBat(a,room,0,1);await atBat(b,room,0,0);
 const result=await call(a,'status',{mode,room});
 assert.equal(result.phase,'final');assert.equal(result.winner,0);assert(!result.paid);
 assert.equal(result.turnProof.guestFunding,first.entryPayments[1]);
 assert.equal(result.turnProof.splitProgram,splitProgram);
 await assert.rejects(call(a,'prepareClaim',{mode,room}),/automatically/);
 now=guest.refundAt-86100000+1000;vm.expireBlockhash();
 game=makeGame();
 await tick();await tick();await tick();
 assert(book().rooms[room].paid);
 assert.equal(txCount,before[2]+3);
 assert.equal(rawBalance(guest.escrow),0);
 assert.equal(balance(a),before[0]-stake-5000+Stakes.terms(stake).prize);
 assert.equal(balance(b),before[1]-stake-5000);
 assert.equal(rawBalance(FEE_ADDRESS),house+Stakes.terms(stake).house);
 assert.equal(balance('Referee'),fees-5000);
 console.log('PASS two independent wallets, different blockhashes, server restarts, signed turns and one automatic offline winner payout');
 const lone=await pair('Finn','Jill'),original=balance('Jill'),sent=txCount;
 await submit('Jill',lone.id);
 await tick();
 assert.equal(rawBalance(lone.escrow),stake);
 // The other wallet submitted a signed wire but preflight never let it land.
 // Its absence in finalized history must not keep Jill's stake locked.
 offline=true;
 try{await submit('Finn',lone.id)}finally{offline=false}
 assert.equal(book().rooms[lone.id].entries[0].finalized,undefined);
 blockHeight+=200;
 now+=301000;vm.expireBlockhash();
 await tick();await tick();await tick();
 assert(book().rooms[lone.id].refunded);
 assert.equal(balance('Jill'),original-5000);
 assert.equal(txCount,sent+2);
 assert.equal(rawBalance(lone.escrow),0);
 assert.equal(rawBalance(FEE_ADDRESS),house+Stakes.terms(stake).house);
 assert.equal(balance('Referee'),fees-10000);
 console.log('PASS solo guest receives full automatic refund, no house cut or claim prompt');
 }
})().catch(e=>{console.error(e);process.exitCode=1});
