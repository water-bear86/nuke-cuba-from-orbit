'use strict';
// Offline contention test. Use the real ranked transitions, storage adapter,
// wallet login and turn proofs. Only Blob and the escrow bank are fixtures.
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign,verify,randomBytes}=require('node:crypto');
const {setImmediate:yieldTurn}=require('node:timers/promises');
const {league,BOOK}=require('../dist/crown.cjs');
const {storage}=require('../dist/pvp-store.cjs');
const {call}=require('../dist/orbital.js');
const {terms}=require('../dist/stakes.js');
const {digest}=require('../dist/turn-proof.cjs');
const load=require('node:module').createRequire(require.resolve('../dist/crown.cjs'));
const bs58=load('bs58').default;
const {BlobPreconditionFailedError}=load('@vercel/blob');

function fakeBlob(){
  const path='pvp/preview-v2/'+BOOK+'.json';
  const counts={writes:0,conflicts:0};
  let body;
  const tag=()=>'"revision-'+counts.writes+'"';
  const api={
    BlobPreconditionFailedError,
    async get(key,options){
      assert.equal(key,path);
      assert.equal(options.access,'private');
      assert.equal(options.useCache,false);
      // Concurrent readers start from the same snapshot.
      return body?{stream:body,blob:{etag:tag()}}:null;
    },
    async head(key){assert.equal(key,path);return {etag:tag()}},
    async put(key,data,options){
      assert.equal(key,path);
      assert.equal(options.access,'private');
      assert.equal(options.ttlDays,undefined);
      assert.equal(options.allowOverwrite,!!options.ifMatch);
      if(body&&!options.ifMatch){
        counts.conflicts++;
        throw Error('Blob already exists');
      }
      if(options.ifMatch&&options.ifMatch!==tag()){
        counts.conflicts++;
        throw new BlobPreconditionFailedError();
      }
      body=data;
      counts.writes++;
      return {etag:tag()};
    }
  };
  return {store:storage(false,api,()=>yieldTurn()),counts};
}

function pair(){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const wallet=bs58.encode(publicKey.export({type:'spki',format:'der'}).subarray(-32));
  return {wallet,publicKey,sign:text=>sign(null,Buffer.from(text),privateKey).toString('base64')};
}
function player(name){
  return {...pair(),name,id:randomBytes(32).toString('hex'),turn:pair()};
}

