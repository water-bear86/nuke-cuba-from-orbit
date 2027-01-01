'use strict';
// Two browser game loops against one signed-turn match. Local clocks have
// unrelated epochs, unequal network delays and a slow persistent write.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {generateKeyPairSync,sign}=require('node:crypto');
const {JSDOM}=require('jsdom');
const {setImmediate:tick}=require('node:timers/promises');
const Orbital=require('../dist/orbital.js');
const turns=require('../dist/turn-proof.cjs');
const bs58=require('node:module').createRequire(require.resolve('../dist/turn-proof.cjs'))('bs58').default;
const source=name=>readFileSync(__dirname+'/../dist/'+name,'utf8');
const epoch=1799700000000;
function key(){
  const pair=generateKeyPairSync('ed25519');
  return {
    publicKey:bs58.encode(pair.publicKey.export({type:'spki',format:'der'}).subarray(-32)),
    async sign(...move){
      const payload=Buffer.from(JSON.stringify(['nuke-cuba-from-orbit/turn/v3',...move]));
      return sign(null,payload,pair.privateKey).toString('base64');
    }
  };
}
const signers=[key(),key()];
let room={id:'cd'.repeat(12),mode:'sol',phase:'play',round:0,scoring:3,
  players:['Fudel','Tremp'].map(name=>({name,id:name,wallet:key().publicKey})),
  splitProgram:key().publicKey,deposit:'first',entries:[{sig:'first'},{sig:'second'}]};
for(let i=0;i<2;i++)turns.bind(room,{turnKey:signers[i].publicKey},i);
room=Orbital.call('league.start',{room,now:epoch,seed:turns.roundSeed(room,0)});
function view(seat,now){
  return {...Orbital.call('league.summary',{room,id:room.players[seat].id,now}),
    phase:room.winner==null?'play':'final',turnKeys:room.turnKeys};
}
function client(seat,origin,up,down){
  const {window:w}=new JSDOM(source('index.html'),{
    url:'https://example.org/',runScripts:'outside-only',pretendToBeVisual:true
  });
  let now=origin,failed=false;
  const calls=[];
  Object.defineProperty(w.performance,'now',{value:()=>now});
  w.matchMedia=()=>({matches:false});
  w.requestAnimationFrame=()=>1;
  w.cancelAnimationFrame=()=>{};
  w.Image=class{set src(_){this.onload()}};
  w.HTMLCanvasElement.prototype.getContext=()=>({setTransform(){}});
  w.Orbital=Orbital;
  w.Ballgame=require('../dist/ballgame.js');
  w.BatRack=class{el=w.document.getElementById('locker')};
  w.TurnKey={open:async(wallet,key)=>{
    assert.equal(wallet,room.players[seat].wallet);
    assert.equal(key,room.turnKeys[seat]);
    return signers[seat];
  }};
  for(const [script,name] of [['duel','Duel'],['stakes','Stakes'],['sound','ArcadeSound'],['challenges','ChallengeLobby']]){
    w.eval(source(script+'.js')+'\nwindow.'+name+'='+name+';');
  }
  w.eval(source('game.js').replace(/\}\)\(\);\s*$/, `
    state='lobby';
    draw=()=>{};
    pickReplay=()=>true;
    window.qa={pvp,advance,swing,get state(){return state},get game(){return game},get round(){return match},
      get phase(){return phase},get swung(){return swung},get elapsed(){return elapsed}};
    })();`));
  const qa=w.qa;
  w.fetch=async(url,{body:wire})=>{
    const body=JSON.parse(wire);
    calls.push(body);
    assert.equal(url,'/api/pvp');
    assert(['pitch','swing'].includes(body.action),'extra request '+body.action);
    assert.equal(body.network,'solana:mainnet');
    assert(!('ms' in body||'inputs' in body||'score' in body));
    const received=epoch+now-origin+up,write=body.action==='pitch'?130:380;
    const next=Orbital.call('league.pitch',{room,seat,body,received,now:received+10,
      pitchId:(seat+1).toString()+String(body.index).padStart(31,'0'),seed:turns.roundSeed(room,1)});
    turns.record(room,next,body,seat,received);
    room=next;
    const outgoing=received+write;
    const data=view(seat,received+10);
    if(body.action==='swing')data.call=room.players[seat].last;
    now+=up+write+down;
    if(seat===0&&!failed&&body.action==='swing'&&body.index===1){
      failed=true;
      throw TypeError('Lost response after write');
    }
    return {ok:true,json:async()=>data,headers:new Headers({
      'X-Pvp-Received':String(received),'X-Pvp-Sent':String(outgoing)
    })};
  };
  return {w,qa,calls,
    async begin(){
      await qa.pvp.rankedPlay(view(seat,epoch));
      await tick();
      assert.equal(qa.state,'play');
      assert.deepEqual(calls.map(b=>b.action),['pitch']);
      w.dispatchEvent(new w.Event('blur'));
      assert.equal(qa.state,'play');
    },
    async hit(index){
      const scheduled=room.players[seat].pitch;
      assert.equal(scheduled.ball.id,index);
      assert.equal(qa.round.serverOffset,epoch-origin+up);
      now=scheduled.start-qa.round.serverOffset;
      qa.advance(.016);
      assert.equal(qa.phase,'pitch');
      now+=Math.round(scheduled.ball.duration*1000);
      qa.advance(.016);
      assert(Math.abs(qa.elapsed-scheduled.ball.duration)<.001);
      const early=seat===1&&index===5;
      if(early)now-=330;
      qa.swing();qa.swing();
      assert.equal(qa.phase,'checking');
      assert(qa.swung>=0);
      await tick();
      if(seat===0&&index===1)await new Promise(resolve=>setTimeout(resolve,160));
      assert.equal(qa.phase,early?'strike':'contact');
      assert.equal(room.attestations[0][seat].length,index+1);
      if(!early)assert.equal(room.players[seat].last.input[0],Math.round(scheduled.ball.duration*1000));
      if(index===5)return;
      for(let i=0;i<600&&qa.phase!=='ready';i++){now+=10;qa.advance(.01)}
      await tick();
      assert.equal(qa.phase,'ready');
      assert.equal(qa.state,'play');
      assert.equal(w.document.getElementById('targetFeet').textContent,
        room.players[1-seat].shots.length+'/6');
    }
  };
}
(async()=>{
  const clients=[client(0,1200,45,75),client(1,500000,180,110)];
  try{
    await Promise.all(clients.map(c=>c.begin()));
    for(let i=0;i<6;i++){
      for(const c of clients)await c.hit(i);
    }
    const host=clients[0].calls.filter(c=>c.action==='swing');
    assert.equal(host.length,7);
    assert.deepEqual(host[1],host[2]);
    assert.equal(clients[1].calls.filter(c=>c.action==='swing').length,6);
    assert.equal(clients[1].w.document.getElementById('targetFeet').textContent,'2850');
    const receipt=view(0,epoch+100000).receipt;
    assert.equal(receipt.winner,0);
    assert.deepEqual(receipt.players.map(p=>p.score.feet),[2850,2375]);
    assert.equal(turns.evidence(room,receipt).turns[0][0].length,6);
    console.log('PASS two ranked clients, unequal delays, immediate swings, opponent progress, one lost response and verified receipt');
  }finally{for(const c of clients)c.w.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
