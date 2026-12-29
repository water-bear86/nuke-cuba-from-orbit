'use strict';
// Both seats use the very same six pitches and the same wooden bat.
// A score is derived entirely from timed swings, both locally and on the server.
const DuelBase=typeof module==='undefined'?Ballgame:require('./ballgame.js');
class Duel extends DuelBase {
  static pitchesPerRound=6;
  constructor(seed,extra=false){
    super(0);
    this.seed=seed;this.limit=extra?1:Duel.pitchesPerRound;
    this.inputs=[];
    this.feet=0;
    this.opponent=Infinity;
  }
  pitch(){
    const id=this.pitches++;
    if(id>=this.limit)throw Error('Round complete');
    let seed=(this.seed+Math.imul(id+1,0x9e3779b1))>>>0;
    const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const gold=id===4;
    return {id,warm:false,wide:false,gold,origin:.24+rand()*.52,curve:(rand()-.5)*.22,
      duration:1.52-.084*id+rand()*.23,window:gold?.235:.192};
  }
  extra(){return false}
  check(){this.over=this.pitches===this.limit}
  take(){
    this.inputs.push(null);
    const call=super.take(false);
    this.check();
    return call;
  }
  land(f){
    this.inputs.push(f.input);
    if(!f.caught)this.feet+=f.feet;
    return super.land(f);
  }
  swing(p,ms,move){
    if(!Number.isInteger(ms)||ms<0||ms>2000||!['','left','right','bunt'].includes(move))throw Error('Bad swing');
    const delta=ms/1000-p.duration;
    if(Math.abs(delta)>p.window)return null;
    return {...this.drive(p,delta,move),input:[ms,move]};
  }
  static score(seed,inputs,extra=false){
    const round=new Duel(seed,extra);
    if(!Array.isArray(inputs)||inputs.length!==round.limit)throw Error('Wrong pitch count');
    for(const swing of inputs){
      const p=round.pitch();
      if(swing===null){round.take();continue}
      if(!Array.isArray(swing)||swing.length!==2)throw Error('Bad swing');
      const f=round.swing(p,...swing);
      if(f)round.land(f);else round.take();
    }
    return {feet:round.feet,hr:round.homers,hits:round.hits};
  }
}
if(typeof module!=='undefined')module.exports=Duel;
