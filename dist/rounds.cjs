'use strict';
const {randomBytes}=require('node:crypto');
const {check}=require('./transfers.cjs');
const Duel=require('./duel');
const TURN=300000,DAY=86400000;
const seed=()=>randomBytes(4).readUInt32LE();
function name(value){
  check(typeof value==='string'&&/^[A-Za-z0-9_]{2,12}$/.test(value),'Use 2 to 12 letters, numbers or underscores.');
  return value.toUpperCase();
}
function score(key,inputs,started,now,extra=false){
  check(now-started>=(extra?1900:10500),'Round ended too soon.');
  try{return Duel.score(key,inputs,extra)}catch{check(false,'Invalid round.')}
}
function start(room,now){
  room.seed=seed();room.round??=0;room.deadline=null;
  for(const p of room.players){p.start=now;p.ready=false;p.score??={feet:0,hr:0,hits:0}}
}
function submit(room,i,body,now){
  if(room.winner!=null)return;
  const p=room.players[i],round=body.round??0;
  check(Number.isSafeInteger(round)&&round>=0&&round<=room.round,'Wrong inning.');
  if(p.ready||round<room.round)return;
  const result=score(room.seed,body.inputs,p.start,now,room.round>0);
  for(const k of ['feet','hr','hits'])p.score[k]+=result[k];
  p.ready=true;
  if(room.players.length<2||!room.players.every(x=>x.ready)){
    if(room.players.length===2)room.deadline=now+TURN;
    return;
  }
  const [a,b]=room.players;
  if(a.score.feet!==b.score.feet){
    room.winner=a.score.feet>b.score.feet?0:1;
    room.ended=now;
  }else{
    room.round++;
    start(room,now);
  }
}
function forfeit(room,now){
  if(room.winner!=null||!room.deadline||room.deadline>now)return;
  const i=room.players.findIndex(p=>p.ready);
  if(i!==-1){room.winner=i;room.forfeit=true;room.ended=room.deadline}
}
function summary(room,id,now){
  const seat=room.players.findIndex(p=>p.id===id);
  const active=seat>=0&&room.seed!=null&&room.winner==null&&!room.players[seat].ready;
  return {id:room.id,mode:room.mode,seat,round:room.round||0,time:now,
    players:room.players.map(p=>({name:p.name,wallet:p.wallet,score:p.score,ready:p.ready})),
    seed:active?room.seed:undefined,deadline:room.deadline,busy:room.players.length===2,
    winner:room.winner,forfeit:room.forfeit,expires:room.expires};
}
module.exports={name,score,start,submit,forfeit,summary,TURN,DAY};
