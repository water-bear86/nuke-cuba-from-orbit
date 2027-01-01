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

const safeWalletIcon=icon=>typeof icon==='string'&&/^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(icon)?icon:null;
const shortWallet=addr=>addr&&addr.length>10?addr.slice(0,4)+'…'+addr.slice(-4):addr||'';

class ChallengeLobby {
  constructor(home,play){
    this.el=document.getElementById('lobby');this.card=document.getElementById('hillCard');
    this.stake=Stakes.min;
    this.card.addEventListener('click',event=>{
      const button=event.target.closest('.battleboard button,.bbQuick button');
      if(!button||button.disabled)return;
      this.run(rev=>this.fight(button,rev));
    });
    this.play=play;this.home=home;this.version=0;this.actionCount=0;
    this.silentTried=new WeakSet();this.silentPending=0;
    document.getElementById('leaveHill').onclick=home;
  }
  read(key){try{return localStorage.getItem('fudel.pvp.'+key)}catch{return null}}
  save(key,value){try{localStorage.setItem('fudel.pvp.'+key,value)}catch{}}
  // This tab may return from a wallet via a page reload. Only remember the
  // room ID, never a signature, payment approval or automatic signing intent.
  waitingRoom(id){
    try{
      const key='fudel.pvp.waiting';
      if(id===undefined)return sessionStorage.getItem(key);
      if(id)sessionStorage.setItem(key,id);
      else sessionStorage.removeItem(key);
    }catch{}
  }
  hide(playing=false){
    // Keep the room bookmark while a funded game occupies the screen.
    // A reload can then reopen this exact room and resume its issued pitch.
    if(!playing)this.waitingRoom(null);
    this.stopFollowing?.();
    this.closeSignIn?.();
    this.stopWatching?.();
    this.stopIdentity?.();
    this.version++;clearTimeout(this.timer);clearInterval(this.clock);this.el.hidden=true;
    if(location.search.includes('duel=')||location.search.includes('pvp='))history.replaceState(null,'',location.pathname);
  }
  async request(action,data={}){
    const rev=this.version,actionCount=this.actionCount;
    if(!this.token){
      this.token=this.read('token')||Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
      this.save('token',this.token);
    }
    const body=JSON.stringify({action,...data,...(data.mode==='sol'?{network:'solana:mainnet'}:{})});
    const live=action==='pitch'||action==='swing',sent=performance.now();
    const response=await fetch('/api/pvp',{method:'POST',headers:{'Content-Type':'application/json','X-Player':this.token},
      body,signal:AbortSignal.timeout(live?4000:16000)});
    const arrived=performance.now();
    const value=await response.json().catch(()=>({error:'PvP needs the online server.'}));
    if(!response.ok||value.error){
      const busy=response.status===409&&(value.code==='PVP_BUSY'||value.error==='Someone else just finished. Retry.');
      const message=busy?'The match is updating. Check the board before trying again.':value.error;
      throw Object.assign(Error(message||'Connection failed. Try again.'),{status:response.status,busy});
    }
    if(this.version===rev&&this.actionCount===actionCount){
      if(value.time)this.offset=value.time-Date.now();
      const incoming=Number(response.headers?.get?.('X-Pvp-Received'));
      const outgoing=Number(response.headers?.get?.('X-Pvp-Sent'));
      // Exclude time spent processing the move and writing the match. A
      // nearby low-latency request predicts when the next swing will arrive
      // at the referee. This estimate only controls the animation.
      const rtt=arrived-sent-(outgoing-incoming);
      if(incoming>0&&outgoing>=incoming&&rtt>=-2&&rtt<4000){
        const samples=(this.pitchClock||[]).filter(s=>arrived-s.at<20000).slice(-5);
        samples.push({rtt,at:arrived,offset:incoming-sent});
        this.pitchClock=samples;
      }
    }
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
  activeSession(session=this.info?.session){
    return session&&(session.until===undefined||session.until>Date.now()+(this.offset||0))?session:null;
  }
  identityAccount(expected){
    const wallets=this.wallets();
    const mainnet=w=>(w?.accounts||[]).filter(a=>a.chains.includes('solana:mainnet'));
    const preferred=wallets.includes(this.preferredWallet)?this.preferredWallet:null;
    const remembered=expected&&this.read('provider');
    const matches=wallets.filter(w=>expected&&mainnet(w).some(a=>a.address===expected));
    // A provider name is a hint only. Never change a pinned signing address.
    // A deliberate picker choice overrides discovery until it is disconnected.
    const explicit=preferred&&this.providerChoice?.provider===preferred&&this.providerChoice.wallet===expected;
    const provider=explicit?preferred:
      matches.find(w=>w===preferred)||matches.find(w=>w.name===remembered)||matches[0]||
      preferred||wallets.find(w=>w.name===remembered)||wallets.find(w=>mainnet(w).length)||wallets[0];
    const accounts=mainnet(provider);
    const selected=expected||this.card.querySelector('#boardAccount')?.value||this.selectedAddress;
    const account=accounts.find(a=>a.address===selected)||accounts[0];
    return {provider,address:account?.address,wallets};
  }
  renderIdentity(){
    const line=this.card.querySelector('#pvpIdentity');
    if(!line)return;
    const session=this.activeSession(),wallet=session?.wallet;
    const match=this.identityRoom;
    const seatWallet=match?.mode==='sol'&&[0,1].includes(match.seat)?match.players?.[match.seat]?.wallet:null;
    const pinned=seatWallet||wallet;
    const {provider,address,wallets}=this.identityAccount(pinned);
    const different=wallet&&address&&wallet!==address;
    const wrongMatch=seatWallet&&seatWallet!==(wallet||address);
    const onBoard=!match;
    const loading=!this.info;
    line.dataset.state=different||wrongMatch?'mismatch':session?'signed-in':'signed-out';
    line.dataset.context=onBoard?'board':'room';
    line.replaceChildren();
    const add=(parent,tag,text,cls)=>{
      const node=document.createElement(tag);
      if(cls)node.className=cls;
      if(text!==undefined)node.textContent=text;
      parent.append(node);
      return node;
    };
    const row=add(line,'div',undefined,'idBar');
    const infoCol=add(row,'div',undefined,'idMeta');
    const topLine=add(infoCol,'div',undefined,'idTitle');
    add(topLine,'strong',session?'Signed in · @'+session.name:loading?'Checking sign-in…':'Signed out');
    if(pinned&&wallets.length>1&&!onBoard){
      const picker=add(topLine,'select',undefined,'idSelect');
      picker.id='pvpProvider';picker.setAttribute('aria-label','Signing wallet provider');
      wallets.forEach((w,i)=>picker.add(new Option(w.name,String(i))));
      picker.selectedIndex=wallets.indexOf(provider);
      picker.onchange=()=>{
        const chosen=wallets[picker.selectedIndex];
        if(!picker.isConnected||!chosen)return;
        if(this.busy!==this.version){
          this.preferredWallet=chosen;
          this.providerChoice={provider:chosen,wallet:pinned};
        }
        this.renderIdentity();
      };
    }else if(provider?.name&&(session||!onBoard)){
      const badge=add(topLine,'span',undefined,'idProvider');
      const iconUrl=safeWalletIcon(provider.icon);
      if(iconUrl){
        const img=document.createElement('img');
        img.src=iconUrl;img.alt='';img.className='idWalletIcon';
        badge.append(img);
      }
      badge.append(document.createTextNode(provider.name));
    }
    const displayed=wallet||(!onBoard?address:null);
    const actions=add(row,'div',undefined,'idActions');
    if(displayed){
      const addrRow=add(infoCol,'div',undefined,'idAddrRow');
      const code=add(addrRow,'code',onBoard&&!different&&!wrongMatch?shortWallet(displayed):displayed);
      code.title=displayed;code.dataset.address=displayed;
      const copy=add(addrRow,'button','Copy','idCopy');
      copy.type='button';copy.setAttribute('aria-label',wallet?'Copy signed-in wallet address':'Copy selected wallet address');
      copy.onclick=async()=>{
        try{await navigator.clipboard.writeText(displayed);copy.textContent='Copied';setTimeout(()=>{if(copy.isConnected)copy.textContent='Copy'},1400)}
        catch{
          if(!code.isConnected)return;
          const selection=window.getSelection(),range=document.createRange();
          range.selectNodeContents(code);selection.removeAllRanges();selection.addRange(range);
          copy.textContent='Selected';
        }
      };
    }
    if(session){
      if(this.info?.enabled&&(onBoard||match?.mode==='sol'&&match?.seat===-1)){
        const edit=add(actions,'button','Edit','idBtn');
        edit.id='editPlayerName';edit.type='button';edit.setAttribute('aria-label','Edit player name');
        edit.onclick=()=>this.openNameEditor(onBoard?()=>this.board():()=>this.configure(match));
      }
      if(onBoard){
        const out=add(actions,'button','Sign out','idBtn idOut');
        out.id='quickDisconnect';out.type='button';
        out.onclick=()=>this.run(async rev=>this.signOut(rev));
      }
    }else if(!loading&&this.info?.enabled&&(onBoard||match?.mode==='sol'&&match?.seat===-1)){
      const connect=add(actions,'button','Connect wallet','idConnect');
      connect.id='quickConnect';connect.type='button';
      connect.onclick=()=>this.openSignIn({title:'CONNECT WALLET'});
    }
    if(different)add(line,'small','Wallet switched to '+address+'. Switch back or sign out.','idAlert');
    if(wrongMatch)add(line,'small','This match uses '+seatWallet+'. Use that wallet to sign.','idAlert');
    else if(wallet&&!address&&!this.silentPending)add(line,'small','Reconnect this account in your wallet to sign.','idAlert');
    if(session?.recoveryOnly)add(line,'small','Recovery only. Sign out and reconnect after topping up to play.','idAlert');
  }
  async signOut(rev){
    const provider=this.preferredWallet||this.identityAccount(this.activeSession()?.wallet).provider;
    const fresh=await this.request('offline',{mode:'sol'});
    this.save('signedOut','1');
    try{await provider?.features?.['standard:disconnect']?.disconnect?.()}catch{}
    if(rev===this.version){this.preferredWallet=null;this.info=fresh;this.board()}
  }
  async trySilentReconnect(expectedWallet){
    if(this.read('signedOut')==='1')return;
    const remembered=this.read('provider');
    if(!expectedWallet&&!remembered)return;
    const all=this.wallets();
    const ordered=[
      ...all.filter(w=>w===this.preferredWallet||w.name===remembered),
      ...all.filter(w=>w!==this.preferredWallet&&w.name!==remembered)
    ];
    const candidates=ordered.filter(w=>{
      if(this.silentTried.has(w))return false;
      const mainnet=(w.accounts||[]).filter(a=>a.chains.includes('solana:mainnet'));
      if(expectedWallet)return !mainnet.some(a=>a.address===expectedWallet);
      return !mainnet.length;
    });
    if(!candidates.length)return;
    this.silentPending++;
    try{
      for(const w of candidates){
        this.silentTried.add(w);
        const found=await this.connect(w,expectedWallet,{silentOnly:true});
        if(found){
          this.preferredWallet=w;
          this.selectedAddress=found.address;
          break;
        }
      }
    }finally{
      this.silentPending=Math.max(0,this.silentPending-1);
      this.renderIdentity();
    }
  }
  watchIdentity(room){
    this.identityRoom=room;
    const line=document.createElement('div');
    line.id='pvpIdentity';line.setAttribute('aria-live','polite');
    this.card.querySelector('h2').after(line);
    const rev=this.version,refresh=()=>{if(this.version===rev)this.renderIdentity()};
    let unwatch=[];
    const watch=()=>{
      unwatch.forEach(off=>off?.());
      // The signed-out picker already subscribes to its selected provider.
      unwatch=this.card.querySelector('#boardWallet')?[]:this.wallets().map(w=>
        w.features?.['standard:events']?.on('change',refresh));
      const active=this.activeSession();
      if(this.autoReconnect&&(active||this.read('provider')))this.trySilentReconnect(active?.wallet);
      refresh();
    };
    window.addEventListener('duel-wallets-changed',watch);watch();
    const until=this.info?.session?.until;
    const expiry=until&&this.activeSession()&&setTimeout(()=>{
      if(rev!==this.version||this.activeSession())return;
      if(this.busy!==rev&&this.card.querySelector('.bbIdentity'))this.board();
      else if(this.busy!==rev&&room?.mode==='sol'&&this.card.querySelector('.nameSlot'))this.configure(room);
      else refresh();
    },Math.max(0,until-Date.now()-(this.offset||0))+1);
    this.stopIdentity=()=>{
      clearTimeout(expiry);unwatch.forEach(off=>off?.());
      window.removeEventListener('duel-wallets-changed',watch);
      this.stopIdentity=null;
    };
  }
  show(title,body,buttons=[],room=null){
    const oldChat=this.card.querySelector('.chatInput');
    if(oldChat){
      this.chatDraft=oldChat.value;
      this.chatFocus=document.activeElement===oldChat;
      this.chatSelection=this.chatFocus?[oldChat.selectionStart,oldChat.selectionEnd]:null;
      this.chatScroll=this.card.querySelector('.chatMessages')?.scrollTop;
    }else this.chatFocus=false;
    this.stopFollowing?.();
    this.closeSignIn?.();
    this.stopWatching?.();
    this.stopIdentity?.();
    clearTimeout(this.timer);clearInterval(this.clock);this.version++;this.el.hidden=false;
    this.card.classList.remove('isBoard');
    this.card.innerHTML='<h2>'+title+'</h2>'+body+'<div id="actions"></div><p role="status" id="hint"></p>';
    this.watchIdentity(room);
    const actionsEl=this.card.querySelector('#actions');
    const secondary=[];
    for(const [text,fn,style='small'] of buttons){
      const b=document.createElement('button');
      b.className=style;b.textContent=text;
      b.onclick=()=>this.run(fn);
      if(style==='play')actionsEl.append(b);
      else secondary.push(b);
    }
    if(secondary.length){
      if(actionsEl.querySelector('.play')){
        const row=document.createElement('div');
        row.className='actionRow';
        row.append(...secondary);
        actionsEl.append(row);
      }else actionsEl.append(...secondary);
    }
    this.el.scrollTop=0;
  }
  async run(fn){
    if(this.busy===this.version)return;
    this.actionCount++;
    const rev=this.version,session=this.info?.session;this.busy=rev;
    const buttons=this.card.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)');
    const hint=this.card.querySelector('#boardStatus')||this.card.querySelector('#hint');
    buttons.forEach(b=>b.disabled=true);hint.textContent='';
    try{await fn(rev)}
    catch(e){
      if(rev===this.version){
        // A sign-in may succeed even when the next stake or join fails.
        // Update controls without replaying the action or losing the error.
        if(this.info?.session!==session){
          if(this.card.querySelector('.bbQuick'))this.board();
          else if(this.identityRoom&&this.card.querySelector('.nameSlot'))this.configure(this.identityRoom);
        }
        this.renderIdentity();
        this.progress(e.message||'Try again.');
      }
    }
    finally{if(this.busy===rev)this.busy=null;buttons.forEach(b=>b.disabled=false)}
  }
  open(code=''){
    if(!/^[a-f0-9]{24}$/.test(code))code='';
    this.autoReconnect=true;
    this.show('PvP','<p>Calling the dugout…</p>',[['Retry',()=>this.open(code)],['Title screen',this.home]]);
    this.run(async rev=>{
      let info=await this.initialView(rev);
      if(rev!==this.version)return;
      const session=this.activeSession(info.session??null);
      const waiting=this.waitingRoom();
      const mine=waiting&&(!code||code===waiting)&&info.own?.find(r=>r.id===waiting);
      if(mine&&this.canResume(mine,session,info)){
        this.info=info;
        return this.resumePaid(mine,rev);
      }
      if(!code&&info.enabled&&session&&!session.recoveryOnly&&!info.me){
        try{info=await this.request('heartbeat',{mode:'sol'})}
        catch(e){if(!e.busy)throw e} // Keep the lobby visible until the next presence check.
      }
      if(rev!==this.version)return;
      this.info=info;
      this.trySilentReconnect(session?.wallet);
      this.renderIdentity();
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
    let failures=0,notice='',reading=false;
    const wake=event=>{
      if(event.type==='pageshow'&&!event.persisted)return;
      if(document.hidden||reading||rev!==this.version||this.busy===rev)return;
      clearTimeout(this.timer);
      poll();
    };
    this.stopFollowing=()=>{
      document.removeEventListener('visibilitychange',wake);
      window.removeEventListener('pageshow',wake);
      window.removeEventListener('online',wake);
      clearTimeout(this.timer);
      this.stopFollowing=null;
    };
    document.addEventListener('visibilitychange',wake);
    window.addEventListener('pageshow',wake);
    window.addEventListener('online',wake);
    const poll=async()=>{
      if(rev!==this.version||reading)return;
      if(!document.hidden&&this.busy!==rev){
        reading=true;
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
              this.stopFollowing?.();
              clearInterval(this.clock);
              hint.textContent=e.message;
              return;
            }
            failures++;
            if((!hint.textContent||hint.textContent===notice)&&!this.card.querySelector('.nameSlot input:focus')&&!this.signInOpen){
              notice=e.busy?'Updating match…':'Reconnecting…';
              hint.textContent=notice;
            }
          }
        }finally{reading=false}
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
    const pickLabel=picker.querySelector('.pickLabel');
    const value=pickLabel.querySelector('strong'),hint=picker.querySelector('#stakeHelp');
    let pickRow=picker.querySelector('.pickRow');
    if(!pickRow){
      pickRow=document.createElement('div');
      pickRow.className='pickRow';
      pickLabel.before(pickRow);
      pickRow.append(pickLabel);
    }
    let winOut=pickRow.querySelector('.pickWin');
    if(!winOut){
      winOut=document.createElement('span');
      winOut.className='pickWin';
      pickRow.append(winOut);
    }
    const choose=(entry,custom)=>{
      label.hidden=!custom;
      for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.stake===(custom?'custom':String(entry))));
      const ok=Stakes.valid(entry);
      input.setAttribute('aria-invalid',String(!ok));hint.hidden=ok;
      value.textContent=ok?Stakes.format(entry)+' SOL':'…';
      winOut.textContent=ok?'Win '+Stakes.format(Stakes.terms(entry).prize)+' SOL':'';
      if(ok)this.stake=entry;
      Battleboard.setStake(this.card,ok?entry:null);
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
  payoutRules(terms){return Orbital.call('rooms.payouts',terms)}
  async refreshBoard(){
    const now=Date.now()+(this.offset||0);
    const session=this.activeSession();
    if(this.info.enabled&&session&&!session.recoveryOnly&&(!this.info.me||this.info.me.until-now<50000))
      return this.request('heartbeat',{mode:'sol'});
    return this.request('lobby');
  }
  attachChat(data,anchor){
    const section=document.createElement('section');
    section.className='lobbyChat';section.setAttribute('aria-label','Dugout chat');
    section.innerHTML='<div class="chatHead"><h3>Dugout chat</h3><span>LIVE FROM THE HILL</span></div>'+
      '<ol class="chatMessages" role="log" aria-label="Recent messages" aria-live="polite" aria-relevant="additions"></ol>'+
      '<form class="chatForm"><input class="chatInput" aria-label="Chat message" maxlength="160" autocomplete="off" placeholder="Say something…">'+
      '<button type="submit">SEND</button></form><p class="chatNote"></p><p class="chatStatus" role="status"></p>';
    anchor.append(section);
    const input=section.querySelector('.chatInput');
    input.value=this.chatDraft||'';
    input.oninput=()=>{this.chatDraft=input.value;this.updateChatControls()};
    section.querySelector('form').onsubmit=event=>{event.preventDefault();this.sendChat()};
    this.renderChat(data);
    if(this.chatFocus&&!document.hidden){
      input.focus({preventScroll:true});
      if(this.chatSelection)input.setSelectionRange(...this.chatSelection);
    }
    this.chatFocus=false;
  }
  updateChatControls(){
    const root=this.card.querySelector('.lobbyChat');if(!root)return;
    const session=this.activeSession();
    const input=root.querySelector('.chatInput');
    input.disabled=!session||!!this.chatSending;
    input.placeholder=session?'Say something…':'Connect a wallet to chat';
    root.querySelector('button').disabled=!session||!!this.chatSending||input.value.trim().length<2;
    root.querySelector('.chatNote').textContent=session?'Posting as '+session.name+' · 160 characters max':'Read along. Connect a wallet to join in.';
    root.querySelector('.chatStatus').textContent=this.chatStatus||'';
  }
  renderChat(data){
    if(data?.messages)this.chatMessages=data.messages;
    const root=this.card.querySelector('.lobbyChat');if(!root)return;
    const list=root.querySelector('.chatMessages'),messages=this.chatMessages||[];
    const revision=messages.map(m=>m.id).join(':');
    if(list.dataset.revision!==revision){
      const bottom=list.scrollHeight-list.scrollTop-list.clientHeight<32;
      const old=list.dataset.revision?.split(':').filter(Boolean)||[];
      const append=old.length>0&&old.length<=messages.length&&old.every((id,i)=>messages[i].id===id);
      if(!append)list.replaceChildren();
      if(!messages.length){
        const empty=document.createElement('li');empty.className='chatEmpty';
        empty.textContent='Quiet in the dugout. First one up?';list.append(empty);
      }
      for(const m of append?messages.slice(old.length):messages){
        const row=document.createElement('li');
        const name=document.createElement('strong');name.textContent=m.name;
        const time=document.createElement('time');time.dateTime=new Date(m.at).toISOString();
        time.textContent=new Date(m.at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
        const body=document.createElement('span');body.textContent=m.text;
        row.append(name,time,body);list.append(row);
      }
      list.dataset.revision=revision;
      if(bottom||this.chatScroll===undefined)list.scrollTop=list.scrollHeight;
      else list.scrollTop=this.chatScroll;
      this.chatScroll=undefined;
    }
    this.updateChatControls();
  }
  async sendChat(){
    const input=this.card.querySelector('.chatInput');
    if(!input||this.chatSending)return;
    const text=input.value.trim();
    if(text.length<2)return;
    const nonce=Array.from(crypto.getRandomValues(new Uint8Array(8)),x=>x.toString(16).padStart(2,'0')).join('');
    this.chatSending=true;this.chatStatus='Sending…';this.updateChatControls();
    try{
      const result=await this.request('chat',{text,nonce});
      this.chatDraft='';this.chatStatus='Sent';
      const current=this.card.querySelector('.chatInput');if(current)current.value='';
      this.renderChat(result.chat);
    }catch(error){this.chatStatus=error.message||'Message failed. Try again.'}
    finally{this.chatSending=false;this.updateChatControls()}
  }
  board(){
    this.waitingRoom(null);
    if(this.info.session&&!this.activeSession())this.info={...this.info,session:null,me:null};
    const info=this.info,last=this.read('last');
    const plan=Orbital.call('rooms.navigation',{info,last,stake:this.stake});
    const actions={
      last:()=>this.open(last),free:()=>this.configure(),
      practice:rev=>this.start('hill','free',null,rev),
      receipts:()=>this.matches('RESULTS',info.latest),rules:()=>this.rules()
    };
    const liveLink=!info.enabled&&location.hostname.endsWith('.vercel.app')?
      '<p class="note">For SOL matches, both players must use the <a href="https://www.nukecubafromorbit.com/?pvp=board">live Battleboard</a>.</p>':'';
    this.show('KING OF THE HILL',liveLink+plan.body+Battleboard.render({...info,stake:this.stake}),
      plan.buttons.map(([action,label,style])=>[label,actions[action],style]));
    this.card.classList.add('isBoard');
    // Consolidate wallet sign-in and account controls into the top #pvpIdentity bar + sign-in sheet.
    const quick=this.card.querySelector('.bbQuick');
    if(quick){
      quick.querySelectorAll('.bbAccess,#boardAccount,#accountHelp').forEach(node=>node.remove());
      if(!quick.querySelector('button'))quick.classList.add('bbQuickEmpty');
    }
    this.card.querySelectorAll('.nameSlot').forEach(node=>node.remove());
    // Arrange the board into a top header bar + 2-column arcade command deck
    // while preserving DOM order (.throne before .battleboard).
    const h2=this.card.querySelector('h2'),idBar=this.card.querySelector('#pvpIdentity');
    const throne=this.card.querySelector('.throne'),hillNote=this.card.querySelector('.hillNote');
    const stakes=this.card.querySelector('.stakes'),boardEl=this.card.querySelector('.battleboard');
    if(h2&&idBar){
      const head=document.createElement('header');
      head.className='lobbyHead';
      h2.before(head);
      head.append(h2,idBar);
    }
    if(throne&&boardEl){
      const deck=document.createElement('div');
      deck.className='lobbyDeck';
      const hillCol=document.createElement('div');
      hillCol.className='lobbyHill';
      const arenaCol=document.createElement('div');
      arenaCol.className='lobbyArena';
      throne.before(deck);
      hillCol.append(throne);
      const throneNote=throne.querySelector('.note');
      if(throneNote)throne.append(throneNote);
      if(hillNote)throne.append(hillNote);
      if(stakes||quick){
        const playDeck=document.createElement('section');
        playDeck.className='playDeck';
        playDeck.setAttribute('aria-label','Match setup');
        if(stakes)playDeck.append(stakes);
        if(quick)playDeck.append(quick);
        arenaCol.append(playDeck);
      }
      arenaCol.append(boardEl);
      deck.append(hillCol,arenaCol);
      this.attachChat(info.chat,arenaCol);
    }
    this.bindPicker();
    this.clock=setInterval(()=>Battleboard.tick(this.card,Date.now()+(this.offset||0)),500);
    this.follow(null,async (rev,count=this.actionCount)=>{
      const fresh=await this.refreshBoard();
      if(this.version!==rev||this.busy===rev||this.actionCount!==count||this.signInOpen)return;
      this.info=fresh;
      this.renderChat(fresh.chat);
      if(this.card.querySelector('input:focus:not(.chatInput),select:focus,input[aria-invalid="true"]')&&
        fresh.session?.wallet===info.session?.wallet&&fresh.session?.name===info.session?.name)return;
      if(Orbital.call('rooms.changed',{previous:info,fresh})){
        const scroll=this.el.scrollTop;
        this.board();
        this.el.scrollTop=scroll;
      }
    },info.own?.some(r=>['open','sign','confirm'].includes(r.phase))?2000:4500);
  }
  canResume(row,session=this.activeSession(),info=this.info){
    return !!(row?.splitProgram&&row.splitProgram===info?.splitProgram&&session?.wallet&&
      !row.recovered&&[0,1].includes(row.seat)&&['sign','play'].includes(row.phase)&&
      ['pending','paid'].includes(row.entryStates?.[row.seat]));
  }
  async resumePaid(row,rev){
    const wallet=this.activeSession()?.wallet;
    const data=await this.request('status',{room:row.id,mode:'sol'});
    if(this.version!==rev)return;
    // Only the server can establish the seat and payment. A stale board row
    // cannot sign a transaction or start a different match.
    if(data.id!==row.id||data.mode!=='sol'||data.splitProgram!==row.splitProgram||
      data.seat!==row.seat||data.terms?.entry!==row.terms?.entry||data.recovered||
      data.players?.[row.seat]?.wallet!==wallet||this.activeSession()?.wallet!==wallet){
      this.waitingRoom(null);
      throw Error('Match changed. Reopen the Battleboard.');
    }
    const intent=this.canResume(data)?{id:row.id,stake:row.terms.entry,wallet,approved:true,resume:true}:null;
    return this.next(data,intent);
  }
  async fight(button,rev){
    const plan=Orbital.call('rooms.fight',{info:this.info,button:button.id,dataset:{...button.dataset}});
    switch(plan.action){
      case 'disconnect':return this.signOut(rev);
      case 'connect':
        this.openSignIn({title:'CONNECT WALLET'});
        return;
      case 'decline':return this.cancel(plan,rev);
      case 'resumeEntry':{
        const offer=plan.room,session=this.activeSession();
        if(!session)return this.open(offer.id);
        const current=await this.request('status',{mode:'sol',room:offer.id});
        if(this.version!==rev)return;
        if(current.mode!=='sol'||current.id!==offer.id||current.seat!==offer.seat||
            current.terms?.entry!==offer.terms.entry||current.splitProgram!==offer.splitProgram||current.recovered||
            current.players?.[current.seat]?.wallet!==session.wallet||
            this.activeSession()?.wallet!==session.wallet)
          throw Error('Entry changed. Refresh the match before signing.');
        const intent=current.phase==='sign'&&current.signed===false?
          {id:current.id,stake:offer.terms.entry,wallet:session.wallet}:undefined;
        return this.room(current,intent);
      }
      case 'open':{
        const mine=this.info.own?.find(r=>r.id===plan.id);
        if(this.canResume(mine))return this.resumePaid(mine,rev);
        return this.open(plan.id);
      }
      default:return this.start(plan.action,'sol',plan.room,rev,plan.target);
    }
  }
  matches(title,list){
    this.show(title,'<p>Entry per player · Mainnet only</p>',
      [...list.map(x=>[Stakes.format(x.terms.entry)+' SOL · '+x.names.join(' vs ')+(x.bid?' ★':''),()=>this.open(x.id),'small alt']),['Back',()=>this.open()]]);
  }
  rules(){
    const splitProgram=this.info?.splitProgram;
    this.show('THE RULES',Orbital.call('rooms.rules',splitProgram?{stake:this.stake,splitProgram}:this.stake),[['Back to hill',()=>this.open()]]);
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
  openNameEditor(back){
    const session=this.activeSession();
    if(!session||!this.info?.enabled)return;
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
    edit.onclick=event=>{event.stopPropagation();this.openNameEditor(back)};
    slot.append(edit);
  }
  openSignIn({title='CONNECT WALLET',subtitle='Sign-in only. No transfer.',reRender=true,onSignedIn}={}){
    this.closeSignIn?.();
    const rev=this.version;
    const backdrop=document.createElement('div');
    backdrop.id='walletBackdrop';
    backdrop.innerHTML=`<section id="walletSheet" role="dialog" aria-modal="true" aria-labelledby="wsTitle">
      <div class="wsHead"><h3 id="wsTitle"></h3><button type="button" class="wsClose" aria-label="Close">×</button></div>
      <p class="wsSub"></p>
      <div class="wsField">
        <div class="wsLabelRow"><label for="wsHandle">Player handle</label><span class="wsHint">2–12 letters, numbers or _</span></div>
        <input id="wsHandle" maxlength="12" autocomplete="off" autocapitalize="none" spellcheck="false">
      </div>
      <div class="wsWallets"></div>
      <div class="wsAccounts" hidden></div>
      <div class="wsStatus" role="status" aria-live="polite"></div>
      <div class="wsAlt" hidden></div>
    </section>`;
    backdrop.querySelector('#wsTitle').textContent=title;
    backdrop.querySelector('.wsSub').textContent=subtitle;
    const handleInput=backdrop.querySelector('#wsHandle');
    handleInput.value=this.read('name')||'Slugger'+Math.floor(Math.random()*900+100);
    this.save('name',handleInput.value);
    const walletsBox=backdrop.querySelector('.wsWallets');
    const accountsBox=backdrop.querySelector('.wsAccounts');
    const statusBox=backdrop.querySelector('.wsStatus');
    const altBox=backdrop.querySelector('.wsAlt');
    const closeBtn=backdrop.querySelector('.wsClose');
    let signing=false,selectedProvider=this.preferredWallet||null,selectedAddr=this.selectedAddress||null,unsubs=[];
    const setStatus=(text,kind='')=>{
      statusBox.textContent=text||'';
      statusBox.dataset.kind=kind;
    };
    const showFreeEscape=()=>{
      altBox.replaceChildren();
      altBox.hidden=false;
      const freeBtn=document.createElement('button');
      freeBtn.type='button';freeBtn.className='wsFreeBtn';
      freeBtn.textContent='Play Free 1v1';
      freeBtn.onclick=()=>{close(true);this.configure()};
      altBox.append(freeBtn);
    };
    const validateHandle=()=>{
      const val=handleInput.value.trim();
      const ok=/^[A-Za-z0-9_]{2,12}$/.test(val);
      handleInput.setAttribute('aria-invalid',String(!ok));
      return ok?val:null;
    };
    handleInput.oninput=()=>{
      this.save('name',handleInput.value);
      validateHandle();
      if(!signing&&statusBox.dataset.kind==='error')setStatus('');
    };
    let resolveWait;
    const done=new Promise(r=>{resolveWait=r});
    const close=(cancelled=false)=>{
      if(signing&&!cancelled)return;
      unsubs.forEach(off=>off?.());unsubs=[];
      window.removeEventListener('duel-wallets-changed',renderWallets);
      window.removeEventListener('keydown',onKey);
      backdrop.remove();
      this.signInOpen=false;
      this.closeSignIn=null;
      resolveWait?.(null);
      resolveWait=null;
    };
    const onKey=e=>{if(e.key==='Escape'&&!signing)close()};
    closeBtn.onclick=()=>{if(!signing)close()};
    backdrop.onclick=e=>{if(e.target===backdrop&&!signing)close()};
    const attemptSignIn=async(w,forcedAddress)=>{
      if(signing||rev!==this.version)return;
      const name=validateHandle();
      if(!name){
        handleInput.focus();
        setStatus('Use 2 to 12 letters, numbers or underscores.','error');
        return;
      }
      signing=true;
      altBox.hidden=true;
      backdrop.querySelectorAll('button,input').forEach(el=>el.disabled=true);
      try{
        this.preferredWallet=w;
        const mainnet=list=>(list||[]).filter(a=>a.chains.includes('solana:mainnet'));
        let pool=mainnet(w.accounts);
        let account=forcedAddress?pool.find(a=>a.address===forcedAddress):
          pool.find(a=>a.address===selectedAddr&&a.address!==this.info?.feeWallet)||pool.find(a=>a.address!==this.info?.feeWallet);
        if(!account){
          const silentFound=await this.connect(w,forcedAddress,{silentOnly:true});
          if(rev!==this.version||!backdrop.isConnected)return;
          if(silentFound&&silentFound.address!==this.info?.feeWallet){
            account=silentFound;
          }else{
            setStatus('Connecting to '+w.name+'…','progress');
            const res=await w.features['standard:connect'].connect();
            if(rev!==this.version||!backdrop.isConnected)return;
            pool=mainnet(res?.accounts||w.accounts);
            if(!pool.length)throw Error('Switch '+w.name+' to Solana Mainnet, then try again.');
            const eligible=pool.filter(a=>a.address!==this.info?.feeWallet);
            if(!eligible.length)throw Error('The fee wallet cannot play. Switch accounts in '+w.name+', then try again.');
            account=forcedAddress?eligible.find(a=>a.address===forcedAddress):
              eligible.find(a=>a.address===selectedAddr)||eligible[0];
            if(!account)throw Error('Selected account is unavailable in '+w.name+'.');
          }
        }
        if(account.address===this.info?.feeWallet)
          throw Error('The fee wallet cannot play. Switch accounts in '+w.name+', then try again.');
        this.selectedAddress=account.address;
        selectedAddr=account.address;
        const nonce=this.info?.nonce||(await this.request('lobby')).nonce;
        if(rev!==this.version||!backdrop.isConnected)return;
        setStatus('Approve sign-in in '+w.name+'…','progress');
        const time=Math.floor(Date.now()+(this.offset||0));
        const message=new TextEncoder().encode('nukecubafromorbit.com\nSign in for Mainnet PvP. No transfer.\n'+nonce+'\n'+time);
        const [{signature}]=await w.features['solana:signMessage'].signMessage({account,message});
        if(rev!==this.version||!backdrop.isConnected)return;
        if(w.accounts?.length&&!w.accounts.some(a=>a.address===account.address&&a.chains.includes('solana:mainnet')))
          throw Error('Wallet account changed during sign-in. Try again.');
        setStatus('Checking balance…','progress');
        const login={wallet:account.address,time,signature:btoa(String.fromCharCode(...signature))};
        const info=await this.request('presence',{mode:'sol',name,login});
        if(rev!==this.version||!backdrop.isConnected)return;
        if(info.session?.wallet!==login.wallet)throw Error('Could not verify session. Try again.');
        if(w.name)this.save('provider',w.name);
        this.save('signedOut','');
        this.save('name',info.session.name);
        this.providerChoice=null;
        this.info=info;
        const session=info.session;
        signing=false;
        const finish=resolveWait;resolveWait=null;
        close(true);
        if(rev===this.version){
          if(reRender&&this.card.querySelector('.battleboard'))this.board();
          else if(reRender&&this.identityRoom&&this.identityRoom.seat===-1)this.configure(this.identityRoom);
          else this.renderIdentity();
        }
        finish?.(session);
        onSignedIn?.(session);
      }catch(e){
        signing=false;
        if(!backdrop.isConnected)return;
        backdrop.querySelectorAll('button,input').forEach(el=>{
          if(!el.dataset.disabledReason)el.disabled=false;
        });
        const msg=e?.message||'Sign-in failed. Try again.';
        const friendly=/reject|declin|cancel|denied/i.test(msg)?'Sign-in canceled. Pick a wallet to try again.':msg;
        setStatus(friendly,'error');
        if(/Insufficient SOL/i.test(msg))showFreeEscape();
      }
    };
    const renderAccounts=w=>{
      accountsBox.replaceChildren();
      const eligible=(w?.accounts||[]).filter(a=>a.chains.includes('solana:mainnet'));
      if(eligible.length<2){accountsBox.hidden=true;return}
      accountsBox.hidden=false;
      const lbl=document.createElement('div');
      lbl.className='wsLabel';lbl.textContent='Choose account in '+w.name;
      accountsBox.append(lbl);
      const list=document.createElement('div');
      list.className='wsAccountList';
      for(const a of eligible){
        const blocked=a.address===this.info?.feeWallet;
        const btn=document.createElement('button');
        btn.type='button';btn.className='wsAccountBtn';
        if(blocked){btn.disabled=true;btn.dataset.disabledReason='fee'}
        const addr=document.createElement('code');addr.textContent=shortWallet(a.address);addr.title=a.address;
        btn.append(addr);
        const label=blocked?'Fee wallet':a.label;
        if(label){
          const tag=document.createElement('span');
          tag.textContent=label;
          btn.append(tag);
        }
        btn.onclick=()=>attemptSignIn(w,a.address);
        list.append(btn);
      }
      accountsBox.append(list);
    };
    const renderWallets=()=>{
      unsubs.forEach(off=>off?.());unsubs=[];
      walletsBox.replaceChildren();
      const list=this.wallets();
      if(!list.length){
        accountsBox.hidden=true;
        const empty=document.createElement('div');
        empty.className='wsEmpty';
        empty.textContent='No Solana wallet found. Open in Phantom or Solflare, or enable a browser extension.';
        walletsBox.append(empty);
        const url=encodeURIComponent(location.href),ref=encodeURIComponent(location.origin);
        const links=[
          ['Open in Phantom ↗','https://phantom.app/ul/browse/'+url+'?ref='+ref],
          ['Open in Solflare ↗','https://solflare.com/ul/v1/browse/'+url+'?ref='+ref]
        ];
        const row=document.createElement('div');row.className='wsLinks';
        for(const [label,href] of links){
          const a=document.createElement('a');
          a.className='wsDeepLink';a.href=href;a.target='_blank';a.rel='noopener';a.textContent=label;
          row.append(a);
        }
        walletsBox.append(row);
        showFreeEscape();
        return;
      }
      altBox.hidden=true;
      const remembered=this.read('provider');
      if(!selectedProvider||!list.includes(selectedProvider))
        selectedProvider=list.find(w=>w.name===remembered)||list.find(w=>(w.accounts||[]).some(a=>a.chains.includes('solana:mainnet')&&a.address!==this.info?.feeWallet))||list[0];
      for(const w of list){
        const btn=document.createElement('button');
        btn.type='button';btn.className='wsWalletBtn';
        btn.dataset.wallet=w.name;
        const mainnet=(w.accounts||[]).filter(a=>a.chains.includes('solana:mainnet'));
        const avail=mainnet.filter(a=>a.address!==this.info?.feeWallet);
        const blocked=mainnet.length>0&&!avail.length;
        const iconUrl=safeWalletIcon(w.icon);
        if(iconUrl){
          const img=document.createElement('img');img.src=iconUrl;img.alt='';img.className='wsIcon';
          btn.append(img);
        }
        const meta=document.createElement('span');meta.className='wsWalletMeta';
        const nm=document.createElement('b');nm.textContent=w.name;
        meta.append(nm);
        if(avail.length===1){
          const sub=document.createElement('small');sub.textContent=shortWallet(avail[0].address);
          meta.append(sub);
        }else if(avail.length>1){
          const sub=document.createElement('small');sub.textContent=avail.length+' accounts';
          meta.append(sub);
        }else if(blocked){
          const sub=document.createElement('small');sub.textContent='Fee wallet active. Switch accounts.';
          meta.append(sub);
        }
        btn.append(meta);
        btn.onclick=()=>{
          selectedProvider=w;
          if(avail.length>1){
            renderAccounts(w);
            return;
          }
          attemptSignIn(w);
        };
        walletsBox.append(btn);
        unsubs.push(w.features?.['standard:events']?.on('change',()=>{
          if(!signing&&backdrop.isConnected)renderWallets();
        }));
      }
      renderAccounts(selectedProvider);
    };
    window.addEventListener('duel-wallets-changed',renderWallets);
    window.addEventListener('keydown',onKey);
    renderWallets();
    this.el.append(backdrop);
    this.signInOpen=true;
    this.closeSignIn=()=>close(true);
    handleInput.focus();handleInput.select();
    return done;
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
      this.renderIdentity();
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
    account.onchange=()=>{this.selectedAddress=account.value;this.renderIdentity();this.progress('')};
    this.updateAccounts=update;
    this.stopWatching=()=>{
      unsubscribe?.();this.updateAccounts=null;this.stopWatching=null;
      window.removeEventListener('duel-wallets-changed',load);
    };
    window.addEventListener('duel-wallets-changed',load);
    load();
  }
  configure(room=null){
    const plan=Orbital.call('rooms.configure',{room,signedIn:!!this.activeSession()});
    const actions={
      start:rev=>this.start(plan.action,plan.mode,room,rev),
      decline:rev=>this.cancel(room,rev),back:()=>this.open()
    };
    this.show(plan.title,plan.body,plan.buttons.map(([action,label,style])=>[label,actions[action],style]),room);
    if(plan.mode==='sol'){
      this.card.querySelectorAll('#boardWallet,#boardAccount,#accountHelp,.nameSlot').forEach(node=>node.remove());
    }else if(plan.name){
      this.nameBox();
    }
  }
  pitchOffset(){
    const now=performance.now();
    const best=this.pitchClock?.filter(s=>now-s.at<20000).sort((a,b)=>a.rtt-b.rtt)[0];
    return best?.offset??(Date.now()+(this.offset||0)-now);
  }
  async playRequest(action,body){
    const rev=this.version;
    try{return await this.request(action,body)}
    catch(error){
      // The game server keeps each issued pitch and deduplicates swings by
      // pitch ID. Retry only this same payload, including its signature.
      if(rev!==this.version||(!error.busy&&error.status&&error.status!==429&&error.status<500))throw error;
      await new Promise(resolve=>setTimeout(resolve,120));
      if(rev!==this.version)throw error;
      return this.request(action,body);
    }
  }
  async rankedPlay(round){
    if(round.mode!=='sol')return this.play(round);
    const rev=this.version;
    // Load once, never on the time-critical swing request.
    if(round.turnKeys){
      const seatKey=round.turnKeys[round.seat];
      if(!seatKey)throw Error('No signing key for this seat.');
      this.turnSigner=await TurnKey.open(round.players[round.seat]?.wallet,seatKey);
      if(this.version!==rev)return;
    }
    if(typeof document!=='undefined'&&document.hidden)throw Error('Return to this tab to start the game.');
    await this.play({...round,serverOffset:this.pitchOffset()});
  }
  async sendSwing(round,pitch,move){
    const rev=this.version;
    const body={mode:'sol',room:round.id,round:round.round,pitchId:pitch.id,index:pitch.ball.id,move};
    if(round.turnKeys){
      const signer=this.turnSigner;
      if(!signer||signer.publicKey!==round.turnKeys[round.seat])throw Error('Reconnect this match.');
      body.turnSignature=await signer.sign(body.room,body.round,body.index,body.pitchId,move);
    }
    if(this.version!==rev)return;
    return this.playRequest('swing',body);
  }
  async connect(w,expected,{silentOnly=false}={}){
    const fn=w?.features?.['standard:connect']?.connect;
    if(!fn)return null;
    const pick=accounts=>{
      const mainnet=(accounts||[]).filter(a=>a.chains.includes('solana:mainnet'));
      if(expected)return mainnet.find(a=>a.address===expected);
      this.updateAccounts?.(mainnet);
      if(!mainnet.length)return null;
      return mainnet.find(a=>a.address===this.selectedAddress)||mainnet[0];
    };
    try{
      const res=await fn({silent:true});
      const found=pick(res?.accounts||w.accounts);
      if(found||silentOnly)return found||null;
    }catch{
      if(silentOnly)return null;
    }
    const {accounts}=await fn();
    const mainnet=(accounts||[]).filter(a=>a.chains.includes('solana:mainnet'));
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
    const w=expected?this.identityAccount(expected).provider:list[index>=0?index:0];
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
    if(this.version!==rev)return;
    if(w.accounts?.length&&!w.accounts.some(a=>a.address===account.address&&a.chains.includes('solana:mainnet')))
      throw Error('Wallet changed. Reconnect the selected account.');
    this.preferredWallet=w;
    return {wallet:account.address,time,signature:btoa(String.fromCharCode(...signature))};
  }
  async ensureSession(rev,title='CONNECT WALLET'){
    const session=this.activeSession();
    if(session){
      const {address,provider}=this.identityAccount(session.wallet);
      if(!address&&provider){
        const account=await this.connect(provider,session.wallet);
        if(this.version!==rev)return;
        this.renderIdentity();
        if(account?.address===session.wallet)return session;
      }
      if(!address)throw Error('Reconnect the signed-in account in your wallet.');
      if(address!==session.wallet)throw Error('Wallet changed. Switch back or sign out and reconnect.');
      return session;
    }
    return this.openSignIn({title,reRender:false});
  }
  async signIn(rev,name,expected){
    const login=await this.login(this.wallets(),rev,expected);
    if(this.version!==rev)return;
    this.progress('Checking Mainnet balance…');
    const info=await this.request('presence',{mode:'sol',name,login});
    if(this.version!==rev)return;
    if(info.session?.wallet!==login.wallet)throw Error('Please reconnect your wallet.');
    if(this.preferredWallet?.name)this.save('provider',this.preferredWallet.name);
    this.save('signedOut','');
    this.providerChoice=null;
    this.info=info;
    this.renderIdentity();
    return info.session;
  }
  progress(message){
    (this.card.querySelector('#boardStatus')||this.card.querySelector('#hint')).textContent=message;
  }
  async start(action,mode,room,rev,target){
    const sol=mode==='sol',reign=this.info.king?.id;
    const stake=sol?(room?room.terms.entry:this.selectedStake()):undefined;
    const titles={create:'SIGN IN TO MATCH',link:'SIGN IN FOR INVITE',join:'SIGN IN TO JOIN',challenge:'SIGN IN TO CHALLENGE',bid:'SIGN IN FOR SEAT BATTLE'};
    const session=sol?await this.ensureSession(rev,titles[action]||'CONNECT WALLET'):null;
    if(sol&&!session)return;
    if(this.version!==rev)return;
    const name=session?.name||this.playerName();
    if(session?.recoveryOnly)throw Error('Recovery only. Sign out and reconnect after topping up to play.');
    if(sol)this.progress('Checking Mainnet balance…');
    const body={name,mode,stake,room:room?.id,sessionWallet:session?.wallet,reign,target:target?.id};
    if(sol&&action==='link'){
      action='create';
      body.linkOnly=true;
    }else if(sol&&action==='create')body.match=true;
    if(sol&&this.info.turnProof===3&&['create','challenge','bid','join'].includes(action)){
      const signer=await TurnKey.open(session.wallet);
      if(this.version!==rev)return;
      body.turnKey=signer.publicKey;
    }
    let data;
    try{data=await this.request(action,body)}
    catch(e){
      if(sol&&rev===this.version&&(e.busy||!e.status||e.status>=500)){
        // Creation or joining can commit before the response is lost.
        // Reconcile once from the private board, without another mutation
        // or opening a wallet from an ambiguous match result.
        const view=await this.request('lobby').catch(()=>null);
        if(rev!==this.version)return;
        const own=view?.own?.find(row=>['open','sign','play','confirm'].includes(row.phase)&&
          !row.recovered&&row.terms?.entry===stake&&(!room||row.id===room.id));
        if(own&&view.session?.wallet===session.wallet){
          this.info=view;
          this.board();
          return;
        }
      }
      if(sol&&rev===this.version&&e.status===401)this.info={...this.info,session:null,me:null};
      throw e;
    }
    if(this.version!==rev)return;
    if(sol&&(data.terms?.entry!==stake||data.players[data.seat]?.wallet!==session.wallet||
      (room&&room.id!==data.id)))throw Error('Entry changed. Refresh the match.');
    if(!sol&&action!=='hill'&&data.id)this.save('last',data.id);
    if(sol)this.room(data,{id:data.id,stake,wallet:session.wallet});
    else await this.play({...data,target:room?.players[0].score?.feet});
  }
  async cancel(room,rev){
    await this.request('cancel',{room:room.id,mode:'sol'});
    if(rev===this.version)this.open();
  }
  canPromptClaim(room){
    if(room.splitProgram||document.hidden||this.info?.network!=='solana:mainnet'||room.mode!=='sol'||
       room.phase!=='final'||![0,1].includes(room.seat)||room.seat!==room.winner||
       !room.payment||room.paid||room.refunded||room.canRefund||room.claimPending||
       !room.escrow||!(room.terms?.prize>0)||!(room.refundAt>Date.now()+(this.offset||0)))return false;
    const wallet=room.players?.[room.seat]?.wallet;
    return !!wallet&&this.activeSession()?.wallet===wallet&&this.identityAccount(wallet).address===wallet;
  }
  async sign(room,rev,claim=false,automatic=false){
    const wallet=room.players[room.seat].wallet;
    const split=typeof room.splitProgram==='string';
    if(split){
      if(claim||room.mode!=='sol'||room.phase!=='sign'||room.recovered||room.signed!==false||
          room.entryStates?.[room.seat]!=='unpaid'||room.claimPending||
          room.splitProgram!==this.info.splitProgram||!this.info.feeWallet||
          this.activeSession()?.wallet!==wallet)
        throw Error('Check your wallet and refresh the match before paying.');
      if(!(room.refundAt-86_100_000>Date.now()+(this.offset||0)))
        throw Error('Funding closed. Refresh the match.');
    }
    const w=this.identityAccount(wallet).provider;
    if(!w||this.info.network!=='solana:mainnet')throw Error('Reconnect your Mainnet wallet.');
    const connected=w.accounts.find(x=>x.address===wallet&&x.chains.includes('solana:mainnet'));
    if(!connected&&w.accounts.length)throw Error('Switch to the wallet that entered this match.');
    if(automatic&&!connected)return;
    const account=connected||await this.connect(w,wallet);
    if(account?.address!==wallet)throw Error('Use the same wallet that entered this match.');
    if(this.version!==rev)return;
    if(!claim)this.card.querySelector('#hint').textContent=split?'Checking your payment…':'Checking both balances…';
    const offer=await this.request(claim?'prepareClaim':'preflight',{room:room.id,mode:'sol',blockhash:split?undefined:room.fundingId});
    if(this.version!==rev)return;
    if(offer.splitProgram!==room.splitProgram)throw Error('Entry changed. Refresh the match before signing.');
    if(claim){
      // A winner's claim and a refund are distinct instructions. A changed
      // response must never switch the requested operation under a player.
      const refund=room.canRefund===true;
      if(!offer.claim||offer.mode!=='sol'||offer.id!==room.id||offer.phase!==room.phase||
          ![0,1].includes(room.seat)||offer.seat!==room.seat||offer.winner!==room.winner||
          !room.escrow||offer.escrow!==room.escrow||!room.payment||offer.payment!==room.payment||
          !room.terms?.entry||offer.terms?.entry!==room.terms.entry||offer.terms.prize!==room.terms.prize||
          offer.terms.house!==room.terms.house||
          (offer.claimOp!==undefined&&offer.claimOp!==(refund?3:room.seat+1))||
          offer.refundAt!==room.refundAt||offer.canRefund!==room.canRefund||
          offer.paid||offer.refunded||offer.claimPending||
          ![0,1].every(i=>room.players[i]?.wallet&&offer.players?.[i]?.wallet===room.players[i].wallet)||
          (refund?!(offer.refundAt<=Date.now()+(this.offset||0)):
            !(offer.refundAt>Date.now()+(this.offset||0)&&offer.phase==='final'&&offer.winner===room.seat)))
        throw Error('Settlement changed. Refresh the match before signing.');
      if(automatic&&!this.canPromptClaim(offer))return;
    }
    if(!claim){
      if(offer.mode!=='sol'||offer.id!==room.id||offer.seat!==room.seat||offer.recovered||
          ![0,1].every(i=>room.players[i]?.wallet&&offer.players?.[i]?.wallet===room.players[i].wallet)||
          offer.terms?.entry!==room.terms.entry||offer.escrow!==room.escrow)
        throw Error('Entry changed. Refresh the match before signing.');
      if(split){
        if(offer.phase!=='sign'||offer.signed!==false||offer.entryStates?.[room.seat]!=='unpaid'||offer.claimPending){
          this.room(offer);return;
        }
        if(!offer.entry||!offer.fundingId)throw Error('Payment unavailable. Refresh the match.');
      }else if(offer.phase!=='sign'||offer.signed||offer.fundingId!==room.fundingId||
          !offer.entry||offer.entry!==room.entry){this.room(offer);return}
    }
    const transaction=Uint8Array.from(atob(claim?offer.claim:offer.entry),c=>c.charCodeAt(0));
    const reviewed=!claim&&(split||room.turnKeys||offer.turnKeys||room.scoring===3||offer.scoring===3);
    if(reviewed){
      const seatKey=offer.turnKeys?.[room.seat];
      if(!seatKey)throw Error('Missing turn keys. Refresh the match.');
      const signer=await TurnKey.open(wallet,seatKey);
      if(this.version!==rev)return;
      TurnKey.review(transaction,room,offer,signer.publicKey,this.info.feeWallet);
    }
    if(split&&(this.activeSession()?.wallet!==wallet||room.refundAt-86_100_000<=Date.now()+(this.offset||0)))
      throw Error('Wallet session or funding window expired. Refresh the match.');
    if(connected&&!w.accounts.some(a=>a.address===wallet&&a.chains.includes('solana:mainnet')))
      throw Error('Wallet changed. Switch back to the wallet that entered this match.');
    if(document.hidden)throw Error('Return to the match to approve in your wallet.');
    this.card.querySelector('#hint').textContent=split?'Approve your '+Stakes.format(room.terms.entry)+' SOL entry in your wallet.':claim&&!room.canRefund?
      'Approve in your wallet to receive '+Stakes.format(room.terms.prize)+' SOL. You pay the network fee.':
      'Review in your wallet.';
    let signedTransaction;
    try{
      // Some providers edit the buffer they receive. Keep the original to compare.
      const [result]=await w.features['solana:signTransaction'].signTransaction({account,transaction:transaction.slice(),chain:'solana:mainnet'});
      signedTransaction=result?.signedTransaction;
    }catch(error){
      if(!split&&!claim&&/missing signature|signature verification failed/i.test(error?.message))
        throw Error('This entry needs two signatures. Use a wallet that supports partial signing.');
      throw error;
    }
    if(this.version!==rev)return;
    if(!signedTransaction?.length)throw Error('The wallet returned no signature. Check the selected account.');
    if(split){
      // Wallets may add priority fee instructions. The server validates the
      // final signed message and its permitted compute budget changes.
      if(signedTransaction.length>1232||signedTransaction[0]!==1||!signedTransaction.subarray(1,65).some(Boolean))
        throw Error('Missing payment signature. Check your wallet.');
    }else if(reviewed)TurnKey.checkApproval(transaction,signedTransaction,room.seat);
    const signed=btoa(String.fromCharCode(...signedTransaction));
    if(split)this.waitingRoom(room.id);
    let data;
    try{
      data=await this.request(claim?'claim':'sign',{room:room.id,mode:'sol',blockhash:split?offer.fundingId:room.fundingId,signed});
    }catch(error){
      if(this.version!==rev)return;
      if(error.status&&!error.busy&&error.status<500&&error.status!==409)throw error;
      // A write may already have landed. Read once without replaying the signature.
      const current=await this.request('status',{room:room.id,mode:'sol'}).catch(()=>null);
      if(this.version!==rev)return;
      if(!current||current.id!==room.id||current.seat!==room.seat||
          (claim?!current.claimPending&&!current.refunded&&!current.paid:
            current.phase==='sign'&&!current.signed&&(split||current.fundingId===room.fundingId)))throw error;
      data=current;
    }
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
      case 'extra':
      case 'begin':{
        const target=this.room(data);
        return this.run(async rev=>{
          try{await this.rankedPlay({...data,target:route==='begin'?target:undefined})}
          catch(error){
            if(this.version!==rev)return;
            if(document.hidden)this.room(data,intent);
            else throw error;
          }
        });
      }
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
    const hidden=document.hidden;
    if(data.splitProgram){
      if(['closed','expired','final'].includes(data.phase))this.waitingRoom(null);
      else if(intent?.approved&&this.canResume(data))this.waitingRoom(id);
    }
    const refundDate=data.refundAt?new Date(data.refundAt).toLocaleString():undefined;
    const plan=Orbital.call('rooms.show',{data,intent,refundDate,hidden});
    const target=plan.target??undefined;
    const invite=location.origin+'/?duel='+id;
    const actions={
      claim:rev=>this.sign(data,rev,true),
      approve:rev=>this.sign(data,rev),
      cancel:rev=>this.cancel(data,rev),
      free:()=>this.configure(),
      board:()=>{this.waitingRoom(null);this.open()},
      refresh:()=>this.open(id),
      play:()=>this.rankedPlay({...data,target}),
      copy:async()=>{
        const copyBtn=[...this.card.querySelectorAll('#actions button')].find(b=>b.textContent==='Copy invite');
        try{
          await navigator.clipboard.writeText(invite);
          this.progress('Copied!');
          if(copyBtn){
            copyBtn.textContent='Link copied!';
            setTimeout(()=>{if(copyBtn.isConnected)copyBtn.textContent='Copy invite'},1600);
          }
        }catch{this.card.querySelector('input')?.select()}
      }
    };
    const notice=mode==='sol'&&data.phase==='sign'&&data.turnKeys?
      '<p class="note signingHint">Stay in this browser. Your signed plays are public.</p>':'';
    this.show(plan.title,plan.body+notice,plan.buttons.map(([action,label,style])=>[label,actions[action],style]),data);
    if(mode==='sol'&&['open','sign','confirm'].includes(data.phase)){
      const dock=document.createElement('div');dock.className='roomChat';
      this.card.querySelector('#actions').before(dock);
      this.attachChat(data.chat,dock);
    }
    this.card.querySelectorAll('.lineup .stat b').forEach(b=>{
      const t=b.textContent.trim().toLowerCase();
      if(t==='paid'||t==='ready'||t==='signed'||t==='won')b.dataset.status='ready';
      else if(t==='unpaid'||t==='waiting'||t==='pending')b.dataset.status='waiting';
    });
    if(data.receipt)ReceiptUI.attach(this.card,data.receipt,{
      digest:data.digest,trophy:data.trophy,pending:data.trophyQueued,
      refresh:data.digest?()=>this.request('trophyStatus',{digest:data.digest}):undefined,
      claim:data.canClaimTrophy&&mode==='free'&&data.winner===data.seat?()=>this.claimTrophy(data):undefined
    });
    const link=this.card.querySelector('input');
    if(link){
      link.value=invite;
      if(link.readOnly)link.onclick=()=>link.select();
    }
    const time=this.card.querySelector('time');if(time)time.textContent=this.remaining(plan.end);
    // Never retain a consumed intent, even if the wallet rejects the prompt.
    if(plan.period)this.follow(plan.end,async (rev,count=this.actionCount)=>{
      const fresh=await this.request('status',{room:id,mode});
      if(this.version!==rev||this.busy===rev||this.actionCount!==count)return;
      // The wallet can cover this tab when confirmation arrives. Re-evaluate
      // the first visible snapshot even if the server state is unchanged.
      let nextIntent=plan.retain?intent:null;
      // If the deposit response and the immediate recovery read were both
      // lost, the next successful server snapshot can still start the game.
      // This intent can only start play, never trigger another payment.
      const wallet=this.activeSession()?.wallet;
      if(!nextIntent&&mode==='sol'&&data.splitProgram&&fresh.id===id&&fresh.seat===data.seat&&
        data.players?.[data.seat]?.wallet===wallet&&fresh.players?.[fresh.seat]?.wallet===wallet&&
        fresh.terms?.entry===data.terms?.entry&&this.canResume(fresh)&&this.waitingRoom()===id)
        nextIntent={id,stake:data.terms.entry,wallet,approved:true};
      await this.next(fresh,nextIntent,hidden&&!document.hidden?null:data);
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
