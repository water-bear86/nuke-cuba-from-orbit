'use strict';
// Exercise the real league and wallet proofs. No RPC, external storage or transactions.
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign,randomBytes}=require('node:crypto');
const load=require('node:module').createRequire(require.resolve('../dist/showdown.cjs'));
const bs58=load('bs58').default;
const {league}=require('../dist/crown.cjs');
const {TURN}=require('../dist/rounds.cjs');
const stake=123_400_000;

function player(name){
  const pair=generateKeyPairSync('ed25519');
  const wallet=bs58.encode(pair.publicKey.export({type:'spki',format:'der'}).subarray(-32));
  const turnKey=bs58.encode(generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).subarray(-32));
  return {id:randomBytes(32).toString('hex'),wallet,key:pair.privateKey,name,turnKey};
}

function fixture(){
  let now=1_800_000_000_000;
  const records=new Map(),checks=[],unfunded=new Set(),authorized=[];
  const store={
    async read(key){return structuredClone(records.get(key))},
    async update(key,mutate){
      const updated=await mutate(await this.read(key));
      records.set(key,structuredClone(updated));
      return updated;
    }
  };
  const bank={
    house:player('House').wallet,program:player('Program').wallet,referee:player('Ref').wallet,
    async ready(){},async lobbyReady(){},
    async checkFunds(wallet,amount,host){
      checks.push([wallet,amount,host]);
      if(unfunded.has(wallet))throw Object.assign(Error('Insufficient test balance.'),{status:409});
      return {stake:amount,balance:10_000_000_000,required:amount+10_000,fees:10_000,reserve:0};
    },
    async prepare(r,time){r.escrow='Simulated';r.refundAt=time+86_400_000},
    async latest(){return {blockhash:'mock-blockhash',lastValidBlockHeight:999}},
    async height(){return 1},
    entry(){return 'mock-entry'},
    authorize(r,i){authorized.push(i);r.funding.sigs[i]='signed'}
  };
  const run=league(store,bank,()=>now);
  function login(session,signer=session){
    const msg=Buffer.from('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+session.id+'\n'+now);
    return {wallet:signer.wallet,time:now,signature:sign(null,msg,signer.key).toString('base64')};
  }
  const call=(who,action,fields={})=>run({mode:'sol',name:who.name,turnKey:who.turnKey,action,...fields},who.id);
  const board=who=>call(who,'board');
  const signed=(who,action,fields={})=>call(who,action,{login:login(who),...fields});
  const host=player('Fudel'),guest=player('Lada'),other=player('Lefty');
  async function invite(){
    await signed(guest,'presence');
    const view=await board(host);
    const rival=view.rivals.find(r=>r.name===guest.name);
    assert(rival,'Registered guest must be available to challenge');
    assert.notEqual(rival.id,guest.id);
    assert(!JSON.stringify(view.rivals).includes(guest.wallet));
    assert(!(await board(guest)).rivals.some(r=>r.id===rival.id));
    return signed(host,'challenge',{target:rival.id,stake});
  }
  return {host,guest,other,checks,unfunded,authorized,call,signed,board,login,invite,advance:ms=>{now+=ms}};
}

async function presenceWindow(){
  const {host,guest,call,signed,board,advance}=fixture();
  await signed(guest,'presence');
  advance(60_000);
  await call(guest,'heartbeat');
  advance(60_000);
  const rival=(await board(host)).rivals.find(r=>r.name===guest.name);
  assert(rival,'A heartbeat keeps a signed-in opponent visible');
  advance(31_000);
  assert(!(await board(host)).rivals.some(r=>r.id===rival.id));
  await assert.rejects(signed(host,'challenge',{stake,target:rival.id}));
}

async function distinctHandles(){
  const {host,guest,other,signed,board}=fixture();
  guest.name='fUdEL';
  await signed(guest,'presence');
  const target=(await board(host)).rivals[0].id;
  await assert.rejects(signed(host,'challenge',{target,stake}),/different player name/);
  const {id:room}=await signed(host,'create',{stake,match:true});
  await assert.rejects(signed(guest,'join',{room,stake}),/different player name/);
  const own=await signed(guest,'create',{stake,match:true});
  assert.notEqual(own.id,room);
  assert.equal(own.phase,'open');
  const paired=await signed(other,'create',{stake,match:true});
  assert.equal(paired.id,room);
  assert.deepEqual(paired.players.map(p=>p.name),[host.name,other.name]);
}

async function targetedDuel(){
  const {host,guest,other,checks,call,signed,board,login,invite}=fixture();
  await assert.rejects(call(other,'presence',{login:login(guest)}),/signature/i);
  const offer=await invite(),room=offer.id;
  assert.equal(offer.phase,'open');
  assert.deepEqual(checks.at(-1),[host.wallet,stake,true]);
  const mine=(await board(host)).own.find(r=>r.id===room);
  assert(mine.direct);
  const inbox=(await board(guest)).incoming;
  assert.equal(inbox.length,1);assert.equal(inbox[0].id,room);
  assert.equal(inbox[0].terms.entry,stake);assert(inbox[0].direct);
  const stranger=await board(other);
  assert(![...stranger.open,...stranger.incoming,...stranger.own].some(r=>r.id===room));
  await assert.rejects(call(other,'status',{room}),{status:403});
  await assert.rejects(call(other,'cancel',{room}));
  // Genuine proofs must still match both the receiving session and the invited wallet.
  await assert.rejects(signed(other,'join',{room,stake,login:login(other,guest)}));
  await assert.rejects(signed(guest,'join',{room,stake,login:login(guest,other)}));
  await assert.rejects(signed(guest,'join',{room,stake:stake+100_000}));
  const joined=await signed(guest,'join',{room,stake});
  assert.equal(joined.seat,1);assert.equal(joined.phase,'sign');
  assert.equal(joined.terms.entry,stake);assert.equal(joined.entry,'mock-entry');
  assert.equal((await call(host,'status',{room})).phase,'sign');
  assert.equal((await board(guest)).incoming.length,0);
  await assert.rejects(signed(other,'join',{room,stake}));
}

async function declineOrExpire(){
  for(const expire of [false,true]){
    const {host,guest,invite,call,signed,advance,board}=fixture();
    const {id:room}=await invite();
    if(expire)advance(TURN+1);
    else await call(guest,'cancel',{room});
    assert.equal((await board(guest)).incoming.length,0);
    assert.equal((await board(host)).own.length,0);
    await assert.rejects(signed(guest,'join',{room,stake}));
  }
}

async function fundedOffers(){
  const {host,guest,checks,unfunded,authorized,call,signed,board}=fixture();
  unfunded.add(host.wallet);
  await assert.rejects(signed(host,'create',{stake}),/Insufficient test balance/);
  assert.deepEqual(checks.at(-1),[host.wallet,stake,true]);
  assert.equal((await board(guest)).open.length,0);
  unfunded.clear();
  const {id:room}=await signed(host,'create',{stake});
  assert.equal((await board(guest)).open[0].id,room);
  assert.equal((await board(host)).open.length,0);
  unfunded.add(guest.wallet);
  await assert.rejects(signed(guest,'join',{room,stake}),/Insufficient test balance/);
  assert(checks.some(([wallet,n,hostSeat])=>wallet===guest.wallet&&n===stake&&!hostSeat));
  assert.equal((await board(guest)).open[0].id,room);
  unfunded.clear();
  const joined=await signed(guest,'join',{room,stake});
  assert.equal(joined.phase,'sign');
  assert.equal((await board(guest)).open.length,0);
  // A wallet may lose funds between matching and signing.
  const signData={room,blockhash:joined.fundingId,signed:'mock-signature'};
  unfunded.add(guest.wallet);
  await assert.rejects(call(guest,'sign',signData),/Insufficient test balance/);
  assert.deepEqual(authorized,[]);
  unfunded.clear();
  await call(guest,'sign',signData);
  assert.deepEqual(authorized,[1]);
}

(async()=>{
  await presenceWindow();
  await distinctHandles();
  await targetedDuel();
  await declineOrExpire();
  await fundedOffers();
  console.log('PASS Battleboard presence, targeted challenges, acceptance, privacy, decline, expiry and balance gates');
})().catch(err=>{console.error(err);process.exitCode=1});
