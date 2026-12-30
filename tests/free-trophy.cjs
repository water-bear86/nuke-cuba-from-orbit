'use strict';
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign,randomBytes}=require('node:crypto');
const load=require('node:module').createRequire(require.resolve('../dist/free-trophy.cjs'));
const {freeClaim}=load('./free-trophy.cjs');
const {FEE_ADDRESS}=load('./transfers.cjs');
const {submit,start,summary}=load('./rounds.cjs');
const Duel=load('./duel.js');
const bs58=load('bs58').default;
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const wallet=bs58.encode(publicKey.export({type:'spki',format:'der'}).subarray(-32));
const code='0123456789abcdef01234567',now=1_800_000_000_000;
const session=()=>randomBytes(32).toString('hex');
const winner=session(),loser=session();
function signed(text){return sign(null,Buffer.from(text),privateKey).toString('base64')}
function proof(time=now){
  const message='nukecubafromorbit.com\nClaim free match trophy. No transfer.\n'+code+'\n'+wallet+'\n'+time;
  return {room:code,wallet,time,signature:signed(message)};
}

(async()=>{
  const room={mode:'free',id:code,expires:now+30_000,players:[
    {name:'FIRST',id:loser},{name:'SECOND',id:winner}]};
  start(room,now-20_000);
  const game=new Duel(room.seed);
  const ms=Math.round(game.pitch().duration*1000);
  submit(room,0,{round:0,inputs:Array(6).fill(null)},now-100);
  submit(room,1,{round:0,inputs:[[ms,''],null,null,null,null,null]},now-50);
  assert.equal(room.winner,1);
  const grants=[];
  const offer=async data=>{grants.push(data);return {status:'pending'}};
  function claim({body={},id=winner,current=room,handler=offer}={}){
    return freeClaim({store:{async read(key){assert.equal(key,'room-'+code);return current}},
      id,body:{...proof(),...body},now,offer:handler});
  }
  for(const id of [loser,session(),null]){
    await assert.rejects(claim({id,body:{id:winner}}),{status:403});
  }
  for(const body of [
    {room:'../broken'},{room:'b'.repeat(24)},proof(now-120_000),proof(now+120_000),
    {time:String(now)},{time:now+1},{signature:'bad'},{signature:proof().signature.trimEnd()+' '},
    {wallet:'???'},{wallet:FEE_ADDRESS},{wallet:bs58.encode(generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).subarray(-32))},
    {signature:signed('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+winner+'\n'+now)},
  ])await assert.rejects(claim({body}),e=>[400,403].includes(e.status));
  for(const [field,status] of [
    [{mode:'sol'},404],[{id:'a'.repeat(24)},404],[{expires:now},410],[{expires:null},410],
    [{winner:null},409],[{ended:now+1},409],[{players:[room.players[1]]},409],[{played:undefined},409]
  ])await assert.rejects(claim({current:{...room,...field}}),{status});
  await assert.rejects(claim({current:null}),{status:404});
  await assert.rejects(claim({handler:null}),{status:503});
  assert.equal(grants.length,0);
  const result=await claim({body:{...proof(now-119_999),receipt:{winner:0},owner:FEE_ADDRESS}});
  assert.deepEqual(result,{status:'pending'});
  assert.deepEqual(grants,[{receipt:summary(room,winner,now).receipt,owner:wallet}]);
  assert(!JSON.stringify(grants).includes(winner));
  console.log('PASS free trophy requires winning session, signed wallet, fresh timestamp and a finished server receipt');
})().catch(e=>{console.error(e);process.exitCode=1});
