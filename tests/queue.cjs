'use strict';
// Full local Battleboard -> API -> escrow quote. There is no send RPC in this fixture.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {generateKeyPairSync,sign}=require('node:crypto');
const {JSDOM}=require('jsdom');
const {handler,tag}=require('../dist/showdown.cjs');
const {GENESIS,FEE_ADDRESS}=require('../dist/transfers.cjs');
const bs58=require('node:module').createRequire(require.resolve('../dist/showdown.cjs'))('bs58').default;
const read=f=>fs.readFileSync(__dirname+'/../dist/'+f,'utf8');
const source=['stakes.js','battleboard.js','turn-key.js','challenges.js'].map(read).join('\n')+'\nwindow.Lobby=ChallengeLobby;';
const binary=fs.readFileSync(__dirname+'/../escrow/target/sbpfv3-solana-solana/release/orbital_escrow.so');
const pair=()=>generateKeyPairSync('ed25519');
const address=({publicKey}=pair())=>bs58.encode(publicKey.export({type:'spki',format:'der'}).subarray(-32));
const program=address(),loader=address(),chains=['solana:mainnet'];
const referee=pair().privateKey.export({type:'pkcs8',format:'der'}).toString('base64');
const key=pair(),player={address:address(key),chains},fee={address:FEE_ADDRESS,chains};
function server(){
  const records=new Map(),balances=[];
  const store={
    async read(k){return structuredClone(records.get(k))},
    async update(k,fn){const value=await fn(await this.read(k));records.set(k,structuredClone(value));return value}
  };
  async function rpc(method,[wallet]){
    switch(method){
      case 'getGenesisHash':return GENESIS;
      case 'getAccountInfo':{
        assert([program,loader].includes(wallet));
        const executable=wallet===program;
        const bytes=executable?Buffer.concat([Buffer.from([2,0,0,0]),bs58.decode(loader)]):Buffer.concat([Buffer.alloc(45),binary]);
        if(!executable)bytes[0]=3;
        return {value:{executable,owner:'BPFLoaderUpgradeab1e11111111111111111111111',data:[bytes.toString('base64'),'base64']}};
      }
      case 'getLatestBlockhash':return {value:{blockhash:address(),lastValidBlockHeight:120}};
      case 'getFeeForMessage':return {value:10_000};
      case 'getMinimumBalanceForRentExemption':return 890_880;
      case 'getBalance':balances.push(wallet);return {value:500_000_000};
      default:assert.fail('Unexpected RPC '+method);
    }
  }
  return {balances,api:handler(store,rpc,Date.now,referee,FEE_ADDRESS,program)};
}
async function queue(scenario){
  const {window:w}=new JSDOM(read('index.html'),{url:'https://example.org/',runScripts:'outside-only',pretendToBeVisual:true});
  const {balances,api}=server(),listeners=new Set(),signed=[],calls=[];
  let accounts=scenario==='multi'?[fee,player]:scenario==='identity'?[player]:[fee],approvals=0;
  const wallet={name:'Local wallet',chains,get accounts(){return accounts},features:{
    'standard:connect':{connect:async()=>({accounts})},
    'standard:events':{on(event,listener){assert.equal(event,'change');listeners.add(listener);return ()=>listeners.delete(listener)}},
    'solana:signMessage':{signMessage:async({account,message})=>{
      signed.push(account.address);
      assert.equal(account.address,player.address,'Never request a sign-in from the fee wallet');
      return [{signature:sign(null,message,key.privateKey),signedMessage:message}];
    }},
    'solana:signTransaction':{signTransaction:async()=>{approvals++;throw Error('Unexpected deposit prompt')}}
  }};
  w.Orbital=require('../dist/orbital.js');
  w.TextEncoder=TextEncoder;
  Object.defineProperty(w,'crypto',{value:require('node:crypto').webcrypto});
  w.indexedDB=require('./turn-key-storage.cjs')();
  if(scenario==='multi'||scenario==='identity')w.addEventListener('wallet-standard:app-ready',event=>event.detail.register(wallet));
  if(scenario==='hill')w.addEventListener('wallet-standard:app-ready',event=>{
    const second={...wallet,name:'Player wallet',accounts:[fee,player]};
    event.detail.register(wallet,second);
  });
  w.eval(source);
  if(scenario==='switch')w.dispatchEvent(new w.CustomEvent('wallet-standard:register-wallet',{detail:api=>api.register(wallet)}));
  w.fetch=async(url,{method,body,headers})=>{
    assert.equal(url,'/api/pvp');assert.equal(method,'POST');
    const request=JSON.parse(body);calls.push(request.action);
    if(request.action==='create'){
      assert.equal(request.match,scenario==='hill'?undefined:true);
      assert.equal(request.linkOnly,scenario==='hill'?true:undefined);
    }
    try{return Response.json(await api(request,tag(headers['X-Player'])))}
    catch(e){if(!e.status)throw e;return Response.json({error:e.message},{status:e.status})}
  };
  const lobby=new w.Lobby(()=>{},()=>{}),card=w.document.getElementById('hillCard');
  // Await UI event handlers directly so async WebCrypto work has finished before assertions.
  const run=lobby.run.bind(lobby);
  let pending;
  lobby.run=fn=>pending=run(fn);
  const get=selector=>{const el=w.document.querySelector(selector);assert(el,selector+' missing: '+card.textContent);return el};
  const choose=(selector,value)=>{
    const field=get(selector);field.value=value;assert.equal(field.value,value);
    field.dispatchEvent(new w.Event('change',{bubbles:true}));
  };
  const flush=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(resolve=>setImmediate(resolve))};
  const click=async selector=>{
    const el=get(selector);assert(!el.disabled,selector+' disabled: '+card.textContent);
    el.click();await pending;await flush(3);
  };
  const signInWith=async(handle,walletName)=>{
    if(!w.document.querySelector('#walletSheet'))await click('#quickConnect');
    const input=get('#wsHandle');
    if(handle){input.value=handle;input.dispatchEvent(new w.Event('input',{bubbles:true}))}
    const btn=walletName?get('#walletSheet .wsWalletBtn[data-wallet="'+walletName+'"]'):get('#walletSheet .wsWalletBtn');
    btn.click();await flush(12);await pending;
  };
  const clickAction=async label=>{
    const button=[...card.querySelectorAll('#actions button')].find(b=>b.textContent===label);
    assert(button&&!button.disabled,label+' unavailable: '+card.textContent);
    button.click();await pending;
  };
  const connectRival=async()=>{
    const other=pair(),id=tag('other'),time=Date.now();
    const message=Buffer.from('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+id+'\n'+time);
    const login={wallet:address(other),time,signature:sign(null,message,other.privateKey).toString('base64')};
    await api({action:'presence',mode:'sol',name:'RIVAL',login},id);
    return {id,login};
  };
  try{
    lobby.open();await pending;
    assert(lobby.info.enabled,card.textContent);
    assert.equal(get('#pvpIdentity strong').textContent,'Signed out');
    assert.equal(get('.pickGrid [aria-pressed="true"]').dataset.stake,'10000000','Default to the minimum funded entry');
    if(scenario==='absent'){
      await click('#quickConnect');
      assert.match(get('#walletSheet').textContent,/wallet/i);
      assert(w.document.querySelector('#walletSheet .wsDeepLink[href*="phantom.app"]'));
      assert(w.document.querySelector('#walletSheet .wsDeepLink[href*="solflare.com"]'));
      assert.deepEqual(calls,['lobby']);return;
    }
    assert.equal(lobby.info.feeWallet,FEE_ADDRESS);
    if(scenario==='identity'){
      await click('[data-stake="1000000000"]');
      get('#quickPost').click();
      await signInWith('Slugger_42');
      await pending;
      assert.match(get('#boardStatus').textContent,/Insufficient SOL/);
      assert.equal(get('#pvpIdentity strong').textContent,'Signed in · @Slugger_42');
      assert.equal(get('#pvpIdentity code').dataset.address,player.address);
      assert.equal(get('#pvpIdentity .idProvider').textContent,wallet.name);
      assert(get('#quickDisconnect'));assert(!card.querySelector('#quickConnect'));
      let copied;
      w.navigator.clipboard={writeText:async address=>{copied=address}};
      await click('#pvpIdentity .idCopy');
      assert.equal(copied,player.address);
      assert.match(get('#boardStatus').textContent,/Insufficient SOL/);
      const switchAccount=next=>{
        accounts=next;
        for(const notify of [...listeners])notify({accounts});
      };
      const other=address();
      wallet.name='<img src="x">';
      switchAccount([{address:other,chains}]);
      assert(!card.querySelector('#pvpIdentity img'));
      assert.equal(get('#pvpIdentity code').textContent,player.address);
      assert.equal(get('#pvpIdentity').dataset.state,'mismatch');
      assert(get('#pvpIdentity small').textContent.includes(other));
      await click('#quickPost');
      assert.match(get('#boardStatus').textContent,/Wallet changed/);
      assert.deepEqual(calls,['lobby','presence','create']);
      switchAccount([]);
      assert.match(get('#pvpIdentity small').textContent,/Reconnect/);
      switchAccount([player]);
      assert.equal(get('#pvpIdentity').dataset.state,'signed-in');
      const invite={id:'a'.repeat(24),mode:'sol',seat:-1,players:[{name:'Rival',wallet:other}],
        terms:w.Orbital.call('rules.terms',10_000_000)};
      lobby.configure(invite);
      assert.equal(get('#pvpIdentity code').textContent,player.address);
      lobby.room({...invite,seat:0,phase:'open'});
      assert.match(get('#pvpIdentity small').textContent,/This match uses/);
      assert(get('#pvpIdentity small').textContent.includes(other));
      lobby.board();
      await api({action:'offline',mode:'sol'},tag(lobby.token));
      await click('#quickPost');
      assert.equal(get('#pvpIdentity strong').textContent,'Signed out');
      assert(get('#quickConnect'));assert.match(get('#boardStatus').textContent,/Sign in/);
      assert.deepEqual(signed,[player.address]);assert.equal(approvals,0);
      lobby.info.session={wallet:player.address,name:'Old',until:Date.now()-1000};
      lobby.board();assert.equal(get('#pvpIdentity strong').textContent,'Signed out');
      const snapshot={...lobby.info,me:null,
        session:{wallet:player.address,name:'Recovered',until:Date.now()+10000,recoveryOnly:true}};
      lobby.request=async action=>{
        calls.push(action);
        if(action==='offline')return {...snapshot,session:null};
        assert.equal(action,'lobby');return snapshot;
      };
      lobby.open();await pending;
      assert.match(get('#pvpIdentity').textContent,/Recovery only/);
      assert.equal(calls.at(-1),'lobby');
      await lobby.refreshBoard();
      assert.equal(calls.at(-1),'lobby');
      await click('#quickDisconnect');
      assert.equal(get('#pvpIdentity strong').textContent,'Signed out');
      assert.equal(calls.at(-1),'offline');
      return;
    }
    if(scenario==='hill'){
      await click('#quickConnect');
      assert.equal(w.document.querySelectorAll('#walletSheet .wsWalletBtn').length,2);
      await signInWith('Slugger_1','Player wallet');
      assert.equal(lobby.read('provider'),'Player wallet');
      const [first,second]=lobby.wallets();
      const original=second.accounts;
      second.accounts=[];
      // Simulate returning with an existing session and no connected wallets on a room screen.
      lobby.preferredWallet=null;accounts=[];
      const roomView={id:'a'.repeat(24),mode:'sol',seat:0,phase:'open',players:[{name:'Slugger_1',wallet:player.address}],
        terms:w.Orbital.call('rules.terms',10_000_000)};
      lobby.room(roomView);
      await flush(3);
      assert.equal(get('#pvpProvider').value,'1','Remember the successful provider across reloads');
      assert.match(get('#pvpIdentity small').textContent,/Reconnect/);
      accounts=[player];lobby.renderIdentity();
      assert.equal(get('#pvpProvider').value,'0','An exact account match wins over a saved name');
      lobby.preferredWallet=second;lobby.renderIdentity();
      assert.equal(lobby.identityAccount(player.address).provider,first);
      second.accounts=[fee];
      choose('#pvpProvider','1');
      assert.equal(get('#pvpIdentity').dataset.state,'mismatch');
      await assert.rejects(lobby.ensureSession(lobby.version),/Wallet changed/);
      assert.equal(lobby.info.session.wallet,player.address);
      assert.equal(get('#pvpIdentity code').textContent,player.address);
      second.accounts=original;accounts=[fee];lobby.renderIdentity();
      assert.equal(get('#pvpIdentity').dataset.state,'signed-in');
      assert.equal(lobby.identityAccount(player.address).provider,second);
      assert.deepEqual(signed,[player.address]);assert.deepEqual(calls,['lobby','presence']);
      assert.equal(approvals,0,'Provider selection must never prompt for payment');
      lobby.board();
      await click('[data-stake="custom"]');
      const stake=get('.customSize input');
      stake.value='0.1234';stake.dispatchEvent(new w.Event('input',{bubbles:true}));
      await click('#createLink');
      assert.equal(get('#pvpIdentity code').textContent,player.address);
      assert.deepEqual(signed,[player.address]);
      assert.deepEqual(calls,['lobby','presence','create']);
      assert.equal(approvals,0);
      const invite=get('input[readonly]').value;
      const room=new URL(invite).searchParams.get('duel');
      assert.match(room,/^[a-f0-9]{24}$/);
      assert.equal(invite,w.location.origin+'/?duel='+room);
      let copied;
      w.navigator.clipboard={writeText:async text=>{copied=text}};
      await clickAction('Copy invite');
      assert.equal(copied,invite);
      const host=tag(lobby.token),mine=(await api({action:'lobby'},host)).own;
      assert.equal(mine.length,1);assert.equal(mine[0].id,room);
      assert.equal(mine[0].linkOnly,true);assert.equal(mine[0].queued,false);
      assert.equal(mine[0].terms.entry,123400000);
      const {id,login}=await connectRival();
      assert(!JSON.stringify(await api({action:'lobby'},id)).includes(room),'Link stays off the public board');
      const preview=await api({action:'status',room},id);
      assert.equal(preview.seat,-1);assert.equal(preview.terms.entry,123400000);
      const turnKey=address();
      const accepted=await api({action:'join',mode:'sol',room,stake:preview.terms.entry,turnKey},id);
      assert.equal(accepted.id,room);assert.equal(accepted.phase,'sign');assert.equal(accepted.seat,1);
      const guestBoard=await api({action:'lobby'},id);
      assert.equal(guestBoard.own[0].seat,1);
      const resume=w.document.createElement('div');
      resume.innerHTML=w.Orbital.call('board.render',guestBoard);
      assert.equal(resume.querySelector('.bbMine .bbWho b').textContent,accepted.players[0].name);
      assert.deepEqual(accepted.players.map(p=>p.wallet),[player.address,login.wallet]);
      require('../dist/turn-key.js').review(Buffer.from(accepted.entry,'base64'),accepted,accepted,turnKey);
      assert.equal(approvals,0,'No deposit before the host sees a match');
      await api({action:'cancel',mode:'sol',room},id);
      const listed=await api({action:'create',mode:'sol',stake:10000000,turnKey:address()},host);
      const board=await api({action:'lobby'},id);
      assert.equal(board.open.length,1);assert.equal(board.open[0].id,listed.id);
      assert.equal(board.open[0].queued,false,'Existing unqueued duels stay public without linkOnly');
      return;
    }
    await click('#quickConnect');
    if(scenario==='multi'){
      const acctBtns=[...w.document.querySelectorAll('#walletSheet .wsAccountBtn')];
      assert.equal(acctBtns.length,2,'Expose the wallet account picker');
      assert(acctBtns[0].disabled,'Fee wallet must be disabled');
      assert(!acctBtns[1].disabled,'Player account must be selectable');
      const input=get('#wsHandle');input.value='Slugger_42';input.dispatchEvent(new w.Event('input',{bubbles:true}));
      acctBtns[1].click();await flush(12);await pending;
    }else{
      get('#walletSheet .wsWalletBtn').click();
      await flush(6);
      assert.deepEqual(signed,[]);assert.deepEqual(calls,['lobby']);
      assert.match(get('#walletSheet').textContent,/fee|house|treasury/i);
      assert(listeners.size,'Subscribe to account changes');
      accounts=[player];
      for(const fn of [...listeners])fn({accounts});
      await flush(4);
      await signInWith('Slugger_42');
    }
    assert.equal(lobby.info.session?.wallet,player.address,card.textContent);
    let handle='Slugger_42';
    assert.equal(lobby.info.session.name,handle);
    const logins=[player.address];
    if(scenario==='multi'){
      await click('#editPlayerName');
      assert.equal(get('.nameSlot input').value,handle);
      get('.nameSlot input').value='bad name';
      await clickAction('Save name');
      assert.match(get('#hint').textContent,/letters/);
      await clickAction('Cancel');
      assert.equal(get('#pvpIdentity strong').textContent,'Signed in · @'+handle);
      await click('#editPlayerName');
      await clickAction('Save name');
      assert.deepEqual(signed,logins,'Unchanged names need no signature');
      await click('#editPlayerName');
      get('.nameSlot input').value='Bat_99';
      accounts=[fee];
      await clickAction('Save name');
      assert.match(get('#hint').textContent,/Reconnect/);
      assert.deepEqual(signed,logins,'Never sign a rename with another wallet');
      accounts=[fee,player];
      await clickAction('Save name');
      logins.push(player.address);
      handle='Bat_99';
      assert.equal(lobby.info.session.name,handle,card.textContent);
      assert.equal(lobby.read('name'),handle);
      assert.equal(get('#pvpIdentity strong').textContent,'Signed in · @'+handle);
      lobby.configure({mode:'sol',seat:-1,players:[{name:'Rival'}],terms:w.Orbital.call('rules.terms',10_000_000)});
      await click('#editPlayerName');
      assert.equal(get('.nameSlot input').value,handle);
      await clickAction('Cancel');
      assert.match(card.textContent,/Join duel/);
      lobby.board();
    }
    await click('[data-stake="1000000000"]');await click('#quickPost');
    assert.match(get('#boardStatus').textContent,/Insufficient SOL/);
    await click('[data-stake="10000000"]');await click('#quickPost');
    assert.match(card.textContent,/open duel|searching|queue|waiting/i,card.textContent);
    assert(!card.querySelector('input[aria-label="Challenge link"]'),'Public queues are separate from link invitations');
    const board=await api({action:'lobby'},tag('other'));
    assert.equal(board.open.length,1);assert.equal(board.open[0].terms.entry,10_000_000);
    assert.equal(board.open[0].queued,true);
    assert.deepEqual(board.open[0].names,[handle]);
    assert.deepEqual(signed,logins);assert.equal(approvals,0);
    assert.deepEqual(balances,[...logins,player.address,player.address]);
    assert.deepEqual(calls,[...logins.flatMap(()=>['lobby','presence']),'create','create']);
    const {id,login}=await connectRival();
    const turnKey=address();
    const match=await api({action:'create',mode:'sol',match:true,stake:10_000_000,turnKey},id);
    assert.equal(match.turnKeys[1],turnKey);
    require('../dist/turn-key.js').review(Buffer.from(match.entry,'base64'),match,match,turnKey);
    assert.equal(match.phase,'sign');assert.equal(match.id,board.open[0].id);
    assert.equal(match.players[0].name,handle);
    assert.equal(match.seat,1);assert.deepEqual(match.players.map(p=>p.wallet),[player.address,login.wallet]);
    // Play an offline inning with the matched handles through the Rust receipt builder.
    const {call}=w.Orbital,seed=33;
    let room=call('league.start',{room:{id:match.id,mode:'sol',scoring:3,players:match.players},seed,now:0});
    const pitch=call('game.pitch',{state:call('game.duel',{scoring:3,seed}),rolls:[]}).result;
    const bunt=[Math.round(pitch.duration*1000),'bunt'];
    room=call('league.submit',{room,seat:0,now:20000,body:{inputs:[bunt,null,null,null,null,null]}});
    room=call('league.submit',{room,seat:1,now:20000,body:{inputs:Array(6).fill(null)}});
    const {receipt}=call('league.summary',{room,id:'',now:20000});
    assert.equal(receipt.players[receipt.winner].name,handle);
    assert.deepEqual((await api({action:'lobby'},tag('spectator'))).open,[]);
  }finally{lobby.hide();w.close()}
}
async function settlement(){
  const {window:w}=new JSDOM(read('index.html'),{url:'https://example.org/',runScripts:'outside-only',pretendToBeVisual:true});
  w.Orbital=require('../dist/orbital.js');w.TextEncoder=TextEncoder;w.eval(source);
  const lobby=new w.Lobby(()=>{},()=>{throw Error('Unexpected game start')});
  const room={id:'e'.repeat(24),seat:0,mode:'sol',phase:'final',winner:0,recovered:true,round:1,
    terms:w.Orbital.call('rules.terms',10_000_000),payment:'deposit',escrow:'escrow',canRefund:false,
    refundAt:Date.now()+3600000,players:[{wallet:player.address,name:'Slugger_42'},{wallet:address(),name:'Rival'}]};
  lobby.info={network:'solana:mainnet',session:{name:'Slugger_42',wallet:player.address,until:Date.now()+3600000}};
  let prompts=0,submitted=0,offer;
  lobby.wallets=()=>[{name:'Local',accounts:[player],features:{'solana:signTransaction':{
    signTransaction:async({account})=>{prompts++;assert.equal(account.address,player.address);return [{signedTransaction:Uint8Array.of(1,2)}]}
  }}}];
  lobby.request=async action=>{
    if(action==='prepareClaim')return offer;
    if(action==='claim'){submitted++;return {...offer,claimPending:true}}
    throw Error('Unexpected action '+action);
  };
  try{
    const active={...room,phase:'play',winner:null,turn:{index:0}};
    await lobby.next(active);
    assert(!lobby.card.textContent.includes('Next pitch'));
    for(const patch of [{mode:'free'},{id:'b'.repeat(24)},{winner:1},{seat:1},{payment:'changed'},{claimOp:3},
        {escrow:'changed'},{canRefund:true},{refundAt:Date.now()-1000},{paid:'paid'},{claimPending:true},
        {terms:{...room.terms,entry:50_000_000}},{terms:{...room.terms,prize:1}},
        ...[0,1].map(index=>({players:room.players.map((p,i)=>i===index?{...p,wallet:address()}:p)}))]){
      offer={...room,claim:'AQID',...patch};
      await assert.rejects(lobby.sign(room,lobby.version,true),/Settlement changed/);
    }
    assert.equal(prompts,0);
    offer={...room,claim:'AQID',claimOp:1};
    lobby.room(room);await new Promise(resolve=>setImmediate(resolve));
    assert.equal(prompts,1);assert.equal(submitted,1);
    const refund={...room,canRefund:true,winner:1,refundAt:Date.now()-1000};
    offer={...refund,claim:'AQID',claimOp:3};
    lobby.room(refund);
    assert.equal(prompts,1,'Refunds always require an explicit click');
    await lobby.sign(refund,lobby.version,true);
    assert.equal(prompts,2);assert.equal(submitted,2);
  }finally{lobby.hide();w.close()}
}
async function silentReconnect(){
  const {window:w}=new JSDOM(read('index.html'),{url:'https://example.org/',runScripts:'outside-only',pretendToBeVisual:true});
  w.Orbital=require('../dist/orbital.js');w.TextEncoder=TextEncoder;w.eval(source);
  const lobby=new w.Lobby(()=>{},()=>{});
  const now=Date.now();
  let accounts=[],silentCalls=0,interactiveCalls=0,signCalls=0,disconnectCalls=0;
  const mock={name:'Phantom',chains,get accounts(){return accounts},features:{
    'standard:connect':{connect:async opts=>{
      if(opts?.silent){silentCalls++;accounts=[player];return {accounts}}
      interactiveCalls++;throw Error('Unexpected interactive connect');
    }},
    'standard:disconnect':{disconnect:async()=>{disconnectCalls++;accounts=[]}},
    'solana:signMessage':{signMessage:async()=>{signCalls++;throw Error('Unexpected second sign-in')}},
    'solana:signTransaction':{signTransaction:async()=>{throw Error('Unexpected deposit prompt')}}
  }};
  lobby.wallets=()=>[mock];
  lobby.save('provider','Phantom');
  w.fetch=async(_url,{body})=>{
    const req=JSON.parse(body);
    if(req.action==='offline')return Response.json({enabled:true,network:'solana:mainnet',session:null,me:null,rivals:[],open:[],own:[],latest:[],bids:[],incoming:[]});
    return Response.json({enabled:true,network:'solana:mainnet',time:now,
      session:{name:'Slugger_42',wallet:player.address,until:now+43_200_000},
      me:{id:'a'.repeat(24),name:'Slugger_42',until:now+90_000},
      rivals:[],open:[],own:[],latest:[],bids:[],incoming:[]});
  };
  try{
    lobby.open();
    for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(silentCalls,1,'Auto-reconnect should call connect({silent:true}) once');
    assert.equal(interactiveCalls,0,'Auto-reconnect must never open an interactive wallet prompt');
    assert.equal(signCalls,0,'Returning with an active 12h session must not re-prompt signMessage');
    assert.equal(lobby.card.querySelector('#pvpIdentity').dataset.state,'signed-in');
    assert(!lobby.card.querySelector('#pvpIdentity small'),'No reconnect nag after silent restore');
    // Calling ensureSession reuses the silently restored account with zero prompts.
    const sess=await lobby.ensureSession(lobby.version);
    assert.equal(sess.wallet,player.address);
    assert.equal(interactiveCalls,0);assert.equal(signCalls,0);
    // Explicit Sign out calls disconnect and blocks silent auto-reconnect on reload.
    lobby.card.querySelector('#quickDisconnect').click();
    for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(disconnectCalls,1);
    assert.equal(lobby.read('signedOut'),'1');
    lobby.silentTried=new WeakSet();
    await lobby.trySilentReconnect(player.address);
    assert.equal(silentCalls,1,'Never auto-reconnect after explicit sign out');
  }finally{lobby.hide();w.close()}
}
(async()=>{
  await queue('absent');await queue('multi');await queue('switch');await queue('hill');await queue('identity');
  await settlement();
  await silentReconnect();
  console.log('PASS account selection, signed handle edits, fee-wallet exclusion, public queue, unlisted links, account changes, expired sessions, silent auto-reconnect and recovered escrow settlement');
})().catch(e=>{console.error(e);process.exitCode=1});
