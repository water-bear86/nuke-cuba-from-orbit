'use strict';
// Only Wallet Standard accounts supporting Mainnet can enter a SOL duel.
// Wallets sign locally. The game never requests a seed or a private key.
const duelWallets=new Set();
const walletAPI={register(...wallets){
  wallets.forEach(w=>duelWallets.add(w));
  return ()=>wallets.forEach(w=>duelWallets.delete(w));
}};
window.addEventListener('wallet-standard:register-wallet',e=>e.detail(walletAPI));
window.dispatchEvent(new CustomEvent('wallet-standard:app-ready',{detail:walletAPI}));

class ChallengeLobby {
  constructor(home,play){
    this.el=document.getElementById('lobby');this.card=document.getElementById('hillCard');
    this.stake=Stakes.defaultEntry;
    this.card.addEventListener('click',event=>{
      const button=event.target.closest('.battleboard button');
      if(!button||button.disabled)return;
      if(button.dataset.room)return this.open(button.dataset.room);
      const rival=this.info.rivals?.find(r=>r.id===button.dataset.rival);
      if(rival&&!rival.busy)this.configure(null,'challenge',rival);
    });
    this.play=play;this.home=home;this.version=0;
    document.getElementById('leaveHill').onclick=home;
  }
  read(key){try{return localStorage.getItem('fudel.pvp.'+key)}catch{return null}}
  save(key,value){try{localStorage.setItem('fudel.pvp.'+key,value)}catch{}}
  hide(){
    this.version++;clearTimeout(this.timer);clearInterval(this.clock);this.el.hidden=true;
    if(location.search.includes('duel=')||location.search.includes('pvp='))history.replaceState(null,'',location.pathname);
  }
  async request(action,data={}){
    if(!this.token){
      this.token=this.read('token')||Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
      this.save('token',this.token);
    }
    const response=await fetch('/api/pvp',{method:'POST',headers:{'Content-Type':'application/json','X-Player':this.token},
      body:JSON.stringify({action,...data,...(data.mode==='sol'?{network:'solana:mainnet'}:{})}),signal:AbortSignal.timeout(16000)});
    const value=await response.json().catch(()=>({error:'PvP needs the online server.'}));
    if(value.time)this.offset=value.time-Date.now();
    if(!response.ok||value.error)throw Error(value.error||'Connection failed. Try again.');
    return value;
  }
  show(title,body,buttons=[]){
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
    const rev=this.version;this.busy=rev;
    const buttons=this.card.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)');
    const hint=this.card.querySelector('#hint');
    buttons.forEach(b=>b.disabled=true);hint.textContent='';
    try{await fn(rev)}
    catch(e){if(rev===this.version)hint.textContent=e.message||'Try again.'}
    finally{if(this.busy===rev)this.busy=null;buttons.forEach(b=>b.disabled=false)}
  }
  open(code='',board=false){
    if(!/^[a-f0-9]{24}$/.test(code))code='';
    this.show('PvP','<p>Calling the dugout…</p>',[['Retry',()=>this.open(code,board)],['Title screen',this.home]]);
    this.run(async rev=>{
      const info=await this.request('lobby');
      if(rev!==this.version)return;
      this.info=info;
      if(code)await this.status(code,rev);
      else if(board||new URL(location.href).searchParams.get('pvp')==='board')this.board();
      else this.menu();
    });
  }
  remaining(end){
    const sec=Math.max(0,Math.ceil((end-Date.now()-(this.offset||0))/1000));
    return String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');
  }
  follow(end,refresh,period=7000){
    const rev=this.version;
    const poll=async()=>{
      if(rev!==this.version)return;
      if(!document.hidden&&this.busy!==rev){
        try{await refresh(rev)}catch{if(this.version===rev)this.card.querySelector('#hint').textContent='Reconnecting…'}
      }
      if(this.version===rev)this.timer=setTimeout(poll,period);
    };
    this.timer=setTimeout(poll,period);
    if(end)this.clock=setInterval(()=>{
      const label=this.card.querySelector('time');
      if(label)label.textContent=this.remaining(end);
    },500);
  }
  quote(terms,approval=false){
    if(!approval)return '<div class="entryLine">Entry <strong>'+Stakes.format(terms.entry)+' SOL</strong></div>';
    return '<div class="prize" aria-live="polite"><div>Entry each<strong>'+Stakes.format(terms.entry)+' SOL</strong></div>'+
      '<div>Winner receives<strong>'+Stakes.format(terms.prize)+' SOL</strong></div></div>';
  }
  stakePicker(){
    const buttons=Stakes.presets.map(n=>'<button type="button" data-stake="'+n+'">'+Stakes.format(n)+'</button>').join('');
    return '<div class="stakes"><div class="pickLabel" aria-live="polite">Entry <strong>'+Stakes.format(this.stake)+' SOL</strong></div>'+
      '<div class="pickGrid" role="group" aria-label="Entry in SOL">'+buttons+'<button type="button" data-stake="custom">Custom</button></div>'+
      '<label class="customSize" hidden>Custom SOL <input inputmode="decimal" placeholder="0.01 to 5" autocomplete="off" aria-describedby="stakeHelp"></label>'+
      '<div id="stakeHelp" role="status" hidden>Enter 0.01 to 5 SOL, up to 4 decimals.</div></div>';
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
    const label=this.card.querySelector('.customSize');
    if(label&&!label.hidden){
      const input=label.querySelector('input');
      const stake=Stakes.parse(input.value);
      if(stake==null){input.focus();throw Error('Enter a valid stake.')}
      return stake;
    }
    return this.stake;
  }
  payoutRules(terms){
    const {entry,prize,house}=terms;
    return '<strong>Payouts</strong><br>The house takes 3% of the two entries. The winner gets 97%. The loser gets 0 SOL.'+
      '<br>At '+Stakes.format(entry)+' SOL each, the winner gets '+Stakes.format(prize)+' SOL and the house gets '+Stakes.format(house)+' SOL.'+
      '<br>The host pays the entry network fee. The winner pays the claim network fee. Refunds return both stakes in full. The caller pays the refund network fee.';
  }
  payoutDetails(terms){
    return '<details class="payoutRules"><summary>Payout rules</summary><p>'+this.payoutRules(terms)+'</p></details>';
  }
  async refreshBoard(){
    const now=Date.now()+(this.offset||0);
    if(this.info.me&&this.info.me.until-now<50000)return this.request('heartbeat',{mode:'sol'});
    return this.request('lobby');
  }
  board(){
    const info=this.info,buttons=[];
    if(info.own.length)buttons.push(['Your match',()=>this.open(info.own[0].id),'play']);
    else if(info.enabled)buttons.push(['Post duel',()=>this.configure(null,'sol'),'play']);
    if(info.me)buttons.push(['Go offline',rev=>this.presence(rev,false)]);
    else if(info.enabled)buttons.push(['Go online',()=>this.availability(),'small alt']);
    buttons.push(['Challenge a friend',()=>this.configure()],['King of the Hill',()=>{
      if(location.search.includes('pvp=board'))history.replaceState(null,'',location.pathname+'?pvp=1');
      this.open();
    }]);
    const subtitle=!info.enabled?'Free duels are available while ranked entries are closed.':info.me?'Online as <strong>'+info.me.name+'</strong> · Ready for challenges':
      'Go online to receive direct challenges. Or post a duel for anyone to join.';
    this.show('BATTLEBOARD',Battleboard.render(info)+'<p class="note">'+subtitle+'</p>',buttons);
    this.clock=setInterval(()=>Battleboard.tick(this.card,Date.now()+(this.offset||0)),500);
    const fingerprint=x=>JSON.stringify([x.me?.id,x.me?.name,x.enabled,x.onlineCount,x.rivals,x.incoming,x.own,x.open,x.king?.id]);
    this.follow(null,async rev=>{
      const fresh=await this.refreshBoard();
      if(this.version!==rev||this.busy===rev)return;
      const changed=fingerprint(fresh)!==fingerprint(this.info);
      this.info=fresh;
      if(changed){
        const scroll=this.el.scrollTop;
        this.board();this.el.scrollTop=scroll;
      }
    },4500);
  }
  availability(){
    const list=this.wallets();
    this.show('GO ONLINE','<div class="lineup"><p>Show your name and streak on the Battleboard so rivals can challenge you.</p>'+
      '<p class="note">Sign in to verify your wallet. We check that you can cover the minimum entry. No transfer.</p>'+
      (list.length?'<select aria-label="Solana wallet"></select>':'<p>Open this page in a Solana wallet browser with Mainnet enabled.</p>')+
      '</div><p class="nameSlot"></p>',[
        ...(list.length?[['Ready to battle',rev=>this.presence(rev,true,list),'play']]:[]),
        ['Battleboard',()=>this.board()]]);
    this.nameBox();
    const select=this.card.querySelector('select');
    if(select)list.forEach((w,i)=>select.add(new Option(w.name,String(i))));
  }
  async presence(rev,online,list){
    const fields={mode:'sol'};
    if(online){
      fields.name=this.playerName();
      fields.login=await this.login(list,rev);
      if(rev!==this.version)return;
      this.card.querySelector('#hint').textContent='Checking Mainnet balance…';
    }
    const info=await this.request(online?'presence':'offline',fields);
    if(rev!==this.version)return;
    this.info=info;this.board();
  }
  menu(){
    const {king,leaders,own,bids,latest,enabled,incoming=[]}=this.info;
    const buttons=[];
    const lastId=this.read('last');
    const notice=incoming.length?' ('+incoming.length+' new)':'';
    buttons.push(['Battleboard'+notice,()=>this.board(),'play']);
    if(own.length)buttons.push(['Your match',()=>this.open(own[0].id),'small alt']);
    else if(enabled)buttons.push(['Host duel',()=>this.configure(null,'sol'),'small alt']);
    if(enabled&&king&&!king.mine&&!own.length)buttons.push(['Challenge king',()=>this.configure(null,'bid'),'small alt']);
    if(bids.length&&!own.length)buttons.push(['Seat bids ('+bids.length+')',()=>this.matches('SEAT BIDS',bids),'small alt']);

    buttons.push(['Free 1v1',()=>this.configure()],['Practice',rev=>this.start('hill','free',null,rev)]);
    if(lastId)buttons.push(['Last duel',()=>this.open(lastId)]);
    if(latest.length)buttons.push(['Receipts',()=>this.matches('RESULTS',latest)]);
    buttons.push(['Rules',()=>this.rules()]);
    this.show('KING OF THE HILL',`
     <div class="lineup throne">
       <img class="hillBanner" src="hill.webp" width="1440" height="480" alt="Umpire Toly and a red Lada on a hill above Havana at sunset">
       <div class="champ"><svg aria-hidden="true"><use href="#cup"/></svg><strong>${king?king.name:'VACANT'}</strong>
        <b>${king?king.streak+' IN A ROW':'OPEN'}</b></div>
       ${this.stakePicker()}
       <div class="note">SOLANA MAINNET · ${enabled?'RANKED':'ENTRIES CLOSED'}</div>
       ${leaders.slice(0,3).map((x,i)=>'<div class="stat"><span>'+(i+1)+'. '+x.name+(x.king?' ★':'')+'</span><b>'+x.streak+' straight</b></div>').join('')}
     </div>
     <p>${king?.mine?'You hold the crown. Keep winning or sit tight.':'Longest win streak takes the crown. One loss resets it.'}</p>

     <div class="nameSlot"></div>`,buttons);
    this.nameBox();this.bindPicker();
    const first=this.card.querySelector('#actions .alt');
    const lastAlt=this.card.querySelectorAll('#actions .alt');
    if(first)lastAlt[lastAlt.length-1].after(document.createElement('br'));
    const fingerprint=({king,own,bids,incoming,leaders,latest,enabled})=>JSON.stringify({king,own,bids,incoming,leaders,latest,enabled});
    this.follow(null,async rev=>{
      const fresh=await this.refreshBoard();
      if(rev!==this.version||this.busy===rev||this.card.querySelector('input:focus'))return;
      const changed=fingerprint(fresh)!==fingerprint(this.info);
      this.info=fresh;
      if(changed)this.menu();
    },9000);
  }
  matches(title,list){
    this.show(title,'<p>Entry per player · Mainnet only</p>',
      [...list.map(x=>[Stakes.format(x.terms.entry)+' SOL · '+x.names.join(' vs ')+(x.bid?' ★':''),()=>this.open(x.id),'small alt']),['Back',()=>this.open()]]);
  }
  receipt(signature){
    return '<a target="_blank" rel="noopener" href="https://explorer.solana.com/tx/'+signature+'">Receipt ↗</a>';
  }
  rules(){
    this.show('THE RULES',`<div class="lineup">
      <p>Same bat, same six pitches. Uncaught hits count in feet. Equal score? One pitch each until someone wins.</p>
      <p>After the first player posts a score, the other has five minutes to reply or forfeits.</p>
      <p><strong>Battleboard</strong><br>Go online to receive challenges, pick a rival, or post a public duel. You can decline a direct challenge. Unanswered offers expire after five minutes.</p>
      <p><strong>Ranked · Mainnet only</strong><br>Pick 0.01 to 5 SOL. Your opponent matches that entry. The challenger sets the price of a seat bid. The king can accept or pass. Both players sign one escrow deposit.</p>
      <p>The server times each swing and calls the winner. Lag can affect hits. Claim within 24 hours of matchup. After that, only refunds are available.</p>
      <p>The longest active winning streak holds the crown. A loss or forfeit resets your streak. Equal streaks go to whoever got there first.</p>
      <p class="note">Every ranked win counts once at any stake. Sitting out and free games leave your streak intact.</p>
      <p class="ruleEnd">${this.payoutRules(Stakes.terms(this.stake))}</p>
    </div>`,[['Back to hill',()=>this.open()]]);
  }
  nameBox(){
    const el=this.card.querySelector('.nameSlot');
    el.innerHTML='<label>Player <input aria-label="Player name" maxlength="12" autocomplete="off" spellcheck="false" placeholder="Your name"></label>';
    const field=el.querySelector('input');
    field.value=this.read('name')||'Slugger'+Math.floor(Math.random()*900+100);
    field.oninput=()=>this.save('name',field.value);
    this.save('name',field.value);
  }
  wallets(){
    return [...duelWallets].filter(w=>w.features?.['standard:connect']&&w.features['solana:signMessage']&&w.features['solana:signTransaction']&&w.chains.includes('solana:mainnet'));
  }
  configure(room=null,mode=room?.mode||'free',target=null){
    const sol=mode!=='free',bid=mode==='bid'||room?.bid;
    const heading=target?'VS '+target.name:bid?'SEAT BATTLE':room&&!sol?'BEAT '+room.players[0].score.feet+' FT':'HEAD TO HEAD';
    const list=this.wallets();
    if(sol&&!room)this.stake=this.selectedStake();
    const rules=sol?`<p><strong>SOLANA MAINNET</strong></p>
      ${room?this.quote(room.terms):this.stakePicker()}
      ${bid?'<p>Beat the king to break their streak. The longest active streak gets the crown.</p>':''}
      <p class="note">We check both SOL balances before entry. Both players sign one escrow deposit. The server calls the winner. Claim within 24 hours of matchup or both stakes become refundable. Host pays the entry network fee. Winner pays the claim network fee.</p>
      ${this.payoutDetails(room?.terms||Stakes.terms(this.stake))}
      ${list.length?'<select aria-label="Solana wallet"></select>':'<p>Open in a Solana wallet browser with Mainnet enabled.</p>'}`:
      '<p class="note">Free duel · No wallet · No ranked wins</p>';
    this.show(heading,`<div class="lineup">${room?'Challenged by <b>'+room.players[0].name+'</b>':target?'Only <b>'+target.name+'</b> can accept this duel.':bid?'Offer the king a battle.':sol?'Post an open game or share your link.':'Play first. Send the link to a friend.'}
      <p>Six pitches each. Most feet wins. Sudden death on equal scores.</p>${rules}</div>
      <p class="nameSlot"></p>`,[
      ...(!sol||list.length?[[target?'Send challenge':sol?(bid?(room?'Accept bid':'Send bid'):(room?'Join duel':'Open duel')):'Play round',
        rev=>this.start(room?'join':target?'challenge':bid?'bid':'create',sol?'sol':'free',room,rev,list,target),'play']]:[]),
      ...(sol?[['Battleboard',()=>this.open('',true)]]:[]),
      ...(room?.canAccept?[['Decline',rev=>this.cancel(room,rev)]]:[]),
      ['Back to hill',()=>this.open()]]);
    this.nameBox();this.bindPicker();
    const select=this.card.querySelector('select');
    if(select)list.forEach((w,i)=>select.add(new Option(w.name,String(i))));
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
    const samples=await Promise.all([this.calibrate(),this.calibrate(),this.calibrate()]);
    if(this.version!==rev)return;
    const best=samples.sort((a,b)=>a.rtt-b.rtt)[0];
    await this.play({...round,serverOffset:best.offset});
  }
  async connect(w){
    const {accounts}=await w.features['standard:connect'].connect();
    const account=accounts.find(a=>a.chains.includes('solana:mainnet'));
    if(!account)throw Error('Switch your wallet to Mainnet.');
    return account;
  }
  playerName(){
    const name=this.card.querySelector('.nameSlot input').value.trim();
    if(!/^[A-Za-z0-9_]{2,12}$/.test(name))throw Error('Use 2 to 12 letters, numbers or underscores.');
    this.save('name',name);
    return name;
  }
  async login(list,rev){
    if(!this.info.enabled||this.info.network!=='solana:mainnet')throw Error('Ranked entries are closed.');
    const w=list[this.card.querySelector('select').selectedIndex];
    const account=await this.connect(w);
    if(this.version!==rev)return;
    const {nonce,time}=await this.request('lobby');
    if(this.version!==rev)return;
    const message=new TextEncoder().encode('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+nonce+'\n'+time);
    const [{signature}]=await w.features['solana:signMessage'].signMessage({account,message});
    return {wallet:account.address,time,signature:btoa(String.fromCharCode(...signature))};
  }
  async start(action,mode,room,rev,list,target){
    const name=this.playerName();
    const stake=mode==='sol'?(room?room.terms.entry:this.selectedStake()):undefined;
    const login=mode==='sol'?await this.login(list,rev):undefined;
    if(this.version!==rev)return;
    if(login)this.card.querySelector('#hint').textContent='Checking Mainnet balance…';
    const data=await this.request(action,{name,mode,stake,room:room?.id,login,reign:this.info.king?.id,target:target?.id});
    if(this.version!==rev)return;
    if(mode==='sol'&&data.terms?.entry!==stake)throw Error('Entry changed. Refresh the match.');
    if(data.id)this.save('last',data.id);
    if(mode==='sol')this.room(data);
    else await this.play({...data,target:room?.players[0].score?.feet});
  }
  async cancel(room,rev){
    await this.request('cancel',{room:room.id,mode:'sol'});
    if(rev===this.version)this.open();
  }
  async sign(room,rev,claim=false){
    const wallet=room.players[room.seat].wallet;
    const wallets=this.wallets();
    const w=wallets.find(x=>x.accounts.some(a=>a.address===wallet))||wallets[0];
    if(!w||this.info.network!=='solana:mainnet')throw Error('Reconnect your Mainnet wallet.');
    const account=w.accounts.find(x=>x.address===wallet)||await this.connect(w);
    if(account.address!==wallet)throw Error('Use the same wallet that entered this match.');
    if(this.version!==rev)return;
    if(!claim)this.card.querySelector('#hint').textContent='Checking both balances…';
    const offer=await this.request(claim?'prepareClaim':'preflight',{room:room.id,mode:'sol',blockhash:room.fundingId});
    if(this.version!==rev)return;
    if(claim&&offer.canRefund!==room.canRefund){this.room(offer);return}
    if(!claim&&(offer.fundingId!==room.fundingId||!offer.entry||offer.terms.entry!==room.terms.entry)){this.room(offer);return}
    this.card.querySelector('#hint').textContent='Review in your wallet.';
    const transaction=Uint8Array.from(atob(claim?offer.claim:offer.entry),c=>c.charCodeAt(0));
    const [{signedTransaction}]=await w.features['solana:signTransaction'].signTransaction({account,transaction,chain:'solana:mainnet'});
    if(this.version!==rev)return;
    const signed=btoa(String.fromCharCode(...signedTransaction));
    const data=await this.request(claim?'claim':'sign',{room:room.id,mode:'sol',blockhash:room.fundingId,signed});
    if(rev===this.version)this.room(data);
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
      });
    };
    send();
  }
  async next(data){
    if(data.phase!=='expired'&&data.round>0&&(data.seed!=null||data.turn)&&!document.hidden){
      await this.rankedPlay({...data,target:undefined});
    }else this.room(data);
  }
  async status(id,rev){
    const data=await this.request('status',{room:id});
    if(this.version!==rev)return;
    if(data.seat<0&&!data.busy&&data.winner===undefined&&(data.mode==='free'&&data.players[0].ready||
      data.phase==='open'&&(!data.bid||data.canAccept)))this.configure(data);
    else await this.next(data);
  }
  room(data){
    const {players,seat,winner,id,mode,phase,round,deadline}=data;
    const final=winner!==undefined,sol=mode==='sol';
    const entry=sol?Stakes.format(data.terms.entry):'',prize=sol?Stakes.format(data.terms.prize):'';
    const title=data.refunded?'REFUNDED':data.canRefund?'REFUND READY':final?(winner===seat?'YOU WIN':seat<0?'FINAL SCORE':'YOU LOSE'):
      phase==='closed'?'CLOSED':round?'SUDDEN DEATH':data.bid?'SEAT BATTLE':'CHALLENGE';
    const buttons=[];
    let detail='',poll=false,end=null;
    if(data.refunded||data.canRefund){
      if(final)detail+='<p>'+players[winner].name+' won. The claim window has closed.</p>';
      detail+='<p>Both players get their '+entry+' SOL back.</p>';
      if(data.refunded)detail+=this.receipt(data.refunded);
      else{
        poll=true;
        if(data.claimPending)detail+='<p>Confirming refund…</p>';
        else if(seat>=0){
          detail+='<p class="note">You pay the network fee for both refunds.</p>';
          buttons.push(['Refund both',rev=>this.sign(data,rev,true),'play']);
        }
      }
    }else if(final){
      if(data.forfeit)detail+='<p>'+players[1-winner].name+' ran out of time.</p>';
      if(sol){
        detail+='<p><strong>'+players[winner].name+' wins '+prize+' SOL</strong></p>';
        detail+='<p>'+data.streak+' in a row for '+players[winner].name+'.</p>';
        if(data.crowned)detail+='<p>'+data.crowned+' takes the crown!</p>';
        if(data.paid)detail+=this.receipt(data.paid);
        else if(data.claimPending)detail+='<p>Confirming on Mainnet…</p>';
        else if(winner===seat){
          detail+='<p class="note">Sign to collect. You pay the network fee.</p>';
          buttons.push(['Claim '+prize+' SOL',rev=>this.sign(data,rev,true),'play']);
        }else detail+='<p>Waiting for the winner to claim.</p>';
        poll=!data.paid;
      }
      buttons.push(['New duel',()=>this.configure(null,mode),'small alt']);
    }else if(phase==='closed'){
      detail='<p>Entry closed. No duel funded.</p>';
    }else if(phase==='sign'&&seat>=0){
      detail='<p>One escrow locks both entries. The host pays the entry network fee. The server calls the winner, who signs and pays the claim network fee.</p>'+this.payoutDetails(data.terms);
      if(data.signed)detail+='<p>Signed. Waiting for the other player…</p>';
      else buttons.push(['Approve '+entry+' SOL',rev=>this.sign(data,rev),'play']);
      end=data.expires;poll=true;
    }else if(phase==='confirm'){
      detail='<p>Confirming both entries on Mainnet…</p>';poll=true;
    }else if(seat>=0&&(data.seed!=null||data.turn)){
      detail=round?'<p>One pitch each. Play until someone wins.</p>':'<p>Both players are in. Six pitches each.</p>';
      buttons.push([round?'Next pitch':'Play round',()=>this.rankedPlay({...data,target:round?undefined:players[1-seat]?.ready?players[1-seat].score.feet:undefined}),'play']);
      end=deadline;poll=true;
    }else if(seat===0&&players.length===1){
      detail=data.direct?'<p>Challenge sent to <strong>'+data.targetName+'</strong>. Waiting for their reply.</p>':data.bid?'<p>Bid sent. The king can accept or pass.</p>':
        '<p>'+(sol?'Open duel. First to join gets the seat.':'Share this link within 24 hours.')+'</p><input aria-label="Challenge link" readonly>';
      if(!data.bid&&!data.direct)buttons.push(['Copy invite',async()=>{
        try{await navigator.clipboard.writeText(location.origin+'/?duel='+id);this.card.querySelector('#hint').textContent='Copied!'}
        catch{this.card.querySelector('input').select()}
      },'play']);
      end=sol?data.expires:null;poll=true;
    }else{
      detail='<p>Waiting for the other player…</p>';poll=true;end=deadline;
    }
    if(sol&&seat>=0&&data.escrow&&phase!=='closed'&&!data.paid&&!data.refunded){
      detail+='<p class="note"><a target="_blank" rel="noopener" href="https://explorer.solana.com/address/'+data.escrow+'">Match escrow ↗</a>';
      if(!data.canRefund)detail+='<br>Claim by '+new Date(data.refundAt).toLocaleString()+'. After that, both entries are refundable.';
      detail+='</p>';
    }
    if(end)detail+='<p class="note">'+(deadline?'Reply within ':'Offer expires in ')+'<time>'+this.remaining(end)+'</time></p>';
    if(seat>=0&&(phase==='sign'||phase==='open'))buttons.push(['Cancel entry',rev=>this.cancel(data,rev)]);
    if(sol)buttons.push(['Battleboard',()=>this.open('',true)]);
    buttons.push(['Refresh',()=>this.open(id)],['Hill',()=>this.open()],['Title screen',this.home]);
    const seats=[0,1].map(i=>{
      const p=players[i];
      const value=!p?'Waiting':p.score?p.score.feet+' FT':phase==='open'?'Ready':'Entry';
      return '<div class="stat"><span>'+(winner===i?'★ ':'')+(p?.name||'OPEN')+(i===seat?' (you)':'')+'</span><b>'+value+'</b></div>';
    }).join('');
    this.show(title,'<div class="lineup">'+seats+(sol?this.quote(data.terms,phase==='sign'&&seat>=0):'')+'</div><p class="note">'+(sol?'SOLANA MAINNET':'Free duel')+'</p>'+detail,buttons);
    const link=this.card.querySelector('input');if(link)link.value=location.origin+'/?duel='+id;
    if(poll&&(seat>=0||mode==='free'&&players.length===1))this.follow(end,async rev=>{
      const fresh=await this.request('status',{room:id,mode});
      if(this.version!==rev||this.busy===rev)return;
      const fingerprint=({phase,round,winner,paid,players,signed,fundingId,canRefund,refunded,claimPending})=>JSON.stringify([phase,round,winner,paid,players,signed,fundingId,canRefund,refunded,claimPending]);
      if(fingerprint(fresh)!==fingerprint(data)){
        if(seat<0&&fresh.mode==='free'&&!fresh.busy&&fresh.players[0].ready)this.configure(fresh);
        else await this.next(fresh);
      }
    },phase==='confirm'?3000:5500);
  }
}
