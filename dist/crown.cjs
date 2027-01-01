'use strict';
// Storage, randomness, wallet proofs and Solana IO only. Rust builds a proposed
// transition from each fresh Blob snapshot. It is persisted only after every
// required signature, balance check and escrow quote has succeeded.
const {call}=require('./orbital.js');
const {checkPlayerWallet,prove}=require('./transfers.cjs');
const {seed,token,replace}=require('./rounds.cjs');
const turns=require('./turn-proof.cjs');
const BOOK='crown-escrow-v2';
const empty=()=>call('league.empty');
const hillView=(book,id)=>call('league.lobby',{book,id});
function reconcile(book,now){
  replace(book,call('league.reconcile',{book,now,uid:token(12)}));
  return book.at;
}
function settle(book,r){
  const result=call('league.settle',{book,room:r,uid:token(12)});
  replace(book,result.book);
  replace(r,result.room);
}

function league(store,bank,clock){
  const config=bank&&{program:bank.program,referee:bank.referee,houseAddress:bank.house,splitProgram:bank.splitProgram};
  const due=(r,now)=>r?.splitProgram&&!r.paid&&!r.refunded&&!r.payout&&
    ['final','expired'].includes(r.phase)&&now>=r.refundAt-86100000;
  const pendingEntry=r=>r.splitProgram&&r.phase==='sign'&&r.entries?.some(e=>e?.sig&&!e.finalized);
  const needsWork=r=>r.phase==='confirm'||r.payout||pendingEntry(r)||due(r,clock());
  // A broadcast is never part of a retried write. The exact same signed wire
  // may be retried until the network returns a final status.
  async function drain(book,only){
    const work=Object.values(book.rooms).filter(r=>(!only||only===r.id)&&needsWork(r));
    // Rotate the cron page so unresolved signatures cannot starve later
    // matches. A player checking one specific room still gets it immediately.
    const start=work.length>8?Math.floor(clock()/60000)*8%work.length:0;
    const page=work.slice(start).concat(work.slice(0,start)).slice(0,8);
    let settlementStatus;
    // Prepare only results that survived a durable match update. Re-read on
    // contention, so two workers cannot publish two different payouts.
    const batch=[];
    for(let room of page){
      if(due(room,clock())){
        try{
          const key=room.id;
          book=await store.update(BOOK,async current=>{
            const r=current.rooms[key],now=clock();
            if(due(r,now))await bank.settleSplit(r,now);
            return current;
          });
          room=book.rooms[key];
        }catch{
          console.error('Mainnet settlement pending','automatic','prepare');
          if(only)settlementStatus='retrying';
          continue;
        }
      }
      if(!room)continue;
      if(room.payout||room.phase==='confirm')batch.push({room,tx:room.payout||room.funding});
      else if(pendingEntry(room))room.entries.forEach((tx,entrySeat)=>{
        if(tx?.sig&&!tx.finalized)batch.push({room,tx,entrySeat});
      });
    }
    // Resolve RPCs together, then commit each result against its original
    // signature in order. No broadcast happens inside a retried write.
    const checks=await Promise.allSettled(batch.map(async job=>bank.advance(job.tx,job.room,job.entrySeat)));
    for(const [index,{room,tx,entrySeat}] of batch.entries()){
      const result=checks[index];
      try{
        if(result.status==='rejected')throw result.reason;
        const status=result.value;
        if(status==='pending'){
          if(only&&!settlementStatus)settlementStatus='confirming';
          continue;
        }
        book=await store.update(BOOK,current=>call('league.advance',{
          book:current,bank:config,room:room.id,payout:!!room.payout,tx,status,entrySeat,
          now:clock(),seed:room.scoring===3&&!room.payout?turns.roundSeed(room,0):seed(),uid:token(12)
        }));
      }catch(e){
        // Only allow fixed labels into logs. Neither a transport failure nor
        // a failed storage write proves that this transaction failed on chain.
        const operation=!room.payout?'funding':room.payout.op===3?'refund':'payout';
        const stage=result.status==='fulfilled'?'commit':
          ['network','status','height','send','history'].includes(e?.stage)?e.stage:'rpc';
        const kind=['timeout','rate-limit','http','blockhash','preflight','signature','node-behind','rpc','invalid-response']
          .includes(e?.kind)?e.kind:'unavailable';
        console.error('Mainnet settlement pending',operation,stage,kind);
        if(only)settlementStatus='retrying';
      }
    }
    return {book,settlementStatus};
  }

  // The caller may see their own wallet's shortfall, never another player's.
  async function both(room,seat,queued=false){
    const [hostReady]=await Promise.all(room.players.map(async(p,index)=>{
      try{await bank.checkFunds(p.wallet,room.stake,index===0);return true}
      catch(e){
        if(index===seat||e.status!==409)throw e;
        if(queued&&index===0)return false;
        throw Object.assign(Error('Opponent no longer has enough SOL. Choose another duel.'),{status:409});
      }
    }));
    return hostReady;
  }

  async function effects(plan,body){
    const {book,room:key,seat,effect}=plan,now=book.at;
    const room=book.rooms[key];
    const refresh=async()=>{book.rooms[key]=call('league.afterSign',{room,now,hash:await bank.latest()})};
    switch(effect){
      case 'presence':
        checkPlayerWallet(plan.wallet,bank);
        try{await bank.checkFunds(plan.wallet,plan.stake,false)}
        catch(e){
          // A verified player may already have deposited their last entry.
          // Recovery never advertises the player or waives a new entry check.
          if(!plan.recoverable||e.status!==409||!/^Insufficient SOL\b/.test(e.message))throw e;
          const session=book.sessions[plan.sessionId];
          if(!session||session.wallet!==plan.wallet)throw e;
          session.recoveryOnly=true;
          delete book.online[plan.sessionId];
        }
        break;
      case 'host':{
        const host=room.players[0].wallet;
        checkPlayerWallet(host,bank);
        turns.bind(room,body,0);
        await Promise.all([room.splitProgram?bank.splitReady():bank.ready(),bank.checkFunds(host,room.stake,true)]);
        break;
      }
      case 'join':{
        checkPlayerWallet(room.players[1].wallet,bank);
        const [eligible]=await Promise.all([both(room,1,plan.queued),
          room.splitProgram?bank.prepare(room,now):null]);
        if(!eligible)return false;
        turns.bind(room,body,1);
        if(!room.splitProgram){await bank.prepare(room,now);await refresh()}
        break;
      }
      case 'prepareEntry':
        plan.payment=await bank.prepareEntry(room,seat);
        break;
      case 'submitEntry':
        await bank.submitEntry(room,seat,body);
        break;
      case 'check':
      case 'preflight':
      case 'sign':
        if(await bank.height()>room.funding.hash.lastValidBlockHeight){
          await refresh();
        }else if(effect==='check'){
          book.rooms[key]=call('league.afterSign',{room,now,checked:true});
        }else if(effect==='preflight'){
          await both(room,seat);
        }else{
          await Promise.all([bank.ready(),both(room,seat)]);
          bank.authorize(room,seat,body.signed);
          book.rooms[key]=call('league.afterSign',{room,now});
        }
        break;
      case 'offer':{
        const offer=await bank.offer(room,seat,now);
        room.offers??={};room.offers[seat]=offer;
        plan.claim=offer.wire;plan.claimOp=offer.op;
        break;
      }
      case 'claim':
        bank.claim(room,seat,now,body.signed);
        break;
      case undefined:break;
      default:throw Error('Unknown escrow effect.');
    }
    return true;
  }

  return async function request(body,id){
    const received=clock(),{action}=body;
    call('league.validate',{body,enabled:!!bank});
    let available=!!bank;
    const lobby=book=>({...hillView(book,id),enabled:available,turnProof:3,feeWallet:bank?.house,
      ...(bank?.splitProgram?{splitProgram:bank.splitProgram}:{})});
    const uid=token(12);
    if(action==='board'||action==='tick'){
      const [snapshot]=await Promise.all([store.read(BOOK),
        action==='board'&&bank?Promise.resolve().then(()=>bank.lobbyReady()).catch(()=>{available=false}):null]);
      let book=call('league.read',{book:snapshot,bank:config,now:clock()});
      if(!book){
        const refresh=current=>call('league.apply',{book:current,bank:config,now:clock(),reignId:uid}).book;
        // A lobby read can hide expired offers without taking the write lock.
        // Only committed transitions may issue a new crown or authorize payment.
        const projection=refresh(snapshot);
        if(action==='board'&&projection.total===snapshot.total)return lobby(projection);
        book=await store.update(BOOK,refresh);
      }
      if(action==='tick'&&bank)book=(await drain(book)).book;
      return lobby(book);
    }
    let result;
    const play=action==='pitch'||action==='swing';
    const submit=play&&store.play?store.play:fn=>store.update(BOOK,fn);
    let book=await submit(async current=>{
      const now=Math.max(clock(),current?.at||0);
      const verified=action==='presence'||body.login!==undefined?prove(body.login,id,now):undefined;
      const prior=current?.rooms?.[body.room];
      const nextSeed=prior?.scoring===3&&body.action==='swing'?turns.roundSeed(prior,prior.round+1):seed();
      const args={book:current,bank:config,now,received,uid,id,body,verified,
        seed:nextSeed,pitchId:token(16),reignId:token(12),short:[]};
      // On each CAS retry choose again from the new snapshot. A verified
      // shortfall is the only effect that may skip a queued opponent.
      for(;;){
        const plan=call('league.apply',args);
        turns.record(prior,plan.book.rooms[plan.room],body,plan.seat,received);
        if(await effects(plan,body)){
          result=plan;
          return plan.book;
        }
        if(args.short.includes(plan.room))throw Error('Queue did not advance.');
        args.short.push(plan.room);
      }
    });
    const key=result.room;
    if(!key)return lobby(book);
    const pending=book.rooms[key];
    let settlementStatus;
    // A final swing must reach the field before waiting on another RPC.
    // Only the subsequent room poll and the scheduler service payouts.
    if(!play&&needsWork(pending)&&(!pending.splitProgram||[0,1].includes(result.seat)))
      ({book,settlementStatus}=await drain(book,key));
    const out=call('league.view',{book,room:key,id,body});
    const saved=book.rooms[key];
    // Per-request progress only. No extra board writes or public diagnostics.
    if(settlementStatus&&[0,1].includes(out.seat)&&(out.phase==='confirm'||out.claimPending||pendingEntry(saved)))
      out.settlementStatus=settlementStatus;
    if(saved.splitProgram&&saved.entries&&[0,1].includes(out.seat))
      out.entryPayments=saved.entries.map(e=>e?.finalized?e.sig:null);
    if(saved.scoring===3&&saved.turnKeys?.length===2&&out.seat>=0&&!out.recovered){
      out.turnKeys=saved.turnKeys;out.commitment=saved.commitment;
    }
    if(out.receipt&&saved.scoring===3){
      try{out.turnProof=turns.evidence(saved,out.receipt)}
      catch(error){
        // A refund returns both entries regardless of the recorded winner.
        // Never publish incomplete evidence or relax verification for a win.
        if(!out.canRefund&&!out.refunded&&!(saved.splitProgram&&clock()>=saved.refundAt))throw error;
        delete out.receipt;
      }
    }
    if(out.phase==='sign'&&out.seat>=0&&!out.signed){
      if(!saved.splitProgram)out.entry=bank.entry(saved);
      else if(result.payment){
        out.entry=result.payment.wire;
        out.fundingId=result.payment.blockhash;
      }
    }
    if(result.claim){out.claim=result.claim;out.claimOp=result.claimOp}
    return out;
  };
}
module.exports={league,BOOK,empty,reconcile,settle,hillView};
