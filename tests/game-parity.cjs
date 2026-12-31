'use strict';
// Gameplay snapshots from the last JS release (0fe178b). The optional
// --baseline switch prints the old release including its standalone board.
// The board fixture now covers the embedded King of the Hill layout.
// Tiny libm differences in sin/hypot are ignored below eight decimal places.
// Integers, timing decisions, all input records and scores remain exact.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const vm=require('node:vm');
const baseline=process.argv.includes('--baseline');
const previous=file=>require('node:child_process').execFileSync(
  'git',['show','0fe178b62fbe08f81b827344cf2592d0baf9bb17:dist/'+file+'.js'],{cwd:__dirname,encoding:'utf8'}
);
const {Ballgame,Duel}=baseline?
  vm.runInNewContext(previous('ballgame')+'\n'+previous('duel')+'\n;({Ballgame,Duel})',{Math}):
  {Ballgame:require('../dist/ballgame.js'),Duel:require('../dist/duel.js')};
const fixtures={
  field:'6d9a234c66e705041967fcd3e4d4cfd0fde8347620707b187514691a632110e1',
  art:'5a66af13fa8abc6174f88605ec57c0a584f71d284a03189b71c3edecb39f36f6',
  board:'e03153c0b759e59fb56174af79b5409c6214e7191557f8f20d3e322677e621c0',
  solo:'a6c4f4f781b2fbbc1cf455ea10b52a20b03fe6baddb1087d2ed28f6e3bc6e998',
  scoring:'0dc113142bc39f7ac37e5c846cd34704a2a84b909cad66136279ff4ce1ff6b8c',
  duels:'e13be25db3dd8671a8b71d5adf319ffea46c7adcd3295bcc819e4dc992125839'
};
function digest(label,collect){
  const hash=crypto.createHash('sha256');
  function add(value){
    const serialized=JSON.stringify(value,(_,v)=>{
      if(v && typeof v==='object'&&!Array.isArray(v))
        return Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0));
      return typeof v==='number'&&!Number.isInteger(v)?Math.round(v*1e8)/1e8:v;
    });
    hash.update(serialized+'\n');
  }
  collect(add);
  const result=hash.digest('hex');
  if(baseline)console.log(label,result);
  else assert.equal(result,fixtures[label],label+' diverged from its snapshot');
}
function stream(seed){
  return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
}
const moves=['','bunt','left','right'];
digest('solo',add=>{
  const random=Math.random;
  Math.random=stream(0x12345678);
  try{
    add(Ballgame.bats);
    for(let bat=0;bat<6;bat++){
      const g=new Ballgame(bat);
      for(let i=0;i<42;i++){
        const p=g.pitch();
        add(p);
        for(const move of moves){
          for(const scale of [-1,-.79,-.56,-.35,-.12,0,.22,.48,.81,1]){
            add(g.drive(p,scale*p.window,move));
          }
        }
      }
    }
  }finally{Math.random=random}
});
digest('scoring',add=>{
  for(let bat=0;bat<6;bat++)for(let bases=0;bases<8;bases++){
    for(const hit of [
      {bases:4,home:true,feet:440},{bases:2,feet:304},{bases:1,bunt:true,feet:55},
      {bases:1,feet:144},{bases:0,caught:true,feet:273},null
    ]){
      const g=new Ballgame(bat);g.bases=bases;
      add(g.take(false));
      if(hit)add(g.land(hit));
      else for(let i=0;i<4;i++)add(g.take(true));
      add(g);
    }
  }
});
digest('duels',add=>{
  const rng=stream(0x87654321);
  for(let round=0;round<144;round++){
    const extra=round%5===0;
    const seed=[0,0xffffffff,0x80000000][round]??Math.floor(rng()*2**32);
    const g=new Duel(seed,extra),inputs=[];
    for(let i=0;i<g.limit;i++){
      const p=g.pitch(),timing=Math.round((p.duration+p.window*(rng()*2.4-1.2))*1000);
      const input=[timing,moves[Math.floor(rng()*4)]];
      inputs.push(input);
      const f=g.swing(p,...input);
      add([p,f,f?g.land(f):g.take(),g]);
    }
    add(Duel.score(seed,inputs,extra));
  }
});
if(!baseline){
  assert.throws(()=>Duel.score(42,[],false),/Wrong pitch count/);
  assert.throws(()=>Duel.score(42,[[1001,'invalid']],true),/Bad swing/);
  console.log('PASS Rust/Wasm matches the JS release for six bats, 10,080 flights, all base layouts and 144 seeded duels');
}
digest('art',add=>{
  const layers=[];
  if(baseline){
    const document={createElement:()=>{
      const rects=[];
      layers.push(rects);
      return {getContext:()=>({fillRect(...args){rects.push([...args,this.fillStyle])}})};
    }};
    vm.runInNewContext(previous('rack')+'\nfor(let i=0;i<6;i++)batArt(i)',{document});
  }else layers.push(...require('../dist/orbital.js').call('bats.art').layers);
  add(layers);
});
digest('board',add=>{
  const board=baseline?vm.runInNewContext(previous('stakes')+'\n'+previous('battleboard')+'\nBattleboard'):require('../dist/battleboard.js');
  const time=1780000000000;
  const host={id:'aa',names:['A&B','F>G'],phase:'sign',king:true,bid:true,streak:5,terms:{entry:123400000},expires:time+60001};
  const generic={...host,id:'b',phase:'open',king:false,bid:false,names:['Test']};
  const rival={id:'d12',name:'<RIVAL>',streak:3};
  const champion={id:'01',name:'K"ING',streak:5,king:true};
  const signed={wallet:'abcXYZ0123456',name:'WILD'};
  for(const params of [
    {},{enabled:true,stake:10000000},
    {enabled:true,stake:123400000,session:signed,onlineCount:2,king:champion,
      rivals:[rival,champion],incoming:[host],bids:[host],open:[generic],leaders:[champion,rival]},
    {enabled:false,king:champion,rivals:[rival],open:[generic],bids:[host]},
    {enabled:true,king:{...champion,mine:true},own:[host],bids:[generic],rivals:[rival]},
    {enabled:true,king:champion,rivals:[{...champion,busy:true},{...rival,id:'x<'}],
      open:[generic,{...host,expires:time}],leaders:[rival,champion,rival,champion]}
  ])add(board.render({time,...params}));
});
if(!baseline)console.log('PASS six original bat sprites and six embedded Battleboard snapshots');
// Compare the actual sequence of draw calls while using a canvas recorder.
// No DOM, time source, browser wallet or network is involved.
digest('field',add=>{
  const source=baseline?previous('game'):require('node:fs').readFileSync(__dirname+'/../dist/game.js','utf8');
  const bodies=['down','outfield','escapeToBay'].map(name=>{
    const start=source.indexOf('function '+name+'(');
    assert(start>=0);
    return source.slice(start,source.indexOf('\n}',start)+2);
  });
  const ops=[];
  const draw=name=>(...args)=>{if(name!=='rotate'||args[0])ops.push([name,...args])};
  const env={
    Orbital:baseline?null:require('../dist/orbital.js'),
    g:new Proxy({},{get:(_,name)=>draw(name)}),art:{diamond:'d',tremp:'t',runners:'r'},
    mix:(a,b,t)=>a+(b-a)*t,clamp:(v,l,h)=>Math.max(l,Math.min(h,v)),ease:t=>t*t*(3-2*t),
    jumpAt:.84,splashAt:1.7,shockTime:.32,blastRadius:.19,TAU:2*Math.PI,
    smokyFudel:()=> 'soot',pose:2, Math,
    mapPoint:(x,y)=>[env.view.x+env.view.w*x,env.view.y+env.view.h*y]
  };
  for(const key of ['bay','shadow','actor','smolder','splash','nightSky','imageAt','blastGround','fireball','scorchedFielder','runners','bomb','umpire'])env[key]=draw(key);
  vm.runInNewContext(bodies.join('\n'),env);
  const game=new Ballgame(),pitch=game.pitch();
  for(const [w,h,reduce] of [[1280,720,false],[390,844,false],[390,844,true]]){
    const u=Math.min(w*1.23,h),ground=h*.932,zx=w*.5-u*.13,bx=zx+u*.145;
    const dw=Math.min(h*2.24,Math.max(w,Math.min(w*1.14,h*1.24))),dh=Math.min(h,dw/1.24);
    const view={x:(w-dw)*.5,y:h-dh,w:dw,h:dh};
    Object.assign(env,{w,h,u,ground,zx,bx,view,reduce,ux:bx+u*.234,zy:ground-u*.181,sy:h*.21});
    for(const wide of [true,false]){
      env.pitch={...pitch,wide,curve:.085};
      for(const t of [0,.21,.72,.85,1,1.022,1.14])add(env.down(t));
    }
    for(const age of [0,.13,.38,.81,.87,1.15,1.39,1.7,1.92,2.33,2.65]){
      env.age=age;env.escapeToBay();add(ops.splice(0));
    }
    for(const [scale,move] of [[-.92,''],[-.66,''],[-.31,''],[0,''],[0,'bunt'],[.56,'right']]){
      const f=game.drive(pitch,pitch.window*scale,move);
      for(const [phase,t] of [['fly',0],['fly',.4],['fly',.86],['fly',.93],['fly',1],['result',.01],['result',.23],['result',.52]]){
        const age=phase==='fly'?f.hang*t:t;
        Object.assign(env,{phase,age,clock:age+1,fly:{...f,blast:phase==='result'&&!f.home&&!f.caught}});
        env.outfield();add(ops.splice(0));
      }
    }
  }
});
if(!baseline)console.log('PASS pitch, jump, splash, glove, chase and scorch draw calls at 219 frame samples');
