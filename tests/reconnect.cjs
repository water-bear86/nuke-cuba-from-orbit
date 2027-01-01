'use strict';
// Clock-controlled PvP page. No live server, wallet or real network timers.
const assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const {hillView,empty}=require('../dist/crown.cjs');
const read=file=>fs.readFileSync(__dirname+'/../dist/'+file,'utf8');
const {window:w}=new JSDOM(read('index.html'),{
  url:'https://game.test/',runScripts:'outside-only',pretendToBeVisual:true
});
w.Orbital=require('../dist/orbital.js');
w.TextEncoder=TextEncoder;
w.eval(['stakes.js','battleboard.js','challenges.js'].map(read).join('\n')+'\nwindow.Lobby=ChallengeLobby;');
w.AbortSignal=AbortSignal;
const jobs=new Map(),calls=[];
let serial=0,response;
w.setTimeout=(fn,delay)=>{jobs.set(++serial,{fn,delay});return serial};
w.clearTimeout=id=>jobs.delete(id);
const runTimer=()=>{
  assert.equal(jobs.size,1,'One poll at a time');
  const [id,{fn}]=jobs.entries().next().value;
  jobs.delete(id);
  return fn();
};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const busy=()=>Response.json({error:'Match is being updated.',code:'PVP_BUSY'},{status:409});
const room={mode:'sol',id:'a'.repeat(24),seat:0,phase:'open',queued:true,
  players:[{wallet:'alice',name:'Alice'}],terms:{entry:10000000,prize:19400000},expires:Date.now()+300000};
const board={...hillView({...empty(),at:Date.now()},'b'.repeat(64)),enabled:true};
w.fetch=async(url,{body})=>{
  assert.equal(url,'/api/pvp');
  calls.push(JSON.parse(body).action);
  return response();
};
const lobby=new w.Lobby(()=>{},()=>{}),hint=()=>lobby.card.querySelector('#hint').textContent;
(async()=>{
  try{
    response=busy;
    lobby.open();await tick();
    assert.deepEqual(calls,['lobby']);
    response=()=>Response.json(board);
    runTimer();await tick();
    assert.deepEqual(calls,['lobby','lobby']);
    const version=lobby.version;
    response=()=>{throw new TypeError('offline')};
    await runTimer();
    assert.match(hint(),/Reconnecting/);
    await runTimer();
    assert(jobs.values().next().value.delay>=9000,'An outage must slow polling down');
    response=()=>Response.json(board);
    await runTimer();
    assert.equal(hint(),'');assert.equal(lobby.version,version,'Clear even without repainting');
    lobby.openSignIn();
    const field=w.document.querySelector('#wsHandle');
    field.focus();field.value='KeepMe';
    response=busy;
    await runTimer();assert.equal(hint(),'');assert.equal(field.value,'KeepMe');
    lobby.closeSignIn();
    lobby.room(room);
    await runTimer();assert.match(hint(),/Updating/);
    response=()=>Response.json(room);
    await runTimer();assert.equal(hint(),'');
    let release;
    response=()=>new Promise(resolve=>{release=resolve});
    const pending=runTimer();assert.equal(jobs.size,0);
    await lobby.run(async()=>{throw Error('Approval declined.')});
    release(Response.json({...room,phase:'sign',entry:'AQID'}));
    await pending;
    assert.equal(hint(),'Approval declined.','Old status cannot replace a user action');
    response=busy;
    await runTimer();assert.equal(hint(),'Approval declined.');
    const before=calls.length;
    await assert.rejects(lobby.request('sign',{room:room.id,mode:'sol'}),{busy:true});
    assert.deepEqual(calls.slice(before),['sign']);
    response=()=>Response.json({error:'Entry closed.'},{status:409});
    await runTimer();assert.equal(hint(),'Entry closed.');assert.equal(jobs.size,0);
    response=busy;
    lobby.open();await tick();lobby.hide();
    const count=calls.length;
    runTimer();await tick();
    assert.equal(count,calls.length,'Leaving during a delayed read cancels that read');
    console.log('PASS transient PvP read recovery, stale polls, no duplicate signing, terminal conflicts and handle editing');
  }finally{lobby.hide();w.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
