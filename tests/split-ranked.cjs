'use strict';
// Offline RPC fixture using the reviewed local binary and ephemeral signers.
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign}=require('node:crypto');
const load=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'));
const {compile,derive,FEE_ADDRESS,GENESIS}=load('./transfers.cjs');
const {getCompiledTransactionMessageDecoder,getCompiledTransactionMessageEncoder}=load('@solana/transaction-messages');
const {checkRanked}=load('./ranked-check.cjs');
const verifier=load('./mainnet-replay.cjs');
const bs58=load('bs58').default;
const turns=load('./turn-proof.cjs');
const {call}=load('./orbital.js');
const binary=require('node:fs').readFileSync(require('node:path').join(__dirname,
  '../escrow/split/target/sbpfv3-solana-solana/release/orbital_split.so'));
function pair(){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  return {wallet:bs58.encode(publicKey.export({format:'der',type:'spki'}).subarray(-32)),privateKey};
}
(async()=>{
  const [a,b,ref,x,y]=Array.from({length:5},pair);
  const program=pair().wallet,loader=pair().wallet,id='cd'.repeat(12),stake=10_000_000;
  const room={players:[{wallet:a.wallet,name:'Host'},{wallet:b.wallet,name:'Guest'}],
    mode:'sol',program,splitProgram:program,stake,refundAt:1800000000000,
    referee:ref.wallet,id,round:0,scoring:3,winner:1};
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
  function wire(op,signer,{replay=false,computePrice}={}){
    const {messageBytes}=compile(room,op,signer.wallet,{blockhash:pair().wallet,lastValidBlockHeight:100},{replay});
    const msg=getCompiledTransactionMessageDecoder().decode(messageBytes);
    if(computePrice!==undefined){
      const data=Buffer.alloc(9);
      data[0]=3;data.writeBigUInt64LE(computePrice,1);
      const budget='ComputeBudget111111111111111111111111111111';
      msg.instructions.unshift({programAddressIndex:msg.staticAccounts.length,accountIndices:[],data});
      msg.staticAccounts.push(budget);
      msg.header.numReadonlyNonSignerAccounts++;
    }
    const raw=getCompiledTransactionMessageEncoder().encode(msg);
    const sig=bs58.encode(sign(null,raw,signer.privateKey));
    const message={header:{numRequiredSignatures:1,numReadonlySignedAccounts:msg.header.numReadonlySignerAccounts,
      numReadonlyUnsignedAccounts:msg.header.numReadonlyNonSignerAccounts},
      accountKeys:msg.staticAccounts,recentBlockhash:msg.lifetimeToken,
      instructions:msg.instructions.map(ix=>({programIdIndex:ix.programAddressIndex,
        accounts:ix.accountIndices||[],data:bs58.encode(ix.data)}))};
    const fee=5000,principal=op===5?0:op===4?stake:2*stake;
    const preBalances=message.accountKeys.map(k=>k===room.escrow?principal:1e9);
    const postBalances=preBalances.slice();
    postBalances[0]-=fee;
    const add=(key,val)=>postBalances[message.accountKeys.indexOf(key)]+=val;
    if(op===2){add(room.escrow,-2*stake);add(b.wallet,19_400_000);add(FEE_ADDRESS,600_000)}
    else{add(room.escrow,stake);add(signer.wallet,-stake)}
    responses.set(sig,{version:'legacy',slot:op===4?222:op===5?111:333,transaction:{message,signatures:[sig]},
      meta:{err:null,fee,preBalances,postBalances,logMessages:replay?[
        'Program '+verifier.program+' invoke [1]',
        'Program log: 0x7, 0x0, 0x'+room.players[1].score.feet.toString(16)+', 0x0, 0x0',
        'Program '+verifier.program+' consumed 100 of 200000 compute units',
        'Program '+verifier.program+' success']:[]}});
    return sig;
  }
  const rpc=async(method,args)=>{
    if(method==='getGenesisHash')return GENESIS;
    if(method==='getAccountInfo'){
      const isProgram=args[0]===program;
      assert(isProgram||args[0]===loader);
      const buf=isProgram?Buffer.concat([Buffer.from([2,0,0,0]),bs58.decode(loader)]):Buffer.concat([Buffer.alloc(45),binary]);
      if(!isProgram)buf[0]=3;
      return {value:{owner:'BPFLoaderUpgradeab1e11111111111111111111111',executable:isProgram,data:[buf.toString('base64'),'base64']}};
    }
    assert.equal(method,'getTransaction');assert.equal(args[1].commitment,'finalized');
    return responses.get(args[0]);
  };
  // Deliberately fund the guest seat first. Finality of the host deposit
  // determines the earliest valid settlement slot for this game.
  room.guestDeposit=wire(5,b,{computePrice:1000n});
  room.deposit=wire(4,a);
  const {receipt}=call('league.summary',{room,id:'',now:0});
  const proof=turns.evidence(room,receipt);
  const payout=wire(2,ref);
  const verify=params=>checkRanked(proof.receiptDigest,{receipt,proof,payout,...params},rpc);
  const verified=await verify();
  assert.equal(verified.winnerWallet,b.wallet);
  assert.equal(verified.guestFunding,room.guestDeposit);
  assert.equal(verified.guestFundingSlot,111);
  assert.equal(verified.fundingSlot,222);
  assert.equal(verified.program,program);
  assert.equal((await verify({payout:null})).payoutSlot,null);
  const replay=wire(2,ref,{replay:true});
  assert.equal((await verify({payout:replay})).onChainReplay,verifier.program);
  const tx=responses.get(payout),idx=wallet=>tx.transaction.message.accountKeys.indexOf(wallet);
  tx.meta.preBalances[idx(room.escrow)]+=913;
  tx.meta.postBalances[idx(b.wallet)]+=913;
  await verify();
  tx.meta.postBalances[idx(b.wallet)]-=913;
  tx.meta.postBalances[idx(a.wallet)]+=913;
  await assert.rejects(verify(),/amounts/);
  tx.meta.postBalances[idx(a.wallet)]-=913;
  tx.meta.preBalances[idx(room.escrow)]-=913;
  responses.get(room.guestDeposit).slot=344;
  await assert.rejects(verify(),/another escrow/);
  responses.get(room.guestDeposit).slot=111;
  responses.get(room.guestDeposit).meta.postBalances[0]--;
  await assert.rejects(verify(),/amounts/);
  responses.get(room.guestDeposit).meta.postBalances[0]++;
  const excessive=wire(5,b,{computePrice:10000000n});
  await assert.rejects(verify({payout:null,proof:{...proof,guestFunding:excessive}}),/Wrong escrow/);
  binary[100]^=1;
  await assert.rejects(verify(),/reviewed build/);
  console.log('PASS independent payments, referee payout, dust, replay, finality order, fees and immutable binary pin');
})().catch(e=>{console.error(e);process.exitCode=1});
