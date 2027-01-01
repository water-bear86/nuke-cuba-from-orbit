'use strict';
const {createHash}=require('node:crypto');
const {escrow,rpc:mainnet,check}=require('./transfers.cjs');
const {call}=require('./orbital.js');
const {league}=require('./crown.cjs');
const {seed,token,summary,DAY}=require('./rounds.cjs');
const tag=value=>createHash('sha256').update(value).digest('hex');

// All paths are validated before touching storage. Free matches use their
// original keys and share the exact Rust inning engine used by ranked play.
function handler(store,rpc=mainnet,clock=Date.now,key,house,program,splitProgram){
  const ranked=league(store,escrow(rpc,key,house,program,splitProgram),clock);
  return async function run(body,id){
    const {action,room:code,mode}=body;
    const now=clock();
    if(action==='sync')return {time:now};
    if(action==='lobby')return {...await ranked({action:'board'},id),nonce:id};
    if(action==='tick'||mode==='sol')return ranked(body,id);
    const free=(current,fields)=>call('league.free',{current,body,id,now,seed:seed(),...fields});
    if(action==='hill'){
      const day=Math.floor(now/DAY),attempt=token(8);
      const practiceSeed=parseInt(tag('practice-'+day).slice(0,8),16);
      const player=free(null,{attempt,practiceSeed});
      await store.create('practice-'+id+'-'+attempt,player);
      return {seed:player.seed,day,attempt,name:player.name};
    }
    if(action==='climb'){
      check(typeof body.attempt==='string'&&/^[a-f0-9]{16}$/.test(body.attempt),'Invalid practice round.');
      const player=await store.update('practice-'+id+'-'+body.attempt,current=>free(current));
      return {score:player.score,...(player.receipt?{receipt:player.receipt}:{})};
    }
    if(action==='create'){
      const room=free(null,{uid:token(12)});
      await store.create('room-'+room.id,room);
      return summary(room,id,now);
    }
    check(typeof code==='string'&&/^[a-f0-9]{24}$/.test(code),'Invalid challenge link.');
    const path='room-'+code;
    if(action==='status'&&!await store.read(path))return ranked(body,id);
    return summary(await store.update(path,current=>free(current)),id,now);
  };
}
module.exports={handler,tag,check};
