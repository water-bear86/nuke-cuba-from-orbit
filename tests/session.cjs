'use strict';
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign,randomBytes}=require('node:crypto');
const bs58=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'))('bs58').default;
const {league}=require('../dist/crown.cjs');
const {call:engine}=require('../dist/orbital.js');
const stake=10_000_000;
let now=1_800_000_000_000,book,emptyWallet;
const checks=[],short=new Set();
let unavailable;
const store={async read(){return structuredClone(book)},async update(key,fn){book=await fn(await this.read());return book}};
const fee=player('HOUSE'),referee=player('REF'),program=player('ESCROW');
const run=league(store,{
  house:fee.wallet,referee:referee.wallet,program:program.wallet,
  async ready(){},async lobbyReady(){},
  async checkFunds(wallet){
    checks.push(wallet);
    if(wallet===unavailable)throw Object.assign(Error('RPC unavailable'),{status:503});
    if(wallet===emptyWallet||short.has(wallet))throw Object.assign(Error('Insufficient SOL'),{status:409});
  },
  async prepare(){},async latest(){return {blockhash:'mock'}},entry(){return 'mock'},
  async offer(room,seat,now){
    const op=engine('rules.settlement',{...room,seat,now});
    return {op,wire:'mock-'+op+'-'+room.players[seat].wallet};
  },
  claim(room,seat,now,signed){
    const op=engine('rules.settlement',{...room,seat,now});
    assert.equal(room.offers[seat].op,op);
    assert.equal(signed,room.offers[seat].wire);
    room.payout={sig:'test-receipt',op};
  },
  async advance(tx){return tx.sig==='test-receipt'?'paid':'pending'}
},()=>now);
function player(name,pair=generateKeyPairSync('ed25519')){
  const id=randomBytes(32).toString('hex');
  const wallet=bs58.encode(pair.publicKey.export({type:'spki',format:'der'}).subarray(-32));
  const turnKey=bs58.encode(generateKeyPairSync('ed25519').publicKey.export({format:'der',type:'spki'}).subarray(-32));
  const call=(action,data)=>run({action,turnKey,...data},id);
  const login=()=>{
    const msg=Buffer.from('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+id+'\n'+now);
    return {wallet,time:now,signature:sign(null,msg,pair.privateKey).toString('base64')};
  };
  return {wallet,call,login,connect:()=>call('presence',{name,login:login()}),newBrowser:()=>player(name,pair)};
}

async function recoveredSeats(){
  const one=player('First'),two=player('Second'),other=player('First');
  await one.connect();
  const target=(await two.connect()).me.id;
  const {id:room}=await one.call('challenge',{stake,target});
  await two.call('join',{room,stake});
  const reborn=one.newBrowser(),second=two.newBrowser();
  await other.connect();
  const before=structuredClone(book.rooms[room].players);
  const recover=async user=>(await user.connect()).own;
  assert.deepEqual(await recover(reborn),[],'A signed wallet alone cannot approve the original entry');
  await assert.rejects(reborn.call('status',{room}),{status:403});
  await assert.rejects(other.call('status',{room,sessionWallet:one.wallet}),{status:403});
  const edit=values=>Object.assign(book.rooms[room],values);
  edit({phase:'confirm',funding:{wire:'funding-wire',sig:'funding-sig',sigs:['first','second']}});
  emptyWallet=one.wallet;
  const waiting=await recover(reborn);
  assert.equal(waiting[0].id,room);assert.equal(waiting[0].recovered,true);
  assert.equal(waiting[0].seat,0);
  const restricted=await reborn.call('heartbeat');
  assert.equal(restricted.session.recoveryOnly,true);
  assert.equal(restricted.me,null);
  assert(!Object.values(book.online).some(p=>p.wallet===one.wallet));
  delete book.rooms[room].funding;
  edit({phase:'play',deposit:'funding-sig',seed:42,refundAt:now+86_400_000});
  const live=await reborn.call('status',{room});
  assert.equal(live.recovered,true);assert.equal(live.seat,0);
  assert.equal(live.turn,undefined);assert.equal(live.turnKeys,undefined);
  assert.equal((await one.call('status',{room})).turn.index,0);
  for(const action of ['sign','preflight','pitch','swing','cancel']){
    await assert.rejects(reborn.call(action,{room}),{status:403});
  }
  assert.equal((await other.call('board')).own.length,0);
  assert.deepEqual(book.rooms[room].players,before);
  edit({phase:'final',ended:now,winner:0,expires:now+3*86_400_000});
  await assert.rejects(reborn.call('create',{stake}),/Insufficient SOL/);
  const receipt=(await reborn.call('board')).latest[0];
  assert.equal(receipt.recovered,true);assert.equal(receipt.settlement,'claim');
  const guest=(await second.connect()).latest[0];
  assert.equal(guest.seat,1);assert.equal(guest.settlement,undefined);
  edit({payout:{sig:'pending',op:1}});
  assert.equal((await reborn.call('board')).latest[0].settlement,'pending');
  delete book.rooms[room].payout;
  await assert.rejects(second.call('prepareClaim',{room}),/Only the winner/);
  await assert.rejects(other.call('prepareClaim',{room,sessionWallet:one.wallet}),{status:403});
  await reborn.call('offline');
  await assert.rejects(reborn.call('prepareClaim',{room}),{status:403});
  now=(await reborn.connect()).session.until;
  assert.deepEqual((await reborn.call('board')).latest,[]);
  await assert.rejects(reborn.call('prepareClaim',{room}),{status:403});
  await reborn.connect();
  const offer=await reborn.call('prepareClaim',{room});
  assert.equal(offer.claim,'mock-1-'+one.wallet);
  const paid=await reborn.call('claim',{room,signed:offer.claim});
  assert.equal(paid.paid,'test-receipt');
  assert.equal((await reborn.call('board')).latest[0].settlement,undefined);
  await assert.rejects(one.newBrowser().connect(),/Insufficient SOL/);
  emptyWallet=undefined;
  const refundId=randomBytes(12).toString('hex');
  book.rooms[refundId]={...book.rooms[room],id:refundId,refundAt:now,paid:undefined};
  assert.equal((await second.connect()).latest.find(r=>r.id===refundId).settlement,'refund');
  const refund=await second.call('prepareClaim',{room:refundId});
  assert.equal(refund.claim,'mock-3-'+two.wallet);
  assert.equal((await second.call('claim',{room:refundId,signed:refund.claim})).refunded,'test-receipt');
  console.log('PASS recovered funded seats, original turn authority, winner claim, refund, sign-out and expiry');
}
(async()=>{
  const a=player('ALICE'),b=player('BOB'),stranger=player('OTHER');
  assert.equal((await stranger.call('board')).feeWallet,fee.wallet);
  for(const [role,reason] of [[fee,/fee wallet/],[referee,/referee wallet/],[program,/program address/]]){
    await assert.rejects(role.connect(),reason);
    await assert.rejects(role.call('create',{stake,name:'TEST',login:role.login()}),reason);
  }
  assert.equal(checks.length,0);
  const until=now+43_200_000;
  const first=await a.connect();await b.connect();
  assert.equal(first.feeWallet,fee.wallet);
  assert.deepEqual(first.session,{name:'ALICE',wallet:a.wallet,until});
  const publicView=await stranger.call('board');
  assert.equal(publicView.feeWallet,fee.wallet);
  for(const secret of [referee.wallet,program.wallet])assert(!JSON.stringify(publicView).includes(secret));
  assert.equal(publicView.session,null);assert(!JSON.stringify(publicView).includes(a.wallet));
  await assert.rejects(stranger.call('create',{stake}),{status:401});
  await assert.rejects(a.call('create',{stake,sessionWallet:b.wallet}),{status:403});
  await assert.rejects(a.call('create',{stake,name:'BOB'}),{status:403});
  now+=91_000;
  assert.equal((await a.call('board')).me,null);
  const restored=await a.call('heartbeat');
  assert.equal(restored.feeWallet,fee.wallet);
  assert(restored.me);assert.equal(restored.session.until,until);
  const target=(await b.call('heartbeat')).me.id;
  emptyWallet=a.wallet;
  await assert.rejects(a.call('challenge',{target,stake}),{status:409});
  emptyWallet=null;
  const room=(await a.call('challenge',{target,stake,sessionWallet:a.wallet})).id;
  const match=await b.call('join',{room,stake});
  assert.equal(match.phase,'sign');assert.deepEqual(checks.slice(-2),[a.wallet,b.wallet]);
  assert.equal((await b.call('offline')).session,null);
  assert.equal((await b.call('heartbeat')).me,null);
  now=until;
  const expired=await a.call('heartbeat');
  assert.equal(expired.me,null);assert.equal(expired.session,null);
  await assert.rejects(a.call('create',{stake}),{status:401});
  async function queue(p,entry=stake,match=true){
    await p.connect();
    return p.call('create',{stake:entry,match});
  }
  const ordinary=await queue(player('PUBLIC'),stake,false);
  assert.equal(ordinary.queued,false);
  const firstOffer=await queue(a);
  assert.equal(firstOffer.queued,true);assert.equal(firstOffer.phase,'open');
  const otherSize=await queue(stranger,stake*2);
  assert.equal(otherSize.phase,'open');
  now++;
  const sameName=await queue(player('ALICE'));
  assert.equal(sameName.phase,'open');
  const paired=await queue(b);
  assert.equal(paired.id,firstOffer.id);assert.equal(paired.seat,1);
  assert.equal(paired.phase,'sign');assert.equal(paired.queued,true);
  assert.deepEqual(checks.slice(-2),[a.wallet,b.wallet]);
  assert.equal((await a.call('status',{room:paired.id})).phase,'sign');
  const board=await player('WATCH').call('board');
  assert.deepEqual(board.open.map(x=>x.id),[sameName.id,otherSize.id,ordinary.id]);
  assert.deepEqual(board.open.map(x=>x.queued),[true,true,false]);
  // Simulate a competing cancellation winning the first conditional write.
  const next=player('NEXT');
  await next.connect();
  const update=store.update;
  store.update=async function(key,fn){
    const discarded=await fn(await this.read());
    assert.equal(discarded.rooms[sameName.id].phase,'sign');
    book.rooms[sameName.id].phase='closed';
    return update.call(this,key,fn);
  };
  const retried=await next.call('create',{stake,match:true});
  store.update=update;
  assert.notEqual(retried.id,sameName.id);assert.equal(retried.phase,'open');
  assert.equal(retried.seat,0);assert.equal(retried.players[0].wallet,next.wallet);
  now=retried.expires;
  const afterExpiry=await queue(player('LATER'));
  assert.equal(afterExpiry.phase,'open');assert.notEqual(afterExpiry.id,retried.id);
  const head=player('HOST'),second=player('HOST'),guest=player('GUEST');
  const stale=await queue(head,stake*2),valid=await queue(second,stake*2);
  await guest.connect();
  const seek=()=>guest.call('create',{stake:stake*2,match:true});
  unavailable=head.wallet;
  await assert.rejects(seek(),{status:503,message:'RPC unavailable'});
  assert.equal(book.rooms[stale.id].phase,'open');
  unavailable=null;short.add(head.wallet);emptyWallet=guest.wallet;
  await assert.rejects(seek(),{status:409,message:'Insufficient SOL'});
  assert.equal(book.rooms[stale.id].phase,'open');
  emptyWallet=null;
  await assert.rejects(guest.call('join',{stake:stake*2,room:stale.id}),/Opponent no longer/);
  const recovered=await seek();
  assert.equal(recovered.id,valid.id);assert.equal(recovered.phase,'sign');
  assert.equal(book.rooms[stale.id].phase,'closed');
  assert.deepEqual(checks.slice(-4),[head.wallet,guest.wallet,second.wallet,guest.wallet]);
  assert(!JSON.stringify(recovered).includes(head.wallet));
  const staleGroup=[];
  for(let i=0;i<4;i++){
    const host=player('STALE');
    staleGroup.push(await queue(host,stake*3));
    short.add(host.wallet);
  }
  const fallback=await queue(player('NEW'),stake*3);
  assert.equal(fallback.phase,'open');assert.equal(fallback.seat,0);
  assert.deepEqual(staleGroup.map(r=>book.rooms[r.id].phase),['closed','closed','closed','open']);
  // A ranked link is an unlisted seat, with the same balance and identity
  // checks as a public duel. Existing queues must not consume either side.
  const host=player('LinkOwner'),invited=player('Slugger'),watch=player('Watcher');
  await host.connect();await invited.connect();await watch.connect();
  const privateStake=stake*4;
  const invite=()=>host.call('create',{stake:privateStake,linkOnly:true});
  for(const action of ['join','bid','challenge']){
    await assert.rejects(host.call(action,{stake:privateStake,linkOnly:true}),{status:400});
  }
  for(const bad of [{linkOnly:'true'},{linkOnly:true,match:true},{linkOnly:true,match:false}]){
    await assert.rejects(host.call('create',{stake:privateStake,...bad}),{status:400});
  }
  const waiting=await queue(player('QueueOne'),privateStake);
  const secret=await invite();
  assert.equal(secret.phase,'open');assert.equal(secret.queued,false);
  assert.equal(secret.linkOnly,true);assert.notEqual(secret.id,waiting.id);
  const mine=(await host.call('board')).own;
  assert.equal(mine.length,1);assert.equal(mine[0].id,secret.id);assert.equal(mine[0].linkOnly,true);
  const hidden=async p=>assert(!JSON.stringify(await p.call('board')).includes(secret.id));
  await hidden(watch);await hidden(invited);
  assert.equal((await queue(player('QueueTwo'),privateStake)).id,waiting.id);
  const unrelated=await queue(player('QueueThree'),privateStake);
  assert.equal(unrelated.phase,'open');assert.notEqual(unrelated.id,secret.id);
  const link={room:secret.id},take={...link,stake:privateStake};
  assert.equal((await host.call('status',link)).linkOnly,true);
  const preview=await invited.call('status',link);
  assert.equal(preview.linkOnly,true);assert.equal(preview.seat,-1);
  assert.equal(preview.terms.entry,privateStake);
  await assert.rejects(watch.call('cancel',link),{status:409});
  await assert.rejects(host.call('join',take),{status:409});
  await assert.rejects(invited.call('join',{...take,stake}),{status:409});
  emptyWallet=invited.wallet;
  await assert.rejects(invited.call('join',take),/Insufficient SOL/);
  emptyWallet=null;
  const accepted=await invited.call('join',take);
  assert.equal(accepted.phase,'sign');assert.equal(accepted.seat,1);assert.equal(accepted.linkOnly,true);
  assert.equal(accepted.entry,'mock');assert.deepEqual(checks.slice(-2),[host.wallet,invited.wallet]);
  await assert.rejects(watch.call('join',take),{status:409});
  await hidden(watch);
  const old=await watch.call('create',{stake:privateStake,linkOnly:true});
  now=old.expires;
  await assert.rejects(invited.call('join',{room:old.id,stake:privateStake}),{status:409});
  assert.equal((await watch.call('status',{room:old.id})).phase,'closed');
  await recoveredSeats();
  console.log('PASS ranked link privacy, queue isolation, stake, balance, expiry and first eligible guest');
  console.log('PASS wallet roles, private sessions, exact-stake queue, conditional retry, expiry, bounded skips and error propagation');
})().catch(e=>{console.error(e);process.exitCode=1});
