'use strict';
// Public data only. This module cannot sign, transfer funds or submit a transaction.
const {createHash}=require('node:crypto');
const {call}=require('./orbital.js');
const {check,GENESIS,rpc,encode}=require('./transfers.cjs');
const {packRound,verifyGame}=require('./v3.cjs');
const bs58=require('bs58').default;
const example=require('./walkoff.json');
const program='3hWGiDjq4RtDDYADhALWMPoDfad9B1J4s3Hr19w5F1HH';
const dataAddress='gy3XhHdQ3zBarXpMzhHZaaeqjHDydb7dVtQUTskNxvF';
const binary='603a97044716ba9d92ee500aca311c18120002d3e147277883a8469054a870ac';
const demonstration='3McQXPjM4Z9Ys1cH6ZoFykcrq5EdRB6mXxT3LMwFNVbYGsCBhhPR84KyrpearwH7kXKrAuCgTCYQY9PF4pDVrSwc';
// Simulation needs a funded public address as the fee payer. No signature is made.
const payer='FFCA1gAiNetensrmWbTVUhWXyh3u3KERgpH4sNUbChhw';
const loader='BPFLoaderUpgradeab1e11111111111111111111111';

function instruction(rounds){
  const data=Buffer.concat([Buffer.from([7]),...rounds.map(packRound)]);
  return {programAddress:program,accounts:[{address:'11111111111111111111111111111111',role:0}],data};
}
function checkLogs(logs){
  const message='Unexpected replay log.';
  check(Array.isArray(logs)&&logs.length===4&&logs[0]==='Program '+program+' invoke [1]'&&
    logs[2].startsWith('Program '+program+' consumed ')&&logs[3]==='Program '+program+' success',message,503);
  const found=/^Program log: 0x7, 0x([a-f0-9]{1,4}), 0x([a-f0-9]{1,4}), 0x0, 0x0$/.exec(logs[1]);
  check(found,message,503);
  return found.slice(1).map(v=>parseInt(v,16));
}
async function simulate(rounds,request){
  const [genesis,info,head]=await Promise.all([request('getGenesisHash',[]),
    request('getAccountInfo',[dataAddress,{commitment:'confirmed',encoding:'base64'}]),
    request('getLatestBlockhash',[{commitment:'confirmed'}])]);
  const bytes=Buffer.from(info.value?.data?.[0]||'','base64');
  check(genesis===GENESIS&&info.value?.owner===loader&&bytes.length===45+7864&&bytes.readUInt32LE(0)===3&&
    createHash('sha256').update(bytes.subarray(45)).digest('hex')===binary,'Unknown verifier build.',503);
  const tx=verifyGame(program,payer,head.value,rounds);
  const {value,context}=await request('simulateTransaction',[encode(tx),{encoding:'base64',sigVerify:false,
    replaceRecentBlockhash:true,commitment:'confirmed',minContextSlot:info.context.slot}]);
  check(value?.err===null&&Number.isSafeInteger(context?.slot),'Simulation unavailable.',503);
  return {scores:checkLogs(value.logs),slot:context.slot};
}
function exhibition(ix){
  // The public finalized transaction and logs were fetched at slot 487758036.
  const {transaction,slot,err,logMessages}=require('./walkoff-transaction.json');
  const {accountKeys,instructions}=transaction.message,first=instructions[0];
  check(err===null&&transaction.signatures[0]===demonstration&&instructions.length===1&&
    accountKeys[first.programIdIndex]===program&&first.accounts.length===1&&
    accountKeys[first.accounts[0]]===ix.accounts[0].address&&bs58.encode(ix.data)===first.data,
    'Exhibition transaction mismatch.',409);
  return {scores:checkLogs(logMessages),signature:demonstration,slot};
}
async function mainnetReplay(receipt,digest,request=rpc){
  const demo=digest===example.digest;
  check((demo||receipt.scoring===3)&&['sol','free'].includes(receipt.mode)&&!receipt.forfeit&&receipt.rounds.length<=96,
    'This transcript uses local replay only.',422);
  const expected=call('game.score_v3',{rounds:receipt.rounds});
  const ix=instruction(receipt.rounds);
  // The exhibition has a finalized transaction. Ordinary matches use a fresh
  // simulation. This does not permanently publish player inputs to the chain.
  const result=demo?exhibition(ix):await simulate(receipt.rounds,request);
  check(result.scores.every((n,i)=>n===expected.scores[i]&&n===receipt.players[i].score.feet)&&
    expected.winner===receipt.winner,'Replay scores disagree.',409);
  return {digest,program,binary,scoring:3,kind:demo?'finalized':'simulation',...result,
    instruction:ix.data.toString('base64')};
}
module.exports={mainnetReplay,program,example,checkLogs,instruction};
