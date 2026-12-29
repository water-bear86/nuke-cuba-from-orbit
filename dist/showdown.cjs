'use strict';
const {randomBytes,createHash,verify,createPublicKey}=require('node:crypto');
const bs58=require('bs58').default;
const Duel=require('./duel');
const {address}=require('@solana/addresses');
const {AccountRole}=require('@solana/instructions');
const {compileTransaction,getTransactionEncoder}=require('@solana/transactions');
const {createTransactionMessage,setTransactionMessageFeePayer,setTransactionMessageLifetimeUsingBlockhash,appendTransactionMessageInstructions}=require('@solana/transaction-messages');

const DAY=86400000,TURN=300000,STAKE=10000000;
const system='11111111111111111111111111111111',memo='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
function check(ok,message,status=400){if(!ok)throw Object.assign(new Error(message),{status})}
function tag(value){return createHash('sha256').update(value).digest('hex')}
function name(value){
  check(typeof value==='string'&&/^[A-Za-z0-9_]{2,12}$/.test(value),'Use 2 to 12 letters, numbers or underscores.');
  return value.toUpperCase();
}
function score(seed,inputs,started,now){
  check(now-started>=10500,'Round ended too soon.');
  check(now-started<TURN,'Time expired. Start a new round.',409);
  try{return Duel.score(seed,inputs)}catch{check(false,'Invalid round.')}
}
function walletKey(wallet){
  const raw=Buffer.from(bs58.decode(wallet));
  check(raw.length===32,'Invalid wallet.');
  return createPublicKey({format:'der',type:'spki',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw])});
}
function walletProof(id,login,now){
  const {wallet,time,signature}=login||{};
  check(typeof wallet==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet),'Connect a Solana wallet.');
  check(Number.isSafeInteger(time)&&Math.abs(now-time)<120000,'Please sign in again.');
  check(typeof signature==='string'&&signature.length<110,'Invalid wallet proof.');
  const key=walletKey(wallet);
  const msg=Buffer.from('nukecubafromorbit.com\nSign in for Devnet PvP. No transfer.\n'+id+'\n'+time);
  check(verify(null,msg,key,Buffer.from(signature,'base64')),'Wallet signature failed.',403);
  return wallet;
}
function payment(room,hash){
  const winner=room.winner,loser=1-winner;
  const from=address(room.players[loser].wallet),to=address(room.players[winner].wallet);
  let msg=setTransactionMessageFeePayer(from,createTransactionMessage({version:'legacy'}));
  msg=setTransactionMessageLifetimeUsingBlockhash({blockhash:hash,lastValidBlockHeight:0n},msg);
  const data=Buffer.alloc(12);data.writeUInt32LE(2);data.writeBigUInt64LE(BigInt(STAKE),4);
  msg=appendTransactionMessageInstructions([
    {programAddress:address(system),accounts:[{address:from,role:AccountRole.WRITABLE_SIGNER},{address:to,role:AccountRole.WRITABLE}],data},
    {programAddress:address(memo),data:Buffer.from('Nuke Cuba PvP / Devnet / '+room.id)}
  ],msg);
  return Buffer.from(getTransactionEncoder().encode(compileTransaction(msg)));
}
async function devnet(method,params){
  const r=await fetch('https://api.devnet.solana.com',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(8500)});
  const data=await r.json();
  check(r.ok&&data.result!=null,'Devnet unavailable. Try again shortly.',503);
  return data.result;
}
function publicSeat(p){return p&&{name:p.name,score:p.score,wallet:p.wallet}}
function summary(room,id,now){
  const seat=room.players.findIndex(p=>p.id===id);
  const busy=room.players[1]&&!room.players[1].score&&room.players[1].start+TURN>now;
  return {id:room.id,mode:room.mode,seat,players:room.players.map(publicSeat),
    pending:room.sig&&!room.paid?room.sig:undefined,
    seed:seat>=0&&!room.players[seat].score?room.seed:undefined,
    expires:room.expires,busy:!!busy,winner:room.winner,paid:room.paid,
    until:seat>=0?room.players[seat].start+TURN:undefined};
}
function outcome(players){
  const [a,b]=players;
  return a.score.feet===b.score.feet?-1:a.score.feet>b.score.feet?0:1;
}
function board(h,id,day){
  return {day,champ:h?.champ?{name:h.champ.name,score:h.champ.score,mine:h.champ.id===id,defenses:h.champ.defenses}:null,
    plays:h?.plays||0,recent:h?.recent||[]};
}
function handler(store,rpc=devnet,clock=Date.now){
  return async function run(body,id){
    const now=clock(),day=Math.floor(now/DAY),key='hill-'+day;
    const {action,room:code,mode}=body;
    if(action==='lobby')return {...board(await store.read(key),id,day),time:now,nonce:id};
    if(action==='hill'){
      const player=name(body.name);
      const seat=await store.update(key+'-'+id,old=>{
        if(old&&!old.score&&now<old.start+TURN)return old;
        return {id,name:player,start:now,attempt:randomBytes(8).toString('hex')};
      });
      return {seed:parseInt(tag(key).slice(0,8),16),day,attempt:seat.attempt,name:seat.name,until:seat.start+TURN};
    }
    if(action==='climb'){
      check(body.day===day,'A new hill has opened. Play again.',409);
      const seat=await store.update(key+'-'+id,p=>{
        check(p&&p.attempt===body.attempt,'That round has expired.',409);
        if(!p.score)p.score=score(parseInt(tag(key).slice(0,8),16),body.inputs,p.start,now);
        return p;
      });
      const h=await store.update(key,h=>{
        h??={plays:0,champ:null,recent:[],seen:[]};
        if(h.seen.includes(seat.attempt))return h;
        h.seen=[seat.attempt,...h.seen].slice(0,128);h.plays++;
        const king=h.champ;
        if(seat.score.feet>0&&(!king||seat.score.feet>king.score.feet)){
          h.champ={id,name:seat.name,score:seat.score,defenses:king?.id===id?king.defenses:0};
        }else if(king&&king.id!==id)king.defenses++;
        h.recent=[{name:seat.name,feet:seat.score.feet},...h.recent].slice(0,4);
        return h;
      });
      return {...board(h,id,day),score:seat.score};
    }
    if(action==='create'){
      check(['free','sol'].includes(mode),'Choose a challenge type.');
      const wallet=mode==='sol'?walletProof(id,body.login,now):undefined;
      const roomId=randomBytes(12).toString('hex');
      const room={id:roomId,mode,seed:randomBytes(4).readUInt32LE(),expires:now+DAY,
        players:[{id,wallet,name:name(body.name),start:now}]};
      await store.create('room-'+roomId,room);
      return summary(room,id,now);
    }
    check(typeof code==='string'&&/^[a-f0-9]{24}$/.test(code),'Invalid challenge link.');
    const path='room-'+code;
    function valid(room){
      check(room,'Challenge not found.',404);
      check(room.expires>now,'This challenge has expired.',410);
      return room;
    }
    if(action==='status')return summary(valid(await store.read(path)),id,now);
    let broadcast;
    const room=await store.update(path,async current=>{
      const r=valid(current);
      const i=r.players.findIndex(p=>p.id===id);
      if(action==='join'){
        check(r.players[0].score,'Waiting for the host to finish.',409);
        check(i!==0,'Share the link with another player.');
        const old=r.players[1];
        if(i===1&&(old.score||now<old.start+TURN))return r;
        check(!old||(!old.score&&old.start+TURN<=now),'Another player took this challenge.',409);
        const wallet=r.mode==='sol'?walletProof(id,body.login,now):undefined;
        check(!wallet||wallet!==r.players[0].wallet,'Use a different wallet from the host.');
        const player=name(body.name);
        check(player!==r.players[0].name,'Pick a different player name.');
        r.players[1]={name:player,id,wallet,start:now};
        r.expires=Math.max(r.expires,now+TURN);
        return r;
      }
      check(i>=0,'You are a spectator.',403);
      const seat=r.players[i];
      if(action==='submit'){
        if(seat.score)return r;
        seat.score=score(r.seed,body.inputs,seat.start,now);
        if(i===1){r.winner=outcome(r.players);r.expires=now+DAY}
        return r;
      }
      check(r.mode==='sol'&&r.winner>=0&&r.winner!==i,'Only the losing wallet can settle.',403);
      if(r.paid)return r;
      if(action==='prepare'){
        const height=await rpc('getBlockHeight',[{commitment:'confirmed'}]);
        if(!r.tx||height>r.tx.lastValidBlockHeight){
          if(r.sig){
            const state=(await rpc('getSignatureStatuses',[[r.sig],{searchTransactionHistory:true}])).value[0];
            if(state&&!state.err&&['confirmed','finalized'].includes(state.confirmationStatus)){r.paid=r.sig;return r}
            check(state?.err,'Checking the previous payment. Do not pay again.',409);
          }
          r.tx=(await rpc('getLatestBlockhash',[{commitment:'confirmed'}])).value;
          r.sig=null;
        }
        return r;
      }
      if(action==='send'){
        check(r.tx&&typeof body.signed==='string'&&body.signed.length<=800,'Invalid transaction.');
        const signed=Buffer.from(body.signed,'base64');
        const tx=payment(r,r.tx.blockhash);
        check(signed.length===tx.length&&signed[0]===1&&signed.subarray(65).equals(tx.subarray(65)),'Wrong transfer.',403);
        const sig=signed.subarray(1,65);
        check(verify(null,signed.subarray(65),walletKey(seat.wallet),sig),'Wrong signer.',403);
        check(!r.sig||r.sig===bs58.encode(sig),'Payment already submitted.',409);
        r.sig=bs58.encode(sig);
        broadcast=signed.toString('base64');
        return r;
      }
      if(action==='receipt'){
        check(r.sig&&r.sig===body.signature,'Invalid receipt.');
        const state=(await rpc('getSignatureStatuses',[[r.sig],{searchTransactionHistory:true}])).value[0];
        if(state&&!state.err&&['confirmed','finalized'].includes(state.confirmationStatus))r.paid=r.sig;
        if(state?.err){r.sig=null;r.tx=null}
        return r;
      }
      check(false,'Unknown request.');
    });
    if(action==='send'){
      if(!room.paid)await rpc('sendTransaction',[broadcast,{encoding:'base64',preflightCommitment:'confirmed',maxRetries:3}]);
      return {signature:room.paid||room.sig};
    }
    const view=summary(room,id,now);
    if(action==='prepare'&&!room.paid)view.transaction=payment(room,room.tx.blockhash).toString('base64');
    return view;
  };
}
module.exports={handler,tag,check,payment};
