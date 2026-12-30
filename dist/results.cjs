'use strict';
// No client receipt, address or score is accepted by the ranked worker.
// Only a finished server transcript can enter the public archive.
const {createHash,createPrivateKey,createPublicKey}=require('node:crypto');
const {call}=require('./orbital.js');
const {BOOK}=require('./crown.cjs');
const {summary}=require('./rounds.cjs');
const turns=require('./turn-proof.cjs');
const {mainnetReplay,example}=require('./mainnet-replay.cjs');
const {issue}=require('./trophies.cjs');
const {freeClaim}=require('./free-trophy.cjs');
const {art}=require('./trophy-art.cjs');
const {check,checkPlayerWallet,rpc,FEE_ADDRESS}=require('./transfers.cjs');
const bs58=require('bs58').default;
const origin='https://www.nukecubafromorbit.com';
const hash=r=>createHash('sha256').update(JSON.stringify(r)).digest('hex');
const digestPattern=/^[a-f0-9]{64}$/;
const roomPattern=/^[a-f0-9]{24}$/;
const link=(digest,kind='proof')=>origin+'/api/pvp?'+kind+'='+digest;

function replay(receipt){
  check(receipt&&['sol','free'].includes(receipt.mode),'A duel is required.');
  const result=call('receipt.verify',receipt);
  check(result.winner===receipt.winner,'Result mismatch.');
  return result;
}
function verifyMatch(receipt){
  replay(receipt);
  return hash(receipt);
}
const trophyName=(digest,badge)=>(badge.count?'Proof of Bunt':'Final Call')+' #'+digest.slice(0,10).toUpperCase();
function metadata(receipt,digest,bunts=replay(receipt).bunts){
  const {players,winner,rounds,mode}=receipt;
  const victor=players[winner],other=players[1-winner];
  const badge=bunts[winner],rival=bunts[1-winner];
  const name=trophyName(digest,badge);
  const image=link(digest,'card');
  const label=receipt.forfeit?'by forfeit':victor.score.feet+' to '+other.score.feet+' ft';
  return {
    name,description:victor.name+' defeated '+other.name+' '+label+'. Recheck the recorded pitches and shots in Final Call.',
    image,external_url:origin+'/verify.html?proof='+digest,
    attributes:[
      {trait_type:'Game',value:mode==='sol'?'Ranked':'Free'},
      {trait_type:'Winner',value:victor.name},{trait_type:'Innings',value:rounds.length},
      {trait_type:'Winning distance',value:victor.score.feet},
      {trait_type:'Finish',value:receipt.forfeit?'Forfeit':rounds.length===1?'Regulation':'Overtime'},
      ...(badge.count?[{trait_type:'Proof of Bunt',value:badge.count},
        {trait_type:'Winner’s first bunt',value:'Round '+badge.first.round+', pitch '+badge.first.pitch+', '+badge.first.feet+' ft'}]:[]),
      ...(rival.count?[{trait_type:'Opponent bunt hits',value:rival.count}]:[]),
      {trait_type:'SHA-256',value:digest}
    ],
    ...(receipt.scoring===3&&mode==='sol'?{signed_turns:link(digest,'turns')}:{}),
    properties:{category:'image',files:[{uri:image,type:'image/svg+xml'},{uri:link(digest),type:'application/json'}]},
    digest,receipt
  };
}

// Minting is an opt-in production worker with its own fee payer. It never
// shares the referee's key or changes the escrow/settlement instruction.
function configuration(env=process.env){
  if(env.VERCEL_ENV!=='production'||env.CNFT_ENABLED!=='1')return {};
  check(env.CNFT_TREE&&env.CNFT_ISSUER_KEY&&env.PVP_REFEREE_KEY,'Trophies unavailable.',503);
  const referee=bs58.encode(createPublicKey(createPrivateKey({
    key:Buffer.from(env.PVP_REFEREE_KEY,'base64'),format:'der',type:'pkcs8'
  })).export({type:'spki',format:'der'}).subarray(-32));
  const issuer=require('./bubblegum.cjs').issuer({tree:env.CNFT_TREE,secret:env.CNFT_ISSUER_KEY,rpc});
  const roles={referee,house:env.PVP_HOUSE_ADDRESS||FEE_ADDRESS,program:env.PVP_ESCROW_PROGRAM};
  checkPlayerWallet(issuer.address,roles);
  return {issuer,roles,free:env.CNFT_FREE_ENABLED==='1'};
}

