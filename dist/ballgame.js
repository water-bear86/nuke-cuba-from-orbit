'use strict';
// All coordinates in the outfield are normalized to the diamond camera.
class Ballgame {
  static bats=[
    {name:'Wooden bat',perk:'Classic swing. Full power on a clean hit.',cost:0,window:1,power:0},
    {name:'Aluminium bat',perk:'Wider timing window. A little less distance.',cost:0,window:1.2,power:-.05},
    {name:'Titanium bat',perk:'Harder hits carry an extra 15%.',cost:2000,window:1,power:.15},
    {name:'Corked bat',perk:'Easy doubles. Very legal. Ask Toly.',cost:5500,window:1.15,power:.1},
    {name:'Rocket bat',perk:'Extra thrust. More homers. Much louder.',cost:11000,window:1,power:.42},
    {name:'Soviet prototype',perk:'Hit a walk-off homer. Keep looking up.',cost:20000,window:1.2,power:.56}
  ];
  constructor(bat=0){
    this.bat=bat;
    this.spec=Ballgame.bats[bat];
    this.runs=0; this.opponent=3; this.inning=9;
    this.outs=this.balls=this.strikes=this.pitches=0;
    this.bases=0; this.hits=this.homers=this.points=0;
    this.over=false; this.won=false;
  }
  pitch(){
    const id=this.pitches++, warm=id===0;
    const gold=id%6===4;
    const wide=!warm&&!gold&&id>1&&(id%7===3||Math.random()<.09);
    const duration=warm?1.46:Math.max(.82,1.48-.032*id-(gold?.19:0)+Math.random()*.24-.12);
    const origin=[.28,.71,.43,.57,.34,.65,.51,.27,.6,.44][id%10];
    return {id,warm,wide,gold,duration,origin,curve:warm?0:(Math.random()-.5)*.2,
      window:Math.max(.154,Math.min(.222,duration*.165))*this.spec.window};
  }
  // A catch depends on the length of the chase before the missile drops.
  drive(p,delta,move=''){
    const error=Math.min(1,Math.abs(delta)/p.window);
    const quality=1-error;
    const bunt=move==='bunt',aimed=move==='left'||move==='right';
    const power=this.spec.power;
    const home=!bunt&&quality>(p.gold?.66:.789)-power*.38;
    const dir=aimed?(move==='left'?-1:1):delta<0||(bunt&&delta===0)?-1:1;
    const spread=bunt?.08+.105*error:aimed?.165+.14*error:.335*error;
    const toX=.5+dir*spread;
    const toY=bunt?.745-.16*error:home?.206:.314+error*.157-power*.055;
    const shifted=Math.sin(p.id*1.29)*.062;
    const fielders=[[.18+shifted,.447],[.5+shifted,.39],[.82+shifted,.447],[.317,.584],[.678,.584],[.207,.66],[.792,.66]];
    const hang=bunt?.74+error*.18:home?1.42:.87+quality*.43;
    const distance=([x,y])=>Math.hypot((x-toX)*1.35,y-toY);
    const closest=fielders.map(distance).reduce((i,n,j,a)=>n<a[i]?j:i,0);
    const gap=distance(fielders[closest]);
    const speed=.082+Math.min(.023,p.id*.0015);
    const reach=(hang-.23)*speed+.014;
    const caught=!home&&gap<=reach;
    const bases=home?4:caught?0:bunt?1:quality>(this.bat===3?.3:.56)?2:1;
    const feet=Math.round(bunt?24+error*48:((home?410:134)+quality*(home?65:288))*(1+power));
    return {home,toX,toY,fielders,closest,hang,reach,gap,caught,bases,feet,dir,bunt,aimed};
  }
  advance(n){
    let runners=(this.bases<<1)|1;
    runners<<=n-1;
    this.bases=runners&7;
    let added=0; for(let r=runners>>3;r;r>>=1)added+=r&1;
    this.runs+=added; return added;
  }
  finishAB(){this.balls=this.strikes=0}
  check(){
    if(this.runs>this.opponent){
      this.won=this.over=true; this.points+=1000+250*(3-this.outs);
    }else if(this.outs===3&&this.runs<this.opponent)this.over=true;
  }
  extra(){
    if(!this.over&&this.outs===3&&this.runs===this.opponent){
      this.inning++;this.outs=0;this.bases=2;this.finishAB();return true;
    }
    return false;
  }
  take(isBall){
    if(isBall){
      if(++this.balls<4)return {title:'BALL '+this.balls,why:'Outside',pose:0};
      this.finishAB();
      const added=this.bases===7?1:0;
      this.bases=(this.bases|(this.bases+1))&7;
      this.runs+=added;this.points+=100+500*added;this.check();
      return {title:'WALK!',why:added?'Walked in a run':'Take your base',pose:2};
    }
    if(++this.strikes<3)return {title:'STRIKE '+this.strikes,pose:1};
    this.finishAB();this.outs++;this.check();
    return {title:'STRIKEOUT!',why:this.outs+' '+(this.outs===1?'out':'outs'),pose:1};
  }
  land(f){
    this.finishAB();
    if(f.caught){
      this.outs++;this.check();
      return {title:'CAUGHT!',why:'Tremp makes the grab',pose:1};
    }
    this.hits++;if(f.home)this.homers++;
    const added=this.advance(f.bases);
    this.points+=f.bases*100+500*added;
    this.check();
    return {title:added===4?'GRAND SLAM!':f.home?'HOME RUN!':f.bunt?'BUNT!':f.bases===2?'DOUBLE!':'SINGLE!',
      why:f.feet+' FT'+(added?'  /  +'+added+(added===1?' RUN':' RUNS'):'  /  SAFE'),pose:2};
  }
}
if(typeof module!=='undefined')module.exports=Ballgame;
