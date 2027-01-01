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
  function wire(op,signer,{replay=false,computePrice,computeLimit,loadedSize,lighthouse,v0=false,memoryGuard=false,unclosedMemory=false}={}){
    const {messageBytes}=compile(room,op,signer.wallet,{blockhash:pair().wallet,lastValidBlockHeight:100},{replay});
    const msg=getCompiledTransactionMessageDecoder().decode(messageBytes);
    const addReadonly=key=>{
      let i=msg.staticAccounts.indexOf(key);
      if(i<0){i=msg.staticAccounts.length;msg.staticAccounts.push(key);msg.header.numReadonlyNonSignerAccounts++}
      return i;
    };
    const addWritable=key=>{
      const insertAt=msg.staticAccounts.length-msg.header.numReadonlyNonSignerAccounts;
      msg.staticAccounts.splice(insertAt,0,key);
      for(const ix of msg.instructions){
        if(ix.programAddressIndex>=insertAt)ix.programAddressIndex++;
        if(ix.accountIndices)ix.accountIndices=ix.accountIndices.map(n=>n>=insertAt?n+1:n);
      }
      return insertAt;
    };
    if(computePrice!==undefined||computeLimit!==undefined||loadedSize!==undefined){
      const budgetIdx=addReadonly('ComputeBudget111111111111111111111111111111');
      if(loadedSize!==undefined){
        const data=Buffer.alloc(5);data[0]=4;data.writeUInt32LE(loadedSize,1);
        msg.instructions.unshift({programAddressIndex:budgetIdx,accountIndices:[],data});
      }
      if(computePrice!==undefined){
        const data=Buffer.alloc(9);data[0]=3;data.writeBigUInt64LE(computePrice,1);
        msg.instructions.unshift({programAddressIndex:budgetIdx,accountIndices:[],data});
      }
      if(computeLimit!==undefined){
        const data=Buffer.alloc(5);data[0]=2;data.writeUInt32LE(computeLimit,1);
        msg.instructions.unshift({programAddressIndex:budgetIdx,accountIndices:[],data});
      }
    }
    if(lighthouse){
      const lhIdx=addReadonly('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95');
      const accts=(lighthouse.accounts||[]).map(k=>k==='payer'?0:addReadonly(k));
      msg.instructions.push({programAddressIndex:lhIdx,accountIndices:accts,data:Buffer.from(lighthouse.data)});
    }
    if(memoryGuard||unclosedMemory){
      const memIdx=addWritable(pair().wallet);
      const lhIdx=addReadonly('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95');
      const sysIdx=msg.staticAccounts.indexOf('11111111111111111111111111111111');
      msg.instructions.unshift({programAddressIndex:lhIdx,accountIndices:[lhIdx,sysIdx,0,memIdx,0],data:Buffer.from([0,0,0,1])});
      msg.instructions.push({programAddressIndex:lhIdx,accountIndices:[memIdx,0],data:Buffer.from([6,0,1])});
      if(!unclosedMemory)msg.instructions.push({programAddressIndex:lhIdx,accountIndices:[lhIdx,0,memIdx],data:Buffer.from([1,0])});
    }
    const compiled=v0?{...msg,version:0,addressTableLookups:[]}:msg;
    const raw=getCompiledTransactionMessageEncoder().encode(compiled);
    const sig=bs58.encode(sign(null,raw,signer.privateKey));
    const message={header:{numRequiredSignatures:1,numReadonlySignedAccounts:compiled.header.numReadonlySignerAccounts,
      numReadonlyUnsignedAccounts:compiled.header.numReadonlyNonSignerAccounts},
      accountKeys:compiled.staticAccounts,recentBlockhash:compiled.lifetimeToken,
      ...(v0?{addressTableLookups:[]}:{}),
      instructions:compiled.instructions.map(ix=>({programIdIndex:ix.programAddressIndex,
        accounts:ix.accountIndices||[],data:bs58.encode(ix.data)}))};
    const fee=5000,principal=op===5?0:op===4?stake:2*stake;
    const preBalances=message.accountKeys.map(k=>k===room.escrow?principal:1e9);
    const postBalances=preBalances.slice();
    postBalances[0]-=fee;
    const add=(key,val)=>postBalances[message.accountKeys.indexOf(key)]+=val;
    if(op===2){add(room.escrow,-2*stake);add(b.wallet,19_400_000);add(FEE_ADDRESS,600_000)}
    else{add(room.escrow,stake);add(signer.wallet,-stake)}
    responses.set(sig,{version:v0?0:'legacy',slot:op===4?222:op===5?111:333,transaction:{message,signatures:[sig]},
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
  // Deliberately fund the guest seat first with realistic wallet modifications:
  // priority fee > 0.0001 SOL without explicit CU limit, plus Phantom Lighthouse guard.
  room.guestDeposit=wire(5,b,{computePrice:500000n,loadedSize:65536,lighthouse:{accounts:['payer'],data:[4,0,1,0,0,0]}});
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
  // Versioned v0 (no lookup tables) and paired Lighthouse MemoryWrite/MemoryClose guards are accepted.
  const v0Guarded=wire(5,b,{v0:true,computeLimit:250000,computePrice:1000000n,memoryGuard:true});
  assert.equal((await verify({payout:null,proof:{...proof,guestFunding:v0Guarded}})).guestFunding,v0Guarded);
  // Unclosed Lighthouse MemoryWrite and excessive priority fees (> 0.005 SOL) are rejected.
  const unclosed=wire(5,b,{unclosedMemory:true});
  await assert.rejects(verify({payout:null,proof:{...proof,guestFunding:unclosed}}),/Wrong escrow/);
  const excessive=wire(5,b,{computePrice:20000000n});
  await assert.rejects(verify({payout:null,proof:{...proof,guestFunding:excessive}}),/Wrong escrow/);
  binary[100]^=1;
  await assert.rejects(verify(),/reviewed build/);
  console.log('PASS independent payments, referee payout, dust, replay, finality order, fees and immutable binary pin');
})().catch(e=>{console.error(e);process.exitCode=1});
