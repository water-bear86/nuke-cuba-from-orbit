'use strict';
// Offline worker and refund-route tests. No external RPC or live signatures.
const assert=require('node:assert/strict');
const {mock}=require('node:test');
const {generateKeyPairSync}=require('node:crypto');
const {league,BOOK,empty}=require('../dist/crown.cjs');
const {call}=require('../dist/orbital.js');
const {results}=require('../dist/results.cjs');
const {escrow,rpc,GENESIS,FEE_ADDRESS}=require('../dist/transfers.cjs');
const start=1_800_000_000_000;

function fixture(){
  let now=start;
  const state={...empty(),program:'fixture',referee:'judge',houseAddress:'fees'};
  const calls=[];
  const store={
    async read(key){assert.equal(key,BOOK);return structuredClone(state)},
    async update(key,fn){
      const next=await fn(await this.read(key));
      Object.assign(state,structuredClone(next));
      return next;
    }
  };
  const settlement=(room,seat,time)=>call('rules.settlement',{...room,seat,now:time});
  const bank={
    program:state.program,referee:state.referee,house:state.houseAddress,
    async offer(room,i,time){
      assert.equal(settlement(room,i,time),3);
      return {wire:'refund-fixture',op:3};
    },
    claim(room,i,time,signed){
      assert.equal(settlement(room,i,time),3);
      assert.equal(room.offers[i].op,3);
      assert.equal(signed,'approved-refund');
      room.payout={sig:'refund-'+room.id,op:3};
    },
    async advance(tx){
      calls.push(tx.sig);
      return tx.sig.startsWith('unresolved')?'pending':'paid';
    }
  };
  function add(i){
    const id=i.toString(16).padStart(24,'0');
    return state.rooms[id]={id,mode:'sol',phase:'final',stake:10_000_000,deposit:'funding-'+id,
      winner:i%2,players:[{id:'one',wallet:'alice',name:'Alice'},{id:'two',wallet:'bob',name:'Bob'}],
      refundAt:start+3600000,expires:start+86400000};
  }
  const run=league(store,bank,()=>now);
  return {run,add,state,store,bank,calls,advance:ms=>{now+=ms}};
}

async function settlementProgress(){
  const {run,add,state,bank}=fixture();
  const secret=generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64');
  bank.advance=escrow(rpc,secret,FEE_ADDRESS,'77BX7ZKtBoeBmecYFcJq1HmEdoQGA3J8AmsLqqVw7P6M').advance;
  const diagnostic=[],wires=[];
  const tx={sig:'fixture-signature',wire:'fixture-wire',hash:{lastValidBlockHeight:123}};
  const funding=add(1),payout=add(2),refund=add(3);
  Object.assign(funding,{phase:'confirm',funding:tx});
  delete funding.winner;delete funding.deposit;
  payout.payout={...tx,op:1};
  refund.payout={...tx,op:3};
  const status=(r,id='one')=>run({mode:'sol',action:'status',room:r.id},id);
  const marker='fixture-sensitive-error';
  let mode='preflight';
  const log=mock.method(console,'error',(...args)=>diagnostic.push(args));
  const http=mock.method(globalThis,'fetch',async(_,options)=>{
    const {method,params}=JSON.parse(options.body);
    const reply=result=>Response.json({result});
    switch(method){
      case 'getGenesisHash':return reply(GENESIS);
      case 'getSignatureStatuses':{
        if(mode==='timeout')throw new DOMException(marker,'TimeoutError');
        if(mode==='confirmed'||mode==='finalized')return reply({value:[{confirmationStatus:mode,err:null}]});
        return reply({value:[null]});
      }
      case 'getBlockHeight':return reply(mode==='expired'?124:100);
      case 'sendTransaction':
        wires.push(params[0]);
        if(mode==='preflight')return Response.json({error:{code:-32002,message:marker,data:{logs:[marker]}}});
        if(mode==='busy')return new Response(marker,{status:429});
        return reply(tx.sig);
      default:assert.fail('Unexpected RPC');
    }
  });
  try{
    const waiting=await status(funding);
    assert.equal(waiting.phase,'confirm');
    assert.equal(waiting.settlementStatus,'retrying');
    assert.equal((await status(funding,'spectator')).settlementStatus,undefined);
    assert.equal(state.rooms[funding.id].settlementStatus,undefined);
    assert.equal(state.rooms[funding.id].funding.wire,tx.wire);
    assert(!JSON.stringify(waiting).includes(marker));
    mode='busy';
    assert.equal((await status(payout)).settlementStatus,'retrying');
    mode='timeout';
    assert.equal((await status(refund)).settlementStatus,'retrying');
    assert.deepEqual(diagnostic,[
      ['Mainnet settlement pending','funding','send','preflight'],
      ['Mainnet settlement pending','funding','send','preflight'],
      ['Mainnet settlement pending','payout','send','rate-limit'],
      ['Mainnet settlement pending','refund','status','timeout']
    ]);
    mode='sent';
    assert.equal((await status(funding)).settlementStatus,'confirming');
    mode='confirmed';
    assert.equal((await status(payout)).settlementStatus,'confirming');
    assert.equal(state.house,0);
    mode='finalized';
    const done=await status(payout);
    assert.equal(done.paid,tx.sig);
    assert.equal(done.settlementStatus,undefined);
    assert.equal(state.house,600000);
    mode='expired';
    const closed=await status(funding);
    assert.equal(closed.phase,'closed');
    assert.equal(closed.settlementStatus,undefined);
    assert.deepEqual(wires,[tx.wire,tx.wire,tx.wire,tx.wire]);
  }finally{http.mock.restore();log.mock.restore()}
}

