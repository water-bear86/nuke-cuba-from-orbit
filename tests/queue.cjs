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
  let accounts=scenario==='multi'?[fee,player]:[fee],approvals=0;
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
  if(scenario==='multi')w.addEventListener('wallet-standard:app-ready',event=>event.detail.register(wallet));
  if(scenario==='hill')w.addEventListener('wallet-standard:app-ready',event=>{
    const second={...wallet,name:'Player wallet',accounts:[fee,player]};
    event.detail.register(wallet,second);
  });
  w.eval(source);
  if(scenario==='switch')w.dispatchEvent(new w.CustomEvent('wallet-standard:register-wallet',{detail:api=>api.register(wallet)}));
  w.fetch=async(url,{method,body,headers})=>{
    assert.equal(url,'/api/pvp');assert.equal(method,'POST');
    const request=JSON.parse(body);calls.push(request.action);
    if(request.action==='create')assert.equal(request.match,scenario==='hill'?undefined:true);
    try{return Response.json(await api(request,tag(headers['X-Player'])))}
    catch(e){if(!e.status)throw e;return Response.json({error:e.message},{status:e.status})}
  };
  const lobby=new w.Lobby(()=>{},()=>{}),card=w.document.getElementById('hillCard');
  // Await UI event handlers directly so async WebCrypto work has finished before assertions.
  const run=lobby.run.bind(lobby);
  let pending;
  lobby.run=fn=>pending=run(fn);
  const get=selector=>{const el=card.querySelector(selector);assert(el,selector+' missing: '+card.textContent);return el};
  const choose=(selector,value)=>{
    const field=get(selector);field.value=value;assert.equal(field.value,value);
    field.dispatchEvent(new w.Event('change',{bubbles:true}));
  };
  const click=async selector=>{
    const el=get(selector);assert(!el.disabled,selector+' disabled: '+card.textContent);
    el.click();await pending;
  };
  const clickAction=async label=>{
    const button=[...card.querySelectorAll('#actions button')].find(b=>b.textContent===label);
    assert(button&&!button.disabled,label+' unavailable: '+card.textContent);
    button.click();await pending;
  };
  try{
    lobby.open();await pending;
    assert(lobby.info.enabled,card.textContent);
    assert.equal(get('#boardStake').value,'10000000','Default to the minimum funded entry');
    if(scenario==='absent'){
      await click('#quickConnect');
      assert.match(get('#boardStatus').textContent,/wallet/i);
      assert.deepEqual(calls,['lobby']);return;
    }
    assert.equal(lobby.info.feeWallet,FEE_ADDRESS);
    if(scenario==='hill'){
      await clickAction('King of the Hill');
      assert(!get('#boardWallet').hidden);
      assert(get('#boardAccount option').disabled,'Fee account cannot sign');
      choose('#boardWallet','1');
      assert.equal(get('#boardAccount').value,player.address,'Auto-select the first eligible player');
      await clickAction('Host duel');
      assert.deepEqual(signed,[player.address]);
      assert.deepEqual(calls,['lobby','presence','create']);
      assert.equal(approvals,0);
      const board=await api({action:'lobby'},tag('other'));
      assert.equal(board.open.length,1,card.textContent);
      assert.equal(board.open[0].queued,false,'Host duel remains an explicit open listing');
      return;
    }
    if(scenario==='multi'){
      assert(!get('#boardAccount').hidden,'Expose the wallet account picker');
      choose('#boardAccount',player.address);
    }else{
      if(!get('#quickConnect').disabled)await click('#quickConnect');
      assert.deepEqual(signed,[]);assert.deepEqual(calls,['lobby']);
      assert.match(card.textContent,/fee|house|treasury/i);
      assert(listeners.size,'Subscribe to account changes');
      accounts=[player];
      for(const fn of [...listeners])fn({accounts});
      await new Promise(resolve=>setImmediate(resolve));
    }
    get('.nameSlot input').value='Slugger_42';
    await click('#quickConnect');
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
      assert.equal(get('.bbIdentity b').textContent,handle);
      await clickAction('King of the Hill');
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
      await clickAction('Battleboard');
      assert.equal(get('.bbIdentity b').textContent,handle);
      lobby.configure({mode:'sol',players:[{name:'Rival'}],terms:w.Orbital.call('rules.terms',10_000_000)});
      await click('#editPlayerName');
      assert.equal(get('.nameSlot input').value,handle);
      await clickAction('Cancel');
      assert.match(card.textContent,/Join duel/);
      lobby.board();
    }
    choose('#boardStake','1000000000');await click('#quickPost');
    assert.match(get('#boardStatus').textContent,/Insufficient SOL/);
    choose('#boardStake','10000000');await click('#quickPost');
    assert.match(card.textContent,/open duel|searching|queue|waiting/i,card.textContent);
    const board=await api({action:'lobby'},tag('other'));
    assert.equal(board.open.length,1);assert.equal(board.open[0].terms.entry,10_000_000);
    assert.equal(board.open[0].queued,true);
    assert.deepEqual(board.open[0].names,[handle]);
    assert.deepEqual(signed,logins);assert.equal(approvals,0);
    assert.deepEqual(balances,[...logins,player.address,player.address]);
    assert.deepEqual(calls,[...logins.flatMap(()=>['lobby','presence']),'create','create']);
    const other=pair(),id=tag('other'),time=Date.now();
    const message=Buffer.from('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+id+'\n'+time);
    const login={wallet:address(other),time,signature:sign(null,message,other.privateKey).toString('base64')};
    await api({action:'presence',mode:'sol',name:'RIVAL',login},id);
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
(async()=>{
  await queue('absent');await queue('multi');await queue('switch');await queue('hill');
  console.log('PASS no wallet, account selection, live account change, signed handle edits, fee-wallet exclusion, simulated 0.5 SOL balance, public queue and KOTH wallet switching');
})().catch(e=>{console.error(e);process.exitCode=1});
