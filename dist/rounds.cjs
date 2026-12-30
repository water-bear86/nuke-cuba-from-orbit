'use strict';
// Compatibility surface for native tests and the storage adapter. Rust owns
// inning state, deadlines, pitch validation and scoring. Entropy comes from Node.
const {randomBytes}=require('node:crypto');
const {call}=require('./orbital.js');
const {TURN,DAY}=call('league.constants');
const seed=()=>randomBytes(4).readUInt32LE();
const token=n=>randomBytes(n).toString('hex');
function replace(target,value){
  for(const key of Object.keys(target))if(!Object.hasOwn(value,key))delete target[key];
  return Object.assign(target,value);
}
const name=value=>call('league.name',{value});
const score=(seed,inputs,started,now,extra=false)=>call('league.score',{seed,inputs,started,now,extra});
const summary=(room,id,now)=>call('league.summary',{room,id,now});
function start(room,now){
  replace(room,call('league.start',{room,now,seed:seed()}));
}
function submit(room,seat,body,now){
  replace(room,call('league.submit',{room,seat,body,now,seed:seed()}));
}
function forfeit(room,now){
  replace(room,call('league.forfeit',{room,now}));
}
function playPitch(room,seat,body,now,received){
  replace(room,call('league.pitch',{room,seat,body,now,received,seed:seed(),pitchId:token(16)}));
}
module.exports={name,score,start,submit,playPitch,forfeit,summary,TURN,DAY,token,seed,replace};
