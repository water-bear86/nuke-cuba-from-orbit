'use strict';
// The exact same Rust binary drives the browser and the online referee.
// Only structured values cross the boundary. Signing keys stay in the host.
(function(){
  function bind(instance){
    const wasm=instance.exports,encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
    function call(action,args=null){
      const input=encoder.encode(JSON.stringify([action,args]));
      const ptr=wasm.reserve(input.byteLength);
      if(!ptr)throw Error('Game state exceeds the engine limit.');
      new Uint8Array(wasm.memory.buffer,ptr,input.byteLength).set(input);
      const len=wasm.run();
      const [ok,result]=JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer,wasm.reply(),len)));
      if(ok)return result;
      const status=/^([45]\d\d):\s*/.exec(result);
      throw Object.assign(Error(status?result.slice(status[0].length):result),{status:status?Number(status[1]):400});
    }
    return Object.freeze({call,wasm});
  }
  if(typeof module!=='undefined'&&module.exports){
    const bytes=require('node:fs').readFileSync(require('node:path').join(__dirname,'orbital.wasm'));
    module.exports=bind(new WebAssembly.Instance(new WebAssembly.Module(bytes)));
    return;
  }
  const app=document.getElementById('game');
  async function loadEngine(){
    const response=await fetch('orbital.wasm');
    if(!response.ok)throw Error('Game engine unavailable.');
    const {instance}=await WebAssembly.instantiate(await response.arrayBuffer());
    return bind(instance);
  }
  if(!app&&document.getElementById('verifier')){
    window.orbitalReady=loadEngine();
    return;
  }
  app.inert=true;
  async function boot(){
    window.Orbital=await loadEngine();
    // Ordered classic scripts share browser lexical bindings. Fetch them in parallel.
    const bundle=['ballgame','rack','duel','stakes','battleboard','turn-key','challenges','sound','receipts','game'];
    await Promise.all(bundle.map(name=>new Promise((resolve,reject)=>{
      const tag=document.createElement('script');
      tag.async=false;tag.src=name+'.js';tag.onload=resolve;tag.onerror=reject;
      document.head.append(tag);
    })));
    app.inert=false;
  }
  boot().catch(()=>{
    const retry=document.createElement('button');
    retry.className='play';retry.textContent='Game failed to load. Retry';
    retry.onclick=()=>location.reload();
    app.replaceChildren(retry);app.inert=false;
  });
})();
