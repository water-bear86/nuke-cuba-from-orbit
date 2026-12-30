'use strict';
const assert=require('node:assert/strict');
const {webcrypto,createHash}=require('node:crypto');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const engine=require('../dist/orbital.js');
const read=file=>fs.readFileSync(__dirname+'/../dist/'+file,'utf8');
const hash=record=>createHash('sha256').update(JSON.stringify(record)).digest('hex');
const fragment=record=>'#'+Buffer.from(JSON.stringify(record)).toString('base64url');
const zeros={feet:0,hr:0,hits:0},miss=Array(6).fill(null);
const practice={v:1,mode:'practice',seed:12,inputs:miss,score:zeros};
const duel={v:1,mode:'sol',id:'ab'.repeat(12),players:[{name:'LEFT',score:zeros},{name:'RIGHT',score:zeros}],
  rounds:[{seed:17,inputs:[miss,miss]},{seed:42,inputs:[null,[null]]}],winner:1,forfeit:{deadline:2000,ended:2000}};
const solo={v:1,mode:'solo',bat:0,plays:Array.from({length:10},(_,i)=>[
  i===0?[]:i<2||i%6===4||i%7===3?[.5,.5]:[.5,.5,.5],[i===0?1.46:.25,'left']]),
  score:{points:900,runs:1,hits:1,homers:1,pitches:10,won:false,inning:9}};

async function page(suffix,fetcher,run){
  const {window:w}=new JSDOM(read('verify.html'),{url:'https://game.test/verify.html'+suffix,runScripts:'outside-only'});
  try{
    Object.assign(w,{TextEncoder,TextDecoder,fetch:fetcher});
    Object.defineProperty(w,'crypto',{value:webcrypto});
    const $=id=>w.document.getElementById(id);
    const state=()=>w.document.querySelector('article').dataset.state;
    const calls=[];
    w.orbitalReady=Promise.resolve({call:(key,args)=>{calls.push(key);return engine.call(key,args)}});
    const wait=async()=>{
      for(let i=0;i<250&&state()==='checking';i++)await new Promise(resolve=>setTimeout(resolve,5));
      assert.notEqual(state(),'checking');
    };
    w.eval(read('verify.js'));await wait();
    await run({w,$,state,calls,wait});
  }finally{w.close()}
}
const offline=()=>{throw Error('Unexpected request')};
(async()=>{
  for(const record of [solo,practice,duel])await page(fragment(record),offline,({w,$,state,calls})=>{
    assert.equal(state(),'pass',$('message').textContent);
    assert.deepEqual(calls,['receipt.verify']);
    assert.equal($('hash').textContent,hash(record));
    assert.equal($('source').textContent,'Local transcript');
    assert.match($('outcome').textContent,record.mode==='solo'?/Tremp wins/:record.mode==='practice'?/0 ft/:/RIGHT wins by forfeit/);
    if(record.mode==='sol'){
      assert.match($('scores').textContent,/Extra 1/);assert.match($('scores').textContent,/DNF/);
    }
    let name,size;
    w.URL.createObjectURL=blob=>{size=blob.size;return 'blob:local'};
    w.HTMLAnchorElement.prototype.click=function(){name=this.download};
    $('save').click();
    assert.equal(name,'game-'+hash(record).slice(0,12)+'.json');
    assert.equal(size,Buffer.byteLength(JSON.stringify(record)));
  });
  const digest=hash(duel);
  const archived=record=>async url=>{
    assert.equal(url,'/api/pvp?proof='+digest);
    return Response.json({receipt:record,digest});
  };
  await page('?proof='+digest,archived(duel),({$,state})=>{
    assert.equal(state(),'pass');
    assert.equal($('source').textContent,'Archived result');
  });
  await page('?proof='+digest,archived({...duel,id:'cd'.repeat(12)}),({$,state,calls})=>{
    assert.equal(state(),'error');
    assert.match($('message').textContent,/digest mismatch/);
    assert.equal(calls.length,0,'Digest must be checked before scoring.');
    assert.equal($('save').hidden,true);
  });
  for(const suffix of ['?proof=bad','#wrong!',fragment({...duel,winner:0}),fragment({...practice,score:{...zeros,feet:100}})]){
    await page(suffix,offline,({$,state})=>{
      assert.equal(state(),'error');assert.equal($('scoreboard').hidden,true);
    });
  }
  await page('',offline,async({w,$,state,wait})=>{
    assert.equal(state(),'empty');
    async function upload(file){
      Object.defineProperty($('file'),'files',{value:[file],configurable:true});
      $('file').dispatchEvent(new w.Event('change'));await wait();
    }
    const raw=new TextEncoder().encode(JSON.stringify(practice));
    await upload({size:raw.length,arrayBuffer:async()=>raw.buffer});
    assert.equal(state(),'pass');
    await upload({size:2*1024*1024+1});
    assert.equal(state(),'error');
    assert.equal($('hash').textContent,'');
    assert.match($('message').textContent,/2 MiB/);
  });
  console.log('PASS local game records and downloads, archived digest, forfeit, tamper checks and file limits');
})().catch(e=>{console.error(e);process.exitCode=1});
