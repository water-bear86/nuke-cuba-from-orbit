'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),{JSDOM}=require('jsdom');
const read=f=>fs.readFileSync(__dirname+'/../dist/'+f,'utf8');
const {window:w}=new JSDOM(read('index.html'),{url:'https://example.org/?pvp=board',runScripts:'outside-only'});
w.TextEncoder=TextEncoder;
w.eval(['stakes.js','battleboard.js','challenges.js'].map(read).join('\n')+'\nwindow.Lobby=ChallengeLobby;');
const el=w.document.getElementById('hillCard'),now=Date.now();
const lobby=new w.Lobby(()=>{},()=>{}),rival={id:'b'.repeat(24),name:'ROCCO',streak:4};
const info={own:[],rivals:[rival],open:[],incoming:[],bids:[],leaders:[],latest:[],enabled:true,time:now,network:'solana:mainnet'};
const alice={address:'alice',chains:['solana:mainnet']},room='d'.repeat(24);
const requests=[];
lobby.wallets=()=>[{name:'Test',accounts:[alice],features:{
 'standard:connect':{connect:async()=>({accounts:[alice]})},
 'solana:signMessage':{signMessage:async()=>[{signature:new Uint8Array(64)}]},
 'solana:signTransaction':{signTransaction:async()=>{throw Error('Wallet opened without sufficient funds')}}
}}];
lobby.request=async(action,data)=>{
 requests.push([action,data]);
 if(action==='lobby')return info;
 if(action==='challenge')return {id:room,phase:'open',mode:'sol',players:[{name:'ALICE'}],direct:true,targetName:rival.name,seat:0,terms:{entry:data.stake,prize:19400000},expires:now+300000};
 if(action==='preflight')throw Error('Insufficient SOL.');
 throw Error(action);
};
const click=async sel=>{const button=el.querySelector(sel);assert(button,sel);button.click();await new Promise(resolve=>setImmediate(resolve))};
(async()=>{
 try{
  lobby.info=info;lobby.board();
  await click('[data-rival]');assert.match(el.textContent,/VS ROCCO/);
  await click('[data-stake="10000000"]');await click('#actions .play');
  const [action,body]=requests.at(-1);
  assert.equal(action,'challenge');assert.equal(body.target,rival.id);assert.equal(body.stake,10000000);
  assert.match(el.textContent,/Challenge sent to ROCCO/);assert(!el.querySelector('[aria-label="Challenge link"]'));
  lobby.room({mode:'sol',phase:'sign',id:room,seat:0,players:[{name:'ALICE',wallet:'alice'},{name:'ROCCO'}],terms:{entry:10000000,house:600000,prize:19400000},expires:now+300000});
  await click('#actions .play');assert.equal(requests.at(-1)[0],'preflight');assert.match(el.textContent,/Insufficient SOL/);
  console.log('PASS Battleboard click to direct challenge, private invite, amount and preflight rejection before wallet approval');
 }finally{lobby.hide();w.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
