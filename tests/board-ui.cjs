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
  assert(el.querySelector('.battleboard .hillBanner'));
  assert.equal(el.querySelector('[data-king]').dataset.king,book.king.id);
  assert.match(el.querySelector('.bbCrown').textContent,/QUEEN/);
  assert.match(el.querySelector('.bbLeaders').textContent,/QUEEN.*ROCCO/);
  assert.equal(requests[0].action,'lobby');
  assert.equal(signIns,0);
  await click('#quickConnect');
  const presence=requests.find(r=>r.action==='presence');
  assert(presence,el.textContent);assert.equal(presence.login.wallet,'alice');
  assert.equal(presence.method,'POST');assert.equal(presence.network,'solana:mainnet');
  assert.equal(signIns,1);assert.equal(approvals,0);
  assert.equal(el.querySelector('.bbIdentity b')?.textContent,'ALICE');
  assert(el.querySelector('#quickDisconnect'));
  const connected=connections;
  const select=el.querySelector('#boardStake');
  assert(select);
  assert.deepEqual(Array.from(select.options,o=>o.value),['10000000','50000000','100000000','250000000','500000000','1000000000','5000000000','custom']);
  select.value=String(terms.entry);select.dispatchEvent(new w.Event('change',{bubbles:true}));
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
  assert.equal(signIns,1);
  console.log('PASS PvP opens Battleboard, one sign-in, direct challenge at selected stake, private invite and no payment prompt for insufficient funds');
 }finally{lobby.hide();w.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
