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
    assert.equal(jobs.values().next().value.delay,1500,'Quick match checks while queued');
    await runTimer();assert.match(hint(),/Updating/);
    response=()=>Response.json(room);
    await runTimer();assert.equal(hint(),'');
    let release;
    response=()=>new Promise(resolve=>{release=resolve});
    const pending=runTimer();assert.equal(jobs.size,0);
    const reads=calls.length;
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    w.dispatchEvent(new w.Event('online'));
    assert.equal(calls.length,reads,'Waking up must not overlap a pending read');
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
    w.dispatchEvent(new w.Event('online'));await tick();
    assert.equal(calls.length,count,'No background read after leaving');
    const session={wallet:'alice',name:'Alice'};
    const intent={id:room.id,wallet:'alice',stake:room.terms.entry,approved:true};
    const waiting={...room,phase:'sign',splitProgram:'split',round:0,refundAt:Date.now()+86400000,
      players:[...room.players,{name:'Bob',wallet:'bob'}],entryStates:['pending','paid'],signed:true};
    const playing={...waiting,phase:'play',entryStates:['paid','paid'],turn:{index:0}};
    const host={...board,session,me:{id:'a'.repeat(24),until:Date.now()+90000},splitProgram:'split',
      own:[{...playing,names:['Alice','Bob']}]};
    lobby.info=host;
    const games=[];
    lobby.play=round=>{games.push(round);lobby.hide(round.mode==='sol')};
    response=()=>Response.json(playing);
    lobby.room(waiting,intent);
    assert.equal(jobs.values().next().value.delay,2000,'Confirmation polling is rate limited');
    // The HTTP response started on a visible tab. A mobile wallet covers it
    // just before the server returns "play". No new snapshot follows.
    const hiddenPoll=runTimer();
    Object.defineProperty(w.document,'hidden',{configurable:true,value:true});
    await hiddenPoll;
    assert.equal(games.length,0);
    delete w.document.hidden;
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    w.dispatchEvent(new w.Event('online'));
    await tick();
    assert.equal(games.length,1,'Visible again must start immediately on identical status');
    assert.equal(games[0].turn.index,0);
    assert.equal(jobs.size,0);
    assert.equal(lobby.waitingRoom(),room.id,'A reload during play must recover the funded room');
    const attempts=calls.length;
    // The browser was reloaded after sending the signed entry. A read-only
    // status lookup must suffice, even with no wallet provider reconnected.
    lobby.waitingRoom(room.id);
    response=()=>Response.json(calls.at(-1)==='lobby'?host:playing);
    lobby.open();await tick();
    assert.equal(games.length,2,'Recover after wallet reload');
    assert.deepEqual(calls.slice(attempts),['lobby','status']);
    // Explicitly returning to the board leaves the user there. Tapping a
    // funded game then resumes at the existing pitch without a second tap.
    lobby.room(waiting,intent);
    Array.from(lobby.card.querySelectorAll('#actions button')).find(b=>b.textContent==='Back to hill').click();
    await tick();
    assert.equal(games.length,2);assert.equal(lobby.waitingRoom(),null);
    const row=lobby.card.querySelector('.bbMine button[data-room]');
    assert(row,lobby.card.textContent);
    response=()=>Response.json({...playing,turn:{index:3}});
    const beforeResume=calls.length;
    row.click();await tick();
    assert.deepEqual(calls.slice(beforeResume),['status']);
    assert.equal(games.length,3);assert.equal(games[2].turn.index,3);
    assert.equal(jobs.size,0);
    for(const entry of [{...playing,recovered:true},{...playing,entryStates:['unpaid','paid']},
      {...playing,entryStates:['paid','pending']},{...playing,seat:-1}]){
      await lobby.next(entry,intent);
      assert.equal(games.length,3,'No start for spectators, recovered browsers or incomplete payments');
    }
    assert.equal(calls.slice(attempts).filter(a=>['sign','preflight','presence'].includes(a)).length,0);
    const free={id:room.id,mode:'free',seat:1,round:1,seed:91,players:playing.players};
    Object.defineProperty(w.document,'hidden',{configurable:true,value:true});
    await lobby.next(free);
    delete w.document.hidden;
    response=()=>Response.json(free);
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    await tick();
    assert.equal(games.length,4,'A hidden free tiebreaker starts when the player returns');
    assert.equal(games[3].seed,91);
    lobby.ensureSession=async()=>session;
    for(const action of ['create','join']){
      lobby.info={...host,own:[]};
      lobby.board();
      const before=calls.length;
      response=()=>{
        if(calls.at(-1)==='lobby')return Response.json({...host,own:[{...waiting,names:['Alice','Bob']}]});
        throw new TypeError('No response');
      };
      await lobby.start(action,'sol',action==='join'?waiting:null,lobby.version);
      assert.deepEqual(calls.slice(before),[action,'lobby'],'Never resubmit after an ambiguous response');
      assert(lobby.card.querySelector('.bbMine button[data-room]'));
    }
    console.log('PASS tab return, matched payment reload, one-tap resume, no duplicate reads or approval prompts');
    console.log('PASS transient PvP read recovery, stale polls, no duplicate signing, terminal conflicts and handle editing');
  }finally{lobby.hide();w.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