async function delayedSignatures(){
  const {run,add,state,calls,advance}=fixture();
  const ids=Array.from({length:16},(_,i)=>{
    const room=add(i);
    room.payout={op:room.winner+1,sig:(i<8?'unresolved-':'finalized-')+i};
    return room.id;
  });
  const tick=()=>run({action:'tick'},'cron');
  await tick();
  assert.equal(calls.length,8);
  assert.equal(state.house,0);
  advance(60000);
  await tick();
  assert.equal(new Set(calls).size,16);
  ids.forEach((id,i)=>{
    const r=state.rooms[id];
    if(i<8){
      assert.equal(r.payout.sig,'unresolved-'+i);
      assert.equal(r.paid,undefined);
    }else{
      assert.equal(r.paid,'finalized-'+i);
      assert.equal(r.payout,undefined);
    }
  });
  assert.equal(state.house,8*600000);
  await tick();
  assert.equal(state.house,8*600000,'Cron cannot repeat a finalized settlement');
  const first=state.rooms[ids[0]];
  first.payout.sig='finalized-0';
  await run({action:'status',room:first.id,mode:'sol'},'one');
  assert.equal(state.rooms[first.id].paid,'finalized-0','A direct status check processes its own room');
}

async function overlappingPolls(){
  const secret=generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64');
  const history=[],sent=[];
  let broken=false;
  async function request(method,params){
    if(method==='getGenesisHash')return GENESIS;
    if(method==='getSignatureStatuses'){
      history.push(params);
      return {value:broken?[]:params[0].map(sig=>sig==='A'?{confirmationStatus:'finalized',err:null}:null)};
    }
    if(method==='getBlockHeight')return 9;
    if(method==='sendTransaction'){sent.push(params[0]);return 'B'}
    assert.fail(method);
  }
  const bank=escrow(request,secret,FEE_ADDRESS,'77BX7ZKtBoeBmecYFcJq1HmEdoQGA3J8AmsLqqVw7P6M');
  const room={id:'duel',splitProgram:'split'};
  const check=i=>bank.advance({sig:i?'B':'A',wire:'wire'+i,hash:{lastValidBlockHeight:100}},room,i);
  assert.deepEqual(await Promise.all([check(0),check(1),check(1),check(0)]),['paid','pending','pending','paid']);
  assert.deepEqual(history,[[['A','B'],{searchTransactionHistory:false}]]);
  assert.deepEqual(sent,['wire1']);
  broken=true;
  const unavailable=await Promise.allSettled([check(0),check(1)]);
  assert(unavailable.every(x=>x.status==='rejected'&&x.reason.stage==='status'));
  assert.deepEqual(sent,['wire1']);
  broken=false;
  assert.equal(await check(0),'paid');
  assert.equal(history.length,3);
  console.log('PASS overlapping polls check both seats once, preserve positions and reject incomplete RPC replies');
}

async function incompleteHistory(){
  const {run,add,state,store,advance,calls}=fixture();
  const room=add(2);
  Object.assign(room,{scoring:3,played:[{seed:17,inputs:[[],[]]}],attestations:[]});
  const ask=(action,fields={})=>run({room:room.id,mode:'sol',action,...fields},'two');
  await assert.rejects(ask('status'),/proof mismatch/i);
  assert.equal(calls.length,0);
  advance(3600000);
  const view=await ask('status');
  assert.equal(view.canRefund,true);
  assert.equal(view.receipt,undefined);
  assert.equal(view.turnProof,undefined);
  const archive=results(store);
  const offer=await archive.present(await ask('prepareClaim'));
  assert.equal(offer.claim,'refund-fixture');
  const done=await archive.present(await ask('claim',{signed:'approved-refund'}));
  assert.equal(done.refunded,'refund-'+room.id);
  assert.equal(done.paid,undefined);
  assert.equal(done.trophyQueued,undefined);
  assert.equal(done.receipt,undefined);
  assert.equal(state.house,0);
  assert.deepEqual(calls,['refund-'+room.id]);
  await ask('claim',{signed:'approved-refund'});
  assert.equal(calls.length,1);
}

(async()=>{
  let response={result:null};
  const fake=mock.method(globalThis,'fetch',async()=>Response.json(response));
  try{
    assert.equal(await rpc('getTransaction',['absent']),null);
    await assert.rejects(rpc('getBlockHeight',[]),/unavailable/);
    response={error:{code:-32005},result:null};
    await assert.rejects(rpc('getTransaction',['error']),/unavailable/);
    response={};
    await assert.rejects(rpc('getTransaction',['missing']),/unavailable/);
  }finally{fake.mock.restore()}
  await delayedSignatures();
  await overlappingPolls();
  await incompleteHistory();
  await settlementProgress();
  console.log('PASS private retry and confirmation status, safe diagnostics, cron rotation, accounting and refund despite incomplete evidence');
})().catch(e=>{console.error(e);process.exitCode=1});
