'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {escrow,rpc:mainnet,check}=require('./transfers.cjs');
const {league}=require('./crown.cjs');
const {name,score,start,submit,summary,forfeit,TURN,DAY}=require('./rounds.cjs');
const tag=value=>createHash('sha256').update(value).digest('hex');
function handler(store,rpc=mainnet,clock=Date.now,key,house,program){
  const ranked=league(store,escrow(rpc,key,house,program),clock);
  return async function run(body,id){
    const {action,room:code,mode}=body;
    const now=clock(),day=Math.floor(now/DAY),practiceSeed=parseInt(tag('practice-'+day).slice(0,8),16);
    if(action==='sync')return {time:now};
    if(action==='lobby')return {...await ranked({action:'board'},id),nonce:id};
    if(action==='tick')return ranked(body,id);
    if(mode==='sol')return ranked(body,id);
    if(action==='hill'){
      const attempt=randomBytes(8).toString('hex');
      const seat={id,name:name(body.name),start:now,attempt,seed:practiceSeed};
      await store.create('practice-'+id+'-'+attempt,seat);
      return {seed:practiceSeed,day,attempt,name:seat.name};
    }
    if(action==='climb'){
      check(typeof body.attempt==='string'&&/^[a-f0-9]{16}$/.test(body.attempt),'Invalid practice round.');
      const seat=await store.update('practice-'+id+'-'+body.attempt,p=>{
        check(p,'Practice expired.',409);
        if(!p.score)p.score=score(p.seed,body.inputs,p.start,now);
        return p;
      });
      return {score:seat.score};
    }
    if(action==='create'){
      check(mode==='free','Choose a challenge type.');
      const roomId=randomBytes(12).toString('hex');
      const room={id:roomId,mode,expires:now+DAY,players:[{id,name:name(body.name)}]};
      start(room,now);
      await store.create('room-'+roomId,room);
      return summary(room,id,now);
    }
    check(typeof code==='string'&&/^[a-f0-9]{24}$/.test(code),'Invalid challenge link.');
    const path='room-'+code;
    const initial=await store.read(path);
    if(!initial&&action==='status')return ranked(body,id);
    const room=await store.update(path,r=>{
      check(r&&r.mode==='free'&&r.round!=null,'This challenge has expired.',410);
      if(r.players.length<2||r.winner!=null)check(r.expires>now,'This challenge has expired.',410);
      forfeit(r,now);
      const i=r.players.findIndex(p=>p.id===id);
      if(action==='status')return r;
      if(action==='join'){
        check(r.players[0].ready,'Waiting for the host to finish.',409);
        check(i!==0,'Share the link with another player.');
        if(i===1)return r;
        check(!r.players[1],'Another player took this challenge.',409);
        const player=name(body.name);
        check(player!==r.players[0].name,'Pick a different player name.');
        r.players.push({name:player,id,start:now,ready:false,score:{feet:0,hr:0,hits:0}});
        r.deadline=now+TURN;
        return r;
      }
      check(i>=0,'You are a spectator.',403);
      check(action==='submit','Only funded duels can settle.',403);
      submit(r,i,body,now);r.expires=now+DAY;
      return r;
    });
    return summary(room,id,now);
  };
}
module.exports={handler,tag,check};
