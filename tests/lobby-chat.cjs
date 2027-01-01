'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const {lobbyChat}=require('../dist/lobby-chat.cjs');
const engine=require('../dist/orbital.js');
const read=f=>fs.readFileSync(__dirname+'/../dist/'+f,'utf8');

(async()=>{
  const records=new Map();let now=1800000000000;
  const store={
    async read(key){return structuredClone(records.get(key)||{})},
    async update(key,fn){const value=fn(await this.read(key));records.set(key,structuredClone(value));return value}
  };
  const chat=lobbyChat(store,()=>now);
  const alice={wallet:'AliceWallet',name:'ACE',until:now+90000};
  const bob={wallet:'BobWallet',name:'BOB',until:now+90000};
  await assert.rejects(chat.post(null,'hello','1'.repeat(16)),/Sign in/);
  await assert.rejects(chat.post(alice,'x','1'.repeat(16)),/2 and 160/);
  await assert.rejects(chat.post(alice,'hi','bad'),/Retry/);
  const first=await chat.post(alice,'  Hello   dugout  ','1'.repeat(16));
  assert.deepEqual(first.messages.map(m=>m.text),['Hello dugout']);
  assert(!JSON.stringify(first).includes('AliceWallet'));
  assert.equal((await chat.post(alice,'Hello dugout','1'.repeat(16))).messages.length,1);
  await assert.rejects(chat.post(alice,'too quick','2'.repeat(16)),/Wait a moment/);
  now+=5000;
  await chat.post(bob,'<img src=x onerror=alert(1)>','3'.repeat(16));
  const second=await chat.post(alice,'Your move','4'.repeat(16));
  assert.equal(second.messages.length,3);
  assert(!JSON.stringify(second).includes('BobWallet'));
  assert(!records.has('crown-escrow-v2'),'Chat cannot write to the escrow book');
  for(let i=0;i<3;i++){
    now+=5000;
    await chat.post(alice,'Still here '+i,String(i+5).repeat(16));
  }
  now+=5000;
  await assert.rejects(chat.post(alice,'One too many','8'.repeat(16)),/limit reached/);
  now+=60*1000;
  await chat.post(alice,'New minute','9'.repeat(16));
  now+=61*60*1000;
  assert.equal((await chat.read()).messages.length,0);

  const {window:w}=new JSDOM(read('index.html'),{url:'https://example.org/',runScripts:'outside-only',pretendToBeVisual:true});
  w.Orbital=engine;w.TextEncoder=TextEncoder;
  w.eval(['stakes.js','battleboard.js','challenges.js'].map(read).join('\n')+'\nwindow.Lobby=ChallengeLobby;');
  const lobby=new w.Lobby(()=>{},()=>{}),card=w.document.getElementById('hillCard');
  const info={enabled:true,network:'solana:mainnet',time:Date.now(),session:{...alice,until:Date.now()+90000},
    king:null,own:[],latest:[],open:[],rivals:[],incoming:[],bids:[],chat:second};
  lobby.info=info;lobby.follow=()=>{};lobby.board();
  assert.equal(card.querySelectorAll('.battleboard,.lobbyChat').length,2);
  assert.equal(card.querySelectorAll('.chatMessages li').length,3);
  assert.equal(card.querySelector('.chatMessages img'),null,'Message text cannot become markup');
  const input=card.querySelector('.chatInput');
  input.focus();input.value='Ready to play';input.dispatchEvent(new w.Event('input',{bubbles:true}));
  lobby.board();
  assert.equal(card.querySelector('.chatInput').value,'Ready to play');
  assert.equal(w.document.activeElement,card.querySelector('.chatInput'));
  let sent=0;
  lobby.request=async(action,body)=>{
    assert.equal(action,'chat');assert.equal(body.text,'Ready to play');sent++;
    return {chat:{messages:[...second.messages,{id:'new',name:'ACE',text:body.text,at:Date.now()}]}};
  };
  card.querySelector('.chatForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sent,1);
  assert.equal(card.querySelector('.chatInput').value,'');
  assert.match(card.querySelector('.chatMessages').textContent,/Ready to play/);
  lobby.info={...info,session:null};lobby.board();
  assert(card.querySelector('.chatInput').disabled);
  const room={id:'d'.repeat(24),mode:'sol',phase:'open',seat:0,terms:{entry:10000000},
    players:[{name:'ACE',wallet:'AliceWallet'}],expires:Date.now()+300000,chat:second};
  lobby.info=info;lobby.room(room);
  assert(card.querySelector('.roomChat .lobbyChat'));
  assert.equal(card.querySelectorAll('.roomChat .chatMessages li').length,3);
  lobby.hide();w.close();
  console.log('PASS signed-in ephemeral chat, rate limit, dedupe, escrow isolation, safe rendering and waiting room');
})().catch(e=>{console.error(e);process.exitCode=1});
