(() => {
'use strict';
const $ = id => document.getElementById(id);
const field=$('field'), arena=$('arena'), g=arena.getContext('2d');
const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches;
const clamp=(v,l,h)=>Math.max(l,Math.min(h,v));
const rand=(a,b)=>a+Math.random()*(b-a);
const pad=n=>String(n).padStart(6,'0');
const touch=matchMedia('(pointer:coarse)').matches;
const read=k=>{try{return localStorage.getItem('fudel.'+k)}catch{return null}};
const save=(k,v)=>{try{localStorage.setItem('fudel.'+k,v)}catch{}};
let best=Number(read('best'))||0, muted=read('muted')==='1';
const volume=$('gameVolume');
volume.value=read('volume')||'30';
const sound=new ArcadeSound(+volume.value);
$('record').textContent=pad(best);
const art={};
const ready=Promise.all(['fudel','runners','tremp','rockets','ump','eagle','park','diamond'].map(k=>new Promise((done,fail)=>{
  const im=art[k]=new Image();im.onload=done;im.onerror=fail;im.src=k+'.webp';
}))).catch(()=>false);
function arm(){if(!muted)sound.arm()}
function soundIcon(){
  volume.value=muted?0:sound.volume;
  $('volumeValue').textContent=volume.value+'%';
  $('audio').querySelector('use').setAttribute('href',muted?'#mute':'#volume');
  $('audio').setAttribute('aria-pressed',String(muted));
  $('audio').setAttribute('aria-label',muted?'Enable sound':'Mute sound');
}
soundIcon();
volume.oninput=()=>{
  muted=+volume.value===0;
  if(!muted){sound.setVolume(+volume.value);save('volume',volume.value)}
  else sound.mute();
  save('muted',muted?1:0);soundIcon();
};
$('audio').onclick=()=>{
  muted=!muted;save('muted',muted?1:0);soundIcon();
  if(muted)sound.mute();
  else{
    arm();
    if(state==='play'&&phase==='pitch')sound.pitch(pitch,pitch.duration-elapsed);
    else sound.ruling();
  }
};
const mix=(a,b,t)=>a+(b-a)*t;
const ease=t=>t*t*(3-2*t);
const TAU=Math.PI*2;
let state='home',phase='',clock=0,age=0,stamp,raf=0,waiting=false;
let game,pitch,fly,prevOrigin=.48,pose=0,elapsed=0,swung=-5,missed=false;
let w,h,u,ground,zx,zy,bx,ux,sy,px,view;
let sparks=[],shudder=0,bannerEnd=0;
let strikeLevel=0;
const impactAt=.15,runAt=.82,jumpAt=.84,splashAt=1.70;
let lastPlay=[],strikeReel=[],review=null,reviewed=false,skipNextHighlight=false;

const $label=$('callout').firstElementChild, $sub=$('callout').lastElementChild;
const main=$('game');
const bats=Ballgame.bats;
let career=Math.max(best,Number(read('career'))||0);
let selected=Number(read('bat'))||0;
if(!bats[selected]||bats[selected].cost>career)selected=0;
let earned=0,startingPoints=career;
let match=null;
const ranked=()=>match?.mode==='sol';
function serverElapsed(){
  return (performance.now()+match.serverOffset-match.livePitch.start)/1000;
}
function returnToRoom(round){
  if(match===round)enterLobby(round.id);
}
async function fetchPitch(round,index){
  try{
    const data=await pvp.request('pitch',{mode:'sol',room:round.id,round:round.round,index});
    if(match!==round)return;
    const active=data.turn?.pitch;
    if(!active||data.round!==round.round){returnToRoom(round);return}
    round.livePitch=active;pitch=active.ball;
    if(state==='play')$('prompt').textContent='Get ready';
  }catch{returnToRoom(round)}
}
async function sendSwing(round,move){
  const token=round.livePitch;
  setPhase('checking');
  $('prompt').textContent='Checking swing…';
  try{
    const data=await pvp.request('swing',{mode:'sol',room:round.id,round:round.round,
      pitchId:token.id,index:token.ball.id,move});
    if(match!==round)return;
    if(data.call?.id!==token.id){returnToRoom(round);return}
    round.result=data;
    const input=data.call.input;
    const flight=input&&game.swing(pitch,...input);
    if(!flight){
      if(input){missed=true;pitch.missAt=elapsed;sound.swing()}
      elapsed=pitch.duration+pitch.window;callAtPlate();
    }else{
      elapsed=input[0]/1000;swung=clock;
      contact(flight,input[1]);
    }
  }catch{returnToRoom(round)}
}
const pvp=new ChallengeLobby(home,async round=>{
  arm();
  if(await ready===false)throw Error('Field failed to load. Reload to retry.');
  if(state!=='lobby')return;
  match=round;selected=0;begin();
});
function enterLobby(code=''){
  state='lobby';match=null;sound.scene('quiet');cancelAnimationFrame(raf);clearMoves();
  rack.el.hidden=$('cover').hidden=$('shade').hidden=$('best').hidden=field.hidden=$('stop').hidden=true;
  main.dataset.view='lobby';pvp.open(code);
}
$('versus').onclick=()=>enterLobby();
const rack=new BatRack(start,home,i=>sound.pickup(i));
function chooseBat(){
  arm();sound.scene('locker');cancelAnimationFrame(raf);clearMoves();
  state='locker';main.dataset.view=state;
  $('cover').hidden=$('shade').hidden=$('best').hidden=field.hidden=$('stop').hidden=true;
  rack.open(selected,career);
}
function bank(){
  if(match)return;
  const added=game.points-earned;
  if(added<=0)return;
  earned=game.points;career=Math.max(career,Number(read('career'))||0)+added;
  save('career',career);
}

const moves={KeyS:'left',KeyB:'bunt',KeyK:'right'};
const held=new Set();
let finger=null;
function clearMoves(){held.clear();finger=null}
function stance(){
  if(phase==='contact')return fly.move;
  if(missed||!(phase==='pitch'||phase==='ready'))return '';
  if(review)return review.clip.move;
  return finger?.move||moves[Array.from(held).at(-1)]||'';
}
function chalk(){
  return [['left','S',zx-u*.11],['bunt','B',zx],['right','K',zx+u*.11]];
}
function plateMarks(){
  const move=stance(),fs=Math.max(12,u*.026);
  g.save();g.font='700 '+fs+'px Silk,monospace';g.textAlign='center';g.textBaseline='middle';
  for(const [key,label,x] of chalk()){
    const active=move===key;
    g.fillStyle=active?'#fff053':key==='bunt'?'#ac795797':'#fff4c688';
    if(active){g.lineWidth=3;g.strokeStyle='#351126';g.strokeText(label,x,ground)}
    g.fillText(label,x,ground);
  }
  g.restore();
}

const baseCoords=[[.5,.882],[.734,.669],[.5,.544],[.259,.669],[.5,.882]];
function resize(){
  const d=Math.min(devicePixelRatio||1,2);
  w=innerWidth;h=innerHeight;arena.width=Math.round(w*d);arena.height=Math.round(h*d);g.setTransform(d,0,0,d,0,0);
  g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';
  u=Math.min(h,w*1.23);px=Math.max(1.6,Math.round(u*.004));ground=h*.932;
  zx=w*.5-u*.13;zy=ground-u*.181;bx=zx+u*.145;ux=bx+u*.234;
  sy=Math.max(h*.19,Math.min(h*.29,$('hud').getBoundingClientRect().bottom+u*.084+7));
  // Widen the diamond on phones. Crop just the outer stands, leaving
  // both foul-line fielders and every playable target visible.
  const dw=Math.min(h*2.24,Math.max(w,Math.min(w*1.14,h*1.24)));
  const dh=Math.min(h,dw/1.24);
  view={x:(w-dw)/2,y:h-dh,w:dw,h:dh};
  sparks=[];if(state==='pause')draw();
}
window.addEventListener('resize',resize);
function hud(){
  $('hud').classList.toggle('h2h',!!match);
  $('rival').textContent=match?'Target':'Tremp';$('side').textContent=match?'You':'Fudel';
  $('targetFeet').textContent=match?(match.target??'...'):3;
  if(match){
    $('runs').textContent=game.feet;
    $('inning').textContent=match.round>0?'OT '+match.round:'P '+game.pitches+'/6';
    $('outs').textContent=game.homers+' HR';
    $('count').textContent='FT';
    $('count').setAttribute('aria-label',game.feet+' feet');
    return;
  }
  $('runs').textContent=game.runs;
  $('inning').textContent='BOT '+game.inning;
  $('outs').textContent=game.outs+' OUT';
  $('count').textContent=game.balls+'-'+game.strikes;
  $('count').setAttribute('aria-label',game.balls+' balls, '+game.strikes+' strikes');
  const occupied=[];
  [...$('bases').children].forEach((el,i)=>{
    const on=!!(game.bases&(1<<i));el.classList.toggle('on',on);if(on)occupied.push(i+1);
  });
  $('bases').setAttribute('aria-label',occupied.length?'Occupied bases '+occupied.join(', '):'Bases empty');
}
function banner(a,b,duration=1,color='#ffe143'){
  $label.textContent=a;$label.style.color=color;$sub.textContent=b;
  const box=$('callout');box.hidden=false;box.classList.remove('pop');void box.offsetWidth;box.classList.add('pop');
  bannerEnd=clock+duration;
}
function setPhase(name){age=0;phase=name;main.dataset.phase=phase}
function spark(x,y,n,colors){
  for(let i=0;i<(reduce?3:n);i++){
    const angle=rand(0,TAU),v=rand(.065,.5)*u;
    sparks.push({x,y,dx:v*Math.cos(angle),dy:v*Math.sin(angle)-u*.08,r:rand(1.1,3)*px,c:colors[i%colors.length],life:rand(.21,.61)});
  }
}
function windup(){
  setPhase('ready');pose=0;swung=-8;waiting=false;missed=false;strikeLevel=0;
  prevOrigin=pitch?pitch.origin:.5;pitch=game.pitch();
  if(ranked()){
    match.livePitch=null;
    fetchPitch(match,pitch.id);
  }
  $('prompt').textContent='';
  if(match){
    hud();
    if(match.round>0)banner('SUDDEN DEATH','One pitch each. Keep going until someone wins.',1.56);
    else if(pitch.id===0)banner('SIX PITCHES','Swing on green. Uncaught feet count.',1.85);
    else if(pitch.id===5)banner('LAST PITCH',game.feet+' FT',.83);
    return;
  }
  if(pitch.warm)banner('BOTTOM 9TH','Fudel trails 3–0. Four runs win.',1.48);
  else if(game.extra()){
    hud();banner('EXTRAS!','Tie game. Runner on second.',1.46);
  }
}
function launch(){
  setPhase('pitch');elapsed=0;$('callout').hidden=true;
  $('prompt').textContent=pitch.warm?'Wait for green':pitch.wide?'Wide pitch! Don’t swing':pitch.gold?'Gold pitch! Bigger sweet spot':pitch.id<4?'Swing on green':'';
  sound.pitch(pitch);
}
function swing(){
  if(state!=='play'||phase!=='pitch'||missed)return;
  if(ranked()){sendSwing(match,stance());return}
  const ms=Math.round(elapsed*1000);
  const delta=(match?ms/1000:elapsed)-pitch.duration;
  if(pitch.warm&&delta<-pitch.window){return}
  arm();swung=clock;
  if(pitch.wide||Math.abs(delta)>pitch.window){
    missed=true;pitch.missAt=elapsed;sound.swing();
    $('prompt').textContent=pitch.wide?'Chased it!':'Too early!';return;
  }
  const move=stance();
  contact(match?game.swing(pitch,ms,move):game.drive(pitch,delta,move),move);
}
function contact(flight,move){
  fly=flight;fly.move=move;fly.before=game.bases;waiting=false;setPhase('contact');
  $('prompt').textContent='';$('callout').hidden=true;
  sound.bat(selected,fly.bunt);
  if(fly.bunt){spark(zx,zy,7,['#fff','#ffdf6c']);return}
  spark(zx,zy,28,['#fff','#ffef65','#ff9022','#76ffe3']);shudder=.13;
}
function callAtPlate(){
  const isBall=!missed&&pitch.wide;
  // take() clears the count on a strikeout. Keep the outgoing batter's pose for the gag.
  strikeLevel=isBall?0:game.strikes+1;
  const prior=game.strikes,call=game.take(isBall);
  remember(call,prior,null);
  bank();
  pose=call.pose;hud();$('prompt').textContent='';
  if(isBall){
    setPhase('verdict');banner(call.title,call.why,1.1,'#80fce9');
    sound.ball(call.title==='WALK!');
  }else{
    setPhase('strike');swung=-8;
  }
}
function strikeImpact(){
  const why=strikeLevel===3?'':pitch.wide?'You chased it':missed?'Too early':'Watch the green ring';
  banner('STRIKE '+strikeLevel+(strikeLevel===3?'!':''),why,1.08,'#ff845e');
  spark(bx-u*.04,zy,19+strikeLevel*5,['#ffe990','#ffa236','#ff533c','#442032']);
  shudder=.11+strikeLevel*.025;
  sound.strike(strikeLevel);
}
function land(){
  const prior=game.strikes,call=game.land(fly);
  remember(call,prior,fly);
  bank();
  fly.blast=!fly.caught&&!fly.home;
  $('callout').classList.toggle('low',fly.blast&&!fly.bunt);
  pose=call.pose;setPhase('result');hud();$('prompt').textContent='';
  banner(call.title,call.why,1.28,fly.caught?'#ff9770':fly.home?'#ffe22b':'#90ffe7');
  sound.result(fly);
  if(fly.blast){
    const [x,y]=mapPoint(fly.toX,fly.toY);
    spark(x,y,32,['#fff9b8','#ffb625','#fa5316','#481b37']);
    shudder=.19;
  }else if(fly.home){
    for(const a of [.19,.46,.8])spark(w*a,h*(.22+rand(-.06,.05)),35,['#f29fff','#ffeb54','#ffffff','#ff4858']);
    shudder=.085;
  }
}
function nextPlay(){
  if(game.over)finish();else windup();
}
// Decide once per completed play, independently of pitch generation, scoring
// and the number of frames rendered. Never auto-cut two highlights in a row.
function pickReplay(){
  if(skipNextHighlight){skipNextHighlight=false;return false}
  const roll=crypto.getRandomValues(new Uint32Array(1))[0];
  skipNextHighlight=roll<.35*0x100000000;
  return skipNextHighlight;
}
function highlight(){
  if(!reviewed&&pickReplay())instantReplay(true);
  else nextPlay();
}
function advance(dt){
  if(state!=='play')return;
  const previous=age;
  clock+=dt;age+=dt;shudder=Math.max(0,shudder-dt);
  if(clock>bannerEnd)$('callout').hidden=true;
  for(const s of sparks){s.life-=dt;s.x+=s.dx*dt;s.y+=s.dy*dt;s.dy+=u*.85*dt}
  sparks=sparks.filter(s=>s.life>0);
  if(phase==='ready'){
    if(ranked()){
      if(match.livePitch&&serverElapsed()>=0)launch();
    }else if(clock>=bannerEnd&&age>.54)launch();
  }else if(phase==='pitch'){
    elapsed=ranked()?serverElapsed():elapsed+dt;
    if(pitch.warm&&elapsed>=pitch.duration){
      elapsed=pitch.duration;
      if(!waiting){
        waiting=true;banner('SWING!',touch?'Tap anywhere':'Click or press space',1e7,'#75ffb0');
        $('prompt').textContent='First pitch waits for you';
      }
    }
    if(elapsed>pitch.duration+pitch.window){if(ranked())sendSwing(match,null);else callAtPlate()}
  }else if(phase==='contact'&&age>.255){setPhase('fly');sparks=[]}
  else if(phase==='fly'&&age>=fly.hang)land();
  else if(phase==='strike'){
    if(previous<impactAt&&age>=impactAt)strikeImpact();
    if(strikeLevel===3&&age>=runAt){
      setPhase('escape');sparks=[];
    }else if(age>1.32)nextPlay();
  }else if(phase==='escape'){
    if(age<jumpAt&&Math.floor(age*10)!==Math.floor(previous*10))sound.step();
    if(previous<jumpAt&&age>=jumpAt){sound.jump(splashAt-jumpAt)}
    if(previous<splashAt&&age>=splashAt){
      sound.splash();
      banner('OUT TO SEA!',game.outs+' '+(game.outs===1?'out':'outs'),1.01,'#83f9ff');
    }
    if(age>splashAt+1.14)highlight();
  }
  else if(phase==='orbit'){
    if(age>=1.15&&!fly.returned){
      fly.returned=true;shudder=.24;sound.blast(1.4);
      spark(w*.5,h*.35,75,['#ffec69','#ff7127','#f4fcff','#8ae4ff']);
      banner('RETURN TO SENDER','Toly calls it safe.',1.62);
    }
    if(age>=2.91)highlight();
  }else if((phase==='result'&&age>1.53)||(phase==='verdict'&&age>1.26)){
    if(phase==='result'&&game.won&&selected===5&&fly.home){
      setPhase('orbit');sound.rocket();
    }else if(phase==='result')highlight();
    else nextPlay();
  }
}
function imageAt(tex,x,y,width,height,crop){
  if(crop)g.drawImage(tex,...crop,Math.round(x),Math.round(y),Math.round(width),Math.round(height));
  else g.drawImage(tex,Math.round(x),Math.round(y),Math.round(width),Math.round(height));
}
function shadow(x,y,rx,ry,color='#15062173'){
  g.fillStyle=color;g.beginPath();g.ellipse(x,y,rx,ry,0,0,TAU);g.fill();
}
function actor(tex,frame,columns,rows,x,y,height,anchor=.5,flip=false){
  const cw=tex.width/columns,ch=tex.height/rows;
  const dw=height*cw/ch;
  g.save();g.translate(Math.round(x),Math.round(y));if(flip)g.scale(-1,1);
  imageAt(tex,-anchor*dw,-height,dw,height,[Math.round(frame%columns*cw),Math.round(Math.floor(frame/columns)*ch),Math.floor(cw),Math.floor(ch)]);
  g.restore();
}
// Generate each scorch level once, including the swing and running frames.
function smokyFudel(level,running=false){
  const source=running?art.runners:art.fudel;
  if(!level)return source;
  const key=running?'smokyRunner':'smokyBatter'+level;
  if(art[key])return art[key];
  const c=document.createElement('canvas');
  c.width=source.width;c.height=source.height;
  const ctx=c.getContext('2d');
  ctx.drawImage(source,0,0);
  const frame=ctx.getImageData(0,0,c.width,c.height),p=frame.data;
  const sw=c.width/(running?4:2),sh=c.height/(running?1:2);
  const base=[0,.17,.59,.89][level];
  for(let i=0;i<p.length;i+=4){
    if(!p[i+3])continue;
    const x=(i/4%sw)/sw,y=(Math.floor(i/4/c.width)%sh)/sh;
    const tile=(Math.floor(x*35)*13+Math.floor(y*36)*7)%17;
    const blotch=Math.sin(x*21+y*14)+Math.cos(y*34-x*7)+tile*.055;
    const amount=Math.min(.97,base+(blotch>1.38?.51:blotch>.9?.22:0));
    const ash=(p[i]*.45+p[i+1]*.45+p[i+2]*.1)*.18+(tile<3?0:9);
    if(y<.36&&p[i]>212&&p[i+1]>206&&p[i+2]>205)continue;
    p[i]=mix(p[i],ash,amount);p[i+1]=mix(p[i+1],ash*.9,amount);p[i+2]=mix(p[i+2],ash*1.15,amount);
  }
  ctx.putImageData(frame,0,0);
  if(level>=2){
    const eyes=running?[[60,63,110],[59,62,110],[57,63,108],[58,63,110]]:
      [[145,93,222],[122,93,196],[188,93,264],[108,93,184]];
    for(const [i,[left,y,right]] of eyes.entries()){
      const col=running?i:i%2,row=running?0:Math.floor(i/2);
      const r=(running?12:19)+(level-2)*(running?5:9);
      for(const x of [left,right]){
        for(const [radius,color] of [[r+4,'#100d19'],[r,'#fffce6'],[r*.36,'#170e1c']]){
          ctx.fillStyle=color;ctx.beginPath();
          ctx.arc(col*sw+x-(radius<r?r*.42:0),row*sh+y,radius,0,TAU);ctx.fill();
        }
      }
    }
  }
  return art[key]=c;
}
function smolder(x,y,size,level){
  if(!level)return;
  g.save();g.translate(x,y);g.scale(size/80,size/80);
  for(let i=0;i<5;i++){
    const t=reduce?i*.2:(clock*1.34+i*.2)%1;
    const dx=4*Math.sin(t*7)+t*7,dy=-t*(12+level*6);
    g.globalAlpha=(1-t)*(.53+.14*level);
    puff(dx,dy,1+t*3+level*.55,'#30223c');puff(dx-1,dy-1,1+t*3,'#a398a5');
  }
  g.globalAlpha=1;
  if(level>=2){
    const flicker=reduce?0:Math.floor(clock*16)%3;
    puff(0,-1,3,'#fa341b');puff(1,-3-flicker,2,'#ff7919');puff(0,-2,2,'#fff079');
    if(level===3){puff(-5,-2,2,'#ff6a17');puff(-6,-3-flicker,1,'#ffef4e')}
  }
  g.restore();
}
function batter(){
  const t=clock-swung,move=stance(),bunt=move==='bunt';
  const hit=phase==='strike'?age-impactAt:-1;
  const damage=phase==='strike'?strikeLevel-(hit<0?1:0):(review?.clip.prior??game.strikes);
  const jolt=reduce||hit<0?0:Math.sin(Math.PI*clamp(hit/.37,0,1));
  const f=bunt||t<.12?2:t<.41?3:t<.485?1:phase==='pitch'&&!missed&&elapsed>=pitch.duration*.49?1:0;
  const height=u*.362;
  const idle=f===0&&!reduce?Math.sin(clock*6)*u*.002:0;
  shadow(bx,ground,u*.125,u*.016);
  if(t<.13&&!reduce&&!bunt){
    g.save();g.translate(bx,zy);g.rotate(-5*t);g.strokeStyle='#fff8a5b0';g.lineWidth=.013*u;g.beginPath();g.arc(0,0,.17*u,Math.PI,Math.PI*1.58);g.stroke();g.restore();
  }
  const anchor=[.53,.5,.567,.444][f],offset=(f>1?.004:.011)*u;
  g.save();g.translate(bx+jolt*u*.055,ground-jolt*u*.065);
  g.rotate(jolt*.24);
  if(move==='left'||move==='right')g.rotate(move==='left'?-.085:.085);
  actor(smokyFudel(damage),f,2,2,0,offset,height+idle,anchor);
  smolder(([.405,.365,.514,.341][f]-anchor)*height,offset-height*.96,height,damage);
  if(selected){
    // Barrel tip and top hand on each of Fudel's four swing frames.
    const [x,y,hx,hy]=[[348,42,333,166],[265,43,325,128],[30,240,181,234],[450,175,324,126]][f];
    const unit=(height+idle)/500;
    g.translate((x-anchor*500)*unit,offset+(y-500)*unit);
    g.rotate(Math.atan2(x-hx,hy-y));
    g.imageSmoothingEnabled=false;
    const len=Math.hypot(hx-x,hy-y)*unit;
    g.drawImage(rack.art[selected],0,0,32,67,-42*unit,-6*unit,84*unit,len+9*unit);
  }
  g.restore();
}
function umpire(x,y,height,signal){
  const cw=art.ump.width;
  const [a,b,center]=[[0,.31,.161],[.31,.612,.474],[.612,1,.814]][signal];
  const scale=height/art.ump.height;
  shadow(x,y,height*.356,height*.045);
  imageAt(art.ump,x-(center-a)*cw*scale,y-height,(b-a)*cw*scale,height,[Math.round(a*cw),0,Math.floor((b-a)*cw),art.ump.height]);
}
function machineX(){return w*(phase==='ready'?mix(prevOrigin,pitch.origin,ease(clamp(age/.51,0,1))):pitch.origin)}
function satellite(){
  const x=machineX(),y=sy+(reduce?0:Math.sin(clock*3.3)*u*.006);
  g.save();g.translate(x,y);g.rotate(reduce?0:Math.sin(clock*3)*.044);
  imageAt(art.eagle,-u*.145,-u*.0725,u*.29,u*.145);g.restore();
}
function target(){
  const active=phase==='pitch'&&!pitch.wide&&!missed&&Math.abs(elapsed-pitch.duration)<=pitch.window;
  const r=u*.068,col=active?'#4fff9a':pitch.wide?'#70e4ff':'#ffdb43';
  g.save();g.translate(zx,zy);
  shadow(0,0,r,r,active?'#0a914397':'#120637a6');
  for(let i=0;i<2;i++){
    g.strokeStyle=i?col:'#0f092c';g.lineWidth=(i?1.3:2.7)*px;g.beginPath();g.arc(0,0,r,0,TAU);g.stroke();
  }
  for(let i=0;i<4;i++){
    g.rotate(Math.PI/2);g.fillStyle='#160d39';g.fillRect(-1.6*px,r,3.2*px,4.5*px);
    g.fillStyle=col;g.fillRect(-px,r,2*px,3.5*px);
  }
  if(active||pitch.wide){
    const text=active?'HIT!':'TAKE';
    g.font='700 '+Math.max(16,Math.round(u*.037))+'px Silk,monospace';g.textAlign='center';
    g.lineWidth=px*2;g.strokeStyle='#130633';g.strokeText(text,0,-r-px*6);g.fillStyle=col;g.fillText(text,0,-r-px*6);
  }
  g.restore();
}
function down(t){
  // The last part of a pitch eases through the strike zone so that the
  // contact window stays the same duration across phone and desktop views.
  const end=Math.max(.073*w,zx-(pitch.wide?.179*u:0));
  const x=pitch.origin*w,y=sy+u*.071,margin=pitch.window/pitch.duration;
  const stop=1-margin;
  const dx=clamp((end-x)*.2,-u*.022,u*.022);
  if(t>=stop){
    const d=(t-1)/margin;
    return {x:end+dx*d,y:zy+d*.058*u};
  }
  const k=t/stop;
  return {x:mix(x,end-dx,k)+Math.sin(Math.PI*k)*pitch.curve*w,y:mix(y,zy-.058*u,k*(.8+.2*k))};
}
function bomb(x,y,r,angle,tail=true){
  g.save();g.translate(x,y);g.rotate(angle);
  if(tail)for(let i=0;i<3;i++){
    const radius=(3-i)*.061*r,len=(.67-i*.14+.064*Math.sin(clock*61))*r;
    g.fillStyle=pitch.wide?['#036ad7','#49e3ff','#f3ffff'][i]:['#ff3927','#ffb32c','#fff5a6'][i];
    g.beginPath();g.moveTo(-radius,-r*.35);g.lineTo(0,-r*.35-len);g.lineTo(radius,-r*.35);g.fill();
  }
  imageAt(art.rockets,-r*.248,-r*.50,r*.496,r,pitch.gold?[776,13,330,681]:[151,13,330,681]);g.restore();
}
function homePlate(){
  g.fillStyle='#fff6d7';g.beginPath();
  for(const [x,y] of [[-.05,-.006],[.05,-.006],[.04,.008],[0,.017],[-.04,.008]])g.lineTo(zx+x*u,ground+y*u);
  g.fill();
  umpire(ux,ground-.009*u,u*.235,pose);
}
// Continue the star field above a wide skyline, without vertically
// stretching the skyline or creating a second horizon on taller screens.
function nightSky(end,edge){
  if(end<=0)return;
  const fade=g.createLinearGradient(0,0,0,end);
  fade.addColorStop(0,'#030323');fade.addColorStop(.85,edge);
  g.fillStyle=fade;g.fillRect(0,0,w,end+1);
  const unit=Math.max(1,Math.round(u/520));
  let seed=7421;
  const star=()=>((seed=seed*16807%2147483647)/2147483647);
  for(let i=1;i<end*w/(unit*unit*1270);i++){
    const x=Math.floor(w*star()),y=Math.floor(end*star());
    const size=i%11===0?2*unit:unit;
    g.fillStyle=['#5855ad','#8e94c7','#f5ead9','#7266ca'][i%4];
    g.fillRect(x,y,size,size);
  }
}
function skyline(horizon,pan,zoom){
  const width=Math.max(w,Math.min(h*1.53,w*1.78))*(1+.5*zoom);
  const skyHeight=Math.min(h*694/941,width*694/1672)*(1+zoom*.12);
  const left=(w-width)/2+pan,top=horizon-skyHeight;
  nightSky(top,'#010153');
  imageAt(art.park,left,top,width,skyHeight+1,[0,0,1672,694]);
  return {left,width};
}
function parkScene(){
  if(w/h>=1.53){imageAt(art.park,0,0,w,h);return}
  const horizon=h*694/941;
  const {left,width}=skyline(horizon,0,0);
  const wall=h*730/941;
  imageAt(art.park,left,horizon,width,wall-horizon+1,[0,694,1672,36]);
  foreground(0,0,wall);
}
function foreground(pan,zoom,wall){
  const width=Math.max(w,h*1672/941)*(1+.5*zoom);
  imageAt(art.park,(w-width)/2+pan,wall,width,h*211/941+1,[0,730,1672,211]);
}
function plate(){
  parkScene();
  satellite();
  homePlate();
  if(phase==='pitch'||phase==='ready')target();
  batter();
  if(!review&&(phase==='pitch'||phase==='ready'))plateMarks();
  if(phase==='strike'){
    const hit=age-impactAt,tx=bx-u*.036;
    if(hit<0){
      const p=down(1+pitch.window/pitch.duration),t=age/impactAt;
      bomb(mix(p.x,tx,t),mix(p.y,zy,t)-Math.sin(Math.PI*t)*u*.046,u*.111,-Math.PI*.5*t);
    }else fireball(tx,zy+u*.075,u*(1.17+strikeLevel*.19),hit);
  }
  if(phase==='pitch'){
    const t=elapsed/pitch.duration,p=down(t),q=down(t+.002);
    bomb(p.x,p.y,u*.111,Math.atan2(-(q.x-p.x),q.y-p.y));
  }
  if(phase==='contact'){
    const t=clamp((age-.055)/.2,0,1);
    const dx=fly.aimed?fly.dir*.31:fly.bunt?fly.dir*.095:-.31;
    bomb(zx+u*dx*t,zy-u*(fly.bunt?.09:.5)*t,u*(.111-.055*t),dx>0?-2.57:2.57,!fly.bunt);
  }
}
// The skyline ends on row 694 of park.webp. Track the runner and reveal the
// stretch of water behind the wall as the camera gets closer to it.
function bay(pan,zoom,wall){
  const horizon=h*mix(694/941,.47,zoom);
  const {left,width}=skyline(horizon,pan,zoom);
  imageAt(art.park,left,horizon,width,wall-horizon+2,[0,694,1672,36]);
  const water=g.createLinearGradient(0,horizon,0,wall);
  water.addColorStop(0,'#351b7b00');water.addColorStop(.26,'#292081d9');
  water.addColorStop(.7,'#174ea5');water.addColorStop(1,'#1386b8');
  g.save();g.globalAlpha=zoom;g.fillStyle=water;g.fillRect(0,horizon,w,wall-horizon+1);
  const colors=['#162970','#6fdfff','#958cff','#1f3685','#f39abd'];
  for(let i=0;i<195;i++){
    const depth=(i*73%197)/197;
    const move=reduce?0:Math.sin(clock*3+i)*.007;
    const x=(i*129%199/199+pan/w*.45+move)%1;
    const y=mix(horizon,wall,depth);
    g.fillStyle=colors[i%colors.length];
    g.fillRect(Math.floor(x*w),Math.floor(y),Math.ceil((.003+.002*(i%9)+depth*.017)*u),Math.ceil(u*.0025));
  }
  g.restore();
  foreground(pan,zoom,wall);
  g.save();g.translate(pan,wall-h*730/941);
  homePlate();
  const fall=clamp(age/.39,0,1);
  g.translate(bx+u*(.05+.08*fall),ground-u*(.21*(1-fall*fall)+.016));
  g.rotate(1.57*fall);g.imageSmoothingEnabled=false;
  imageAt(rack.art[selected],-u*.029,-u*.103,u*.058,u*.206);
  g.restore();
  g.save();g.translate(pan,-zoom*h*.44);satellite();g.restore();
}
function splash(x,y,t){
  const spread=clamp(t/1.18,0,1);
  g.save();g.translate(x,y);g.scale(u/200,u/200);
  for(let i=0;i<3;i++){
    const r=7+(reduce?.5:spread)*27-i*4;
    if(r<2)continue;
    g.globalAlpha=1-spread*.85;g.strokeStyle=i===1?'#90edff':'#fcffff';g.lineWidth=.68;
    g.beginPath();g.ellipse(0,0,r,r*.22,0,0,TAU);g.stroke();
  }
  g.globalAlpha=1;
  if(t<.75){
    const k=reduce?.4:t/.75;
    g.globalAlpha=1-(t/.75)**3;
    // A crown of spray joins the surface to the falling droplets.
    const lift=Math.max(0,1-((k-.3)/.3)**2);
    for(const side of [-1,1]){
      for(let j=0;j<lift*20;j++){
        const x=side*Math.round(4+j*j*.034),r=Math.round(7-j*.27);
        g.fillStyle='#27baf3';g.fillRect(x-r,-j,r*2,1);
        g.fillStyle='#b9fcff';g.fillRect(x-r+1,-j,r,1);
      }
    }
    for(let i=0;i<26;i++){
      const a=(i%2?-1:1)*(6+i%13*3.25),b=11+(i*7%17);
      const dx=a*k*1.45,dy=-b*4*k*(1-k);
      const r=(i%4===0?1.35:3.2)*(1-k*.85);
      puff(dx,dy,r+1,'#198bd3');puff(dx,dy-1,r,'#68e9ff');puff(dx,dy-2,r*.68,'#fff');
      puff(dx*.78,-1,r,'#d7ffff');
    }
  }
  g.restore();
}
function escapeToBay(){
  const run=clamp(age/jumpAt,0,1),jump=clamp((age-jumpAt)/(splashAt-jumpAt),0,1);
  const wet=age-splashAt;
  const zoom=reduce?1:ease(clamp((age-.18)/1.33,0,1));
  const wall=h*mix(730/941,.817,zoom),waterline=h*.684;
  bay(Math.min(w*.215,w-ux-u*.1)*zoom,zoom,wall);
  const size=u*mix(.346,.228,run);
  const x=bx-w*(.13*run+.068*jump);
  const step=reduce?0:Math.abs(Math.sin(run*Math.PI*7));
  const feet=mix(ground,wall+h*.092,run);
  if(run<1){
    shadow(x,feet,size*.3,size*.046);
    if(!reduce)for(let i=0;i<4;i++){
      const k=(run*5+i*.25)%1;
      shadow(x+size*(.2+k*.46),feet-k*size*.13,size*.065*(1-k),size*.037*(1-k),'#ffd7a6ab');
    }
  }
  const peak=reduce?Math.max(.19*u,.14*h):.335*u;
  const cy=mix(feet-size*.5,waterline-size*(reduce?.5:.39),jump)-peak*4*jump*(1-jump)
    -size*.063*step+u*clamp(wet/.17,0,1)*.32;
  if(wet<.17){
    const frame=jump>0?(jump<.27?0:3):Math.floor(run*14)%4;
    g.save();
    if(wet>=0){g.beginPath();g.rect(0,0,w,waterline);g.clip()}
    g.translate(x,cy);
    if(!reduce)g.rotate(-1.83*ease(clamp((jump-.21)/.77,0,1)));
    actor(smokyFudel(3,true),frame,4,1,0,size*.5,size,.5);
    smolder(-size*.086,-size*.47,size,3);
    g.restore();
  }else if(wet>.44){
    // He surfaces freshly rinsed, cigar and all.
    const rise=ease(clamp((wet-.44)/.21,0,1));
    const bob=reduce?0:Math.sin(wet*14)*u*.008;
    g.save();g.beginPath();g.rect(0,0,w,waterline);g.clip();
    actor(art.runners,1,4,1,x,waterline+size*(1-.42*rise)+bob,size,.41);
    g.restore();
  }
  if(wet>=0)splash(x,waterline,wet);
}
function mapPoint(x,y){return [view.x+view.w*x,view.y+view.h*y]}
function runners(t){
  // Runners tag up until the impending catch is resolved.
  const progress=fly.caught?Math.sin(Math.PI*t)*.21:Math.min(fly.bases,t*fly.bases);
  const paths=[];
  for(let i=0;i<4;i++){
    if(i>0&&!(fly.before&(1<<(i-1))))continue;
    if(fly.caught&&i===0&&phase==='result')continue;
    const k=i+progress;
    if(k>=4)continue;
    const j=Math.floor(k),f=k-j;
    const a=baseCoords[j],b=baseCoords[j+1];
    const [x,y]=mapPoint(mix(a[0],b[0],f),mix(a[1],b[1],f));
    const size=Math.min(view.h*.13,w*.144)*(.7+y/h*.34);
    paths.push({x,y,size,flip:j<2});
  }
  for(const p of paths){
    const bob=reduce?0:Math.abs(Math.sin(clock*14))*p.size*.05;
    shadow(p.x,p.y,p.size*.31,p.size*.054);
    actor(art.runners,reduce||progress===fly.bases?1:Math.floor(clock*12)%4,4,1,p.x,p.y-bob,p.size,.508,p.flip);
  }
}
// Use the same field-space distance as the catch calculation, even on tall phones.
const blastRadius=.19,shockTime=.32;
function blastGround(x,y,size){
  const r=size*.075;
  shadow(x,y,r*1.23,r*.4,'#431731a6');
  shadow(x,y,r,r*.34,'#bc3e1f');
  shadow(x,y,r*.95,r*.29,'#241127');
  for(let i=0;i<25;i++){
    const a=TAU*i/25;
    shadow(x+r*Math.cos(a),y+r*.31*Math.sin(a),r*(.07+.04*(i%3)),r*.041,'#381624');
    if(i%3===0){
      g.fillStyle='#ff9a21';
      g.fillRect(x+r*.9*Math.cos(a),y+r*.28*Math.sin(a),r*.09,r*.04);
    }
  }
  if(reduce||age>shockTime)return;
  const t=age/shockTime,spread=blastRadius*(1-(1-t)**3);
  g.save();g.globalAlpha=(1-t)*.94;g.lineWidth=size*.012*(1-t)+1;
  g.strokeStyle='#fff396';g.beginPath();
  g.ellipse(x,y,spread*view.w/1.35,spread*view.h,0,0,TAU);g.stroke();g.restore();
}
// Stepped edges keep the clouds in the park's arcade palette and pixel scale.
function puff(x,y,r,color){
  x=Math.round(x);y=Math.round(y);r=Math.round(r);
  g.fillStyle=color;
  for(let j=-r;j<r;j++){
    const span=Math.round(Math.sqrt(r*r-(j+.5)**2));
    g.fillRect(x-span,y+j,span*2,1);
  }
}
function fireball(x,y,size,age){
  if(age>.79)return;
  const t=reduce?.18:age,step=size/220;
  const grow=1-Math.max(0,1-t/.21)**3;
  const cool=clamp((t-.23)/.45,0,1);
  g.save();g.translate(Math.round(x),Math.round(y));g.scale(step,step);
  g.globalAlpha=1-ease(clamp((age-.36)/.43,0,1));
  const colors=t<.08?['#ff5915','#ffca26','#fff899','#fff']:
    t<.32?['#701936','#ff4b0a','#ffad0b','#fff47a']:['#36203a','#6c4050','#bf4427','#fc8318'];
  for(let layer=0;layer<4;layer++){
    for(const [dx,dy,r] of [[0,-5,9],[-16,-6,9],[16,-6,8],[-10,-15,10],[11,-14,11],[0,-19,13]]){
      const radius=r*(.38+grow*.62)*(1-cool*.66)-layer*(2+cool*2);
      if(radius>0)puff(dx*(grow+cool*.42),dy*grow-t*21+layer,radius,colors[layer]);
    }
  }
  if(t<.28)puff(0,-7,12*(1-t/.28),'#fffed2');
  g.restore();
}
// Cache a soot palette and startled eyes for just the standing frame.
function singedSprite(){
  if(art.singed)return art.singed;
  const c=document.createElement('canvas'),src=art.tremp;
  c.width=Math.floor(src.width/2);c.height=Math.floor(src.height/2);
  const ctx=c.getContext('2d');
  ctx.drawImage(src,0,0);
  const frame=ctx.getImageData(0,0,c.width,c.height),p=frame.data;
  for(let i=0;i<p.length;i+=4){
    if(!p[i+3])continue;
    const x=i/4%c.width,y=Math.floor(i/4/c.width);
    const fleck=(Math.floor(x/13)*13+Math.floor(y/13)*7)%17;
    const ash=(p[i]*.4+p[i+1]*.6)*(fleck<3?.16:.31);
    p[i]=ash+(y<85?p[i]*.39:0);p[i+1]=ash*.9;p[i+2]=ash*1.05+p[i+2]*.08;
    if(y>172&&p[i]<35){p[i]+=8;p[i+1]+=7;p[i+2]+=13}
  }
  ctx.putImageData(frame,0,0);
  for(const [x,y,r] of [[109,100,18],[198,108,24]]){
    for(const [dx,dy,rad,color] of [[0,0,r+5,'#100d19'],[0,0,r,'#fffce6'],[-4,5,r*.44,'#100d19']]){
      ctx.fillStyle=color;ctx.beginPath();ctx.arc(x+dx,y+dy,rad,0,TAU);ctx.fill();
    }
  }
  return art.singed=c;
}
function scorchedFielder(x,y,height,flip,delay){
  const t=age-delay,dir=flip?-1:1;
  const jump=reduce?0:Math.sin(Math.PI*clamp(t/.34,0,1));
  const shift=reduce?0:ease(clamp(t/.26,0,1));
  x+=dir*height*.23*shift;
  shadow(x,y,height*.31,height*.051);
  g.save();g.translate(x,y-height*.25*jump);g.rotate(dir*jump*.32);
  actor(singedSprite(),0,1,1,0,0,height,.58,flip);
  // A last ember on the cap, followed by a trail of soot.
  g.translate(-dir*height*.16,-height*.96);g.scale(height/42,height/42);
  for(let i=0;i<4;i++){
    const rise=reduce?i*.2:(t*1.4+i*.25)%1;
    g.globalAlpha=.94*(1-rise);
    const dx=Math.sin(8*rise)*2+rise*5,dy=-2-19*rise;
    puff(dx,dy,2+rise*3,'#241b32');puff(dx-1,dy-1,1+rise*3,'#918897');
  }
  g.globalAlpha=1;
  if(t<.8){
    const tip=reduce?3:3+Math.floor(t*18)%3;
    puff(0,-1,3,'#ff4616');puff(1,-tip,2,'#ff851a');puff(0,-1,2,'#ffe945');
  }
  g.restore();
}
function outfield(){
  const flight=phase==='fly',t=flight?clamp(age/fly.hang,0,1):1;
  const v=view;
  g.fillStyle='#07043b';g.fillRect(0,0,w,h);
  nightSky(v.y,'#00005b');
  imageAt(art.diamond,v.x,v.y,v.w,v.h);
  const [tx,ty]=mapPoint(fly.toX,fly.toY);
  const chase=clamp((t*fly.hang-.23)/(fly.hang-.23),0,1);
  const sizeMax=Math.min(v.h,w*.89);
  if(fly.blast){
    blastGround(tx,ty,sizeMax);
    if(age>shockTime)fireball(tx,ty,sizeMax,age);
  }
  let glove;
  for(let i=0;i<fly.fielders.length;i++){
    const [startX,startY]=fly.fielders[i],primary=i===fly.closest;
    const progress=primary?chase*Math.min(1,fly.reach/Math.max(.001,fly.gap)):chase*.09;
    const x=mix(startX,fly.toX,progress),y=Math.max(.331,mix(startY,fly.toY,progress));
    let [fx,fy]=mapPoint(x,y);
    const flip=startX<fly.toX;
    const height=sizeMax*(.099+y*.084);
    if(fly.blast){
      const distance=Math.hypot((x-fly.toX)*1.35,y-fly.toY);
      if(distance<=blastRadius){
        const delay=reduce?0:shockTime*(1-Math.cbrt(1-distance/blastRadius));
        if(age>=delay){
          scorchedFielder(fx,fy,height,flip,delay);
          continue;
        }
      }
    }
    const snag=primary&&fly.caught&&t>.83;
    const running=chase>0&&flight&&!reduce&&(primary||i<3);
    const step=snag?3:running?1+(Math.floor(clock*10+i)%2):0;
    const jump=snag&&flight?height*.15*Math.sin(Math.PI*(t-.83)/.17):0;
    if(snag)fx+=(flip?-1:1)*height*.45*clamp((t-.83)/.17,0,1);
    shadow(fx,fy,height*.31,height*.051);
    actor(art.tremp,step,2,2,fx,fy-jump,height,[.58,.535,.48,.575][step],flip);
    if(snag)glove={x:fx+(flip?1:-1)*height*.45,y:fy-jump-height*.85};
  }
  runners(flight?t*.59:.59+Math.min(1,age/.86)*.41);
  if(flight){
    const radius=sizeMax*.032;
    if(!fly.home){
      shadow(tx,ty,radius,radius*.37,'#fff9d877');
      g.strokeStyle='#fff8d9';g.lineWidth=2;g.beginPath();g.ellipse(tx,ty,radius,radius*.37,0,0,TAU);g.stroke();
    }
    const [hx,hy]=mapPoint(.5,.882);
    const s=1-(1-t)**1.18;
    let x=mix(hx,tx,s),y=mix(hy,ty,s);
    const lift=v.h*(fly.bunt?(fly.caught?.117:.044):fly.home?.28:.305)
      +(fly.bunt?0:v.y*(fly.home?.52:.34));
    const shadowY=y;
    y-=lift*4*t*(1-t);
    if(glove){
      const k=ease(clamp((t-.83)/.17,0,1));x=mix(x,glove.x,k);y=mix(y,glove.y,k);
    }
    if(shadowY>v.y+v.h*.31)shadow(x,shadowY,sizeMax*.02,sizeMax*.007);
    bomb(x,y,mix(fly.bunt?.066:.118,.049,t)*sizeMax,(Math.PI+fly.dir*.38)+t*TAU,!reduce&&!fly.bunt);
  }else{
    if(fly.caught&&glove)bomb(glove.x,glove.y,sizeMax*.043,.23,false);
    if(fly.blast&&age<=shockTime)fireball(tx,ty,sizeMax,age);
    const umpSize=Math.min(u*.225,w*.24);
    umpire(w*.83,Math.min(h*.96,v.y+v.h*.96),umpSize,pose);
  }
}
function orbit(){
  const x=w/2,y=h*.35,t=age-1.15,scale=Math.min(h,w*1.4);
  const space=g.createLinearGradient(0,0,0,h);
  space.addColorStop(0,'#020119');space.addColorStop(.76,'#181055');space.addColorStop(1,'#9859c9');
  g.fillStyle=space;g.fillRect(0,0,w,h);
  for(let i=1;i<110;i++){
    const s=i%3+1;
    g.fillStyle=['#9493de','#fffadc','#4b5691'][i%3];
    g.fillRect((i*137.89%101)/101*w,(i*47.21%97)/97*h,s,s);
  }
  shadow(x,h*1.57,w*.88,h*.77,'#73eeff');
  shadow(x,h*1.59,w*.88,h*.78,'#1e80dc');
  shadow(x,h*1.63,w*.88,h*.8,'#13367e');
  if(t<0){
    imageAt(art.eagle,x-scale*.29,y-scale*.145,scale*.58,scale*.29);
    bomb(x,y-t*h*.64,scale*.137,Math.PI,!reduce);
  }else{
    if(!reduce)for(const dir of [-1,1]){
      g.save();g.translate(x+dir*(.18+.34*t)*scale,y+scale*(t*t*.34-t*.3));g.rotate(dir*t*6);
      const sw=art.eagle.width;
      imageAt(art.eagle,-.087*scale,-.145*scale,.174*scale,.29*scale,[dir>0?sw*.7:0,0,sw*.3,art.eagle.height]);
      g.restore();
    }
    fireball(x,y+scale*.14,scale*2.3,t);
    umpire(w*.5,h*.99,scale*.26,2);
  }
}
function draw(){
  g.save();g.fillStyle='#070534';g.fillRect(0,0,w,h);
  if(!reduce&&shudder>0)g.translate(rand(-1,1)*shudder*u*.036,rand(-1,1)*shudder*u*.036);
  if(phase==='orbit')orbit();
  else if(phase==='escape')escapeToBay();
  else if(phase==='fly'||phase==='result')outfield();else plate();
  for(const p of sparks){
    const r=Math.max(1,p.r*Math.min(1,p.life*6));
    g.fillStyle=p.c;g.fillRect(Math.round(p.x),Math.round(p.y),r,r);
  }
  g.restore();
}
function frame(now){
  if(state!=='play')return;
  const dt=clamp((now-stamp)*.001,0,.082);stamp=now;
  advance(dt);
  if(state==='play'){draw();raf=requestAnimationFrame(frame)}
}

// Record the resolved play, never a screen recording. Replay only renders
// these inputs, so it cannot reroll a catch, advance the count or award points.
function remember(call,prior,flight){
  const strike=!flight&&strikeLevel>0;
  const clip={pitch:{...pitch},duration:elapsed,move:flight?.move||'',prior,
    fly:flight?{...flight,blast:!flight.caught&&!flight.home}:null,
    orbital:!!(game.won&&selected===5&&flight?.home),
    pose:call.pose,title:call.title,strike:strike?strikeLevel:0};
  if(strike)strikeReel.push(clip);
  lastPlay=clip.strike===3?strikeReel:[clip];
  if(!game.strikes)strikeReel=[];
  reviewed=false;
}
// A low-resolution broadcast badge. Draw it once, then blit with nearest-neighbor
// sampling so the stepped type, baseball seams and shadows stay sharp on phones.
function replayBadge(){
  if(art.replayBadge)return art.replayBadge;
  const badge=document.createElement('canvas');
  badge.width=302;badge.height=174;
  const c=badge.getContext('2d');
  const ink='#08062c',ice='#eafaff',red='#ef203f',gold='#ffed43';
  function rect(x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h)}
  // Hand-set varsity lettering, seven rows per glyph.
  const letters={
    A:[14,27,27,31,27,27,27], E:[31,24,24,30,24,24,31],
    I:[31,14,14,14,14,14,31], L:[24,24,24,24,24,24,31],
    N:[25,29,29,31,23,23,19], P:[30,27,27,30,24,24,24],
    R:[30,27,27,30,28,30,27], S:[15,24,24,14,3,3,30],
    T:[31,31,14,14,14,14,14], Y:[27,27,27,14,4,4,4]
  };
  function word(title,y,size,depth,colors){
    const x=Math.floor((badge.width-(title.length*6-1)*size)/2);
    function layer(d,pad,color){
      for(let i=0;i<title.length;i++){
        letters[title[i]].forEach((bits,row)=>{
          for(let col=0;col<5;col++)if(bits&(16>>col)){
            const top=y+row*size+d-pad;
            for(let line=top;line<top+size+pad*2;line++){
              const slant=Math.round((100-line)*.16);
              rect(x+(i*6+col)*size-d-pad+slant,line,size+pad*2,1,color||colors[row]);
            }
          }
        });
      }
    }
    layer(depth,5,ink);layer(0,5,ink);
    for(let i=depth;i>0;i--)layer(i,1,i>depth/2?'#951340':red);
    layer(0,1,ink);layer(0,0);
  }
  // Striped wings and a baseball with pixel seams.
  for(const dir of [-1,1]){
    c.save();c.translate(151,0);c.scale(dir,1);
    for(let i=0;i<3;i++){
      rect(7,34+i*11,110-i*14,9,ink);
      rect(7,35+i*11,108-i*14,6,[gold,'#ff9522',red][i]);
    }
    c.restore();
  }
  for(let y=-34;y<=34;y++)for(let x=-34;x<=34;x++){
    const radius=x*x+y*y;
    if(radius>34*34)continue;
    let color=radius>30*30?ink:radius>27*27?'#7298d9':
      (x+7)**2+(y+9)**2>29*29?'#b1dfff':'#fffeef';
    const seam=Math.abs(x)-15-y*y*.014;
    if(radius<=30*30&&(Math.abs(seam)<1.2||Math.abs(seam)<4.4&&Math.abs((y+seam+32)%8-4)<1.45))color=red;
    rect(151+x,37+y,1,1,color);
  }
  // Twin rewind triangles.
  for(let y=-8;y<=8;y++){
    const n=12-Math.abs(y)*1.25;
    for(const x of [151,164])rect(x-Math.round(n),37+y,Math.round(n),1,ink);
  }
  word('INSTANT',62,4,4,['#fff',ice,ice,ice,'#ccedff','#a6d9ff','#85beff']);
  word('REPLAY',98,8,9,['#fffdba','#fff767',gold,'#ffce19','#ffa51b','#ff7f15','#ff5518']);
  for(const [x,y] of [[21,82],[285,79],[95,17],[218,21]]){
    rect(x-2,y-6,4,12,gold);rect(x-6,y-2,12,4,gold);rect(x-2,y-2,4,4,ice);
  }
  return art.replayBadge=badge;
}

function drawStinger(t){
  const progress=reduce?.5:t;
  const badge=replayBadge(),scale=Math.min(w*.91/badge.width,h*.74/badge.height);
  const enter=1-ease(clamp(progress/.2,0,1)),exit=ease(clamp((progress-.82)/.18,0,1));
  g.save();
  g.fillStyle='#100d4a';g.fillRect(0,0,w,h);
  g.translate(w*.5,h*.5);g.rotate(-.085);
  const span=w+h;
  for(let i=0;i<24;i++){
    g.rotate(TAU/24);g.beginPath();g.moveTo(0,0);
    g.lineTo(span,-span*.068);g.lineTo(span,span*.068);g.closePath();
    g.fillStyle='#191663';g.fill();
  }
  g.scale(scale,scale);
  const length=span/scale;
  g.fillStyle='#090634';g.fillRect(-length,-36,length*2,99);
  for(let i=0;i<4;i++){
    g.fillStyle=['#4334ad','#8063e6','#ff2748','#ffac27'][i];
    g.fillRect(-length,-46+3*i,length*2,2);g.fillRect(-length,70-3*i,length*2,2);
  }
  g.fillStyle='#241f73';
  for(let x=-Math.ceil(length/50)*50-100*progress;x<length+50;x+=50){
    g.beginPath();g.moveTo(x,-23);g.lineTo(x-36,12);g.lineTo(x,47);
    g.lineTo(x+22,47);g.lineTo(x-14,12);g.lineTo(x+22,-23);g.closePath();g.fill();
  }
  g.translate(114*enter-194*exit,0);
  g.imageSmoothingEnabled=false;
  g.drawImage(badge,-badge.width/2,-badge.height/2);
  g.restore();
}

function replayScenes(quick){
  const scenes=[{phase:'stinger',clip:lastPlay[0],offset:0,seconds:reduce?.55:.82,speed:1}];
  for(const clip of lastPlay){
    const add=(phase,end,speed=1,offset=0)=>scenes.push({phase,clip,offset,seconds:(end-offset)/speed,speed});
    if(!quick)add('pitch',clip.duration,1.32);
    if(clip.fly){
      // Start the broadcast cut just before contact. Linger on the swing,
      // accelerate the chase, then hold on the call.
      if(quick)add('pitch',clip.duration,1,Math.max(0,clip.duration-.23));
      add('contact',.255,quick?.68:.55);
      add('fly',clip.fly.hang,quick?1.62:.78);
      add('result',quick?.65:1.15);
      if(clip.orbital)add('orbit',quick?2.29:2.8,quick?1.52:1);
      else add('ump',quick?.91:1.52);
    }else if(clip.strike){
      add('strike',quick?.67:.82,quick?1.18:.8);
      if(clip.strike===3){
        add('ump',quick?.91:1.52);
        add('escape',splashAt+(quick?.74:1.1),quick?1.29:1,quick?jumpAt-.17:0);
      }
    }else add('verdict',1.1);
  }
  return scenes;
}
function reviewSound(scene,from,to){
  const {phase,clip,speed}=scene;
  const crosses=t=>from<t&&to>=t;
  if(from<0){
    if(phase==='pitch'&&!review.automatic)sound.pitch(clip.pitch,scene.seconds);
    if(phase==='contact')sound.bat(selected,clip.fly.bunt);
    if(phase==='result')sound.result(clip.fly);
    if(phase==='verdict')sound.ball(clip.title==='WALK!');
    if(phase==='orbit')sound.rocket();
  }
  if(phase==='ump'&&crosses(review.automatic?.2:.46))sound.ruling();
  if(phase==='strike'&&crosses(impactAt))sound.strike(clip.strike);
  if(phase==='orbit'&&crosses(1.15))sound.blast(1.4);
  if(phase==='escape'){
    if(crosses(jumpAt))sound.jump((splashAt-jumpAt)/speed);
    if(crosses(splashAt))sound.splash();
  }
}
function drawReview(scene,t){
  const broadcast=$('broadcast');
  if(broadcast.dataset.scene!==scene.phase){
    broadcast.dataset.scene=scene.phase;
    broadcast.querySelector('.channel').hidden=scene.phase==='stinger';
  }
  if(scene.phase==='stinger'){
    $('ruling').textContent='';
    drawStinger(t/scene.seconds);
    return;
  }
  // Lend the existing camera functions a frame, leaving the live play frozen.
  const live={phase,clock,age,pitch,fly,elapsed,pose,swung,missed,strikeLevel};
  const c=scene.clip;
  g.save();
  try{
    phase=scene.phase;pitch=c.pitch;fly=c.fly;age=t;clock=review.time;
    elapsed=phase==='pitch'?t:c.duration;
    missed=elapsed>=pitch.missAt;strikeLevel=c.strike;
    pose=phase==='pitch'||phase==='contact'?0:c.pose;
    swung=phase==='contact'?clock-t:missed&&phase==='pitch'?clock-elapsed+pitch.missAt:-8;
    let label='';
    if(phase==='ump'){
      parkScene();
      umpire(w*.5,h*.974,u*(.59+(reduce?0:.045*ease(t/1.4))),pose);
      label=t<(review.automatic?.2:.46)?'AFTER REVIEW…':'CALL STANDS!';
    }else if(phase==='escape'){
      escapeToBay();if(t>=splashAt)label='OUT TO SEA!';
    }else if(phase==='orbit'){
      orbit();if(t>=1.15)label='RETURN TO SENDER';
    }else if(phase==='fly'||phase==='result'){
      outfield();if(phase==='result')label=c.title;
    }else{
      const impact=phase==='strike'&&t>=impactAt;
      if(!reduce&&(impact||phase==='contact')){
        const zoom=Math.min(1.61,w/(u*.64));
        g.translate(w*.5,h-u*.4);g.scale(zoom,zoom);g.translate(-(bx+ux)*.5,-ground+u*.22);
      }
      plate();
      if(impact)label='STRIKE '+c.strike+'!';
      if(phase==='verdict')label=c.title;
    }
    if($('ruling').textContent!==label)$('ruling').textContent=label;
  }finally{
    g.restore();({phase,clock,age,pitch,fly,elapsed,pose,swung,missed,strikeLevel}=live);
  }
}
function reviewFrame(now){
  if(!review)return;
  const dt=clamp((now-stamp)*.001,0,.082);stamp=now;
  review.time+=dt;review.age+=dt;
  let scene=review.scenes[0];
  if(review.age>=scene.seconds){
    review.age-=scene.seconds;review.scenes.shift();scene=review.scenes[0];
    if(!scene){leaveReview();return}
    review.previous=-1;
  }
  review.clip=scene.clip;
  const t=scene.offset+review.age*scene.speed;
  reviewSound(scene,review.previous,t);review.previous=t;
  drawReview(scene,t);
  $('progress').style.transform='scaleX('+review.time/review.duration+')';
  raf=requestAnimationFrame(reviewFrame);
}
function instantReplay(automatic=false){
  if(!lastPlay.length||!['play','pause','end'].includes(state)||ranked()&&!automatic)return;
  const scenes=replayScenes(automatic);reviewed=true;
  review={automatic,scenes,age:0,time:0,previous:-1,from:state,duration:scenes.reduce((n,s)=>n+s.seconds,0)};
  cancelAnimationFrame(raf);clearMoves();arm();sound.rewind();state='replay';main.dataset.view=state;
  $('shade').hidden=true;$('broadcast').hidden=false;
  $('skip').focus({preventScroll:true});stamp=performance.now();reviewFrame(stamp);
}
function leaveReview(){
  if(!review)return;
  const {from,automatic}=review;
  cancelAnimationFrame(raf);state=from;review=null;main.dataset.view='play';
  $('broadcast').hidden=true;delete $('broadcast').dataset.scene;
  sound.scene(state==='play'?'live':'quiet');
  if(automatic)nextPlay();
  draw();
  if(state!=='play'){
    if(!automatic){$('shade').hidden=false;$('watch').focus({preventScroll:true})}
  }else if(phase==='pitch'||document.hidden)pause();
  else{stamp=performance.now();raf=requestAnimationFrame(frame)}
}
$('watch').onclick=()=>instantReplay();$('skip').onclick=leaveReview;
function modal(label,title,copy,action,fn,other,second,withBack=false){
  $('level').hidden=state!=='pause';
  $('watch').hidden=!(lastPlay.length&&(state==='pause'||state==='end'));
  $('eyebrow').textContent=label;$('heading').textContent=title;$('copy').innerHTML=copy;
  $('action').textContent=action;$('action').onclick=fn;$('other').textContent=other;$('other').onclick=second;
  $('back').hidden=!withBack;$('shade').hidden=false;$('action').focus({preventScroll:true});$('dialog').scrollTop=0;
}
function begin(){
  pvp.hide();
  cancelAnimationFrame(raf);
  lastPlay=[];strikeReel=[];reviewed=false;skipNextHighlight=false;
  rack.el.hidden=true;startingPoints=career;earned=0;clearMoves();
  $('shade').hidden=true;$('cover').hidden=true;$('best').hidden=true;field.hidden=false;$('stop').hidden=false;
  main.dataset.view='play';$('prompt').textContent='';$('callout').hidden=true;
  state='play';game=match?new Duel(match.seed,match.round>0):new Ballgame(selected);
  if(ranked()){
    game.pitches=match.turn.index;
    const prior=match.players[match.seat].score;
    game.feet=prior.feet;game.homers=prior.hr;game.hits=prior.hits;
  }
  clock=shudder=bannerEnd=0;pitch=fly=null;sparks=[];hud();resize();windup();
  sound.scene('live');stamp=performance.now();frame(stamp);
}
async function start(index){
  if(state!=='locker'||!bats[index]||bats[index].cost>career)return;
  selected=index;save('bat',selected);arm();state='loading';rack.equip.setAttribute('aria-busy','true');
  const ok=await ready;rack.equip.removeAttribute('aria-busy');
  if(state!=='loading')return;
  if(ok===false){
    state='error';modal('Network error','TIME OUT','Artwork failed to load.','Reload',()=>location.reload(),'Back',home);return;
  }
  begin();
}
function home(){
  pvp.hide();match=null;selected=Number(read('bat'))||0;
  if(!bats[selected]||bats[selected].cost>career)selected=0;
  sound.scene('quiet');
  rack.el.hidden=true;clearMoves();
  state='home';cancelAnimationFrame(raf);main.dataset.view='home';$('shade').hidden=field.hidden=$('stop').hidden=true;
  $('cover').hidden=$('best').hidden=false;$('record').textContent=pad(best);$('play').focus({preventScroll:true});
}
function pause(){
  if(review)leaveReview();
  sound.scene('quiet');
  if(state!=='play')return;
  if(ranked()){returnToRoom(match);return}
  clearMoves();state='pause';cancelAnimationFrame(raf);
  if(match){
    modal('PvP  /  '+game.feet+' FT','TIME OUT','<p>Uncaught hits count. Equal scores go to sudden death.<br>Once your opponent finishes, you have five minutes to reply.</p>','Resume',resume,'Leave round',()=>enterLobby());
    return;
  }
  modal('Fudel '+game.runs+'  /  Tremp 3','TIME OUT','<p>Swing on <b>green</b>. Let wide pitches go.</p><p>Early goes left. Late goes right.<br>Four runs win.</p>','Resume',resume,'Title screen',home);
}
function resume(){
  if(state!=='pause')return;
  $('shade').hidden=true;state='play';stamp=performance.now();arm();sound.scene('live');
  if(phase==='pitch')sound.pitch(pitch,pitch.duration-elapsed);
  frame(stamp);
}
function rules(){
  state='rules';modal('How to play','DOWN 3–0',`<p>America pitches nukes from orbit. Fudel bats, Tremp fields, Toly calls it.</p>
    <p>Tap, click or press <b>Space</b> when the ring turns <b>green</b>. Swing early for left field, late for right. A perfect hit clears the fence.</p>
    <p>Take wide pitches. Four balls earn a walk. Three strikes or a catch costs an out.</p>
    <p>Score <em>four runs</em> before three outs. A tie goes to extras.</p>
    <p>Toly Cam randomly picks hits, catches and strikeouts to replay. Tap <b>Skip</b> or press <b>Space</b> to get back to the game.</p>`,'Play ball',chooseBat,'Back',home);
}
function finish(){
  if(match){
    const round=match;
    state='lobby';match=null;clearMoves();sound.scene('quiet');
    $('stop').hidden=field.hidden=true;main.dataset.view='lobby';
    if(round.mode==='sol'){
      pvp.show('FINAL CALL','<p>Checking the score…</p>',[['Refresh',()=>pvp.open(round.id)]]);
      pvp.run(()=>pvp.next(round.result));return;
    }
    pvp.finish(round,game.inputs);return;
  }
  state='end';clearMoves();const record=game.points>best;
  if(record){best=game.points;save('best',best)}
  sound.finish(game.won);
  const next=bats.find(b=>b.cost>career);
  const unlocked=bats.filter(b=>b.cost>startingPoints&&b.cost<=career);
  const reward=unlocked.length?'Unlocked '+unlocked.map(b=>b.name).join(' + '):
    next?(next.cost-career).toLocaleString('en-US')+' pts to '+next.name:fly?.returned?'Satellite destroyed!':'All bats unlocked';
  modal(record?'New personal best':'Final score',game.won?'WALK-OFF!':'GAME OVER',`<div class="total">FUDEL ${game.runs} : 3 TREMP</div>
   <p>${game.won?'The cigar stays lit.':'Tremp wins in a suit.'}</p><p>${game.hits} ${game.hits===1?'hit':'hits'} &nbsp; / &nbsp; ${game.homers} HR &nbsp; / &nbsp; ${game.pitches} pitches<br><em>${pad(game.points)} PTS</em></p><p><b>${reward}</b></p>`,
   'Play again',chooseBat,'Copy score',share,true);
}
async function share(){
  const msg='Toly Presents: Nuke Cuba From Orbit\nFudel '+game.runs+', Tremp 3. '+game.homers+' HR. '+game.points+' pts. '+location.origin+'/';
  try{await navigator.clipboard.writeText(msg);$('other').textContent='Copied!'}catch{
    const input=document.createElement('textarea');input.value=msg;input.readOnly=true;$('copy').replaceChildren(input);input.select();
  }
}
let caTimer;
$('ca').onclick=async()=>{
  const mint=$('mint'),status=$('caStatus');
  try{
    await navigator.clipboard.writeText(mint.textContent);
    status.className='';
    status.textContent='CA copied!';
  }catch{
    window.getSelection()?.selectAllChildren(mint);
    status.className='manual';
    status.textContent='Select and copy the CA';
  }
  clearTimeout(caTimer);
  caTimer=setTimeout(()=>status.textContent='',2000);
};
$('play').onclick=chooseBat;$('rules').onclick=rules;$('stop').onclick=pause;$('back').onclick=home;
field.addEventListener('pointerdown',e=>{
  if(state!=='play'||e.button!==0)return;
  e.preventDefault();
  if(e.pointerType==='touch'&&!finger&&(phase==='ready'||phase==='pitch')){
    const mark=chalk().find(([,label,x])=>Math.abs(x-e.clientX)<Math.min(u*.055,26)&&Math.abs(ground-e.clientY)<23);
    if(mark){
      finger={id:e.pointerId,move:mark[0],time:e.timeStamp};
      field.setPointerCapture(e.pointerId);return;
    }
  }
  if(e.isPrimary||finger)swing();
});
function release(e){
  if(finger?.id!==e.pointerId)return;
  const tap=e.type==='pointerup'&&e.timeStamp-finger.time<160;
  finger=null;
  if(tap)swing();
}
for(const type of ['pointerup','pointercancel','lostpointercapture'])field.addEventListener(type,release);
document.addEventListener('keyup',e=>held.delete(e.code));
document.addEventListener('keydown',e=>{
  if(state==='lobby'){
    if(e.key==='Escape')home();
    return;
  }
  if(e.repeat||e.altKey||e.ctrlKey||e.metaKey)return;
  if(review){
    if(['Escape','Space','Enter','KeyR','KeyP'].includes(e.code)){e.preventDefault();leaveReview()}
    else if(e.code==='KeyM')$('audio').click();
    return;
  }
  if(e.code==='KeyR'){instantReplay();return}
  if(state==='play'&&moves[e.code]){held.add(e.code);return}
  if(e.code==='KeyM'){$('audio').click();return}
  if(state==='locker'){if(e.key==='Escape'){e.preventDefault();home()}else rack.key(e);return}
  if(e.key==='Escape'||e.code==='KeyP'){
    e.preventDefault();if(state==='play')pause();else if(state==='pause')resume();else if(state==='rules'||state==='end')home();
  }
  if(e.code==='Space'||e.code==='Enter'){
    if(state==='play'&&!(e.code==='Enter'&&document.activeElement.tagName==='BUTTON')){e.preventDefault();swing()}
    else if(document.activeElement.tagName!=='BUTTON'&&state==='home'){e.preventDefault();chooseBat()}
  }
  if(e.key==='Tab'&&!$('shade').hidden){
    const buttons=[...$('dialog').querySelectorAll('button:not([hidden]), #level:not([hidden]) input')];
    e.preventDefault();buttons[(buttons.indexOf(document.activeElement)+(e.shiftKey?-1:1)+buttons.length)%buttons.length].focus();
  }
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
window.addEventListener('blur',pause);
const invite=new URL(location.href).searchParams.get('duel');
if(invite||new URL(location.href).searchParams.has('pvp'))enterLobby(invite||'');
})();
