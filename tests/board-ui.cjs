'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),{JSDOM}=require('jsdom');
const {hillView,empty}=require('../dist/crown.cjs');
const read=f=>fs.readFileSync(__dirname+'/../dist/'+f,'utf8');
const {window:w}=new JSDOM(read('index.html'),{url:'https://example.org/',runScripts:'outside-only'});
w.Orbital=require('../dist/orbital.js');
w.TextEncoder=TextEncoder;
w.eval(['stakes.js','battleboard.js','challenges.js'].map(read).join('\n')+'\nwindow.Lobby=ChallengeLobby;');
const el=w.document.getElementById('hillCard'),now=Date.now();
const lobby=new w.Lobby(()=>{},()=>{}),rival={id:'b'.repeat(24),name:'ROCCO',streak:4};
const nonce='c'.repeat(64),book={...empty(),at:now,sessions:{},online:{
  rivalSession:{...rival,wallet:'rival',until:now+90000}
}};
book.king={id:'f'.repeat(24),name:'QUEEN',wallet:'champ',owner:'kingSession',since:now-60000};
book.streaks.champ={name:'QUEEN',wallet:'champ',streak:8,achieved:2};
book.streaks.rival={name:rival.name,wallet:'rival',streak:rival.streak,achieved:1};
const info=()=>({...hillView(book,nonce),enabled:true,nonce});
const alice={address:'alice',chains:['solana:mainnet']},room='d'.repeat(24);
const terms={entry:10000000,house:600000,prize:19400000};
const requests=[];
let connections=0,signIns=0,approvals=0;
lobby.save('name','ALICE');
lobby.wallets=()=>[{name:'Test',accounts:[alice],features:{
  'standard:connect':{connect:async()=>{connections++;return {accounts:[alice]}}},
  'solana:signMessage':{signMessage:async()=>{signIns++;return [{signature:new Uint8Array(64)}]}},
  'solana:signTransaction':{signTransaction:async()=>{approvals++;throw Error('Unfunded wallet prompt')}}
}}];
w.fetch=async(url,options)=>{
  const body=JSON.parse(options.body);
  requests.push({url,method:options.method,...body});
  const reply=(value,ok=true)=>({ok,json:async()=>structuredClone(value)});
  switch(body.action){
    case 'lobby':return reply(info());
    case 'presence':
      book.online[nonce]={name:'ALICE',wallet:'alice',id:'a'.repeat(24),until:now+90000};
      book.sessions[nonce]={wallet:'alice',name:'ALICE',until:now+43200000};
      return reply(info());
    case 'challenge':return reply({id:room,phase:'open',mode:'sol',players:[{name:'ALICE',wallet:'alice'}],
      direct:true,targetName:rival.name,seat:0,terms,expires:now+300000});
    case 'bid':return reply({id:room,phase:'open',mode:'sol',players:[{name:'ALICE',wallet:'alice'}],
      bid:true,seat:0,terms:{entry:body.stake},expires:now+300000});
    case 'preflight':return reply({error:'Insufficient SOL.'},false);
    default:throw Error('Unexpected request '+body.action);
  }
};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const click=async sel=>{
  const button=el.querySelector(sel);
  assert(button,sel+' not available in '+el.textContent);assert(!button.disabled,sel+' disabled');
  button.click();await tick();
};
(async()=>{
 try{
  lobby.open();await tick();
  assert.equal(el.querySelector('h2').textContent,'KING OF THE HILL');
  assert.equal(el.querySelectorAll('.hillBanner').length,1);
  assert.match(el.querySelector('.throne').textContent,/3%/);
  assert(el.querySelector('.throne .hillBanner'));
  assert.match(el.querySelector('.battleboard').textContent,/Battleboard/i);
  assert(el.querySelector('.battleboard .bbPlayers'));
  assert(!el.querySelector('.bbCrown,.bbLeaders,#boardStake,#boardCustom'));
  assert.equal(el.querySelector('[data-king]').dataset.king,book.king.id);
  assert.match(el.querySelector('.throne .champ').textContent,/QUEEN.*8 IN A ROW/i);
  const leaders=Array.from(el.querySelectorAll('.throne .stat'),r=>r.textContent);
  assert.match(leaders[0],/QUEEN.*8 straight/);
  assert.match(leaders[1],/ROCCO.*4 straight/);
  assert.equal(requests[0].action,'lobby');
  assert.equal(signIns,0);
  await click('#quickConnect');
  const walletBtn=w.document.querySelector('#walletSheet .wsWalletBtn');
  assert(walletBtn,'Expected wallet button inside sign-in sheet');
  walletBtn.click();await tick();
  const presence=requests.find(r=>r.action==='presence');
  assert(presence,el.textContent);assert.equal(presence.login.wallet,'alice');
  assert.equal(presence.method,'POST');assert.equal(presence.network,'solana:mainnet');
  assert.equal(signIns,1);assert.equal(approvals,0);
  assert.equal(el.querySelector('#pvpIdentity strong')?.textContent,'Signed in · @ALICE');
  assert(el.querySelector('#pvpIdentity #quickDisconnect'));
  assert(el.querySelector('#pvpIdentity #editPlayerName'));
  assert.match(el.querySelector('.bbQuick #quickPost').textContent,/Find match/i);
  assert.match(el.querySelector('.bbQuick #createLink').textContent,/Create link/i);
  const connected=connections;
  const picks=el.querySelectorAll('.pickGrid [data-stake]');
  assert.deepEqual(Array.from(picks,b=>b.dataset.stake),['10000000','50000000','100000000','250000000','500000000','1000000000','5000000000','custom']);
  await click('[data-stake="custom"]');
  const input=el.querySelector('.customSize input');
  input.value='0.1234';input.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.match(el.querySelector('[data-rival]').textContent,/0[.]1234 SOL/);
  await click('[data-stake="'+terms.entry+'"]');
  assert.match(el.querySelector('[data-rival]').textContent,/0[.]01 SOL/);
  await click('[data-rival="'+rival.id+'"]');
  const body=requests.at(-1);
  assert.equal(body.action,'challenge',el.textContent);assert.equal(body.method,'POST');
  assert.equal(body.target,rival.id);assert.equal(body.stake,terms.entry);
  assert.equal(body.login,undefined,'A challenge must reuse the authenticated session');
  assert.equal(requests.filter(r=>r.action==='challenge').length,1);
  assert.equal(requests.filter(r=>r.action==='presence').length,1);
  assert.equal(connections,connected);assert.equal(signIns,1);assert.equal(approvals,0);
  assert.match(el.textContent,/Challenge sent to ROCCO/);assert(!el.querySelector('[aria-label="Challenge link"]'));
  lobby.room({mode:'sol',phase:'sign',id:room,seat:0,players:[{name:'ALICE',wallet:'alice'},{name:'ROCCO'}],
    terms,expires:now+300000,fundingId:'expected-blockhash'});
  await click('#actions .play');
  assert.equal(requests.at(-1).action,'preflight');assert.equal(requests.at(-1).blockhash,'expected-blockhash');
  assert.match(el.textContent,/Insufficient SOL/);assert.equal(approvals,0);
  // Feed a real league response to the inbox, including its private decline control.
  book.rooms[room]={id:room,phase:'open',stake:terms.entry,expires:now+300000,
    players:[{id:'rivalSession',name:rival.name,wallet:'rival'}],
    target:{owner:nonce,wallet:alice.address,name:'ALICE'}};
  lobby.open();await tick();
  assert.equal(el.querySelector('.bbInbox [data-room]')?.dataset.room,room);
  assert.equal(el.querySelector('.bbInbox [data-decline]')?.dataset.decline,room);
  assert.match(el.querySelector('.bbInbox').textContent,/0[.]01 SOL/);
  assert(!el.querySelector('.bbPublic'));
  await click('[data-stake="50000000"]');
  await click('[data-king]');
  assert.equal(requests.at(-1).action,'bid');
  assert.equal(requests.at(-1).reign,book.king.id);
  assert.equal(requests.at(-1).stake,50000000);
  assert.equal(requests.filter(r=>r.action==='bid').length,1);
  assert.match(el.textContent,/Bid sent/);
  book.rooms[room]={id:room,phase:'final',stake:terms.entry,expires:now+300000,ended:now,
    players:[{id:nonce,name:'ALICE',wallet:alice.address},{id:'rivalSession',name:rival.name,wallet:'rival'}]};
  const action=label=>[...el.querySelectorAll('#actions button')].find(b=>b.textContent===label);
  action('Back to hill').click();await tick();
  assert(action('Receipts'));
  action('Receipts').click();await tick();
  assert.match(el.textContent,/ALICE vs ROCCO/);
  assert.equal(approvals,0);
  assert.equal(signIns,1);
  const splitProgram='test-split',base={
    id:room,seat:0,mode:'sol',phase:'play',splitProgram,terms,
    players:[{name:'ALICE',wallet:alice.address,ready:false},{name:rival.name,wallet:'rival',ready:false}],
    entries:[{sig:'a',finalized:true},{sig:'b',finalized:true}],expires:now+300000
  };
  book.rooms[room]={...base,players:[{...base.players[0],id:nonce},{...base.players[1],id:'rivalSession'}]};
  const resume=()=>{
    lobby.info={...info(),splitProgram};
    lobby.board();
    const mine=el.querySelector('.bbMine');
    assert(mine);
    assert.equal(mine.querySelectorAll('button').length,1);
    assert.equal(el.querySelector('.bbChallenge'),null);
    return mine.querySelector('button').textContent;
  };
  assert.equal(resume(),'Play');
  book.rooms[room].players[0].ready=true;
  assert.equal(resume(),'View');
  assert.match(el.querySelector('.bbMine').textContent,/Waiting for rival/);
  const show=state=>{
    const plan=w.Orbital.call('rooms.show',{data:{...base,phase:'sign',time:now,refundAt:now+86400000,...state}});
    const card=w.document.createElement('div');
    card.innerHTML=plan.body;
    return {plan,card};
  };
  const matched=show({signed:false,entryStates:['unpaid','paid'],entryPayments:[null,'signed']});
  assert.deepEqual(matched.plan.buttons.filter(b=>b[2]==='play').map(b=>b[0]),['approve']);
  assert.match(matched.card.querySelector('.feeLine').textContent,/3%/);
  assert.match(matched.card.querySelector('.prize').textContent,/0[.]0194 SOL/);
  assert(!matched.card.querySelector('details[open]'));
  assert(matched.card.querySelector('details.paymentLinks a[href$="/signed"]'));
  const waiting=show({signed:true,entryStates:['paid','unpaid'],entryPayments:['verified',null]});
  assert.equal(waiting.plan.title,'ENTRY PAID');
  assert(!waiting.plan.buttons.some(b=>b[2]==='play'));
  assert.match(waiting.card.textContent,/Waiting for your rival/);
  const done=show({phase:'play',deadline:now+200000,players:[{...base.players[0],ready:true},base.players[1]]});
  assert.equal(done.plan.title,'ROUND DONE');
  assert.match(done.card.querySelector('.roomClock').textContent,/Rival has/);
  assert(!done.plan.buttons.some(b=>b[0]==='play'));
  console.log('PASS split room payment summary, one-action resume, pending rival, and correct reply clock');
  console.log('PASS unified hill and Battleboard, one sign-in, direct challenge at selected stake, private invite and no payment prompt for insufficient funds');
 }finally{lobby.hide();w.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
