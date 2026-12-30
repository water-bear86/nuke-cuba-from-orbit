'use strict';
// Exercise the actual Battleboard and lobby with a local wallet double and no network.
const fs=require('node:fs'),assert=require('node:assert/strict'),{JSDOM}=require('jsdom');
const {hillView,empty}=require('../dist/crown.cjs');
const Stakes=require('../dist/stakes.js');
const read=file=>fs.readFileSync(__dirname+'/../dist/'+file,'utf8');
const source=['stakes.js','battleboard.js','challenges.js'].map(read).join('\n')+'\nwindow.Lobby=ChallengeLobby;';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const id='d'.repeat(24),nonce='a'.repeat(64),fundingId='test-blockhash',entry='AQID';
async function match(host,rejectFirst=false){
  const {window:w}=new JSDOM(read('index.html'),{
    url:'https://example.org/?pvp=board',runScripts:'outside-only',pretendToBeVisual:true
  });
  w.Orbital=require('../dist/orbital.js');
  w.TextEncoder=TextEncoder;
  w.eval(source);
  const now=Date.now(),card=w.document.getElementById('hillCard'),seat=host?0:1;
  const terms=Stakes.terms(50_000_000),expires=now+300000;
  const account={address:'alice',chains:['solana:mainnet']};
  const alice={name:'ALICE',wallet:account.address},bob={name:'BOB',wallet:'bob'};
  const players=host?[alice,bob]:[bob,alice];
  const info={...hillView({...empty(),at:now},nonce),nonce,enabled:true,
    session:{...alice,until:now+43200000},me:{name:alice.name,id:'a'.repeat(24),until:now+90000},
    open:host?[]:[{id,terms,phase:'open',names:[bob.name],expires}]};
  const calls=[],approvals=[],games=[];
  let phase='open',poll;
  const lobby=new w.Lobby(()=>{},game=>{games.push(game);lobby.hide()});
  // Advance status reads on demand instead of waiting for real polling intervals.
  lobby.follow=(_end,refresh)=>{poll=async()=>{await refresh(lobby.version);await tick()}};
  lobby.save('name',alice.name);
  lobby.wallets=()=>[{name:'Mock wallet',accounts:[account],features:{
    'standard:connect':{connect:async()=>({accounts:[account]})},
    'solana:signMessage':{signMessage:async()=>{throw Error('Unexpected second login')}},
    'solana:signTransaction':{signTransaction:async input=>{
      approvals.push(input);
      if(rejectFirst&&approvals.length===1)throw Error('Approval declined');
      return [{signedTransaction:new Uint8Array([4,5,6])}];
    }}
  }}];
  function room(){
    const view={mode:'sol',id,terms,expires,phase,seat,round:0,busy:phase!=='open',
      players:phase==='open'?[players[0]]:players};
    if(phase==='sign')return {...view,entry,fundingId,signed:false};
    if(phase==='confirm')return {...view,signed:true,fundingId};
    if(phase==='play')return {...view,payment:'finalized',turn:{index:0}};
    return view;
  }
  w.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);
    calls.push(body);
    const reply=data=>({ok:true,json:async()=>structuredClone(data)});
    switch(body.action){
      case 'lobby':case 'heartbeat':return reply(info);
      case 'sync':return reply({time:Date.now()});
      case 'create':return reply(room());
      case 'join':phase='sign';return reply(room());
      case 'status':case 'preflight':return reply(room());
      case 'sign':phase='confirm';return reply(room());
      default:throw Error('Unexpected action '+body.action);
    }
  };
  const click=async selector=>{
    const button=card.querySelector(selector);
    assert(button&&!button.disabled,selector+' is unavailable. '+card.textContent);
    button.click();await tick();
  };
  const count=action=>calls.filter(c=>c.action===action).length;
  try{
    lobby.open();await tick();
    assert.equal(approvals.length,0);
    if(host){
      const select=card.querySelector('#boardStake');
      select.value=String(terms.entry);select.dispatchEvent(new w.Event('change',{bubbles:true}));
      await click('#quickPost');
      await poll();
      assert.equal(approvals.length,0,'An unmatched host cannot sign yet');
      assert.equal(count('preflight'),0);
      phase='sign';
      await poll();
    }else{
      await click('[data-room="'+id+'"]');
    }
    const intent=calls.find(c=>c.action===(host?'create':'join'));
    assert(intent,card.textContent);
    assert.equal(intent.mode,'sol');assert.equal(intent.stake,terms.entry);
    assert.equal(intent.login,undefined);
    assert.equal(approvals.length,1,'Expected one wallet prompt after match. '+card.textContent);
    assert.equal(approvals[0].account.address,account.address);
    assert.equal(approvals[0].chain,'solana:mainnet');
    assert.deepEqual(Array.from(approvals[0].transaction),[1,2,3]);
    assert.equal(count('preflight'),1);
    if(rejectFirst){
      assert.equal(count('sign'),0);assert.equal(games.length,0);
      await poll();
      assert.equal(approvals.length,1,'Polling must not re-prompt after rejection');
      await click('#actions .play');
      assert.equal(approvals.length,2);assert.equal(count('preflight'),2);
    }
    const signed=calls.find(c=>c.action==='sign');
    assert(signed,card.textContent);
    assert.equal(signed.signed,'BAUG');assert.equal(signed.blockhash,fundingId);
    for(const call of calls.filter(c=>['preflight','sign'].includes(c.action))){
      assert.equal(call.mode,'sol');assert.equal(call.room,id);assert.equal(call.network,'solana:mainnet');
    }
    await poll();
    assert.equal(count('sign'),1);assert.equal(approvals.length,rejectFirst?2:1);
    assert.equal(games.length,0,'Play must wait for finalized funding');
    phase='play';await poll();
    assert.equal(games.length,1,'Expected automatic start after confirmation. '+card.textContent);
    assert.equal(games[0].id,id);assert.equal(games[0].turn.index,0);
  }finally{lobby.hide();w.close()}
}
(async()=>{
  await match(false);
  await match(true);
  await match(false,true);
  console.log('PASS matched host and guest prompt once, declined wallet waits for manual retry, confirmed entry starts play');
})().catch(err=>{console.error(err);process.exitCode=1});
