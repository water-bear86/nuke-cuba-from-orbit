'use strict';
const DuelBase=typeof module==='undefined'?Ballgame:require('./ballgame.js');
class Duel extends DuelBase {
  static pitchesPerRound=DuelBase.call('length');
  constructor(seed,extra=false,scoring){super(0,{seed,extra,scoring})}
  swing(pitch,ms,move){return DuelBase.call('swing',{pitch,input:[ms,move],seed:this.seed,scoring:this.scoring})}
  static score(seed,inputs,extra=false){return DuelBase.call('score',{seed,inputs,extra})}
}
if(typeof module!=='undefined')module.exports=Duel;
