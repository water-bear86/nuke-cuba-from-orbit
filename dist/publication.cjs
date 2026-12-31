'use strict';
// Public deployment identifiers only. These constants are also used offline.
const {example,mainnetReplay}=require('./mainnet-replay.cjs');
const {verifyMatch,metadata}=require('./results.cjs');
const {checkRanked}=require('./ranked-check.cjs');
const {call}=require('./orbital.js');
const {rpc,GENESIS,check}=require('./transfers.cjs');
const bs58=require('bs58').default;
const tree='7EBVXc3NLmqUZnNW8mjdLBpxeori1BwLaSHCD1sRtptX';
const issuer='J7rqtq93a6ddpWVR2nRC2UuBxJi9nfcarXRMNG6crddT';
const origin='https://www.nukecubafromorbit.com';
function resultMemo(receipt,digest,reference){
  const {score,winner,bunts,forfeit}=call('receipt.verify',receipt);
  const kind=digest===example.digest?'exhibition':receipt.mode==='sol'?'ranked':'free';
  return ['NCFO3:result',kind,receipt.id,'feet='+score.map(s=>s.feet).join('-'),
    'winner='+['host','guest'][winner],'innings='+receipt.rounds.length,
    'finish='+(forfeit?'forfeit':'distance'),'bunts='+bunts[winner].count,
    'sha256='+digest,...(reference?['tx='+reference]:[])].join(':');
}
// Never accept an owner, instruction, score or URL from a queue or callback.
async function publication(digest,record,referee,request=rpc,delegate=issuer){
  const {receipt,payout}=record;
  check(verifyMatch(receipt)===digest,'Invalid game digest.',409);
  let owner,reference;
  if(digest===example.digest){
    const replay=await mainnetReplay(receipt,digest);
    reference=replay.signature;
    const saved=require('./walkoff-transaction.json');
    check(await request('getGenesisHash',[])===GENESIS,'Wrong network.',503);
    const tx=await request('getTransaction',[reference,{encoding:'json',commitment:'finalized',maxSupportedTransactionVersion:0}]);
    check(tx?.meta?.err===null&&tx.slot===saved.slot&&tx.transaction.signatures[0]===reference&&
      tx.transaction.message.accountKeys[0]===saved.transaction.message.accountKeys[0]&&
      tx.transaction.message.instructions.length===1&&tx.transaction.message.instructions[0].data===saved.transaction.message.instructions[0].data&&
      tx.meta.logMessages[1]===saved.logMessages[1],'Exhibition does not match Solana.',409);
    owner=saved.transaction.message.accountKeys[0];
  }else{
    check(receipt.scoring===3&&receipt.mode==='sol'&&payout&&referee,'No ranked payout.',409);
    const verified=await checkRanked(digest,record,request);
    check(verified.referee===referee&&verified.payout===payout&&verified.payoutSlot>0,
      'Wrong referee or unconfirmed payout.',409);
    check(verified.winnerWallet!==delegate,'Mint delegate cannot win.',409);
    owner=verified.winnerWallet;
    reference=payout;
  }
  check(owner!==issuer,'Issuer cannot win.',409);
  const name=metadata(receipt,digest).name;
  return {id:receipt.id,owner,uri:origin+'/api/pvp?metadata='+digest,name,digest,
    resultMemo:resultMemo(receipt,digest,reference)};
}
async function confirmedMint(spec,signature,request=rpc,delegate=issuer){
  check(typeof signature==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)&&
    bs58.decode(signature).length===64,'Invalid transaction signature.');
  // The exhibition predates delegation. Queue records never select a signer.
  const signer=spec.digest===example.digest?issuer:delegate;
  return require('./mint-read.cjs').readMint({...spec,signature,tree,issuer:signer,rpc:request});
}
module.exports={publication,confirmedMint,resultMemo,issuer,tree,origin};