function results(store,{issuer,roles={},free=false}={}){
  async function archive(receipt){
    const {bunts}=replay(receipt);
    const digest=hash(receipt),key='proof-'+digest;
    const prior=await store.read(key);
    if(!prior){
      try{await store.create(key,receipt)}
      catch{
        const saved=await store.read(key);
        check(saved&&hash(saved)===digest,'Proof archive unavailable.',503);
      }
    }else check(hash(prior)===digest,'Proof archive conflict.',409);
    return {digest,bunts};
  }
  async function saveTurns(receipt,proof,payout){
    const id=hash(receipt);
    check(proof.receiptDigest===id,'Wrong signed turn record.',409);
    const key='proof-turns-'+id;
    const old=await store.read(key);
    if(old&&(!payout||old.payout===payout))return;
    await store.update(key,prior=>{
      check(!prior||turns.digest(prior.proof)===turns.digest(proof),'Turn record conflict.',409);
      check(!prior?.payout||!payout||payout===prior.payout,'Payout conflict.',409);
      return {proof,payout:prior?.payout||payout||null};
    });
  }
  async function read(digest){
    check(typeof digest==='string'&&digestPattern.test(digest),'Invalid proof ID.');
    const receipt=digest===example.digest?example.receipt:await store.read('proof-'+digest);
    check(receipt&&hash(receipt)===digest,'Proof not found.',404);
    return {receipt,bunts:replay(receipt).bunts};
  }
  async function serve(query,res){
    const kind=['proof','card','metadata','replay','turns','ranked'].find(k=>Object.hasOwn(query,k));
    const digest=query[kind],{receipt,bunts}=await read(digest);
    res.setHeader('Cache-Control','public, max-age=3600, immutable');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Access-Control-Allow-Origin','*');
    if(kind==='turns'||kind==='ranked'){
      res.setHeader('Cache-Control','private, no-store');
      const record=await store.read('proof-turns-'+digest);
      check(record?.proof?.receiptDigest===digest,'Signed turns unavailable.',404);
      if(kind==='ranked'){
        const result=await require('./ranked-check.cjs').checkRanked(digest,{receipt,...record});
        if(result.payout)res.setHeader('Cache-Control','public, s-maxage=60, max-age=0');
        return res.status(200).json(result);
      }
      return res.status(200).json({receipt,...record});
    }
    if(kind==='replay'){
      res.setHeader('Cache-Control','private, no-store');
      const data=await mainnetReplay(receipt,digest);
      res.setHeader('Cache-Control','public, s-maxage=60, max-age=0');
      return res.status(200).json(data);
    }
    if(kind==='card'){
      res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
      res.setHeader('Content-Type','image/svg+xml; charset=utf-8');
      return res.status(200).send(art(receipt,digest,bunts));
    }
    return res.status(200).json(kind==='metadata'?metadata(receipt,digest,bunts):{digest,receipt});
  }
  async function present(data){
    if(!data.receipt||!['sol','free'].includes(data.receipt.mode))return data;
    // The original result and its local proof remain available if storage fails.
    try{
      data.digest=(await archive(data.receipt)).digest;
      if(data.turnProof?.version===3){
        await saveTurns(data.receipt,data.turnProof,data.paid);
        delete data.turnProof;
      }
      if(issuer){
        const saved=await store.read('trophy-'+data.receipt.id);
        if(saved&&saved.digest===data.digest){
          data.trophy={signature:saved.signature,status:saved.status};
        }else if(!saved){
          if(data.mode==='free'&&free&&data.seat===data.winner)data.canClaimTrophy=true;
          if(data.mode==='sol'&&data.paid&&!data.refunded)data.trophyQueued=true;
        }
      }
    }catch{console.warn('Match proof archive unavailable')}
    return data;
  }
  async function offer({receipt,owner}){
    check(issuer&&owner!==issuer.address,'Trophies unavailable.',503);
    checkPlayerWallet(owner,roles);
    const {digest,bunts}=await archive(receipt);
    const name=trophyName(digest,bunts[receipt.winner]);
    return issue({store,issuer,id:receipt.id,digest,owner,uri:link(digest,'metadata'),name});
  }
  async function claim(body,id,now){
    check(free&&issuer,'Free trophies are offline.',503);
    return freeClaim({store,body,id,now,offer});
  }
  async function ranked(room){
    if(!issuer||room?.mode!=='sol'||room.phase!=='final'||!room.deposit||!room.paid||
       room.refunded||room.payout||!roomPattern.test(room.id)||![0,1].includes(room.winner))return;
    const {receipt}=summary(room,'',0);
    if(!receipt)return;
    if(room.scoring===3)await saveTurns(receipt,turns.evidence(room,receipt),room.paid);
    return offer({receipt,owner:room.players[receipt.winner].wallet});
  }
  async function settle(){
    const book=await store.read(BOOK);
    // A cron-confirmed payment may be the last event in a room. Persist its
    // public signatures even when the winner never reopens the scorecard.
    const candidates=Object.values(book?.rooms||{}).filter(r=>r.played&&r.mode==='sol'&&
      r.phase==='final'&&((r.scoring===3&&r.proofSaved!==(r.paid||'final'))||
      (issuer&&r.paid&&!r.refunded&&!r.trophyDone)));
    // Rotate the start so one inconclusive signature cannot block later wins.
    const offset=Math.floor(Date.now()/60000)*3%Math.max(1,candidates.length);
    const batch=candidates.slice(offset).concat(candidates.slice(0,offset)).slice(0,3);
    await Promise.allSettled(batch.map(async room=>{
      try{
        if(room.scoring===3&&room.proofSaved!==(room.paid||'final')){
          const {receipt}=summary(room,'',0);
          const signed=turns.evidence(room,receipt);
          await archive(receipt);
          await saveTurns(receipt,signed,room.paid);
          await store.update(BOOK,current=>{
            const saved=current?.rooms?.[room.id];
            if(saved&&saved.paid===room.paid)saved.proofSaved=room.paid||'final';
            return current;
          });
        }
        const outcome=issuer&&!room.trophyDone&&await ranked(room);
        if(outcome&&outcome.status!=='pending'){
          await store.update(BOOK,current=>{
            const saved=current?.rooms?.[room.id];
            if(saved&&saved.paid===room.paid)saved.trophyDone=true;
            return current;
          });
        }
      }catch{console.warn('Trophy worker delayed')}
    }));
  }
  // Poll only a persisted mint. No client may nominate a recipient here.
  async function refresh(digest){
    const {receipt}=await read(digest);
    const saved=await store.read('trophy-'+receipt.id);
    check(saved&&saved.digest===digest,'No trophy submitted.',404);
    if(saved.status==='pending'&&issuer)return offer({receipt,owner:saved.owner});
    return {status:saved.status,signature:saved.signature};
  }
  return {present,serve,claim,settle,refresh,ranked};
}
module.exports={results,configuration,metadata,verifyMatch};
