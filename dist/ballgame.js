'use strict';
// Canvas keeps a snapshot for drawing. All game transitions, including the
// random draw count, are defined in the same Rust module as server scoring.
const gameEngine=typeof module==='undefined'?Orbital:require('./orbital.js');
class Ballgame {
  static call(action,args){return gameEngine.call('game.'+action,args)}
  static bats=Ballgame.call('bats');
  constructor(bat=0,duel){
    const initial=duel?Ballgame.call('duel',duel):Ballgame.call('solo',{bat});
    Object.assign(this,initial);
    this.spec=Ballgame.bats[this.bat];
  }
  step(action,args={}){
    const {state,result}=Ballgame.call(action,{state:this,...args});
    Object.assign(this,state);
    return result;
  }
  pitch(){
    const length=Ballgame.call('draws',{state:this});
    return this.step('pitch',{rolls:Array.from({length},()=>Math.random())});
  }
  drive(pitch,delta,move=''){return Ballgame.call('drive',{state:this,pitch,delta,move})}
  advance(bases){return this.step('advance',{bases})}
  finishAB(){this.step('finishAB')}
  check(){this.step('check')}
  extra(){return this.step('extra')}
  take(outside){return this.step('take',{outside})}
  land(flight){return this.step('land',{flight})}
}
if(typeof module!=='undefined')module.exports=Ballgame;
