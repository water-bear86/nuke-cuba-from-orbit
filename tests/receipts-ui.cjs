'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(__dirname+'/../dist/receipts.js','utf8');
const origin='https://game.test',digest='42'.repeat(32),signature='9'.repeat(87);
const record={v:1,mode:'free',players:[{name:'FUDEL'},{name:'TREMP'}],note:'⚾ 🏆 +/ café'};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

(async()=>{
  const {window:w}=new JSDOM('<section id="score"><b>Final</b></section>',{
    url:origin+'/?duel=secret',runScripts:'outside-only'
  });
  try{
    w.TextEncoder=TextEncoder;
    w.eval(source);
    const score=w.document.querySelector('#score');
    const show=(options={},receipt=record)=>w.ReceiptUI.attach(score,receipt,options);
    const button=text=>[...score.querySelectorAll('button')].find(el=>el.textContent===text);
    const check=()=>score.querySelector('a');
    const tx=()=>score.querySelector('a[href^="https://explorer.solana.com/tx/"]');
    let copied;
    w.navigator.clipboard={writeText:async text=>{copied=text}};
    for(const mode of ['free','practice','solo']){
      const local={...record,mode};
      show({},local);
      assert.equal(check().textContent,'Check result');
      assert.equal(check().origin,origin);
      assert.equal(check().pathname,'/verify.html');
      assert.equal(check().search,'');
      assert.match(check().hash,/^#[a-zA-Z0-9_-]+$/);
      assert.deepEqual(JSON.parse(Buffer.from(check().hash.slice(1),'base64url')),local);
      button('Copy proof').click();await tick();
      assert.equal(copied,check().href);
      assert(!button('Claim cNFT'));
      assert.equal(score.querySelectorAll('.proofLinks').length,1);
      assert.equal(score.firstChild.textContent,'Final');
    }
    let claims=0;
    const claim=async()=>{claims++;return {status:'pending',signature}};
    show({digest,claim});
    assert.equal(check().href,origin+'/verify.html?proof='+digest);
    button('Copy proof').click();await tick();
    assert.equal(copied,check().href);
    assert.equal(claims,0);
    button('Claim cNFT').click();button('Claim cNFT').click();
    await tick();
    assert.equal(claims,1);
    assert(!button('Claim cNFT'));
    assert.equal(tx().href,'https://explorer.solana.com/tx/'+signature);
    assert.match(tx().textContent,/pending/);
    for(const status of ['confirmed','failed']){
      show({digest,claim,trophy:{status,signature}});
      assert.equal(tx().textContent,status==='confirmed'?'cNFT minted':'cNFT failed');
      assert(!button('Claim cNFT'));
    }
    show({pending:true});
    assert.match(score.textContent,/cNFT queued/);
    const paid={...record,mode:'sol',scoring:3,winner:1,players:[{name:'Slugger_86'},{name:'CaptainBunt'}]};
    show({digest,pending:true},paid);
    assert.match(score.textContent,/cNFT queued for @CaptainBunt/);
    assert.equal(score.querySelector('a[href^="/api/pvp?card="]').href,origin+'/api/pvp?card='+digest);
    show({digest:'invalid'},paid);
    assert(!score.textContent.includes('View card'));
    show({claim:async()=>{throw Error('wire-secret')}});
    button('Claim cNFT').click();await tick();
    assert(!button('Claim cNFT').disabled);
    assert.match(score.textContent,/Try again/);
    assert(!score.textContent.includes('wire-secret'));
    show({digest:'oops',trophy:{status:'confirmed',signature:'javascript:bad'}});
    assert(!tx());assert(check().hash);
    const long={...record,plays:Array(1000).fill([0.85315372,'left'])};
    let file,download;
    w.URL.createObjectURL=blob=>{file=blob;return 'blob:proof'};
    w.HTMLAnchorElement.prototype.click=function(){download=this.download};
    show({},long);
    assert.equal(check().href,origin+'/verify.html');
    button('Copy proof').click();await tick();
    assert.deepEqual(JSON.parse(copied),long);
    button('Save proof').click();
    assert.equal(download,'game-proof.json');
    assert.equal(file.type,'application/json');
    assert.equal(file.size,Buffer.byteLength(copied));
    w.navigator.clipboard=undefined;
    button('Copy proof').click();await tick();
    assert.match(score.textContent,/Use Save proof/);
    w.Orbital=require('../dist/orbital.js');
    const bunt={v:1,mode:'practice',seed:12,inputs:[[1747,'bunt'],null,null,null,null,null],
      score:{feet:24,hr:0,hits:1}};
    show({},bunt);
    assert.equal(check().textContent,'Proof of Bunt');
    show({},{...bunt,score:{...bunt.score,feet:25}});
    assert.equal(check().textContent,'Check result');
    console.log('PASS local and archived proof links, offline file, trophy states and click-only claim');
  }finally{w.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
