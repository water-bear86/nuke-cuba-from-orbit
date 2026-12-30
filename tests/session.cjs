'use strict';
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign,randomBytes}=require('node:crypto');
const bs58=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'))('bs58').default;
const {league}=require('../dist/crown.cjs');
const stake=10_000_000;
let now=1_800_000_000_000,book,emptyWallet;
const checks=[];
const store={async read(){return structuredClone(book)},async update(key,fn){book=await fn(await this.read());return book}};
const run=league(store,{
  async ready(){},async lobbyReady(){},
  async checkFunds(wallet){checks.push(wallet);if(wallet===emptyWallet)throw Object.assign(Error('Insufficient SOL'),{status:409})},
  async prepare(){},async latest(){return {blockhash:'mock'}},entry(){return 'mock'}
},()=>now);
function player(name){
  const id=randomBytes(32).toString('hex'),pair=generateKeyPairSync('ed25519');
  const wallet=bs58.encode(pair.publicKey.export({type:'spki',format:'der'}).subarray(-32));
  const call=(action,data)=>run({action,...data},id);
  const login=()=>{
    const msg=Buffer.from('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+id+'\n'+now);
    return {wallet,time:now,signature:sign(null,msg,pair.privateKey).toString('base64')};
  };
  return {wallet,call,connect:()=>call('presence',{name,login:login()})};
}
(async()=>{
  const a=player('ALICE'),b=player('BOB'),stranger=player('OTHER');
  const until=now+43_200_000;
  const first=await a.connect();await b.connect();
  assert.deepEqual(first.session,{name:'ALICE',wallet:a.wallet,until});
  const publicView=await stranger.call('board');
  assert.equal(publicView.session,null);assert(!JSON.stringify(publicView).includes(a.wallet));
  await assert.rejects(stranger.call('create',{stake}),{status:401});
  await assert.rejects(a.call('create',{stake,sessionWallet:b.wallet}),{status:403});
  await assert.rejects(a.call('create',{stake,name:'BOB'}),{status:403});
  now+=91_000;
  assert.equal((await a.call('board')).me,null);
  const restored=await a.call('heartbeat');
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
  console.log('PASS authenticated wallet sessions, private identity, heartbeat recovery, fresh balance checks, logout and absolute expiry');
})().catch(e=>{console.error(e);process.exitCode=1});
