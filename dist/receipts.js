'use strict';
// Only the public game record crosses this boundary. Local proofs stay in the
// URL fragment so opening the verifier never uploads the player's transcript.
(() => {
  const LINK_LIMIT=8192;
  function control(tag,label){
    const el=document.createElement(tag);
    el.className='small';
    if(tag==='button')el.type='button';
    el.textContent=label;
    return el;
  }
  function link(label,url){
    const el=control('a',label);
    el.href=url;el.target='_blank';el.rel='noopener noreferrer';
    return el;
  }
  function proofLink(record,digest){
    const url=new URL('/verify.html',location.origin);
    if(typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest)){
      url.searchParams.set('proof',digest);
    }else{
      const bytes=new TextEncoder().encode(record);
      if(url.href.length+1+Math.ceil(bytes.length*4/3)>LINK_LIMIT)return null;
      url.hash=btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    }
    return url.href;
  }
  function attach(target,receipt,options={}){
    if(!target||!receipt)return;
    const raw=JSON.stringify(receipt),url=proofLink(raw,options.digest);
    const row=document.createElement('div');
    row.className='proofLinks';
    const status=document.createElement('span');
    status.setAttribute('role','status');
    const copy=control('button','Copy proof');
    const claim=control('button','Claim cNFT');
    const check=link('Check result',url||'/verify.html');
    // Reveal the badge after verified play. Never trust a flag in the record.
    if(url&&window.Orbital){
      try{
        if(window.Orbital.call('receipt.verify',receipt).bunts.some(b=>b.count)){
          check.textContent='Proof of Bunt';
          check.title='Check result and replay the bunt stats';
        }
      }catch{/* Keep the original proof accessible for inspection. */}
    }
    row.append(check,copy);
    const duel=receipt.scoring===3&&['free','sol'].includes(receipt.mode);
    if(duel&&typeof options.digest==='string'&&/^[a-f0-9]{64}$/.test(options.digest)){
      row.append(link('View card','/api/pvp?card='+options.digest));
    }
    if(!url){
      status.textContent='Long game. Save your proof and open it in Check result.';
      const save=control('button','Save proof');
      save.onclick=()=>{
        const file=URL.createObjectURL(new Blob([raw],{type:'application/json'}));
        const a=document.createElement('a');
        a.href=file;a.download='game-proof.json';a.click();
        setTimeout(()=>URL.revokeObjectURL(file),30000);
      };
      row.append(save);
    }
    copy.onclick=async()=>{
      try{
        await navigator.clipboard.writeText(url||raw);
        status.textContent=url?'Proof link copied.':'Proof JSON copied.';
      }catch{
        status.textContent=url?'Copy the Check result link instead.':'Use Save proof instead.';
      }
    };
    let attempts=0;
    const retry=control('button','Check cNFT');
    retry.onclick=async()=>{
      if(retry.disabled||!row.isConnected)return;
      retry.disabled=true;
      try{
        const result=await options.refresh();
        if(!row.isConnected)return;
        if(trophy(result)){
          status.textContent='';
          if(result.status!=='pending')retry.remove();
        }else status.textContent='Still waiting for the cNFT.';
      }catch{status.textContent='Could not check the cNFT. Try again.'}
      finally{retry.disabled=false}
    };
    function poll(){
      if(!options.refresh)return;
      if(attempts++>=14){
        if(duel&&receipt.mode==='sol'&&!row.contains(retry))row.insertBefore(retry,status);
        return;
      }
      setTimeout(async()=>{
        if(!row.isConnected)return;
        try{
          const result=await options.refresh();
          if(trophy(result))status.textContent='';
          else poll();
        }catch{poll()}
      },9000);
    }
    function trophy(result){
      const label={confirmed:'cNFT minted',pending:'cNFT pending',failed:'cNFT failed'};
      if(!result||!Object.hasOwn(label,result.status)||typeof result.signature!=='string'||
        !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(result.signature))return false;
      const tx=link(label[result.status],'https://explorer.solana.com/tx/'+result.signature);
      tx.title='View trophy transaction on Solana Explorer';
      row.querySelector('a[data-mint]')?.remove();
      tx.dataset.mint='true';
      row.insertBefore(tx,status);
      if(result.status==='pending')poll();
      return true;
    }
    row.append(status);
    if(!trophy(options.trophy)){
      if(options.pending){
        status.textContent=duel&&receipt.mode==='sol'?
          'cNFT queued for @'+receipt.players[receipt.winner].name:'cNFT queued';
        poll();
      }
      if(typeof options.claim==='function'){
        row.insertBefore(claim,status);
        claim.onclick=async()=>{
          if(claim.disabled||!target.contains(row))return;
          claim.disabled=true;
          status.textContent='Checking trophy…';
          try{
            const result=await options.claim();
            if(!trophy(result))throw Error();
            claim.remove();status.textContent='';
          }catch{
            status.textContent='Could not check the trophy. Try again.';
            claim.disabled=false;
          }
        };
      }
    }
    target.querySelector(':scope > .proofLinks')?.remove();
    target.append(row);
    return row;
  }
  window.ReceiptUI=Object.freeze({attach});
})();
