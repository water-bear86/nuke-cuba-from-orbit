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
const {publication,confirmedMint,tree,issuer,origin}=load('./publication.cjs');
const {queue}=load('./mint-queue.cjs');
const {results}=load('./results.cjs');
const {mock}=require('node:test');
const pair=()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  return {wallet:bs58.encode(publicKey.export({format:'der',type:'spki'}).subarray(-32)),privateKey};
};
(async()=>{
  const [a,b,ref,x,y]=Array.from({length:5},pair);
  const id='ab'.repeat(12),stake=10_000_000,players=[{wallet:a.wallet,name:'Slugger_86'},{wallet:b.wallet,name:'CaptainBunt'}];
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

  // The winner, payout reference and public result all come from the signed game.
  const digest=proof.receiptDigest,record={receipt,proof,payout};
  const spec=await publication(digest,record,ref.wallet,rpc);
  assert.equal(spec.owner,b.wallet);
  assert.deepEqual(receipt.players.map(p=>p.name),['Slugger_86','CaptainBunt']);
  assert.equal(receipt.players[receipt.winner].name,'CaptainBunt');
  const renamed=structuredClone(receipt);
  renamed.players[receipt.winner].name='OtherHandle';
  await assert.rejects(verify({receipt:renamed}),/digest mismatch/);
  assert.equal(spec.id,id);
  assert.equal(spec.digest,digest);
  assert.equal(spec.uri,origin+'/api/pvp?metadata='+digest);
  assert.equal(spec.name,'Proof of Bunt #'+digest.slice(0,10).toUpperCase());
  assert.equal(spec.resultMemo,'NCFO3:result:ranked:'+id+':feet=0-24:winner=guest:innings=1:'+
    'finish=distance:bunts=1:sha256='+digest+':tx='+payout);
  await assert.rejects(publication(digest,record,a.wallet,rpc),/Wrong referee/);
  await assert.rejects(publication(digest,{...record,payout:null},ref.wallet,rpc),/No ranked payout/);
  await assert.rejects(publication(digest,{...record,proof:changed},ref.wallet,rpc),/signature/);

  const rows=new Map();
  const store={
    async read(k){return structuredClone(rows.get(k))},
    async create(k,v){assert(!rows.has(k));rows.set(k,structuredClone(v))},
    async update(k,fn){
      const v=await fn(await this.read(k));
      rows.set(k,structuredClone(v));return v;
    }
  };
  const delegate=pair().wallet;
  await assert.rejects(publication(digest,record,ref.wallet,rpc,b.wallet),/delegate cannot win/);
  const jobs=queue(store,ref.wallet,rpc,delegate);
  assert.equal((await queue(store,ref.wallet,rpc).list()).issuer,issuer);
  const archive=results(store,{referee:ref.wallet,request:rpc});
  const paidView={mode:'sol',turnProof:proof,receipt,paid:payout};
  await archive.present({...paidView,paid:null});
  await jobs.add({...receipt,scoring:2},digest,payout);
  await jobs.add({...receipt,mode:'free'},digest,payout);
  assert.deepEqual((await jobs.list()).digests,[]);
  assert.equal((await jobs.status(receipt,digest)).status,'unavailable');
  assert.equal((await archive.present({...paidView})).trophyQueued,true);
  assert.deepEqual(await jobs.list(),{referee:ref.wallet,issuer:delegate,tree,digests:[digest]});
  await jobs.add(receipt,digest,payout);
  assert.deepEqual((await jobs.list()).digests,[digest]);
  assert.deepEqual(await jobs.status(receipt,digest),{digest,status:'queued'});
  await assert.rejects(jobs.complete(digest,'bad'),/Invalid mint confirmation/);
  const signature=bs58.encode(Buffer.alloc(64,13));
  await assert.rejects(jobs.complete(digest,signature),/Finalized mint unavailable/);
  assert.deepEqual((await jobs.list()).digests,[digest]);
  assert.equal((await jobs.status(receipt,digest)).status,'queued');
  assert(!rows.has('trophy-'+id));

  // Only the Bubblegum lookup is mocked. The signed escrow transactions and
  // every move still pass through the full independent verifier on callback.
  const mint={signature,assetId:pair().wallet,slot:130};
  const reader=mock.method(load('./mint-read.cjs'),'readMint',async args=>{
    const demo=args.digest===verifier.example.digest;
    assert.deepEqual(args,{...spec,digest:demo?verifier.example.digest:digest,signature,tree,issuer:demo?issuer:delegate,rpc});
    return mint;
  });
  try{
    const confirmed={digest,status:'confirmed',...mint};
    await confirmedMint({...spec,digest:verifier.example.digest,issuer:delegate},signature,rpc,delegate);
    // Even a callback that supplies its own issuer cannot override the server pin.
    assert.deepEqual(await jobs.complete(digest,signature,issuer),confirmed);
    assert.equal(reader.mock.callCount(),2);
    assert.equal(rows.get('trophy-'+id).owner,b.wallet);
    assert.deepEqual(await jobs.status(receipt,digest),confirmed);
    await jobs.add(receipt,digest,payout);
    assert.deepEqual((await jobs.list()).digests,[]);
    await assert.rejects(jobs.complete(digest,signature),/Unknown trophy request/);
  }finally{reader.mock.restore()}
  console.log('PASS ranked result publication, payout eligibility, queue deduplication and mint confirmation');
  const tx=responses.get(payout);
  tx.meta.postBalances[0]--;
  await assert.rejects(verify(),/amounts/);
  tx.meta.postBalances[0]++;
  tx.transaction.message.instructions[1].data=bs58.encode(Buffer.from('incorrect memo'));
  await assert.rejects(verify(),/memo/);
  console.log('PASS independently checked funding, signatures, winner, payout, missing payout and tamper cases');
})().catch(e=>{console.error(e);process.exitCode=1});
