'use strict';
// Only Wallet Standard accounts supporting Mainnet can enter a SOL duel.
// Wallets sign locally. The game never requests a seed or a private key.
const duelWallets=new Set();
const walletAPI={register(...wallets){
  wallets.forEach(w=>duelWallets.add(w));
  const changed=()=>window.dispatchEvent(new Event('duel-wallets-changed'));
  changed();
  return ()=>{wallets.forEach(w=>duelWallets.delete(w));changed()};
}};
window.addEventListener('wallet-standard:register-wallet',e=>e.detail(walletAPI));
window.dispatchEvent(new CustomEvent('wallet-standard:app-ready',{detail:walletAPI}));

class ChallengeLobby {
  constructor(home,play){
    this.el=document.getElementById('lobby');this.card=document.getElementById('hillCard');
    this.stake=Stakes.min;
    this.card.addEventListener('click',event=>{
      const button=event.target.closest('.battleboard button');
      if(!button||button.disabled)return;
      this.run(rev=>this.fight(button,rev));
    });
    this.play=play;this.home=home;this.version=0;this.actionCount=0;
    document.getElementById('leaveHill').onclick=home;
  }
  read(key){try{return localStorage.getItem('fudel.pvp.'+key)}catch{return null}}
  save(key,value){try{localStorage.setItem('fudel.pvp.'+key,value)}catch{}}
  hide(){
    this.stopWatching?.();
    this.version++;clearTimeout(this.timer);clearInterval(this.clock);this.el.hidden=true;
    if(location.search.includes('duel=')||location.search.includes('pvp='))history.replaceState(null,'',location.pathname);
  }
  async request(action,data={}){
    const rev=this.version,actionCount=this.actionCount;
    if(!this.token){
      this.token=this.read('token')||Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
      this.save('token',this.token);
    }
    const response=await fetch('/api/pvp',{method:'POST',headers:{'Content-Type':'application/json','X-Player':this.token},
      body:JSON.stringify({action,...data,...(data.mode==='sol'?{network:'solana:mainnet'}:{})}),signal:AbortSignal.timeout(16000)});
    const value=await response.json().catch(()=>({error:'PvP needs the online server.'}));
    if(!response.ok||value.error){
      const busy=response.status===409&&(value.code==='PVP_BUSY'||value.error==='Someone else just finished. Retry.');
      const message=busy?'The match is updating. Check the board before trying again.':value.error;
      throw Object.assign(Error(message||'Connection failed. Try again.'),{status:response.status,busy});
    }
    if(value.time&&this.version===rev&&this.actionCount===actionCount)this.offset=value.time-Date.now();
    return value;
  }
  // Only the first view load lacks a poll to recover from storage contention.
  // Never replay a wallet request, an entry, a pitch or a swing here.
  async initialView(rev,room){
    const read=()=>room?this.request('status',{room}):this.request('lobby');
    try{return await read()}
    catch(e){
      if(!e.busy||rev!==this.version)throw e;
      await new Promise(resolve=>setTimeout(resolve,300+Math.random()*400));
      if(rev===this.version)return read();
    }
  }
  show(title,body,buttons=[]){
    this.stopWatching?.();
    clearTimeout(this.timer);clearInterval(this.clock);this.version++;this.el.hidden=false;
    this.card.innerHTML='<h2>'+title+'</h2>'+body+'<div id="actions"></div><p role="status" id="hint"></p>';
    for(const [text,fn,style='small'] of buttons){
      const b=document.createElement('button');
      b.className=style;b.textContent=text;
      b.onclick=()=>this.run(fn);
      this.card.querySelector('#actions').append(b);
    }
    this.el.scrollTop=0;
  }
  async run(fn){
    if(this.busy===this.version)return;
    this.actionCount++;
    const rev=this.version;this.busy=rev;
    const buttons=this.card.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)');
    const hint=this.card.querySelector('#boardStatus')||this.card.querySelector('#hint');
    buttons.forEach(b=>b.disabled=true);hint.textContent='';
    try{await fn(rev)}
    catch(e){if(rev===this.version)hint.textContent=e.message||'Try again.'}
    finally{if(this.busy===rev)this.busy=null;buttons.forEach(b=>b.disabled=false)}
  }
  open(code=''){
    if(!/^[a-f0-9]{24}$/.test(code))code='';
    this.show('PvP','<p>Calling the dugout…</p>',[['Retry',()=>this.open(code)],['Title screen',this.home]]);
    this.run(async rev=>{
      let info=await this.initialView(rev);
      if(rev!==this.version)return;
      if(!code&&info.enabled&&info.session&&!info.me){
        try{info=await this.request('heartbeat',{mode:'sol'})}
        catch(e){if(!e.busy)throw e} // Keep the lobby visible until the next presence check.
      }
      if(rev!==this.version)return;
      this.info=info;
      if(code)await this.status(code,rev);
      else this.board();
    });
  }
  remaining(end){
    const sec=Math.max(0,Math.ceil((end-Date.now()-(this.offset||0))/1000));
    return String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');
  }
  follow(end,refresh,period=7000){
    const rev=this.version,hint=this.card.querySelector('#hint');
    let failures=0,notice='';
    const poll=async()=>{
      if(rev!==this.version)return;
      if(!document.hidden&&this.busy!==rev){
        const count=this.actionCount;
        try{
          await refresh(rev,count);
          // Unchanged snapshots skip rendering. Remove only our own stale notice.
          if(rev===this.version&&notice&&hint.textContent===notice)hint.textContent='';
          failures=0;
        }catch(e){
          if(rev!==this.version)return;
          if(count===this.actionCount){
            const terminal=!e.busy&&[400,401,403,404,409,410].includes(e.status);
            if(terminal){
              clearInterval(this.clock);
              hint.textContent=e.message;
              return;
            }
            failures++;
            if((!hint.textContent||hint.textContent===notice)&&!this.card.querySelector('.nameSlot input:focus')){
              notice=e.busy?'Updating match…':'Reconnecting…';
              hint.textContent=notice;
            }
          }
        }
      }
      const delay=failures?Math.min(15000,period*2**Math.min(failures-1,3))+Math.random()*500:period;
      if(this.version===rev)this.timer=setTimeout(poll,delay);
    };
    this.timer=setTimeout(poll,period);
    if(end)this.clock=setInterval(()=>{
      const label=this.card.querySelector('time');
      if(label)label.textContent=this.remaining(end);
    },500);
  }
  bindPicker(){
    const picker=this.card.querySelector('.stakes');
    if(!picker)return;
    const buttons=picker.querySelectorAll('button'),label=picker.querySelector('label'),input=label.querySelector('input');
    const value=picker.querySelector('.pickLabel strong'),hint=picker.querySelector('#stakeHelp');
    const choose=(entry,custom)=>{
      label.hidden=!custom;
      for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.stake===(custom?'custom':String(entry))));
      const ok=Stakes.valid(entry);
      input.setAttribute('aria-invalid',String(!ok));hint.hidden=ok;
      value.textContent=ok?Stakes.format(entry)+' SOL':'…';
      if(ok)this.stake=entry;
      const details=this.card.querySelector('.payoutRules p');
      if(details)details.innerHTML=this.payoutRules(Stakes.terms(this.stake));
    };
    for(const button of buttons)button.onclick=()=>{
      if(button.dataset.stake==='custom'){
        if(label.hidden)input.value=Stakes.format(this.stake);
        choose(Stakes.parse(input.value),true);input.focus();input.select();
      }else choose(Number(button.dataset.stake),false);
    };
    input.oninput=()=>choose(Stakes.parse(input.value),true);
    input.value=Stakes.format(this.stake);
    choose(this.stake,!Stakes.presets.includes(this.stake));
  }
  selectedStake(){
    const custom=this.card.querySelector('#boardCustom');
    if(custom&&!custom.hidden){
      const stake=Stakes.parse(custom.value);
      if(stake==null)throw Error('Enter 0.01 to 5 SOL with up to four decimals.');
      return stake;
    }
    const label=this.card.querySelector('.customSize');
    if(label&&!label.hidden){
      const input=label.querySelector('input');
      const stake=Stakes.parse(input.value);
      if(stake==null){input.focus();throw Error('Enter a valid stake.')}
      return stake;
    }
    return this.stake;
  }
  payoutRules(terms){return Orbital.call('rooms.payouts',terms)}
  async refreshBoard(){
    const now=Date.now()+(this.offset||0);
    if(this.info.enabled&&this.info.session&&(!this.info.me||this.info.me.until-now<50000))
      return this.request('heartbeat',{mode:'sol'});
    return this.request('lobby');
  }
  navigation(hill){
    const info=this.info,last=this.read('last');
    const plan=Orbital.call('rooms.navigation',{info,last,hill,stake:this.stake});
    const actions={
      board:()=>this.board(),hill:()=>this.menu(),own:()=>this.open(info.own[0].id),
      host:rev=>this.start('create','sol',null,rev),bid:rev=>this.start('bid','sol',null,rev),
      bids:()=>this.matches('SEAT BIDS',info.bids),last:()=>this.open(last),
      free:()=>this.configure(),practice:rev=>this.start('hill','free',null,rev),
      receipts:()=>this.matches('RESULTS',info.latest),rules:()=>this.rules()
    };
    this.show(hill?'KING OF THE HILL':'BATTLEBOARD',
      hill?plan.body:Battleboard.render({...info,stake:this.stake}),
      plan.buttons.map(([action,label,style])=>[label,actions[action],style]));
    this.follow(null,async (rev,count=this.actionCount)=>{
      const fresh=await this.refreshBoard();
      if(this.version!==rev||this.busy===rev||this.actionCount!==count)return;
      this.info=fresh;
      if(this.card.querySelector('input:focus,select:focus,input[aria-invalid="true"]'))return;
      if(Orbital.call('rooms.changed',{previous:info,fresh,hill})){
        const scroll=this.el.scrollTop;
        if(hill)this.menu();else this.board();
        this.el.scrollTop=scroll;
      }
    },hill?9000:4500);
  }
  board(){
    this.navigation(false);
    if(this.card.querySelector('.nameSlot')){
      this.nameBox();
      this.walletPicker();
    }else this.nameEditor(()=>this.board());
    const stake=this.card.querySelector('#boardStake'),custom=this.card.querySelector('#boardCustom');
    if(stake){
      const update=()=>{
        const n=custom.hidden?Number(stake.value):Stakes.parse(custom.value);
        const ok=Stakes.valid(n);
        custom.setAttribute('aria-invalid',String(!ok));
        this.card.querySelector('#boardStatus').textContent=ok?'':'Enter 0.01 to 5 SOL, up to four decimals.';
        if(ok)this.stake=n;
        Battleboard.setStake(this.card,n);
      };
      stake.onchange=()=>{
        custom.hidden=stake.value!=='custom';
        if(!custom.hidden){custom.value=Stakes.format(this.stake);custom.focus();custom.select()}
        update();
      };
      custom.oninput=update;
    }
    this.clock=setInterval(()=>Battleboard.tick(this.card,Date.now()+(this.offset||0)),500);
  }
  async fight(button,rev){
    const plan=Orbital.call('rooms.fight',{info:this.info,button:button.id,dataset:{...button.dataset}});
    switch(plan.action){
      case 'disconnect':{
        const fresh=await this.request('offline',{mode:'sol'});
        if(rev===this.version){this.preferredWallet=null;this.info=fresh;this.board()}
        return;
      }
      case 'connect':
        await this.ensureSession(rev);
        if(rev===this.version)this.board();
        return;
      case 'decline':return this.cancel(plan,rev);
      case 'open':return this.open(plan.id);
      default:return this.start(plan.action,'sol',plan.room,rev,plan.target);
    }
  }
  menu(){
    this.navigation(true);
    if(!this.info.session)this.nameBox();
    else this.nameEditor(()=>this.menu());
    if(this.card.querySelector('#boardWallet'))this.walletPicker();
    this.bindPicker();
    const alt=this.card.querySelectorAll('#actions .alt');
    if(alt.length)alt[alt.length-1].after(document.createElement('br'));
  }
  matches(title,list){
    this.show(title,'<p>Entry per player · Mainnet only</p>',
      [...list.map(x=>[Stakes.format(x.terms.entry)+' SOL · '+x.names.join(' vs ')+(x.bid?' ★':''),()=>this.open(x.id),'small alt']),['Back',()=>this.open()]]);
  }
  rules(){
    this.show('THE RULES',Orbital.call('rooms.rules',this.stake),[['Back to hill',()=>this.open()]]);
  }
  nameBox(current){
    const el=this.card.querySelector('.nameSlot');
    el.innerHTML='<label>Player <input aria-label="Player name" maxlength="12" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Your name"></label>';
    const field=el.querySelector('input');
    field.style.textTransform='none';
    if(current){field.value=current;field.focus();field.select();return}
    field.value=this.read('name')||'Slugger'+Math.floor(Math.random()*900+100);
    field.oninput=()=>this.save('name',field.value);
    this.save('name',field.value);
  }
  nameEditor(back){
    const {session,enabled}=this.info;
    const identity=this.card.querySelector('.bbIdentity'),slot=identity||this.card.querySelector('.nameSlot');
    if(!slot||!session||!enabled)return;
    const edit=document.createElement('button');
    edit.id='editPlayerName';edit.type='button';
    if(!identity){
      edit.className='small';
      slot.textContent=session.name+' ';
    }
    edit.textContent='Edit';
    edit.setAttribute('aria-label','Edit player name');
    edit.onclick=event=>{
      event.stopPropagation();
      this.show('PLAYER NAME','<div class="nameSlot"></div><p>Sign a message to update your name for future matches. No transfer.</p>',[
        ['Save name',async rev=>{
          const name=this.playerName(false);
          if(name!==session.name){
            const updated=await this.signIn(rev,name,session.wallet);
            if(rev!==this.version)return;
            this.save('name',updated.name);
          }
          back();
        },'play'],['Cancel',back]
      ]);
      this.nameBox(session.name);
    };
    slot.append(edit);
  }
  wallets(){
    return [...duelWallets].filter(w=>w.features?.['standard:connect']&&w.features['solana:signMessage']&&w.features['solana:signTransaction']&&w.chains.includes('solana:mainnet'));
  }
  walletPicker(){
    const select=this.card.querySelector('#boardWallet');
    const account=this.card.querySelector('#boardAccount');
    const help=this.card.querySelector('#accountHelp');
    let unsubscribe,providers=[];
    const update=(accounts,reset=false)=>{
      const eligible=(accounts||[]).filter(a=>a.chains.includes('solana:mainnet'));
      const previous=reset?null:this.selectedAddress;
      account.replaceChildren();
      for(const a of eligible){
        const address=a.address,blocked=address===this.info.feeWallet;
        const label=(blocked?'Fee wallet':a.label||'Player')+' · '+address.slice(0,6)+'…'+address.slice(-6);
        const option=new Option(label,address);
        option.disabled=blocked;option.title=address;account.add(option);
      }
      const available=eligible.filter(a=>a.address!==this.info.feeWallet);
      this.selectedAddress=available.find(a=>a.address===previous)?.address||available[0]?.address;
      account.value=this.selectedAddress||eligible[0]?.address||'';
      account.hidden=!eligible.length;
      const blocked=eligible.length&&!available.length;
      help.textContent=!providers.length?'Open in a Mainnet wallet browser or enable your Solana extension.':
        blocked?'This is the fee wallet. Switch accounts in your wallet, then reconnect.':
        available.length<eligible.length?'Fee wallet excluded. Check your player account before signing.':'';
      help.hidden=!help.textContent;
    };
    const watch=()=>{
      unsubscribe?.();
      const wallet=providers[select.selectedIndex];
      const changed=wallet!==this.preferredWallet;
      this.preferredWallet=wallet;
      update(wallet?.accounts,changed);
      unsubscribe=wallet?.features['standard:events']?.on('change',event=>{
        if(!event.accounts)return;
        update(event.accounts);
        if(this.busy!==this.version)this.progress('');
      });
    };
    const load=()=>{
      providers=this.wallets();
      select.replaceChildren();
      providers.forEach((w,i)=>select.add(new Option(w.name,String(i))));
      select.hidden=providers.length<2;
      if(providers.includes(this.preferredWallet))select.selectedIndex=providers.indexOf(this.preferredWallet);
      watch();
    };
    select.onchange=()=>{watch();this.progress('')};
    account.onchange=()=>{this.selectedAddress=account.value;this.progress('')};
    this.updateAccounts=update;
    this.stopWatching=()=>{
      unsubscribe?.();this.updateAccounts=null;this.stopWatching=null;
      window.removeEventListener('duel-wallets-changed',load);
    };
    window.addEventListener('duel-wallets-changed',load);
    load();
  }
  configure(room=null){
    const plan=Orbital.call('rooms.configure',{room,signedIn:!!this.info.session});
    const actions={
      start:rev=>this.start(plan.action,plan.mode,room,rev),
      decline:rev=>this.cancel(room,rev),back:()=>this.open()
    };
    this.show(plan.title,plan.body,plan.buttons.map(([action,label,style])=>[label,actions[action],style]));
    if(plan.name)this.nameBox();
    else if(plan.mode==='sol')this.nameEditor(()=>this.configure(room));
    if(this.card.querySelector('#boardWallet'))this.walletPicker();
  }
  async calibrate(){
    // Estimate server time at the next request's arrival. Never send client timing.
    const start=performance.now(),sync=await this.request('sync');
    const sample={rtt:performance.now()-start,offset:sync.time-start};
    return sample;
  }
  async rankedPlay(round){
    if(round.mode!=='sol')return this.play(round);
    const rev=this.version;
    // Load before clock sync, never on the time-critical swing request.
    if(round.turnKeys){
      const seatKey=round.turnKeys[round.seat];
      if(!seatKey)throw Error('No signing key for this seat.');
      this.turnSigner=await TurnKey.open(round.players[round.seat]?.wallet,seatKey);
      if(this.version!==rev)return;
    }
    const samples=await Promise.all([this.calibrate(),this.calibrate(),this.calibrate()]);
    if(this.version!==rev)return;
    const best=samples.sort((a,b)=>a.rtt-b.rtt)[0];
    await this.play({...round,serverOffset:best.offset});
  }
  async sendSwing(round,pitch,move){
    const body={mode:'sol',room:round.id,round:round.round,pitchId:pitch.id,index:pitch.ball.id,move};
    if(round.turnKeys){
      const signer=this.turnSigner;
      if(!signer||signer.publicKey!==round.turnKeys[round.seat])throw Error('Reconnect this match.');
      body.turnSignature=await signer.sign(body.room,body.round,body.index,body.pitchId,move);
    }
    return this.request('swing',body);
  }
  async connect(w,expected){
    const {accounts}=await w.features['standard:connect'].connect();
    const mainnet=accounts.filter(a=>a.chains.includes('solana:mainnet'));
    if(expected)return mainnet.find(a=>a.address===expected);
    this.updateAccounts?.(mainnet);
    if(!mainnet.length)throw Error('Switch your wallet to Mainnet.');
    return mainnet.find(a=>a.address===this.selectedAddress)||mainnet[0];
  }
  playerName(persist=true){
    const field=this.card.querySelector('.nameSlot input');
    const name=(field?.value??this.info.session?.name??this.read('name')??'Slugger'+Math.floor(Math.random()*900+100)).trim();
    if(!/^[A-Za-z0-9_]{2,12}$/.test(name))throw Error('Use 2 to 12 letters, numbers or underscores.');
    if(persist)this.save('name',name);
    return name;
  }
  async login(list,rev,expected){
    if(!this.info.enabled||this.info.network!=='solana:mainnet')throw Error('Ranked entries are closed.');
    const index=this.card.querySelector('select[aria-label="Solana wallet"]')?.selectedIndex;
    const w=expected?list.find(x=>x.accounts?.some(a=>a.address===expected))||
      (list.includes(this.preferredWallet)?this.preferredWallet:list[0]):list[index>=0?index:0];
    if(!w)throw Error('Open the game in a Solana wallet browser with Mainnet enabled.');
    const selected=expected||this.card.querySelector('#boardAccount')?.value;
    let account=w.accounts?.find(a=>a.address===selected&&a.chains.includes('solana:mainnet'));
    if(!account)account=await this.connect(w,expected);
    if(this.version!==rev)return;
    if(!account)throw Error('Reconnect the wallet you signed in with.');
    if(account.address===this.info.feeWallet)
      throw Error('The fee wallet cannot play. Switch to a different funded Mainnet account.');
    if(selected&&account.address!==selected)throw Error('Account changed. Check the selected player and reconnect.');
    const nonce=this.info.nonce||(await this.request('lobby')).nonce;
    if(this.version!==rev)return;
    const time=Math.floor(Date.now()+(this.offset||0));
    const message=new TextEncoder().encode('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+nonce+'\n'+time);
    const [{signature}]=await w.features['solana:signMessage'].signMessage({account,message});
    this.preferredWallet=w;
    return {wallet:account.address,time,signature:btoa(String.fromCharCode(...signature))};
  }
  async ensureSession(rev){
    const {session}=this.info;
    if(session&&session.until>Date.now()+(this.offset||0)){
      const accounts=this.preferredWallet?.accounts;
      if(accounts?.length&&!accounts.some(a=>a.address===session.wallet))
        throw Error('Wallet changed. Sign out and reconnect.');
      return session;
    }
    return this.signIn(rev,this.playerName());
  }
  async signIn(rev,name,expected){
    const login=await this.login(this.wallets(),rev,expected);
    if(this.version!==rev)return;
    this.progress('Checking Mainnet balance…');
    const info=await this.request('presence',{mode:'sol',name,login});
    if(this.version!==rev)return;
    if(info.session?.wallet!==login.wallet)throw Error('Please reconnect your wallet.');
    this.info=info;
    return info.session;
  }
  progress(message){
    (this.card.querySelector('#boardStatus')||this.card.querySelector('#hint')).textContent=message;
  }
  async start(action,mode,room,rev,target){
    const sol=mode==='sol',reign=this.info.king?.id;
    const stake=sol?(room?room.terms.entry:this.selectedStake()):undefined;
    const session=sol?await this.ensureSession(rev):null;
    if(this.version!==rev)return;
    const name=session?.name||this.playerName();
    if(sol)this.progress('Checking Mainnet balance…');
    const match=sol&&action==='create'&&this.card.querySelector('#quickPost')?true:undefined;
    const body={name,mode,stake,match,room:room?.id,sessionWallet:session?.wallet,reign,target:target?.id};
    if(sol&&this.info.turnProof===3&&['create','challenge','bid','join'].includes(action)){
      const signer=await TurnKey.open(session.wallet);
      if(this.version!==rev)return;
      body.turnKey=signer.publicKey;
    }
    const data=await this.request(action,body);
    if(this.version!==rev)return;
    if(sol&&(data.terms?.entry!==stake||data.players[data.seat]?.wallet!==session.wallet||
      (room&&room.id!==data.id)))throw Error('Entry changed. Refresh the match.');
    if(data.id)this.save('last',data.id);
    if(sol)this.room(data,{id:data.id,stake,wallet:session.wallet});
    else await this.play({...data,target:room?.players[0].score?.feet});
  }
  async cancel(room,rev){
    await this.request('cancel',{room:room.id,mode:'sol'});
    if(rev===this.version)this.open();
  }
  canPromptClaim(room){
    if(document.hidden||this.info?.network!=='solana:mainnet'||room.mode!=='sol'||
       room.phase!=='final'||![0,1].includes(room.seat)||room.seat!==room.winner||
       !room.payment||room.paid||room.refunded||room.canRefund||room.claimPending||
       !room.escrow||!(room.terms?.prize>0)||!(room.refundAt>Date.now()+(this.offset||0)))return false;
    const wallet=room.players?.[room.seat]?.wallet;
    return !!wallet&&this.info.session?.wallet===wallet&&this.wallets().some(w=>
      w.accounts.some(a=>a.address===wallet&&a.chains.includes('solana:mainnet')));
  }
  async sign(room,rev,claim=false,automatic=false){
    const wallet=room.players[room.seat].wallet;
    const wallets=this.wallets();
    const preferred=this.preferredWallet;
    const w=wallets.find(x=>x.accounts.some(a=>a.address===wallet))||
      (wallets.includes(preferred)?preferred:wallets[0]);
    if(!w||this.info.network!=='solana:mainnet')throw Error('Reconnect your Mainnet wallet.');
    const connected=w.accounts.find(x=>x.address===wallet&&x.chains.includes('solana:mainnet'));
    if(automatic&&!connected)return;
    const account=connected||await this.connect(w,wallet);
    if(account?.address!==wallet)throw Error('Use the same wallet that entered this match.');
    if(this.version!==rev)return;
    if(!claim)this.card.querySelector('#hint').textContent='Checking both balances…';
    const offer=await this.request(claim?'prepareClaim':'preflight',{room:room.id,mode:'sol',blockhash:room.fundingId});
    if(this.version!==rev)return;
    if(claim&&offer.canRefund!==room.canRefund){this.room(offer);return}
    if(automatic&&(!this.canPromptClaim(offer)||!offer.claim||offer.id!==room.id||
        offer.seat!==room.seat||offer.escrow!==room.escrow||offer.payment!==room.payment||
        offer.terms?.prize!==room.terms?.prize||offer.players[offer.seat].wallet!==wallet||
        !w.accounts.some(a=>a.address===wallet&&a.chains.includes('solana:mainnet'))))return;
    if(!claim&&(offer.id!==room.id||offer.seat!==room.seat||offer.players[offer.seat]?.wallet!==wallet||
        offer.phase!=='sign'||offer.fundingId!==room.fundingId||!offer.entry||offer.entry!==room.entry||
        offer.terms.entry!==room.terms.entry)){this.room(offer);return}
    const transaction=Uint8Array.from(atob(claim?offer.claim:offer.entry),c=>c.charCodeAt(0));
    if(!claim&&(room.turnKeys||offer.turnKeys||room.scoring===3||offer.scoring===3)){
      const seatKey=offer.turnKeys?.[room.seat];
      if(!seatKey)throw Error('Missing turn keys. Refresh the match.');
      const signer=await TurnKey.open(wallet,seatKey);
      if(this.version!==rev)return;
      TurnKey.review(transaction,room,offer,signer.publicKey);
    }
    if(document.hidden)throw Error('Return to the match to approve in your wallet.');
    this.card.querySelector('#hint').textContent=claim&&!room.canRefund?
      'Approve in your wallet to receive '+Stakes.format(room.terms.prize)+' SOL. You pay the network fee.':
      'Review in your wallet.';
    const [{signedTransaction}]=await w.features['solana:signTransaction'].signTransaction({account,transaction,chain:'solana:mainnet'});
    if(this.version!==rev)return;
    const signed=btoa(String.fromCharCode(...signedTransaction));
    const data=await this.request(claim?'claim':'sign',{room:room.id,mode:'sol',blockhash:room.fundingId,signed});
    if(rev!==this.version)return;
    if(claim)this.room(data);
    else await this.next(data,{id:room.id,stake:room.terms.entry,wallet,approved:true});
  }
  finish(round,inputs){
    const send=()=>{
      this.show('FINAL CALL','<p>Checking the score…</p>',[['Retry',send],['Back to hill',()=>this.open()]]);
      this.run(async rev=>{
        const data=await this.request(round.id?'submit':'climb',{room:round.id,mode:round.mode,attempt:round.attempt,round:round.round,inputs});
        if(rev!==this.version)return;
        if(round.id){await this.next(data);return}
        this.show('PRACTICE',`<div class="lineup"><strong>${data.score.feet} FT</strong>
          <p>${data.score.hits} hits · ${data.score.hr} home runs</p></div>`,
          [['Back to hill',()=>this.open(),'play'],['Challenge a friend',()=>this.configure()],['Title screen',this.home]]);
        if(data.receipt)ReceiptUI.attach(this.card,data.receipt);
      });
    };
    send();
  }
  async next(data,intent,previous,status=false){
    const route=Orbital.call('rooms.route',{data,intent,previous,status,hidden:document.hidden});
    switch(route){
      case 'idle':return;
      case 'configure':return this.configure(data);
      case 'begin':{
        const target=this.room(data);
        return this.run(()=>this.rankedPlay({...data,target}));
      }
      case 'extra':return this.rankedPlay({...data,target:undefined});
      case 'room':this.room(data,intent);return;
      default:throw Error('Unknown room state.');
    }
  }
  async status(id,rev){
    const data=await this.initialView(rev,id);
    if(this.version===rev)await this.next(data,null,null,true);
  }
  async claimTrophy(data){
    const list=this.wallets();
    const wallet=list.includes(this.preferredWallet)?this.preferredWallet:list[0];
    if(!wallet)throw Error('Open in a Solana wallet to claim.');
    const account=await this.connect(wallet);
    if(!account)throw Error('Connect a Mainnet wallet.');
    const time=Math.floor(Date.now()+(this.offset||0));
    const message=new TextEncoder().encode('nukecubafromorbit.com\nClaim free match trophy. No transfer.\n'+data.id+'\n'+account.address+'\n'+time);
    const [{signature}]=await wallet.features['solana:signMessage'].signMessage({account,message});
    return this.request('trophy',{room:data.id,time,wallet:account.address,signature:btoa(String.fromCharCode(...signature))});
  }
  room(data,intent){
    const {id,mode}=data;
    const refundDate=data.refundAt?new Date(data.refundAt).toLocaleString():undefined;
    const plan=Orbital.call('rooms.show',{data,intent,refundDate,hidden:document.hidden});
    const target=plan.target??undefined;
    const invite=location.origin+'/?duel='+id;
    const actions={
      claim:rev=>this.sign(data,rev,true),
      approve:rev=>this.sign(data,rev),
      cancel:rev=>this.cancel(data,rev),
      free:()=>this.configure(),
      board:()=>this.open(),
      home:this.home,
      refresh:()=>this.open(id),
      play:()=>this.rankedPlay({...data,target}),
      copy:async()=>{
        try{await navigator.clipboard.writeText(invite);this.progress('Copied!')}
        catch{this.card.querySelector('input').select()}
      }
    };
    const notice=mode==='sol'&&data.phase==='sign'&&data.turnKeys?
      '<p class="note">Stay in this browser. It automatically signs your moves with a local key. The server times each swing. The match record is public.</p>':'';
    this.show(plan.title,plan.body+notice,plan.buttons.map(([action,label,style])=>[label,actions[action],style]));
    if(data.receipt)ReceiptUI.attach(this.card,data.receipt,{
      digest:data.digest,trophy:data.trophy,pending:data.trophyQueued,
      refresh:data.digest?()=>this.request('trophyStatus',{digest:data.digest}):undefined,
      claim:data.canClaimTrophy&&mode==='free'&&data.winner===data.seat?()=>this.claimTrophy(data):undefined
    });
    const link=this.card.querySelector('input');if(link)link.value=invite;
    const time=this.card.querySelector('time');if(time)time.textContent=this.remaining(plan.end);
    // Never retain a consumed intent, even if the wallet rejects the prompt.
    if(plan.period)this.follow(plan.end,async (rev,count=this.actionCount)=>{
      const fresh=await this.request('status',{room:id,mode});
      if(this.version!==rev||this.busy===rev||this.actionCount!==count)return;
      await this.next(fresh,plan.retain?intent:null,data);
    },plan.period);
    if(plan.prompt)this.run(rev=>this.sign(data,rev));
    // V2 still requires wallet approval. Never reconnect, retry a declined
    // prompt or turn a refund into an automatic signing request.
    else if(plan.buttons.some(([action])=>action==='claim')&&this.canPromptClaim(data)){
      const key='claimPrompt.'+id;
      this.claimPrompts??=new Set();
      if(!this.claimPrompts.has(id)&&!this.read(key)){
        this.claimPrompts.add(id);
        this.save(key,'1');
        this.run(rev=>this.sign(data,rev,true,true));
      }
    }
    return target;
  }
}
