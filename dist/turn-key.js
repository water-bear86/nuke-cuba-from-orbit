'use strict';
// A wallet authorizes the public key in its deposit memo. The non-exportable
// private key stays in this browser and only signs domain-separated swings.
const TurnKey=(()=>{
  const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const memoProgram='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
  const mismatch='The deposit does not match the turn keys. Refresh the match.';
  const unavailable='This browser cannot save a signing key. Use a browser with Ed25519 and site storage enabled.';
  const missing='Open this match in the browser where you entered with this wallet.';
  const encode=text=>new TextEncoder().encode(text);
  function address(bytes){
    let n=0n,result='';
    for(const b of bytes)n=n*256n+BigInt(b);
    while(n){result=alphabet[Number(n%58n)]+result;n/=58n}
    for(const b of bytes){if(b)break;result='1'+result}
    return result;
  }

  function database(){
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open('ncfo-turn-v3',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('keys');
      request.onerror=request.onblocked=()=>reject(Error(unavailable));
      request.onsuccess=()=>resolve(request.result);
    });
  }
  // Use one read/write transaction for the check and insert. Two tabs opening
  // a new seat simultaneously must settle on the same key for the wallet.
  function stored(db,wallet,candidate){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('keys',candidate?'readwrite':'readonly');
      const keys=tx.objectStore('keys'),read=keys.get(wallet);
      tx.onabort=tx.onerror=()=>reject(Error(unavailable));
      tx.oncomplete=()=>resolve(read.result);
      read.onsuccess=()=>{
        if(candidate&&!read.result){
          try{keys.add(candidate,wallet)}catch{tx.abort()}
        }
      };
    });
  }

  async function open(wallet,expected){
    if(!wallet)throw Error(missing);
    let db,pair,publicKey;
    try{
      db=await database();
      pair=await stored(db,wallet);
      if(!pair&&expected===undefined){
        const fresh=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
        await stored(db,wallet,fresh);
        // Exercise the persisted copy before allowing the user to enter.
        pair=await stored(db,wallet);
      }
      if(pair){
        if(pair.privateKey.extractable)throw Error(unavailable);
        publicKey=address(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)));
        const probe=encode('nuke-cuba-from-orbit/key-check/v3');
        const sig=await crypto.subtle.sign('Ed25519',pair.privateKey,probe);
        if(!await crypto.subtle.verify('Ed25519',pair.publicKey,sig,probe))throw Error(unavailable);
      }
    }catch{throw Error(unavailable)}
    finally{db?.close()}
    if(!pair||(expected!==undefined&&publicKey!==expected))throw Error(missing);
    return Object.freeze({
      publicKey,
      async sign(room,round,index,pitchId,move){
        const payload=JSON.stringify(['nuke-cuba-from-orbit/turn/v3',room,round,index,pitchId,move]);
        const sig=await crypto.subtle.sign('Ed25519',pair.privateKey,encode(payload));
        return btoa(String.fromCharCode(...new Uint8Array(sig)));
      }
    });
  }

  // Read only the legacy wire format emitted by the escrow adapter. A matching
  // substring in a different instruction or a signature is not a signed memo.
  function review(wire,room,offer,publicKey,feeWallet){
    const check=ok=>{if(!ok)throw Error(mismatch)};
    const split=typeof room.splitProgram==='string';
    check(offer.splitProgram===room.splitProgram);
    const keys=offer.turnKeys;
    check(Array.isArray(keys)&&keys.length===2&&keys[0]!==keys[1]&&
      keys.every((key,i)=>/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)&&key===room.turnKeys?.[i])&&
      publicKey===keys[room.seat]&&offer.seat===room.seat&&offer.id===room.id&&
      /^[a-f0-9]{24}$/.test(room.id)&&/^[a-f0-9]{64}$/.test(offer.commitment)&&
      offer.commitment===room.commitment);
    const expected=encode('NCFO3:'+room.id+':'+offer.commitment+':'+keys.join(':'));
    let pos=0;
    const read=n=>{
      check(pos+n<=wire.length);
      const part=wire.subarray(pos,pos+n);
      pos+=n;
      return part;
    };
    const byte=()=>read(1)[0];
    // A transaction fits in 1232 bytes, so no vector needs a third length byte.
    function count(){
      const a=byte();
      if(a<128)return a;
      const b=byte();
      check(b>0&&b<128);
      return (a&127)+128*b;
    }
    const signers=split?1:2;
    check(wire.length<=1232&&count()===signers);
    read(64*signers);
    check(byte()===signers&&byte()===0); // Legacy, writable signers.
    const readonly=byte();
    const accounts=Array.from({length:count()},()=>address(read(32)));
    const blockhash=address(read(32));
    let escrowAccounts,deposit;
    if(split){
      const engine=typeof module==='undefined'?Orbital:require('./orbital.js');
      const stake=room.terms?.entry,terms=engine.call('rules.terms',stake);
      check(terms&&['entry','prize','house'].every(k=>room.terms[k]===terms[k]&&offer.terms?.[k]===terms[k]));
      check([0,1].includes(room.seat)&&room.players?.length===2&&offer.players?.length===2&&
        room.players.every((p,i)=>offer.players[i].wallet===p.wallet)&&
        room.refundAt===offer.refundAt&&room.refundAt%1000===0&&room.referee===offer.referee&&
        room.escrow===offer.escrow&&blockhash===offer.fundingId);
      escrowAccounts=[room.escrow,room.players[0].wallet,room.players[1].wallet,
        room.referee,feeWallet,'11111111111111111111111111111111'];
      // Kit can reorder writable accounts relative to the signer. Check
      // privileges here and check instruction account positions below.
      check(accounts.length===8&&new Set(accounts).size===8&&readonly===5&&
        accounts[0]===room.players[room.seat].wallet&&
        accounts.slice(0,3).every(k=>escrowAccounts.slice(0,3).includes(k))&&
        new Set([...escrowAccounts,room.splitProgram,memoProgram]).size===8);
      deposit=[4+room.seat,...engine.call('rules.identity',{id:room.id,refundAt:room.refundAt,stake})];
    }else check(accounts[0]===room.players[0].wallet&&accounts[1]===room.players[1].wallet);
    check(count()===2);
    let memos=0;
    for(let i=0;i<2;i++){
      const program=accounts[byte()];
      check(program);
      const indices=read(count());
      check(indices.every(index=>index<accounts.length));
      const data=read(count());
      if(split&&i===0){
        check(program===room.splitProgram&&indices.length===6&&indices.every((index,j)=>accounts[index]===escrowAccounts[j]));
        check(data.length===29&&data.every((b,j)=>b===deposit[j]));
      }else if(program===memoProgram){
        if(split)check(indices.length===0);
        check(data.length===expected.length&&data.every((b,j)=>b===expected[j]));
        memos++;
      }
    }
    check(memos===1&&pos===wire.length);
  }
  // review() has already verified the two-slot legacy transaction. The
  // wallet may fill its slot, but both players must sign identical messages.
  function checkApproval(original,signed,seat){
    const start=1+2*64;
    if(![0,1].includes(seat)||!signed||signed.length!==original.length||
        signed[0]!==2||!original.subarray(start).every((v,i)=>signed[start+i]===v))
      throw Error('Your wallet changed the entry transaction. Both players must sign the same transaction. Check your wallet fee settings.');
    if(!signed.subarray(1+seat*64,1+(seat+1)*64).some(Boolean))
      throw Error('Missing entry signature. Switch to the wallet that joined this match.');
  }
  return Object.freeze({open,review,checkApproval});
})();
if(typeof module!=='undefined')module.exports=TurnKey;
