'use strict';
// Offline browser fixture. Kit compiles the same two instructions as the
// server. A wallet double signs a single slot. No RPC or broadcast.
const assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const load=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'));
const {compileTransaction,getTransactionEncoder}=load('@solana/transactions');
const {appendTransactionMessageInstructions,createTransactionMessage,setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash}=load('@solana/transaction-messages');
const {AccountRole:role}=load('@solana/instructions');
const bs58=load('bs58').default;
const {compile,encode,FEE_ADDRESS:feeWallet}=require('../dist/transfers.cjs');
const turns=require('../dist/turn-proof.cjs');
const engine=require('../dist/orbital.js'),key=n=>bs58.encode(Buffer.alloc(32,n));
const read=file=>fs.readFileSync(__dirname+'/../dist/'+file,'utf8');
const source=['stakes.js','battleboard.js','turn-key.js','challenges.js'].map(read).join('\n')+
  '\nwindow.Lobby=ChallengeLobby;window.Keys=TurnKey;';
const id='e'.repeat(24),entropy='b'.repeat(64),commitment=turns.digest(['NCFO3',id,entropy]),fundingId=key(6),splitProgram=key(7);
const players=[{name:'Ace',wallet:key(1)},{name:'Bat',wallet:key(2)}];
const terms=engine.call('rules.terms',50_000_000);
function wire(room,mutate=()=>{}){
  const {seat,escrow,referee,turnKeys,refundAt}=room;
  const meta=(address,role)=>({address,role});
  const accounts=[meta(escrow,role.WRITABLE),
    ...players.map((p,i)=>meta(p.wallet,i===seat?role.WRITABLE_SIGNER:role.WRITABLE)),
    ...[referee,feeWallet,key(0)].map(k=>meta(k,role.READONLY))];
  const data=Buffer.from([4+seat,...engine.call('rules.identity',{id,stake:terms.entry,refundAt})]);
  const instructions=[{programAddress:splitProgram,accounts,data},
    {programAddress:'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',accounts:[],
      data:Buffer.from(['NCFO3',id,commitment,...turnKeys].join(':'))}];
  mutate(instructions);
  let msg=setTransactionMessageFeePayer(players[seat].wallet,createTransactionMessage({version:'legacy'}));
  msg=setTransactionMessageLifetimeUsingBlockhash({blockhash:fundingId,lastValidBlockHeight:123n},msg);
  return getTransactionEncoder().encode(compileTransaction(appendTransactionMessageInstructions(instructions,msg)));
}
async function scenario(seat){
  const {window:w}=new JSDOM(read('index.html'),{url:'https://example.org/',runScripts:'outside-only',pretendToBeVisual:true});
  w.Orbital=engine;w.TextEncoder=TextEncoder;w.indexedDB=require('./turn-key-storage.cjs')();
  Object.defineProperty(w,'crypto',{value:require('node:crypto').webcrypto});
  w.eval(source);
  const turnKeys=await Promise.all(players.map(async p=>(await w.Keys.open(p.wallet)).publicKey));
  const now=Date.now(),refundAt=Math.floor(now/1000)*1000+86400000;
  const wallet=players[seat].wallet,account={address:wallet,chains:['solana:mainnet']};
  const entryStates=seat===0?['unpaid','unpaid']:['paid','unpaid'];
  const room={id,seat,players,terms,commitment,turnKeys,splitProgram,entryStates,time:now,round:0,scoring:3,
    referee:key(3),escrow:key(4),mode:'sol',phase:'sign',signed:false,otherSigned:seat===1,refundAt};
  const tx=wire(room),offer={...room,fundingId,entry:Buffer.from(tx).toString('base64')};
  const server=compile({...room,program:splitProgram,stake:terms.entry,entropy},4+seat,wallet,
    {blockhash:fundingId,lastValidBlockHeight:123n});
  assert.equal(encode(server),offer.entry,'The offline fixture must match the server encoder');
  const review=(bytes,quote=offer)=>w.Keys.review(bytes,room,quote,turnKeys[seat],feeWallet);
  review(tx);
  for(const mutate of [
    ix=>ix[0].programAddress=key(8),ix=>ix[0].data[0]=5-seat,
    ix=>ix[0].data[1]^=1,ix=>ix[0].data[13]^=1,ix=>ix[0].data[21]^=1,
    ix=>ix[0].accounts.reverse(),ix=>ix[0].accounts[0].address=key(9),
    ix=>ix[0].accounts[3].address=key(9),ix=>ix[0].accounts[4].address=key(9),
    ix=>ix[0].accounts[5].address=key(9),ix=>ix[1].data[0]^=1,
    ix=>ix[0].accounts[2-seat].role=role.WRITABLE_SIGNER,
    ix=>ix[0].accounts[2-seat].role=role.READONLY
  ])assert.throws(()=>review(wire(room,mutate)),/deposit/);
  for(const patch of [{fundingId:key(9)},{terms:{...terms,house:0}},{turnKeys:turnKeys.slice().reverse()},
    {referee:key(9)},{splitProgram:key(9)},{refundAt:refundAt+1000},{id:'f'.repeat(24)}])
    assert.throws(()=>review(tx,{...offer,...patch}),/deposit/);
  let poll,pending,prompts=0,status=room,decline=seat===0;
  const calls=[],games=[],lobby=new w.Lobby(()=>{},game=>games.push(game));
  lobby.info={network:'solana:mainnet',splitProgram,feeWallet,enabled:true,
    session:{wallet,name:players[seat].name,until:refundAt}};
  const run=lobby.run.bind(lobby);
  lobby.run=fn=>pending=run(fn);
  lobby.follow=(_end,refresh)=>{poll=()=>refresh(lobby.version)};
  lobby.calibrate=async()=>({offset:0,rtt:1});
  lobby.wallets=()=>[{name:'Mock',accounts:[account],features:{'solana:signTransaction':{
    signTransaction:async input=>{
      prompts++;
      assert.equal(input.account.address,wallet);
      assert.deepEqual(Buffer.from(input.transaction),Buffer.from(tx));
      if(decline){decline=false;throw Error('Declined')}
      const signedTransaction=input.transaction;
      signedTransaction.fill(1,1,65);return [{signedTransaction}];
    }
  }}}];
  lobby.request=async(action,body)=>{
    calls.push(action);assert.equal(body.room,id);
    if(action==='status')return status;
    if(action==='preflight'){assert.equal(body.blockhash,undefined);return offer}
    if(action==='sign'){
      assert.equal(body.blockhash,fundingId);assert.equal(Buffer.from(body.signed,'base64')[1],1);
      status={...room,signed:true,entryStates:entryStates.map((v,i)=>i===seat?'pending':v)};
      return status;
    }
    throw Error('Unexpected request '+action);
  };
  const action=()=>lobby.card.querySelector('#actions .play');
  try{
    lobby.room(room);assert.equal(prompts,0);assert.deepEqual(calls,[]);
    assert.match(lobby.card.textContent,/3% house fee/);assert.match(action().textContent,/Pay 0.05 SOL/);
    const row={...room,names:players.map(p=>p.name)};
    const html=engine.call('board.render',{...lobby.info,own:[row]});
    assert.match(html,/Pay entry/);
    assert.match(engine.call('rooms.rules',{stake:terms.entry,splitProgram}),/3%/);
    const intent={id,wallet,stake:terms.entry};
    Object.defineProperty(w.document,'hidden',{value:true,configurable:true});
    lobby.room(room,intent);delete w.document.hidden;
    await poll();assert.deepEqual(calls,['status']);calls.length=0;
    lobby.info.session.wallet=players[1-seat].wallet;
    await assert.rejects(lobby.sign(room,lobby.version),/wallet/);
    lobby.info.session.wallet=wallet;
    await assert.rejects(lobby.sign({...room,signed:true},lobby.version),/refresh/);
    assert.deepEqual(calls,[]);assert.equal(prompts,0);
    lobby.room(room,intent);await pending;
    if(seat===0){
      assert.equal(prompts,1);assert.match(lobby.card.textContent,/Declined/);
      await poll();await poll();
      assert.deepEqual(calls,['preflight','status','status']);
      action().click();await pending;
    }
    assert.equal(prompts,seat===0?2:1,lobby.card.textContent);
    assert.equal(calls.filter(c=>c==='sign').length,1,lobby.card.textContent);
    assert.match(lobby.card.textContent,/Confirming/);assert(!action());
    await poll();assert.equal(games.length,0);
    status={...status,entryStates:entryStates.map((v,i)=>i===seat?'paid':v),
      entryPayments:seat===0?['hostSig',null]:['hostSig','guestSig']};
    await poll();assert(!action());assert.equal(games.length,0);
    const links=Array.from(lobby.card.querySelectorAll('a[href*="/tx/"]'));
    assert.equal(links.length,seat===0?1:2);
    assert.equal(links.find(link=>link.textContent.startsWith('Your')).href,
      'https://explorer.solana.com/tx/'+(seat===0?'hostSig':'guestSig'));
    status={...status,phase:'play',entryStates:['paid','paid'],turn:{index:0}};
    await poll();await pending;
    assert.equal(games.length,1);assert.equal(games[0].seat,seat);
    const final={...status,phase:'final',winner:seat,payment:'deposit',claimPending:true};
    lobby.room(final);assert(!action());assert.match(lobby.card.textContent,/automatically/);
    assert.match(lobby.card.textContent,/Funding closes in/);
    status={...final,time:refundAt-86_100_000};
    await poll();assert(!action());assert.match(lobby.card.textContent,/Sending winnings/);
    assert(!lobby.card.querySelector('time'));
    lobby.room({...room,phase:'expired',claimPending:true});assert(!action());assert.match(lobby.card.textContent,/Refunding/);
    lobby.room({...room,time:refundAt-86_100_000},intent);assert(!action());
    assert.equal(prompts,seat===0?2:1);
    assert(!calls.some(c=>c.toLowerCase().includes('claim')));
  }finally{lobby.hide();w.close()}
}
(async()=>{
  await scenario(0);await scenario(1);
  console.log('PASS independent deposits for both seats, wire validation, no duplicate prompt, confirmed play and automatic settlement');
})().catch(error=>{console.error(error);process.exitCode=1});
