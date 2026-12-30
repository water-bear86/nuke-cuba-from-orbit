'use strict';
const {verify,createPublicKey}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const bs58=require('bs58').default;
const {getCompiledTransactionMessageEncoder}=require('@solana/transaction-messages');
const {FEE_ADDRESS,GENESIS,derive,rpc}=require('./transfers.cjs');
const {evidence,digest,resultMemo}=require('./turn-proof.cjs');
const {call}=require('./orbital.js');
const verifier=require('./mainnet-replay.cjs');
const program='77BX7ZKtBoeBmecYFcJq1HmEdoQGA3J8AmsLqqVw7P6M';
const memo='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const system='11111111111111111111111111111111';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const decode=s=>Buffer.from(bs58.decode(s));

async function finalized(request,sig,text,op,receipt){
  check(typeof sig==='string'&&decode(sig).length===64,'Invalid transaction signature.');
  const raw=await request('getTransaction',[sig,{encoding:'json',commitment:'finalized',maxSupportedTransactionVersion:0}]);
  const {transaction,meta,slot}=raw||{};
  check(meta?.err===null&&transaction?.signatures?.[0]===sig&&Number.isSafeInteger(slot),
    'Successful finalized transaction unavailable.');
  const {header,accountKeys:keys,instructions, recentBlockhash}=transaction.message;
  const hasReplay=!!op&&instructions.length===3;
  check((raw.version??'legacy')==='legacy'&&header.numRequiredSignatures===2&&
    transaction.signatures.length===2&&(instructions.length===2||hasReplay),'Unexpected transaction shape.');
  const [ix,note,replay]=instructions;
  check(keys[ix.programIdIndex]===program&&ix.accounts.length===6&&
    keys[note.programIdIndex]===memo&&note.accounts.length===0&&decode(note.data).equals(Buffer.from(text)),
    'Escrow program or signed memo mismatch.');
  const accounts=ix.accounts.map(i=>keys[i]);
  const [pot,host,guest,referee,house,sys]=accounts;
  const count=hasReplay?9:8;
  check(house===FEE_ADDRESS&&sys===system&&new Set([...accounts,program,memo]).size===8&&
    keys.length===count&&new Set(keys).size===count,'Unexpected escrow accounts.');
  if(hasReplay){
    check(!receipt.forfeit&&receipt.rounds.length<=96,'Unexpected replay of a forfeit or oversized game.');
    const expected=verifier.instruction(receipt.rounds);
    check(keys[replay.programIdIndex]===expected.programAddress&&replay.accounts.length===1&&
      keys[replay.accounts[0]]===system&&decode(replay.data).equals(expected.data),
      'Replay instruction mismatch.');
    const scores=call('game.score_v3',receipt);
    const logs=meta.logMessages||[];
    const pos=logs.indexOf('Program '+verifier.program+' invoke [1]');
    check(pos>=0&&isDeepStrictEqual(verifier.checkLogs(logs.slice(pos,pos+4)),scores.scores),
      'Finalized replay log mismatch.');
    check(scores.winner===receipt.winner&&scores.scores.every((n,i)=>n===receipt.players[i].score.feet),
      'Score disagrees with the replay.');
  }
  const signers=op?[accounts[op],referee]:[host,guest];
  check(keys[0]===signers[0]&&keys[1]===signers[1],'Incorrect transaction signers.');
  // Re-encode the exact public message and authenticate both signatures locally.
  const message=getCompiledTransactionMessageEncoder().encode({
    version:'legacy',staticAccounts:keys,lifetimeToken:recentBlockhash,
    header:{numSignerAccounts:2,numReadonlySignerAccounts:header.numReadonlySignedAccounts,
      numReadonlyNonSignerAccounts:header.numReadonlyUnsignedAccounts},
    instructions:instructions.map(i=>({programAddressIndex:i.programIdIndex,
      accountIndices:i.accounts,data:decode(i.data)}))
  });
  signers.forEach((key,i)=>{
    const pub=createPublicKey({format:'der',type:'spki',
      key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),decode(key)])});
    check(verify(null,message,pub,decode(transaction.signatures[i])),'Transaction signature failed.');
  });
  const data=decode(ix.data);
  check(data.length===29&&data[0]===op,'Wrong escrow action or payout winner.');
  const stake=Number(data.readBigUInt64LE(21)),id=data.subarray(1,13).toString('hex');
  const refundAt=Number(data.readBigUInt64LE(13))*1000;
  const terms=call('rules.terms',stake);
  check(terms&&Number.isSafeInteger(refundAt),'Invalid escrow terms.');
  const players=[{wallet:host},{wallet:guest}];
  check(pot===await derive({program,referee,players,id,refundAt,stake}),'Escrow address mismatch.');
  // Safe integer deltas, with the transaction fee charged to the payer.
  const delta=key=>{
    const i=keys.indexOf(key);
    const a=meta.preBalances[i],b=meta.postBalances[i];
    check([a,b,meta.fee].every(Number.isSafeInteger),'Inexact balance data.');
    return b-a+(i===0?meta.fee:0);
  };
  if(op){
    const dust=meta.preBalances[keys.indexOf(pot)]-stake*2;
    check(dust>=0&&delta(pot)===-2*stake-dust&&delta(house)===terms.house&&
      delta(host)===(op===1?terms.prize:0)+dust&&delta(guest)===(op===2?terms.prize:0),
      'Payout amounts disagree with the winner or fee.');
  }else{
    check(delta(host)===-stake&&delta(guest)===-stake&&delta(pot)===2*stake,
      'Deposit amounts disagree with the stake.');
  }
  return {slot,pot,host,guest,referee,id,terms,hasReplay};
}

async function checkRanked(expected,{receipt,proof,payout},request=rpc){
  check(digest(receipt)===expected&&proof?.receiptDigest===expected,'Receipt digest mismatch.');
  const {entropy,turnKeys,turns,funding}=proof;
  const commitment=digest(['NCFO3',receipt.id,entropy]);
  const rebuilt=evidence({id:receipt.id,winner:receipt.winner,deposit:funding,entropy,turnKeys,
    commitment,attestations:turns},receipt);
  check(isDeepStrictEqual(rebuilt,proof),'Turn evidence mismatch.');
  const result=call('receipt.verify',receipt);
  check(await request('getGenesisHash',[])===GENESIS,'Expected Solana Mainnet.');
  const entry=await finalized(request,funding,rebuilt.memo,0);
  check(entry.id===receipt.id&&!turnKeys.some(k=>k===entry.host||k===entry.guest),'Invalid room binding.');
  let settlement=null;
  if(payout!==null){
    settlement=await finalized(request,payout,resultMemo(rebuilt),result.winner+1,receipt);
    check(settlement.pot===entry.pot&&settlement.slot>=entry.slot,'Payout belongs to another escrow.');
  }
  return {digest:expected,program,escrow:entry.pot,referee:entry.referee,
    funding,fundingSlot:entry.slot,payout,payoutSlot:settlement?.slot??null,
    onChainReplay:settlement?.hasReplay?verifier.program:null,
    status:settlement?'Finalized payout verified':'Funding verified. No payout supplied.',
    winnerSeat:result.winner,winnerWallet:result.winner?entry.guest:entry.host,
    scores:result.score.map(score=>score.feet),termsLamports:entry.terms,
    forfeit:result.forfeit,
    limits:'Players sign moves. The server reports timing and forfeits. RPC supplies transaction finality and balances.'};
}
module.exports={checkRanked};
