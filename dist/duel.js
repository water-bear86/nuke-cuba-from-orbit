'use strict';
const DuelBase=typeof module==='undefined'?Ballgame:require('./ballgame.js');
class Duel extends DuelBase {
  static pitchesPerRound=DuelBase.call('length');
  constructor(seed,extra=false){super(0,{seed,extra})}
  swing(pitch,ms,move){return DuelBase.call('swing',{pitch,input:[ms,move]})}
  static score(seed,inputs,extra=false){return DuelBase.call('score',{seed,inputs,extra})}
}
if(typeof module!=='undefined')module.exports=Duel;