async function main(){
  let now=1800000000000;
  const {store,counts}=fakeBlob();
  const games=Array.from({length:10},(_,i)=>({
    stake:10_000_000*(i+1),winner:i%2,players:[player('Host_'+i),player('Rival_'+i)]
  }));
  const seats=games.flatMap(game=>game.players.map((p,seat)=>({game,p,seat})));
  const keys=new Map(seats.map(({p})=>[p.wallet,p.publicKey]));
  const finalized=new Set();
  function verifySeat(r,i,text,sig){
    assert(verify(null,Buffer.from(text),keys.get(r.players[i].wallet),Buffer.from(sig,'base64')));
  }
  const bank={
    house:pair().wallet,referee:pair().wallet,program:pair().wallet,
    async lobbyReady(){},async ready(){},
    async checkFunds(wallet){assert(keys.has(wallet))},
    async prepare(r,time){r.escrow='fixture-'+r.id;r.refundAt=time+86400000},
    async latest(){return {blockhash:randomBytes(16).toString('hex'),lastValidBlockHeight:123}},
    async height(){return 10},
    entry:r=>'entry/'+r.id+'/'+r.stake+'/'+r.funding.hash.blockhash,
    authorize(r,i,signed){
      verifySeat(r,i,bank.entry(r),signed);
      r.funding.sigs[i]=signed;
      if(r.funding.sigs.every(Boolean)){
        r.funding.sig='deposit/'+r.id;
        r.funding.wire=bank.entry(r);
      }
    },
    async offer(r,i){
      assert.equal(r.winner,i);
      return {wire:'collect/'+r.id+'/'+r.players[i].wallet};
    },
    claim(r,i,time,signed){
      assert.equal(r.winner,i);
      verifySeat(r,i,r.offers[i].wire,signed);
      r.payout={op:i+1,sig:'payout/'+r.id,wire:r.offers[i].wire};
      delete r.offers;
    },
    async advance(tx){finalized.add(tx.sig);return 'paid'}
  };
  const run=league(store,bank,()=>now);
  const request=(p,action,fields={})=>run({action,name:p.name,mode:'sol',turnKey:p.turn.wallet,...fields},p.id);
  const all=fn=>Promise.all(seats.map(fn));
  const matches=fn=>Promise.all(games.map(fn));
  const status=({game,p})=>request(p,'status',{room:game.id});
  function checkView({game,p,seat},view,phase){
    assert.equal(view.id,game.id);
    assert.equal(view.terms.entry,game.stake);
    assert.equal(view.phase,phase);
    assert.equal(view.seat,seat);
    assert.equal(view.players[seat].wallet,p.wallet);
    assert.deepEqual(view.players.map(x=>x.name),game.players.map(x=>x.name));
    assert.deepEqual(view.turnKeys,game.players.map(x=>x.turn.wallet));
    assert.equal(view.escrow,'fixture-'+game.id);
  }
  await all(async({p})=>{
    const signature=p.sign('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+p.id+'\n'+now);
    const board=await request(p,'presence',{login:{wallet:p.wallet,time:now,signature}});
    assert.equal(board.session.wallet,p.wallet);
    assert.equal(board.session.name,p.name);
  });
  assert(counts.conflicts>0,'Expected simultaneous writers to collide');
  await matches(async game=>{
    const host=await request(game.players[0],'create',{stake:game.stake,match:true});
    assert.equal(host.phase,'open');
    game.id=host.id;
  });
  assert.equal(new Set(games.map(g=>g.id)).size,games.length);
  await matches(async game=>{
    const guest=await request(game.players[1],'create',{stake:game.stake,match:true});
    assert.equal(guest.id,game.id);
    assert.equal(guest.seat,1);
  });
  await all(async s=>{
    const view=await status(s);
    checkView(s,view,'sign');
    await request(s.p,'sign',{room:s.game.id,blockhash:view.fundingId,signed:s.p.sign(view.entry)});
  });
  const beforePoll=counts.writes;
  await all(async s=>{
    const view=await status(s);
    checkView(s,view,'play');
    assert.equal(view.payment,'deposit/'+s.game.id);
    assert.equal(view.turn.index,0);
  });
  assert.equal(counts.writes,beforePoll,'Read-only polls must leave the book untouched');

  for(let index=0;index<6;index++){
    const swings=await all(async({game,p,seat})=>{
      const args={room:game.id,round:0,index};
      const {turn}=await request(p,'pitch',args);
      assert.equal(turn.index,index);
      const {id:pitchId,start,ball}=turn.pitch;
      const move=index===0&&seat===game.winner?'bunt':null;
      const turnSignature=p.turn.sign(JSON.stringify(['nuke-cuba-from-orbit/turn/v3',game.id,0,index,pitchId,move]));
      return {p,time:start+Math.round(ball.duration*1000),data:{...args,pitchId,move,turnSignature}};
    });
    assert.equal(new Set(swings.map(s=>s.data.pitchId)).size,seats.length);
    // The request clock captures arrival before the shared store is read.
    swings.sort((a,b)=>a.time-b.time);
    await Promise.all(swings.map(({time,p,data})=>{
      now=time;
      return request(p,'swing',data);
    }));
    now+=1000;
  }
  await matches(async game=>{
    const p=game.players[game.winner],room=game.id;
    const view=await request(p,'prepareClaim',{room});
    assert.equal(view.claim,'collect/'+room+'/'+p.wallet);
    await request(p,'claim',{room,signed:p.sign(view.claim)});
  });
  await all(async s=>{
    const {game,p}=s,view=await status(s);
    checkView(s,view,'final');
    assert.equal(view.paid,'payout/'+game.id);
    assert.equal(view.payment,'deposit/'+game.id);
    assert.equal(view.winner,game.winner);
    assert.equal(call('receipt.verify',view.receipt).winner,game.winner);
    assert.equal(view.turnProof.receiptDigest,digest(view.receipt));
    assert.equal(view.turnProof.funding,view.payment);
    assert.deepEqual(view.turnProof.turnKeys,view.turnKeys);
    const board=await request(p,'board');
    assert.equal(board.session.wallet,p.wallet);
    assert.equal(board.session.name,p.name);
    assert.deepEqual(board.latest.map(r=>r.id),[game.id]);
    assert.equal(board.onlineCount,seats.length);
  });
  const book=await store.read(BOOK);
  assert.equal(book.total,games.length);
  assert.equal(finalized.size,games.length*2);
  assert.equal(Object.keys(book.sessions).length,seats.length);
  assert.equal(Object.keys(book.rooms).length,games.length);
  assert.equal(book.house,games.reduce((sum,g)=>sum+terms(g.stake).house,0));
  for(const {game,p,seat} of seats){
    assert.equal(book.rooms[game.id].players[seat].id,p.id);
    assert.equal(book.sessions[p.id].wallet,p.wallet);
    assert.equal(book.streaks[p.wallet]?.streak,seat===game.winner?1:undefined);
  }
  console.log('PASS',games.length,'parallel ranked matches,',seats.length,'signed users,',counts.conflicts,
    'simulated Blob conflicts recovered, isolated receipts and mock payouts');
}
main().catch(e=>{console.error(e);process.exitCode=1});
