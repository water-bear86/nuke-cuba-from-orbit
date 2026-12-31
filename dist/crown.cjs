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
  const config=bank&&{program:bank.program,referee:bank.referee,houseAddress:bank.house};
  // A broadcast is never part of a retried write. The exact same signed wire
  // may be retried until the network returns a final status.
  async function drain(book,only){
    const work=Object.values(book.rooms).filter(r=>(r.phase==='confirm'||r.payout)&&(!only||only===r.id));
    for(const room of work.slice(0,8)){
      try{
        const tx=room.payout||room.funding;
        const status=await bank.advance(tx);
        if(status==='pending')continue;
        book=await store.update(BOOK,current=>call('league.advance',{
          book:current,bank:config,room:room.id,payout:!!room.payout,tx,status,
          now:clock(),seed:room.scoring===3&&!room.payout?turns.roundSeed(room,0):seed(),uid:token(12)
        }));
      }catch(e){console.error('Mainnet settlement pending',e.name)}
    }
    return book;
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
        await bank.checkFunds(plan.wallet,plan.stake,false);
        break;
      case 'host':{
        const host=room.players[0].wallet;
        checkPlayerWallet(host,bank);
        turns.bind(room,body,0);
        await Promise.all([bank.ready(),bank.checkFunds(host,room.stake,true)]);
        break;
      }
      case 'join':
        checkPlayerWallet(room.players[1].wallet,bank);
        if(!await both(room,1,plan.queued))return false;
        turns.bind(room,body,1);
        await bank.prepare(room,now);
        await refresh();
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
        plan.claim=offer.wire;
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
    if(action==='board'&&bank){try{await bank.lobbyReady()}catch{available=false}}
    const lobby=book=>({...hillView(book,id),enabled:available,turnProof:3,feeWallet:bank?.house});
    const uid=token(12);
    if(action==='board'||action==='tick'){
      const snapshot=await store.read(BOOK);
      let book=call('league.read',{book:snapshot,bank:config,now:clock()});
      if(!book){
        const refresh=current=>call('league.apply',{book:current,bank:config,now:clock(),reignId:uid}).book;
        // A lobby read can hide expired offers without taking the write lock.
        // Only committed transitions may issue a new crown or authorize payment.
        const projection=refresh(snapshot);
        if(action==='board'&&projection.total===snapshot.total)return lobby(projection);
        book=await store.update(BOOK,refresh);
      }
      if(action==='tick'&&bank)book=await drain(book);
      return lobby(book);
    }
    let result;
    let book=await store.update(BOOK,async current=>{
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
    if(pending.phase==='confirm'||pending.payout)book=await drain(book,key);
    const out=call('league.view',{book,room:key,id,body});
    const saved=book.rooms[key];
    if(saved.scoring===3&&saved.turnKeys?.length===2&&out.seat>=0){
      out.turnKeys=saved.turnKeys;out.commitment=saved.commitment;
    }
    if(out.receipt&&saved.scoring===3)out.turnProof=turns.evidence(saved,out.receipt);
    if(out.phase==='sign'&&out.seat>=0&&!out.signed)out.entry=bank.entry(book.rooms[key]);
    if(result.claim)out.claim=result.claim;
    return out;
  };
}
module.exports={league,BOOK,empty,reconcile,settle,hillView};
