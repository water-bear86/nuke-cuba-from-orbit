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
  for(const p of room.players){
    if(room.mode==='sol'){p.shots=[];delete p.pitch}
    p.start=now;p.ready=false;p.score??={feet:0,hr:0,hits:0}}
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
// A ranked swing is timed at API ingress, before any reads, writes or retries.
// Clients can choose a direction but never send a score, timestamp or swing log.
function playPitch(room,i,body,now,received){
  const p=room.players[i],n=p.shots.length,extra=room.round>0;
  if(body.action==='swing'&&p.last&&p.last.id===body.pitchId)return;
  check(!p.ready&&room.round===body.round&&n===body.index,'Refresh your inning.',409);
  check(body.inputs===undefined&&body.ms===undefined&&body.score===undefined,'Live swings only.');
  if(body.action==='pitch'){
    if(p.pitch)return;
    const game=new Duel(room.seed,extra);
    game.pitches=n;
    p.pitch={id:randomBytes(16).toString('hex'),start:now+2100,ball:game.pitch()};
    return;
  }
  const pitch=p.pitch;
  check(pitch&&pitch.id===body.pitchId,'Wrong pitch.',409);
  check(body.move===null||['','left','right','bunt'].includes(body.move),'Invalid swing.');
  const ms=received-pitch.start;
  check(ms>=0,'Wait for the pitch.',409);
  const input=ms>2000||body.move===null?null:[ms,body.move];
  p.shots.push(input);
  p.last={id:pitch.id,input};
  delete p.pitch;
  if(p.shots.length===(extra?1:Duel.pitchesPerRound)){
    submit(room,i,{round:room.round,inputs:p.shots},now);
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
  const ranked=room.mode==='sol',player=room.players[seat];
  let partial;
  if(active&&ranked&&player.shots.length){
    const inputs=player.shots.concat(Array(Duel.pitchesPerRound-player.shots.length).fill(null));
    const addition=Duel.score(room.seed,inputs);
    partial={...player.score};
    for(const key of ['feet','hits','hr'])partial[key]+=addition[key];
  }
  const turn=active&&ranked?{index:player.shots.length,pitch:player.pitch}:undefined;
  return {id:room.id,mode:room.mode,seat,turn,round:room.round||0,time:now,
    players:room.players.map(p=>({name:p.name,wallet:p.wallet,score:p===player&&partial?partial:p.score,ready:p.ready})),
    seed:active&&!ranked?room.seed:undefined,deadline:room.deadline,busy:room.players.length===2,
    winner:room.winner,forfeit:room.forfeit,expires:room.expires};
}
module.exports={name,score,start,submit,playPitch,forfeit,summary,TURN,DAY};
