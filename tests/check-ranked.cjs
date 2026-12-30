'use strict';
// Offline simulation of getTransaction JSON, signed with test-only ephemeral keys.
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign}=require('node:crypto');
const load=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'));
const {compile,derive,FEE_ADDRESS,GENESIS}=load('./transfers.cjs');
const {getCompiledTransactionMessageDecoder,getCompiledTransactionMessageEncoder}=load('@solana/transaction-messages');
const verifier=load('./mainnet-replay.cjs');
const bs58=load('bs58').default;
const turns=load('./turn-proof.cjs');
const {call}=load('./orbital.js');
const {checkRanked}=require('../scripts/check-ranked.cjs');
const pair=()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  return {wallet:bs58.encode(publicKey.export({format:'der',type:'spki'}).subarray(-32)),privateKey};
};
(async()=>{
  const [a,b,ref,x,y]=Array.from({length:5},pair);
  const id='ab'.repeat(12),stake=10_000_000,players=[{wallet:a.wallet,name:'A1'},{wallet:b.wallet,name:'B2'}];
  const room={players,mode:'sol',program:'77BX7ZKtBoeBmecYFcJq1HmEdoQGA3J8AmsLqqVw7P6M',stake,
    refundAt:1800000000000,referee:ref.wallet,id,round:0,scoring:3,winner:1};
  room.escrow=await derive(room);
  turns.bind(room,{turnKey:x.wallet},0);
  turns.bind(room,{turnKey:y.wallet},1);
  const seed=turns.roundSeed(room,0);
  const pitch=call('game.pitch',{state:call('game.duel',{scoring:3,seed}),rolls:[]}).result;
  const ms=Math.round(pitch.duration*1000);
  const inputs=[Array(6).fill(null),[[ms,'bunt'],null,null,null,null,null]];
  room.played=[{seed,inputs}];
  room.attestations=[[x,y].map((key,seat)=>{
    const {feet,hr,hits}=call('game.score_round_v3',{seed,inputs:inputs[seat]});
    room.players[seat].score={feet,hr,hits};
    return inputs[seat].map((input,i)=>{
      const pitchId=(6*seat+i).toString(16).padStart(32,'0'),move=input?.[1]??null;
      const payload=JSON.stringify(['nuke-cuba-from-orbit/turn/v3',id,0,i,pitchId,move]);
      const time=1700000000000+4000*i;
      return [pitchId,move,time,time+(input?.[0]||2000),sign(null,Buffer.from(payload),key.privateKey).toString('base64')];
    });
  })];
  const responses=new Map();
  function wire(op,signers,replay=false){
    const {messageBytes}=compile(room,op,signers[0].wallet,{blockhash:pair().wallet,lastValidBlockHeight:100},{replay});
    const msg=getCompiledTransactionMessageDecoder().decode(messageBytes);
    const signatures=signers.map(k=>bs58.encode(sign(null,messageBytes,k.privateKey)));
    const message={header:{numRequiredSignatures:2,numReadonlySignedAccounts:msg.header.numReadonlySignerAccounts,
      numReadonlyUnsignedAccounts:msg.header.numReadonlyNonSignerAccounts},
      accountKeys:msg.staticAccounts,recentBlockhash:msg.lifetimeToken,
      instructions:msg.instructions.map(ix=>({programIdIndex:ix.programAddressIndex,
        accounts:ix.accountIndices||[],data:bs58.encode(ix.data)}))};
    const fee=10_000,preBalances=message.accountKeys.map(k=>k===room.escrow?(op?2*stake:0):1e9);
    const postBalances=preBalances.slice();
    postBalances[0]-=fee;
    const add=(key,val)=>postBalances[message.accountKeys.indexOf(key)]+=val;
    if(op){add(room.escrow,-2*stake);add(b.wallet,19_400_000);add(FEE_ADDRESS,600_000)}
    else{add(room.escrow,2*stake);add(a.wallet,-stake);add(b.wallet,-stake)}
    responses.set(signatures[0],{version:'legacy',slot:123+op,transaction:{message,signatures},
      meta:{err:null,fee,preBalances,postBalances,logMessages:replay?[
        'Program '+verifier.program+' invoke [1]',
        'Program log: 0x7, 0x0, 0x'+room.players[1].score.feet.toString(16)+', 0x0, 0x0',
        'Program '+verifier.program+' consumed 100 of 200000 compute units',
        'Program '+verifier.program+' success']:[]}});
    return signatures[0];
  }
  room.deposit=wire(0,[a,b]);
  const {receipt}=call('league.summary',{room,id:'',now:0});
  const proof=turns.evidence(room,receipt);
  const payout=wire(2,[b,ref]);
  const rpc=async(method,args)=>{
    if(method==='getGenesisHash')return GENESIS;
    assert.equal(method,'getTransaction');assert.equal(args[1].commitment,'finalized');
    return responses.get(args[0]);
  };
  const verify=params=>checkRanked(proof.receiptDigest,{receipt,proof,payout,...params},rpc);
  assert.equal((await verify()).winnerWallet,b.wallet);
  assert.equal((await verify({payout:null})).payoutSlot,null);
  const replay=wire(2,[b,ref],true);
  assert.equal((await verify({payout:replay})).onChainReplay,verifier.program);
  responses.get(replay).meta.logMessages[1]='Program log: 0x7, 0x9, 0x9, 0x0, 0x0';
  await assert.rejects(verify({payout:replay}),/log mismatch/);
  responses.get(replay).transaction.message.instructions[2].data=bs58.encode(Buffer.from('bad replay'));
  await assert.rejects(verify({payout:replay}),/Replay instruction/);
  const changed=structuredClone(proof);
  changed.turns[0][1][0][1]='left';
  await assert.rejects(verify({proof:changed}),/signature/);
  const tx=responses.get(payout);
  tx.meta.postBalances[0]--;
  await assert.rejects(verify(),/amounts/);
  tx.meta.postBalances[0]++;
  tx.transaction.message.instructions[1].data=bs58.encode(Buffer.from('incorrect memo'));
  await assert.rejects(verify(),/memo/);
  console.log('PASS independently checked funding, signatures, winner, payout, missing payout and tamper cases');
})().catch(e=>{console.error(e);process.exitCode=1});
