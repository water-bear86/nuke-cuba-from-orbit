'use strict';
(() => {
  const $=id=>document.getElementById(id);
  const panel=document.querySelector('#verifier article');
  const engine=window.orbitalReady.catch(()=>null);
  const limit=2*1024*1024;
  const number=n=>n.toLocaleString('en-US');
  const modes={free:'Free duel',sol:'Ranked duel',solo:'Solo',practice:'Practice'};
  const encoder=new TextEncoder();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  class Notice extends Error {}
  let revision=0;

  function element(parent,tag,text){
    const el=document.createElement(tag);
    if(text!==undefined)el.textContent=text;
    parent.append(el);
    return el;
  }
  function ruling(state,title,message){
    panel.dataset.state=state;
    $('verdict').textContent=title;
    $('message').textContent=message;
  }
  function statistics(values){
    const list=element($('scores'),'dl');
    for(const [label,value] of values){
      const item=element(list,'div');
      element(item,'dt',label);
      element(item,'dd',number(value));
    }
  }
  function duel(record,result){
    const {history,winner,score,forfeit}=result;
    const names=record.players.map(p=>p.name);
    $('outcome').textContent=names[winner]+(forfeit?' wins by forfeit':' wins');
    const table=element($('scores'),'table');
    table.setAttribute('aria-label','Uncaught distance by inning in feet');
    const head=element(element(table,'thead'),'tr');
    for(const text of ['Inning',...names])element(head,'th',text).scope='col';
    const row=(section,name,values)=>{
      const tr=element(section,'tr');
      element(tr,'th',name).scope='row';
      for(const n of values)element(tr,'td',n===null?'DNF':number(n)+' ft');
    };
    const body=element(table,'tbody');
    history.forEach((feet,i)=>row(body,i?'Extra '+i:'Opening',feet));
    row(element(table,'tfoot'),'Total',score.map(s=>s.feet));
    if(history.length>4){
      $('scores').tabIndex=0;
      $('scores').setAttribute('aria-label','Scrollable inning scores');
    }
  }
  function showBunts(record,bunts){
    const badge=$('bunts');
    if(!bunts?.some(b=>b.count))return;
    element(badge,'h3','Proof of Bunt');
    bunts.forEach(({count,first},seat)=>{
      if(!count)return;
      const player=record.players?.[seat].name||'FUDEL';
      const where=first.round>1?'Extra '+(first.round-1)+' · ':record.players?'Opening · ':'';
      element(badge,'p',player+' · '+count+' bunt '+(count===1?'hit':'hits'));
      element(badge,'p',(count>1?'First · ':'')+where+'Pitch '+first.pitch+' · '+first.feet+' ft');
    });
    badge.hidden=false;
  }
  const program='3hWGiDjq4RtDDYADhALWMPoDfad9B1J4s3Hr19w5F1HH';
  const example='cac315d4ac826c0edcd17a72efa9a29a6c0393b4f2e254ae567def61828fe1b6';
  const localScope=$('scope').textContent;
  function isMintSignature(value){
    if(typeof value!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value))return false;
    const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let n=0n;
    for(const char of value)n=n*58n+BigInt(alphabet.indexOf(char));
    return n!==0n&&value.match(/^1*/)[0].length+Math.ceil(n.toString(16).length/2)===64;
  }
  async function showTrophy(hash){
    const ticket=revision;
    try{
      const response=await fetch('/api/pvp?trophy='+hash,{redirect:'error',cache:'no-store'});
      if(!response.ok)return;
      const {digest,status,signature,assetId}=await response.json();
      if(ticket!==revision||digest!==hash)return;
      if(status==='confirmed'&&isMintSignature(signature)){
        $('mintLink').href='https://explorer.solana.com/tx/'+signature;
        $('mintLink').hidden=false;
        if(typeof assetId==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(assetId)){
          $('assetLink').href='https://solscan.io/token/'+assetId;
          $('assetLink').hidden=false;
        }
      }else if(status==='pending'||status==='queued'){
        $('mintStatus').textContent=status==='queued'?'Trophy queued':'Trophy mint awaiting confirmation';
      }else return;
      $('trophy').hidden=false;
    }catch{/* Trophy availability is independent of the score check. */}
  }
  async function rankedEvidence(result,hash){
    const ticket=revision,status=$('authStatus'),link=$('settlement');
    $('turnsLink').href='/api/pvp?turns='+hash;
    $('scope').textContent='Players sign each move. The server measures swing times and decides forfeits.';
    $('rankedEvidence').hidden=false;
    status.textContent='Checking signed moves and escrow…';
    try{
      const response=await fetch('/api/pvp?ranked='+hash,{redirect:'error'});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(ticket!==revision)return;
      const paid=data.payout!==null,signature=paid?data.payout:data.funding;
      if(data.digest!==hash||data.winnerSeat!==result.winner||data.scores?.length!==2||
         !result.score.every((p,i)=>p.feet===data.scores[i])||
         !Number.isSafeInteger(paid?data.payoutSlot:data.fundingSlot)||
         !/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(signature)||
         (data.onChainReplay&&data.onChainReplay!==program)){
        status.textContent='Ranked proof mismatch. Check the signed turns.';
        return;
      }
      status.textContent='Signed turns verified · '+(paid?'Payout finalized':'Funding finalized · No verified payout')+
        (paid&&data.onChainReplay?' · Score replayed on Solana':'');
      link.textContent=paid?'View payout ↗':'View entry ↗';
      link.href='https://explorer.solana.com/tx/'+signature;
      link.hidden=false;
    }catch{
      if(ticket===revision)status.textContent='Signed turns and settlement could not be verified. The score check is separate.';
    }
  }
  function chainReplay(record,result,hash){
    const demo=hash===example;
    if(!(demo||record.scoring===3)||!['sol','free'].includes(record.mode)||result.forfeit||record.rounds.length>96)return;
    const ticket=revision,box=$('chain'),button=$('recheck'),link=$('explorer'),status=$('chainStatus');
    const url='/api/pvp?replay='+hash;
    box.hidden=false;box.dataset.state='';
    button.hidden=false;button.disabled=false;button.textContent='Check on Mainnet';
    status.textContent='Replay this score in a Solana simulation. No wallet or fee.';
    button.onclick=async()=>{
      button.disabled=true;
      status.textContent=demo?'Reading the finalized replay…':'Running the Mainnet scoring program…';
      try{
        const response=await fetch(url,{redirect:'error'});
        if(!response.ok&&response.status!==409)throw Error();
        const data=await response.json();
        if(ticket!==revision)return;
        if(!response.ok||data.program!==program||data.digest!==hash||data.scoring!==3||
           data.kind!==(demo?'finalized':'simulation')||!Number.isSafeInteger(data.slot)||
           !Array.isArray(data.scores)||data.scores.length!==2||
           !result.score.every((p,i)=>p.feet===data.scores[i])||
           (demo&&!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(data.signature))){
          box.dataset.state='error';status.textContent='Replay mismatch. Check the original record.';
          return;
        }
        box.dataset.state='matched';
        status.textContent=(demo?'Mainnet transaction finalized':'Mainnet simulation matched')+' · '+
          data.scores.map(number).join(' to ')+' ft · Slot '+number(data.slot);
        link.href='https://explorer.solana.com/'+(demo?'tx/'+data.signature:'address/'+program);
        link.textContent=demo?'View transaction ↗':'View program ↗';
        $('wire').href=url;
        link.hidden=$('wire').hidden=false;
        button.hidden=true;
      }catch{
        if(ticket!==revision)return;
        status.textContent='Solana replay unavailable. The local result is still valid.';
        button.textContent='Retry replay';
      }finally{if(ticket===revision)button.disabled=false}
    };
    if(demo){$('source').textContent='Exhibition game';$('example').hidden=true}
    button.onclick();
  }
  function display(record,result,hash,bytes,archive){
    const {mode,score}=result;
    $('mode').textContent=modes[mode];
    $('hash').textContent=hash;
    if(mode==='solo'){
      $('outcome').textContent=score.won?'Fudel wins · '+score.runs+' to 3':'Tremp wins · 3 to '+score.runs;
      statistics([['Points',score.points],['Hits',score.hits],['HR',score.homers],['Pitches',score.pitches],['Inning',score.inning]]);
    }else if(mode==='practice'){
      $('outcome').textContent=number(score.feet)+' ft';
      statistics([['Hits',score.hits],['Homers',score.hr],['Pitches',record.inputs.length]]);
    }else duel(record,result);
    showBunts(record,result.bunts);
    if(archive&&['free','sol'].includes(mode)){
      showTrophy(hash);
      if(mode==='sol'&&record.scoring===3)rankedEvidence(result,hash);
      chainReplay(record,result,hash);
      $('cardLink').hidden=$('metadata').hidden=false;
      $('card').onerror=()=>{$('cardLink').hidden=true};
      $('cardLink').href=$('card').src='/api/pvp?card='+hash;
      $('metadata').href='/api/pvp?metadata='+hash;
    }
    $('save').onclick=()=>{
      const url=URL.createObjectURL(new Blob([bytes],{type:'application/json'}));
      const a=document.createElement('a');
      a.download='game-'+hash.slice(0,12)+'.json';a.href=url;a.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    };
    $('scoreboard').hidden=$('save').hidden=false;
    const note=archive?'The archive digest matches. ':'This record came from a link or file. ';
    ruling('pass','Score verified',note+(result.forfeit?
      'The recorded forfeit decides the game. DNF means the player did not finish.':
      'The game engine reproduced the score from the recorded plays.'));
  }

  function parse(bytes){
    if(bytes.byteLength>limit)throw new Notice('This record exceeds the 2 MiB limit.');
    return JSON.parse(decoder.decode(bytes));
  }
  function unpack(text){
    if(text.length>Math.ceil(limit*4/3)||!/^[a-zA-Z0-9_-]+$/.test(text))throw new Notice('The proof link is invalid or too long.');
    const binary=atob(text.replaceAll('-','+').replaceAll('_','/'));
    return parse(Uint8Array.from(binary,c=>c.charCodeAt(0)));
  }
  async function archived(digest){
    if(!/^[a-f0-9]{64}$/.test(digest))throw new Notice('The archive address is invalid.');
    let data;
    try{
      const response=await fetch('/api/pvp?proof='+digest,{cache:'no-store',redirect:'error'});
      if(!response.ok)throw Error();
      data=await response.json();
    }catch{throw new Notice('The archived result is unavailable. Retry the link or open a saved file.')}
    if(data?.digest!==digest)throw new Notice('Archive digest mismatch. Check the original proof link.');
    return data.receipt;
  }
  async function check(file){
    const ticket=++revision;
    const url=new URL(location.href),digest=file?null:url.searchParams.get('proof');
    const archive=digest!==null;
    $('cardLink').hidden=$('metadata').hidden=$('scoreboard').hidden=$('save').hidden=true;
    $('trophy').hidden=$('assetLink').hidden=$('mintLink').hidden=true;
    $('assetLink').removeAttribute('href');
    $('mintLink').removeAttribute('href');
    $('mintStatus').textContent='';
    $('scope').textContent=localScope;
    $('settlement').hidden=$('rankedEvidence').hidden=$('chain').hidden=$('wire').hidden=$('explorer').hidden=true;
    $('example').hidden=false;$('recheck').onclick=null;
    $('save').onclick=null;
    $('mode').textContent=$('hash').textContent=$('outcome').textContent='';
    $('scores').replaceChildren();
    $('bunts').hidden=true;$('bunts').replaceChildren();
    $('scores').removeAttribute('tabindex');$('scores').removeAttribute('aria-label');
    if(!file&&!archive&&!url.hash){
      $('source').textContent='Game proof';
      ruling('empty','Check a result','Open a proof link or load a saved game record.');
      return;
    }
    $('source').textContent=archive?'Archived result':'Local transcript';
    ruling('checking','Checking result…','Replaying the recorded inputs on this device.');
    try{
      if(file&&file.size>limit)throw new Notice('This file exceeds the 2 MiB limit.');
      if(archive&&(url.hash||url.searchParams.getAll('proof').length!==1))throw new Notice('Use one proof at a time.');
      const record=file?parse(await file.arrayBuffer()):archive?await archived(digest):unpack(url.hash.slice(1));
      const bytes=encoder.encode(JSON.stringify(record));
      if(bytes.length>limit)throw new Notice('This record exceeds the 2 MiB limit.');
      if(!crypto.subtle)throw new Notice('Open the verifier over HTTPS to check the digest.');
      const digestBytes=await crypto.subtle.digest('SHA-256',bytes);
      const hash=Array.from(new Uint8Array(digestBytes),b=>b.toString(16).padStart(2,'0')).join('');
      if(archive&&hash!==digest)throw new Notice('Archive digest mismatch. The record differs from the linked result.');
      const core=await engine;
      if(ticket!==revision)return;
      if(!core)throw new Notice('The game engine could not load. Reload the page to retry.');
      let result;
      try{result=core.call('receipt.verify',record)}
      catch{throw new Notice('The recorded inputs do not support this result. Check that the game is complete and the file is unchanged.')}
      display(record,result,hash,bytes,archive);
    }catch(e){
      if(ticket===revision)ruling('error','Result unverified',e instanceof Notice?e.message:'The record could not be read. Try the original proof link or JSON file.');
    }
  }

  $('open').onclick=()=>$('file').click();
  $('file').onchange=()=>{
    const file=$('file').files[0];
    if(!file)return;
    $('file').value='';
    history.replaceState(null,'',location.pathname);
    check(file);
  };
  window.addEventListener('hashchange',()=>check());
  check();
})();
