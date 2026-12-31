const fs=require("fs"),{JSDOM}=require("jsdom"),cv=require("@napi-rs/canvas"),assert=require('node:assert/strict');
const dir=__dirname+'/../dist/';
const screenshots=process.env.SCREENSHOTS==='1';
if(screenshots)fs.mkdirSync(__dirname+'/screenshots',{recursive:true});
const code=f=>fs.readFileSync(dir+f,'utf8');
const G=require(dir+'ballgame.js');
for(let bases=0;bases<8;bases++){
 for(let dist=1;dist<=4;dist++){
  const game=new G;game.bases=bases;
  const move=[0,...[1,2,3].filter(i=>bases&(1<<(i-1)))].map(i=>i+dist);
  assert.equal(game.advance(dist),move.filter(b=>b>=4).length);
  assert.equal(game.bases,move.filter(b=>b<4).reduce((a,n)=>a|(1<<n-1),0));
 }
 const game=new G;game.bases=bases;
 for(let i=0;i<4;i++)game.take(true);
 assert.equal(game.bases,[1,3,3,7,5,7,7,7][bases]);assert.equal(game.runs,bases===7?1:0);
}
let g=new G();for(let i=0;i<9;i++)g.take(false);assert.ok(g.over&&!g.won);
g=new G;g.runs=3;for(let i=0;i<9;i++)g.take(false);assert.ok(g.extra());assert.equal(g.inning,10);assert.equal(g.bases,2);
g.land({bases:2,feet:302});assert.ok(g.over&&g.won);
console.log("PASS all base advances, walks, strikeouts, extras and walk-off");
(async()=>{
const assets={};
for(let f of fs.readdirSync(dir).filter(f=>f.endsWith('.webp')))assets[f]=await cv.loadImage(dir+f);
for(const [width,height,reduced=false] of [[1280,720],[390,844],[844,390],[360,740,true]]){
 const {window:win}=new JSDOM(code('index.html'),{url:'https://example.org',runScripts:'outside-only',pretendToBeVisual:true});
 const d=win.document, $=id=>d.getElementById(id),canvas=cv.createCanvas(width,height);
 win.HTMLCanvasElement.prototype.getContext=()=>canvas.getContext('2d');
 const element=d.createElement.bind(d);
 d.createElement=(tag,...args)=>tag==='canvas'?cv.createCanvas(1,1):element(tag,...args);
 win.innerHeight=height;win.innerWidth=width;win.matchMedia=q=>({matches:reduced&&q.includes('reduced-motion')});
 let nextFrame;
 win.requestAnimationFrame=fn=>{nextFrame=fn;return 1};win.cancelAnimationFrame=()=>{nextFrame=null};
 $('hud').getBoundingClientRect=()=>({bottom:width===390?67:76});
 win.Orbital=require('../dist/orbital.js');
 win.Ballgame=G;
 win.eval(code('duel.js')+'\nwindow.Duel=Duel;');
 win.eval(code('stakes.js')+'\nwindow.Stakes=Stakes;');
 win.eval(code('battleboard.js')+'\nwindow.Battleboard=Battleboard;');
 win.eval(code('challenges.js')+'\nwindow.ChallengeLobby=ChallengeLobby;');
 win.eval(code('sound.js')+'\nwindow.ArcadeSound=ArcadeSound;');
 win.eval(code('rack.js')+'\nwindow.BatRack=BatRack;');
 let patched=code('game.js').replace(/const ready=Promise.all[\s\S]*?catch\(\(\)=>false\);/,`for(const [key,img] of Object.entries(window.assets))art[key.split('.')[0]]=img;const ready=Promise.resolve(true);`);
 assert.equal(patched.includes("new Image"),false);
 win.assets=assets;win.eval(patched.replace(/\}\)\(\);\s*$/, `
const singe=scorchedFielder;
scorchedFielder=(...args)=>{window.sootCount++;singe(...args)};
// Force every eligible highlight in this harness to cover scoring and skip paths.
pickReplay=()=>true;
window.qa={advance,draw,get phase(){return phase},get state(){return state},get match(){return game},get pitch(){return pitch},get flight(){return fly},get elapsed(){return elapsed},get wait(){return waiting},get damage(){return strikeLevel},forceStrike:()=>pitch.wide=false,forceBall:()=>pitch.wide=true};
})();`));
 const q=win.qa;
 const pickups=[],contacts=[];
 const {pickup,bat}=win.ArcadeSound.prototype;
 win.ArcadeSound.prototype.pickup=function(i){pickups.push(i);pickup.call(this,i)};
 win.ArcadeSound.prototype.bat=function(i,bunt){contacts.push([i,bunt,this.mode]);bat.call(this,i,bunt)};
 const ca='ByThw8gn3RgGVrWif8BbuY5Wvx6hT5Xf3U49HEtcpump';
 assert.equal($('mint').textContent,ca);
 let copied;
 win.navigator.clipboard={writeText:async text=>{copied=text}};
 $('ca').click();await new Promise(r=>setImmediate(r));
 assert.equal(copied,ca);assert.equal($('caStatus').textContent,'CA copied!');
 win.navigator.clipboard.writeText=async()=>{throw Error('denied')};
 $('ca').click();await new Promise(r=>setImmediate(r));
 assert.equal(win.getSelection().toString(),ca);assert.equal(q.state,'home');
 const highlights=[];
 const step=()=>{
  q.advance(.005);
  if(q.state!=='replay')return;
  assert(['result','escape','orbit'].includes(q.phase),'routine pitch interrupted');
  const snapshot=()=>JSON.stringify([q.match.runs,q.match.outs,q.match.points,q.match.bases,win.localStorage.getItem('fudel.career')]);
  const frozen=snapshot(),seen=new Set();
  assert(!$('broadcast').hidden);assert.equal($('broadcast').dataset.scene,'stinger');
  for(let i=1,now=win.performance.now();q.state==='replay'&&i<=85;i++){
    nextFrame(now+i*80);
    if(q.state==='replay')seen.add($('ruling').textContent);
  }
  assert($('broadcast').hidden,'automatic replay failed to finish');
  assert.equal(snapshot(),frozen);
  assert(q.state==='end'||q.state==='lobby'||(q.state==='play'&&q.phase==='ready'));
  highlights.push(seen);
 };
 const frame=(sec=0,name)=>{for(let i=0;i<Math.round(sec*200);i++)step();q.draw();if(screenshots&&name)fs.writeFileSync(__dirname+'/screenshots/test-'+width+name+'.jpg',canvas.toBuffer('image/jpeg',90))};
 const key=code=>d.dispatchEvent(new win.KeyboardEvent("keydown",{code,key:code,bubbles:true,cancelable:true}));
 const verifyReplay=titles=>{
  const from=q.state;
  const snapshot=()=>JSON.stringify([q.match,q.phase,q.elapsed,q.flight,q.pitch,win.localStorage.getItem('fudel.career')]);
  const before=snapshot();
  if(from==='play')key('KeyR');else $('watch').click();
  assert.equal(q.state,'replay');assert.equal($('broadcast').hidden,false);
  key('Space');assert.equal(q.state,from);assert.equal(snapshot(),before);
  key('KeyR');assert.equal(q.state,'replay');assert.equal($('broadcast').dataset.scene,'stinger');
  const seen=new Set();
  for(let i=1,now=win.performance.now();q.state==='replay'&&i<240;i++){
    nextFrame(now+i*80);
    if(q.state==='replay')seen.add($('ruling').textContent);
  }
  assert.equal(q.state,from);assert.equal(snapshot(),before);assert($('broadcast').hidden);
  for(const title of titles)assert(seen.has(title),title+' missing from '+[...seen]);
 };
 assert.equal(d.title,'Toly Presents: Nuke Cuba From Orbit');assert.equal($('logo').getAttribute('aria-label'),d.title);
 const toPitch=()=>{for(let i=0;q.phase!=='pitch'&&i<1400;i++)step();assert.equal(q.phase,'pitch')};
 const confirmBat=async (i=0)=>{
  assert.equal(q.state,'locker');$('rack').children[i].click();$('equip').click();await new Promise(r=>setImmediate(r));
  assert.equal(q.state,'play');assert.equal(q.match.bat,i);
 };
 $('rules').click();assert.equal(q.state,'rules');$('other').click();$('play').click();
 $('rack').children[5].click();assert.equal($('equip').disabled,true);$('equip').click();assert.equal(q.state,'locker');
 key('ArrowRight');assert.equal($('rack').children[0].getAttribute('aria-pressed'),'true');
 key('Escape');assert.equal(q.state,'home');$('play').click();await confirmBat();
 assert.deepEqual(pickups,[5,0,0]);assert.equal(contacts.length,0);
 assert.equal(q.state,"play");frame(3.57,'ready');assert(q.wait);
 key('KeyR');assert.equal(q.state,'play');assert($('broadcast').hidden);
 key("KeyP");assert.equal(q.state,'pause');assert(!$('level').hidden);assert.equal($('gameVolume').value,'30');
 const volumeTo=n=>{$('gameVolume').value=n;$('gameVolume').dispatchEvent(new win.Event('input'))};
 volumeTo(16);assert.equal(win.localStorage.getItem('fudel.volume'),'16');volumeTo(0);assert.equal(win.localStorage.getItem('fudel.muted'),'1');
 key('KeyM');assert.equal($('gameVolume').value,'16');assert.equal($('volumeValue').textContent,'16%');
 $('action').click();assert.equal(q.state,'play');
 key("Space");assert.equal(q.phase,"contact");frame(.07,'hit');frame(.88,'diamond');frame(1.02,'result');assert.equal(q.match.runs,1);
 verifyReplay(['HOME RUN!','CALL STANDS!']);
 toPitch();assert.equal(highlights.length,0,'duplicate replay');frame(.3);const frozen=q.elapsed;key('KeyR');$('skip').click();
 assert.equal(q.state,'pause');assert.equal(q.elapsed,frozen);verifyReplay(['HOME RUN!']);$('action').click();
 toPitch();q.forceBall();frame(q.pitch.duration+.29);assert.equal(q.match.balls,1);
 toPitch();q.forceStrike();frame(q.pitch.duration*.54,'pitch');key('Space');frame(q.pitch.duration*.55+.34);assert.equal(q.match.strikes,1);
 for(let i=0;i<3;i++){toPitch();q.forceStrike();frame(q.pitch.duration);key('Space');frame(2)}
 frame(1.5);assert.equal(q.state,'end');assert.ok(q.match.won);assert.equal(+win.localStorage.getItem('fudel.career'),q.match.points);$('action').click();await confirmBat();assert.equal(q.match.runs,0);
 toPitch();frame(2);key("Space");frame(2);
 for(let out=1;out<=3;out++){
   for(let strike=1;strike<=3;strike++){
     toPitch();q.forceStrike();frame(q.pitch.duration+q.pitch.window+.03);
     assert.equal(q.phase,'strike');assert.equal(q.damage,strike);
     assert.equal(q.match.strikes,strike%3);assert.equal(q.match.outs,strike===3?out:out-1);
     frame(.29,out===1?'blast'+strike:null);frame(.45,out===1?'strike'+strike:null);
     if(strike<3){
       toPitch();frame(.52,out===1?'damage'+strike:null);
       q.forceBall();frame(q.pitch.duration+q.pitch.window-.48);
       assert.equal(q.phase,'verdict');assert.equal(q.match.strikes,strike);
     }
   }
   frame(.47,out===1?'run':null);assert.equal(q.phase,'escape');
   frame(.49,out===1?'jump':null);
   key('KeyP');assert.equal(q.state,'pause');$('action').click();assert.equal(q.phase,'escape');
   frame(.37,out===1?'dive':null);
   frame(.65,out===1?'splash':null);assert.equal(q.state,'play');assert.equal(q.phase,'escape');
   frame(.61,out===1?'swim':null);
   frame(.37);assert.equal(q.match.outs,out);assert.equal(q.match.runs,1);
   for(const title of ['STRIKE 1!','STRIKE 2!','STRIKE 3!','CALL STANDS!','OUT TO SEA!'])assert(highlights.at(-1).has(title));
   if(out<3){assert.equal(q.phase,'ready');assert.equal(q.damage,0)}
 }
 assert.equal(q.state,'end');assert.ok(!q.match.won);
 verifyReplay(['STRIKE 1!','STRIKE 2!','STRIKE 3!','CALL STANDS!','OUT TO SEA!']);
 $('play').click();await confirmBat();toPitch();frame(2);key("Space");frame(2);
 toPitch();q.forceBall();key('Space');frame(q.pitch.duration+q.pitch.window+.22);
 assert.equal(q.phase,'strike');assert.equal(q.damage,1);
 for(let i=0;i<4;i++){toPitch();q.forceBall();frame(q.pitch.duration+q.pitch.window+.1)}
 assert.equal(q.match.strikes,0);assert.equal(q.match.bases,1);assert.equal(q.phase,'verdict');
 verifyReplay(['WALK!']);
 console.log('PASS successive hits, wide pitches, walk reset, dive, splash and third out');
 for(const [early,name,targets,bases] of [[.66,'single',2,1],[.31,'double',1,2],[.92,'caught',0,0],[0,'homer',0,4]]){
  $('play').click();await confirmBat();
  toPitch();frame(q.pitch.duration-early*q.pitch.window);key('Space');
  assert.equal(q.phase,'contact');frame(.27);assert.equal(q.phase,'fly');
  for(let i=0;q.phase==='fly'&&i<350;i++)step();
  assert.equal(q.phase,'result');assert.equal(q.flight.blast,!!targets);
  assert.equal(q.flight.bases,bases);assert.equal(q.match.outs,Number(!bases));
  assert.equal(q.match.homers,Number(bases===4));
  assert.equal($('callout').classList.contains('low'),!!targets);
  win.sootCount=0;frame(.18,name+'Pop');assert.equal(win.sootCount,targets);
  frame(.29,name+'Fade');key('KeyP');assert.equal(q.state,'pause');$('action').click();
  const prior=highlights.length;
  win.sootCount=0;frame(.5,name+'End');assert.equal(win.sootCount,targets);
  frame(.63);assert.equal(q.phase,'ready');win.sootCount=0;q.draw();assert.equal(win.sootCount,0);
  assert.equal(highlights.length,prior+1);
  assert(highlights.at(-1).has(({single:'SINGLE!',double:'DOUBLE!',caught:'CAUGHT!',homer:'HOME RUN!'})[name]));
  if(name==='caught')verifyReplay(['CAUGHT!','CALL STANDS!']);
 }
 const up=code=>d.dispatchEvent(new win.KeyboardEvent("keyup",{code,key:code,bubbles:true}));
 $('field').setPointerCapture=()=>{};
 const point=(type,id,x,y)=>$('field').dispatchEvent(new win.PointerEvent(type,{pointerId:id,pointerType:'touch',isPrimary:id===1,clientX:x,clientY:y,button:0,bubbles:true,cancelable:true}));
 const u=Math.min(width*1.23,height);
 for(const [pos,move] of [[-.24,'left'],[-.13,'bunt'],[-.02,'right']]){
   $('play').click();await confirmBat();toPitch();frame(1.55);
   point('pointerdown',1,width/2+pos*u,height*.932);assert.equal(q.phase,'pitch');
   point('pointerdown',2,width/2,height/2);assert.equal(q.flight.move,move);
   point('pointerup',1,width/2+pos*u,height*.932);
 }
 for(const [input,side] of [['KeyS','left'],['KeyK','right'],['KeyB','bunt']]){
   $('play').click();await confirmBat(1);toPitch();frame(1.55);
   key(input);frame(0,side+'Stance');key('Space');up(input);assert.equal(q.flight.move,side);
   if(side==='bunt'){assert(q.flight.bunt&&!q.flight.home);assert.equal(q.flight.bases,1);assert(q.flight.toY>.7)}
   else assert(side==='left'?q.flight.toX<.4:q.flight.toX>.6);
   frame(.65,side+'Flight');frame(1.1);assert.equal(q.phase,'result');
   toPitch();q.forceStrike();frame(q.pitch.duration);key('Space');assert.equal(q.flight.move,'');
 }
 $('play').click();await confirmBat(2);toPitch();frame(1.55);key('KeyB');key('KeyP');$('action').click();key('Space');assert(!q.flight.bunt);
 for(let i=0;i<4;i++){
  $('play').click();await confirmBat();toPitch();frame(1.55);key('Space');frame(2);
  for(let j=0;j<3;j++){toPitch();q.forceStrike();frame(q.pitch.duration);key('Space');frame(2)}
  frame(1.5);assert.equal(q.state,'end');
 }
 for(let i=0;i<6;i++){
   const before=contacts.length;
   $('play').click();await confirmBat(i);frame(3.5,'bat'+i);
   assert.equal(pickups.at(-1),i);assert.equal(contacts.length,before);
   key('Space');assert.deepEqual(contacts.at(-1),[i,false,'live']);frame(2);
   if(i<5){toPitch();assert.deepEqual(contacts.at(-1),[i,false,'replay'])}
 }
 console.log('PASS distinct pickups with no hit preview, all six bats, sound level and mute memory');
 for(let j=0;j<3;j++){toPitch();q.forceStrike();frame(q.pitch.duration);key('Space');frame(2)}
 frame(1.5,'orbit');assert.equal(q.phase,'orbit');frame(1,'orbitHit');assert(q.flight.returned);
 frame(1.8);assert.equal(q.state,'end');assert.equal(win.localStorage.getItem('fudel.bat'),'5');
 assert(highlights.at(-1).has('RETURN TO SENDER'));
 assert(highlights.some(seen=>seen.has('BUNT!')));
 verifyReplay(['HOME RUN!','RETURN TO SENDER']);
 $('action').click();await confirmBat();toPitch();frame(1.6);key('Space');
 for(let i=0;q.state==='play'&&i<770;i++)q.advance(.005);
 assert.equal(q.state,'replay');key('KeyM');assert.equal(win.localStorage.getItem('fudel.muted'),'1');
 $('skip').click();assert.equal(q.state,'play');assert.equal(q.phase,'ready');
 assert.equal(q.match.runs,1);assert.equal(q.match.pitches,2);assert.equal($('audio').getAttribute('aria-pressed'),'true');
 $('audio').click();assert.equal(win.localStorage.getItem('fudel.muted'),'0');toPitch();
 assert.equal(q.match.pitches,2);
 console.log('PASS automatic replays, no duplicate runs or pitches, skip, mute and unmute');
 console.log('PASS Toly Cam, skip, pauses, full strikeout and unchanged game and career');
 console.log('PASS rack, career, secret moves, key release, satellite');
 key('KeyP');$('other').click();assert.equal(q.state,'home');
 const server=require(dir+'showdown.cjs');
 const rooms=new Map(),later={now:100000000};
 const run=server.handler({
  async read(k){return rooms.get(k)},async create(k,v){rooms.set(k,v)},
  async update(k,fn){const data=await fn(rooms.get(k));rooms.set(k,data);return data}
 },null,()=>later.now);
 win.fetch=async(url,{body})=>({ok:true,json:async()=>run(JSON.parse(body),'A')});
 const tick=()=>new Promise(r=>setImmediate(r));
 const clickPvP=async label=>{
   const button=Array.from($('actions').querySelectorAll('button')).find(x=>x.textContent===label);
   assert(button,label+' not available: '+$('hillCard').textContent);
   button.click();await tick();
 };
 $('versus').click();await tick();
 assert.equal(q.state,'lobby');assert($('hillCard').querySelector('.battleboard'));
 const labels=Array.from($('actions').querySelectorAll('button'),b=>b.textContent);
 for(const label of ['Free 1v1','Practice','Rules'])assert.equal(labels.filter(v=>v===label).length,1,label);
 for(const label of ['King of the Hill','Battleboard','Your match'])assert(!labels.includes(label),label);
 assert.equal($('hillCard').querySelector('h2').textContent,'KING OF THE HILL');
 assert.equal($('hillCard').querySelectorAll('.hillBanner').length,1);
 assert.equal($('hillCard').querySelectorAll('.battleboard').length,1);
 assert($('hillCard').querySelector('.throne').compareDocumentPosition($('hillCard').querySelector('.battleboard'))&win.Node.DOCUMENT_POSITION_FOLLOWING);
 assert.match($('hillCard').textContent,/SOLANA MAINNET/);
 assert.equal($('hillCard').querySelector('.throne .hillBanner').getAttribute('src'),'hill.webp');
 assert.equal($('hillCard').querySelector('.pickLabel').textContent,'Entry 0.01 SOL');
 assert.doesNotMatch($('hillCard').textContent,/house|3%|winner takes|winner receives|1[.]94 SOL/i);
 assert.doesNotMatch($('hillCard').textContent,/hold time|pot|60:00|0[.]44/i);
 assert.doesNotMatch($('hillCard').textContent,/Play 1 SOL|DEVNET/);
 const picks=$('hillCard').querySelectorAll('[data-stake]');
 assert.equal(picks.length,8);
 for(const b of Array.from(picks).slice(0,-1)){
   b.click();assert.equal(b.getAttribute('aria-pressed'),'true');
   assert.equal($('hillCard').querySelector('.pickLabel strong').textContent,b.textContent+' SOL');
 }
 picks[7].click();
 const input=$('hillCard').querySelector('.customSize input');
 input.value='5.0001';input.dispatchEvent(new win.Event('input'));assert(!$('stakeHelp').hidden);
 input.value='0.1234';input.dispatchEvent(new win.Event('input'));assert($('stakeHelp').hidden);
 assert.match($('hillCard').textContent,/Entry 0[.]1234 SOL/);
 await clickPvP('Rules');assert.match($('hillCard').querySelector('.ruleEnd').textContent,/3%/);
 assert.match($('hillCard').querySelector('.ruleEnd').textContent,/0[.]007404 SOL/);
 await clickPvP('Back to hill');assert($('hillCard').querySelector('.battleboard'));
 console.log('PASS seven sizes, custom entry preview, precision, validation and payout rules');
 const playHill=async()=>{
   await clickPvP('Practice');assert.equal(q.state,'play');
   assert(q.match instanceof win.Duel);
 };
 const banked=win.localStorage.getItem('fudel.career');
 await playHill();
 for(let i=0;i<6;i++){toPitch();frame(q.pitch.duration);key('Space');assert.equal(q.phase,'contact');later.now+=6000;frame(3.3)}
 await tick();
 assert.equal(q.state,'lobby');assert.match($('hillCard').textContent,/PRACTICE/);assert.equal(q.match.homers,6);assert.equal(q.match.feet,2845);assert.match($('hillCard').textContent,/2845 FT/);
 assert.equal(win.localStorage.getItem('fudel.career'),banked);
 $('actions').querySelector('button').click();await tick();
 await playHill();later.now+=40000;frame(45);await tick();assert.equal(q.state,'lobby');assert.equal(q.match.inputs.length,6);
 assert.equal(q.match.feet,0);assert.match($('hillCard').textContent,/PRACTICE/);
 await clickPvP('Back to hill');
 await clickPvP('Free 1v1');await clickPvP('Play round');
 later.now+=45000;frame(45);await tick();
 const room=win.localStorage.getItem('fudel.pvp.last');
 assert(room);assert.match($('hillCard').textContent,/Copy invite/);
 const rival=await run({action:'join',room,name:'Rival'},'B');
 later.now+=45000;
 const extra=await run({action:'submit',room,round:0,inputs:Array(6).fill(null)},'B');
 assert.equal(extra.round,1);assert.notEqual(extra.seed,rival.seed);
 await clickPvP('Refresh');
 assert.equal(q.state,'play');assert.equal(q.match.limit,1);
 assert.equal(q.match.seed,extra.seed);assert.equal($('inning').textContent,'OT 1');
 later.now+=7000;await run({action:'submit',room,round:1,inputs:[null]},'B');
 frame(8);await tick();assert.equal(q.state,'play');assert.equal($('inning').textContent,'OT 2');
 later.now+=7000;await run({action:'submit',room,round:2,inputs:[null]},'B');
 toPitch();frame(q.pitch.duration);key('Space');frame(5);await tick();
 assert.equal(q.state,'lobby');assert.match($('hillCard').textContent,/YOU WIN/);
 assert.equal((await run({action:'status',room},'B')).winner,0);
 assert.equal(win.localStorage.getItem('fudel.career'),banked);
 console.log('PASS free 1v1 invite, rejoin, automatic extra pitches, decisive win');
 // Play a ranked inning with a simulated server clock and no wallet or network.
 const {start,summary,playPitch}=require(dir+'rounds.cjs');
 const duel={id:'2'.repeat(24),mode:'sol',phase:'play',round:0,
  players:[{id:'A',wallet:'AA',name:'ALEX'},{id:'B',wallet:'BB',name:'BILL'}]};
 start(duel,later.now);
 const status=()=>({...summary(duel,'A',later.now),phase:duel.winner==null?'play':'final',
  terms:win.Stakes.terms(123400000),paid:'test',streak:1,crowned:'ALEX'});
 const act=(i,b)=>playPitch(duel,i,b,later.now,later.now);
 Object.defineProperty(win.performance,'now',{value:()=>later.now});
 const other=async()=>{
  for(let index=0;index<6;index++){
   act(1,{action:'pitch',index,round:0});
   later.now+=4500;
   act(1,{action:'swing',index,round:0,pitchId:duel.players[1].pitch.id,move:null});
  }
 };
 await other();
 win.fetch=async(url,{body})=>{
   const b=JSON.parse(body);
   if(b.action==='lobby')return {ok:true,json:async()=>({...await run(b,'A'),enabled:true,own:[{id:duel.id,phase:'play',names:['ALEX','BILL'],terms:status().terms}]})};
   if(b.action==='sync')return {ok:true,json:async()=>({time:later.now})};
   if(b.action==='status')return {ok:true,json:async()=>status()};
   assert(['pitch','swing'].includes(b.action));assert(!('ms' in b||'inputs' in b));
   assert.equal(b.network,'solana:mainnet');act(0,b);
   return {ok:true,json:async()=>({...status(),call:duel.players[0].last})};
 };
 await clickPvP('Back to hill');assert($('hillCard').querySelector('.battleboard'));
 const mine=$('hillCard').querySelectorAll('.bbMine [data-room="'+duel.id+'"]');
 assert.equal(mine.length,1,'Resume through a single active match button');
 assert(!Array.from($('actions').querySelectorAll('button')).some(b=>b.textContent==='Your match'));
 assert(!$('hillCard').querySelector('#quickPost:not(:disabled),#createLink:not(:disabled)'));
 mine[0].click();await tick();await clickPvP('Play round');
 for(let j=0;j<6;j++){
   await tick();const scheduled=duel.players[0].pitch;assert(scheduled,'missing pitch '+j);
   later.now=scheduled.start;frame(.01);assert.equal(q.phase,'pitch');
   later.now+=Math.round(scheduled.ball.duration*1000);
   frame(.01);key('Space');await tick();assert.equal(q.phase,'contact');
   frame(3.3);
 }
 await tick();
 assert.equal(q.state,'lobby');assert.match($('hillCard').textContent,/YOU WIN/);
 assert.match($('hillCard').textContent,/1 in a row for ALEX/);
 assert.match($('hillCard').textContent,/ALEX wins 0[.]239396 SOL/);
 assert.equal(duel.winner,0);assert.equal(duel.players[0].score.feet,2850);
 console.log('PASS ranked server pitch sequence, one live swing per pitch, result and streak');
 $('leaveHill').click();assert.equal(q.state,'home');
 $('play').click();await confirmBat(0);assert.equal($('rival').textContent,'Tremp');assert(q.match instanceof G);
 console.log('PASS practice, six hits and misses, career isolation, return to solo');
 win.close();
 console.log('PASS '+width+' : miss radius (2, 1), catch and homer (0), pause, reset'+(reduced?' with reduced motion':''));
 console.log('PASS '+width+' x '+height+' : play / pause / hit / take / win / replay / loss');
}
})().catch(e=>{console.log(e.stack);process.exit(1)});
