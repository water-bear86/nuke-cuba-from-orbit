'use strict';
// Only Wallet Standard accounts supporting Devnet can enter a test SOL duel.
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
    this.play=play;this.home=home;this.version=0;
    document.getElementById('leaveHill').onclick=home;
  }
  read(key){try{return localStorage.getItem('fudel.pvp.'+key)}catch{return null}}
  save(key,value){try{localStorage.setItem('fudel.pvp.'+key,value)}catch{}}
  hide(){
    this.version++;clearTimeout(this.timer);this.el.hidden=true;
    if(location.search.includes('duel=')||location.search.includes('pvp='))history.replaceState(null,'',location.pathname);
  }
  async request(action,data={}){
    if(!this.token){
      this.token=this.read('token')||Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
      this.save('token',this.token);
    }
    const response=await fetch('/api/pvp',{method:'POST',headers:{'Content-Type':'application/json','X-Player':this.token},
      body:JSON.stringify({action,...data}),signal:AbortSignal.timeout(16000)});
    const value=await response.json().catch(()=>({error:'PvP needs the online server.'}));
    if(!response.ok||value.error)throw Error(value.error||'Connection failed. Try again.');
    return value;
  }
  show(title,body,buttons=[]){
    clearTimeout(this.timer);this.version++;this.el.hidden=false;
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
    const rev=this.version;
    const buttons=this.card.querySelectorAll('button');
    const hint=this.card.querySelector('#hint');
    buttons.forEach(b=>b.disabled=true);hint.textContent='';
    try{await fn(rev)}
    catch(e){if(rev===this.version)hint.textContent=e.message||'Try again.'}
    finally{buttons.forEach(b=>b.disabled=false)}
  }
  open(code=''){
    if(!/^[a-f0-9]{24}$/.test(code))code='';
    this.show('PvP','<p>Calling the dugout…</p>',[['Retry',()=>this.open(code)],['Title screen',this.home]]);
    this.run(async rev=>{
      const info=await this.request('lobby');
      if(rev!==this.version)return;
      this.info=info;
      if(code)await this.status(code,rev);
      else this.menu();
    });
  }
  menu(){
    const {champ,plays,recent,day}=this.info;
    const last=this.read('last');
    const board=champ?'<strong>'+champ.name+'</strong><b>'+champ.score.feet+' FT</b>':'<strong>VACANT</strong>';
    const line=champ?(champ.mine?'Your crown':'Reigning king')+' · '+champ.defenses+' defenses':'First uncaught hit takes the crown';
    const reset=new Date((day+1)*86400000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
    this.show('KING OF THE HILL',`
      <div class="lineup">
        <div class="champ"><svg><use href="#cup"/></svg>${board}</div>
        <div class="note">${line}</div>
        ${recent.slice(0,3).map(x=>'<div class="stat"><span>'+x.name+'</span><b>'+x.feet+' FT</b></div>').join('')}
      </div>
      <p>Six pitches. Wooden bat. Only uncaught hits count.<br>Beat the king’s total distance to take the crown.</p>
      <p class="note">${plays} rounds · Resets at ${reset} · Ties stay with the king</p>
      <div class="nameSlot"></div>`,
      [[champ?.mine?'Raise your score':'Take the hill',rev=>this.start('hill','free',null,rev),'play'],
       ['Free 1v1',()=>this.configure(),'small alt'],
       ['SOL 1v1',()=>this.configure(null,'sol'),'small alt'],
       ...(last?[['Last duel',()=>this.open(last)]]:[]),['Refresh',()=>this.open()]]);
    this.nameBox();
    const actions=this.card.querySelector('#actions');
    actions.insertBefore(document.createElement('br'),actions.children[3]);
  }
  nameBox(){
    const el=this.card.querySelector('.nameSlot');
    el.innerHTML='<label>Player <input aria-label="Player name" maxlength="12" autocomplete="off" spellcheck="false" placeholder="Your name"></label>';
    el.querySelector('input').value=this.read('name')||'Slugger'+Math.floor(Math.random()*900+100);
  }
  configure(room=null,mode=room?.mode||'free'){
    const entered=this.card.querySelector('.nameSlot input')?.value;
    if(entered)this.save('name',entered.trim());
    const sol=mode==='sol';
    const heading=room?'BEAT '+room.players[0].score.feet+' FT':'HEAD TO HEAD';
    const walletList=[...duelWallets].filter(w=>w.features?.['standard:connect']&&w.features['solana:signMessage']&&w.features['solana:signTransaction']&&w.chains.includes('solana:devnet'));
    const config=sol?`<p><strong>0.01 SOL · DEVNET ONLY</strong></p>
      <p>Test tokens only. Loser can send 0.01 test SOL to the winner after the game. No escrow. Ties owe nothing.</p>
      <p class="note">Signing in costs nothing. Payment is optional and needs a separate approval.</p>
      ${walletList.length?'<select aria-label="Solana wallet"></select>':'<p>Open in a Solana wallet browser with Devnet enabled.</p>'}`:
      '<p class="note">Free challenge · No wallet needed</p>';
    this.show(heading,`<div class="lineup">${room?'Challenged by <b>'+room.players[0].name+'</b>':'Play first. Send the link to a friend.'}
      <p>Same six pitches. Same bat. Most feet wins.<br>One round each. Five minutes per turn.</p>${config}</div>
      <p class="nameSlot"></p>`,[
      ...(!sol||walletList.length?[[sol?'Connect & play':'Play round',rev=>this.start(room?'join':'create',mode,room,rev,walletList),'play']]:[]),
      ...(!room?[[sol?'Switch to free':'0.01 SOL · Devnet',()=>this.configure(null,sol?'free':'sol'),'small alt']]:[]),
      ['Back to hill',()=>this.open()]]);
    this.nameBox();
    const select=this.card.querySelector('select');
    if(select)walletList.forEach((w,i)=>select.add(new Option(w.name,String(i))));
  }
  async connect(w){
    const {accounts}=await w.features['standard:connect'].connect();
    const account=accounts.find(a=>a.chains.includes('solana:devnet'));
    if(!account)throw Error('Switch your wallet to Devnet.');
    return {w,account};
  }
  async start(action,mode,room,rev,walletList){
    const name=this.card.querySelector('input').value.trim();
    if(!/^[A-Za-z0-9_]{2,12}$/.test(name))throw Error('Use 2 to 12 letters, numbers or underscores.');
    this.save('name',name);
    let login;
    if(mode==='sol'){
      const {w,account}=await this.connect(walletList[this.card.querySelector('select').selectedIndex]);
      if(this.version!==rev)return;
      const {nonce,time}=await this.request('lobby');
      const message=new TextEncoder().encode('nukecubafromorbit.com\nSign in for Devnet PvP. No transfer.\n'+nonce+'\n'+time);
      const [{signature}]=await w.features['solana:signMessage'].signMessage({account,message});
      login={wallet:account.address,time,signature:btoa(String.fromCharCode(...signature))};
    }
    if(this.version!==rev)return;
    const data=await this.request(action,{name,mode,room:room?.id,login});
    if(this.version!==rev)return;
    if(data.id)this.save('last',data.id);
    if(data.id&&data.players[data.seat]?.score){this.room(data);return}
    const target=action==='hill'?this.info.champ?.score.feet:room?.players[0].score.feet;
    await this.play({...data,target});
  }
  finish(round,inputs){
    const send=()=>{
      this.show('FINAL CALL','<p>Checking six pitches…</p>',[['Retry',send],['Back to hill',()=>this.open()]]);
      this.run(async rev=>{
        const data=await this.request(round.id?'submit':'climb',{room:round.id,day:round.day,attempt:round.attempt,inputs});
        if(rev!==this.version)return;
        if(round.id){this.room(data);return}
        this.info=data;
        const {score,champ}=data;
        const lead=champ?.mine&&champ.score.feet===score.feet;
        this.show(lead?'CROWN YOURS':champ?'CROWN HELD':'NO HITS',`
          <div class="lineup"><div class="champ"><svg><use href="#cup"/></svg><strong>${score.feet} FT</strong></div>
          <p>${score.hits} hits · ${score.hr} home runs</p>
          <p class="note">${champ?champ.name+' holds the hill at '+champ.score.feet+' FT.':'Land an uncaught hit to win the hill.'}</p></div>`,
          [['Back to hill',()=>this.open(),'play'],['Challenge a friend',()=>this.configure()],['Title screen',this.home]]);
      });
    };
    send();
  }
  async status(id,rev){
    const data=await this.request('status',{room:id});
    if(this.version!==rev)return;
    if(data.seat<0&&!data.busy&&data.players[0].score&&data.winner===undefined)this.configure(data);
    else this.room(data);
  }
  room(data){
    const {players,seat,winner,id,mode}=data;
    const final=winner!==undefined,sol=mode==='sol',loser=final&&winner>=0&&seat===1-winner;
    const url=location.origin+'/?duel='+id;
    const title=final?(winner===-1?'DRAW':winner===seat?'YOU WIN':loser?'YOU LOSE':'FINAL SCORE'):'CHALLENGE';
    let detail='',buttons=[];
    if(final){
      if(sol&&winner!==-1){
        const to=players[winner].wallet;
        detail=data.paid?'<p><a rel="noopener" target="_blank" href="https://explorer.solana.com/tx/'+data.paid+'?cluster=devnet">Test payment confirmed ↗</a></p>':
          '<p>Optional 0.01 SOL · Devnet only<br>Winner’s wallet</p><div class="walletKey">'+to+'</div>';
        if(loser&&!data.paid){
          const sig=data.pending;
          buttons.push([sig?'Check transfer':'Send test SOL',rev=>this.pay(data,rev,sig),'play']);
        }
      }
      buttons.push(['New duel',()=>this.configure(null,mode),'small alt']);
    }else if(seat>=0&&!players[seat].score&&Date.now()<data.until){
      detail='<p>Your turn is open. Five minutes from the start.</p>';
      buttons.push(['Resume round',()=>this.play({...data,target:players[0].score?.feet}),'play']);
    }else if(seat===0&&players[0].score){
      detail='<p>Invite one opponent within 24 hours. First to accept plays.</p><input aria-label="Challenge link" readonly>';
      buttons.push(['Copy invite',async()=>{
        try{await navigator.clipboard.writeText(url);this.card.querySelector('#hint').textContent='Copied!'}
        catch{this.card.querySelector('input').select()}
      },'play']);
    }else detail='<p>This turn is closed or in progress.</p>';
    buttons.push(['Refresh',()=>this.open(id)],['Hill',()=>this.open()],['Title screen',this.home]);
    const seats=[0,1].map(i=>{
      const p=players[i];
      return '<div class="stat"><span>'+(winner===i?'★ ':'')+(p?.name||'OPEN')+(i===seat?' (you)':'')+'</span><b>'+(p?.score?p.score.feet+' FT':p?'Batting':'Waiting')+'</b></div>';
    }).join('');
    this.show(title,'<div class="lineup">'+seats+'</div><p class="note">'+(sol?'0.01 SOL · Devnet only':'Free duel')+'</p>'+detail,buttons);
    const link=this.card.querySelector('input');if(link)link.value=url;
    if(seat===0&&!final&&players[0].score){
      const rev=this.version;let polls=0;
      const poll=async()=>{
        if(this.version!==rev||++polls>60)return;
        if(!document.hidden)try{
          const fresh=await this.request('status',{room:id});
          if(this.version!==rev)return;
          if(fresh.winner!==undefined||fresh.busy!==data.busy){this.room(fresh);return}
        }catch{}
        if(this.version===rev)this.timer=setTimeout(poll,10000);
      };
      this.timer=setTimeout(poll,10000);
    }
  }
  async pay(data,rev,sig){
    const id=data.id;
    if(!sig){
      const seat=data.players[data.seat];
      const available=[...duelWallets].filter(w=>w.chains.includes('solana:devnet')&&w.features['solana:signTransaction']);
      const wallet=available.find(w=>w.accounts.some(a=>a.address===seat.wallet))||available[0];
      if(!wallet)throw Error('Reconnect the same Devnet wallet first.');
      if(!wallet.accounts.length)await wallet.features['standard:connect'].connect();
      const account=wallet.accounts.find(a=>a.address===seat.wallet&&a.chains.includes('solana:devnet'));
      if(!account)throw Error('Reconnect the wallet you played with on Devnet.');
      const prep=await this.request('prepare',{room:id});
      if(rev!==this.version)return;
      if(prep.paid){this.room(prep);return}
      const transaction=Uint8Array.from(atob(prep.transaction),c=>c.charCodeAt(0));
      const [{signedTransaction}]=await wallet.features['solana:signTransaction'].signTransaction({account,transaction,chain:'solana:devnet'});
      const signed=btoa(String.fromCharCode(...signedTransaction));
      const sent=await this.request('send',{room:id,signed});
      sig=sent.signature;

    }
    const result=await this.request('receipt',{room:id,signature:sig});
    if(this.version!==rev)return;
    this.room(result);
    if(!result.paid)this.card.querySelector('#hint').textContent=result.pending?'Pending confirmation. Check again shortly.':'Transfer failed. Please retry.';
  }
}
