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
    assert.equal($('bunts').hidden,true);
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
  const bunt={...practice,inputs:[[1747,'bunt'],[1842,'bunt'],[0,'bunt'],null,null,[1271,'bunt']],
    score:{feet:48,hr:0,hits:2}};
  const replay=record=>engine.call('receipt.verify',record).bunts;
  const none={count:0,first:null};
  // A caught bunt and an early swing do not count. The first and last pitches do.
  assert.deepEqual(replay(bunt),[{count:2,first:{round:1,pitch:1,feet:24}}]);
  assert.throws(()=>replay({...practice,bunts:replay(bunt)}));
  const soloBunt={...solo,plays:solo.plays.map(([rolls,[ms]])=>[rolls,[ms,'bunt']]),
    score:{...solo.score,points:100,runs:0,homers:0}};
  assert.deepEqual(replay(soloBunt),[{count:1,first:{pitch:1,feet:24}}]);
  const partial={...duel,rounds:[{seed:12,inputs:[[[1747,'bunt']],miss]}]};
  assert.deepEqual(replay(partial),[none,none],'Unfinished turns do not earn a badge');
  const extra={...duel,forfeit:null,rounds:[duel.rounds[0],{seed:12,inputs:[[null],[[1747,'bunt']]]}],
    players:[duel.players[0],{name:'RIGHT',score:{feet:24,hr:0,hits:1}}]};
  assert.deepEqual(replay(extra),[none,{count:1,first:{round:2,pitch:1,feet:24}}]);
  await page(fragment(extra),offline,({$,state})=>{
    assert.equal(state(),'pass');
    assert.equal($('bunts').hidden,false);
    assert.match($('bunts').textContent,/Proof of Bunt.*RIGHT.*Extra 1.*Pitch 1.*24 ft/);
    assert(!($('bunts').textContent.includes('LEFT')));
  });
  const digest=hash(duel);
  const archived=record=>async url=>{
    if(url==='/api/pvp?trophy='+digest)return Response.json({digest,status:'unavailable'});
    assert.equal(url,'/api/pvp?proof='+digest);
    return Response.json({receipt:record,digest});
  };
  await page('?proof='+digest,archived(duel),({$,state})=>{
    assert.equal(state(),'pass');
    assert.equal($('source').textContent,'Archived result');
    assert.equal($('trophy').hidden,true);
  });
  const trophyUrl='/api/pvp?trophy='+digest;
  const minted={digest,status:'confirmed',signature:'3'.repeat(88)};
  for(const [data,visible] of [[minted,true],[{...minted,digest:'0'.repeat(64)},false],
    [{...minted,signature:'3'.repeat(80)},false],[{...minted,signature:'../bad'},false],
    [{...minted,status:'pending'},false],[{...minted,status:'queued'},false],
    [{...minted,status:'failed'},false],[null,false]]){
    const fetcher=async url=>{
      if(url!==trophyUrl)return archived(duel)(url);
      if(!data)throw Error('Offline');
      return Response.json(data);
    };
    await page('?proof='+digest,fetcher,async({$,state})=>{
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(state(),'pass');
      assert.equal($('mintLink').hidden,!visible);
      assert.equal($('mintLink').getAttribute('href'),visible?'https://explorer.solana.com/tx/'+minted.signature:null);
      assert.equal($('trophy').hidden,!(visible||['pending','queued'].includes(data?.status)));
    });
  }
  let reply;
  const delayed=new Promise(resolve=>{reply=resolve});
  await page('?proof='+digest,url=>url===trophyUrl?delayed:archived(duel)(url),async({w,$,wait})=>{
    w.history.replaceState(null,'','/verify.html'+fragment(practice));
    w.dispatchEvent(new w.Event('hashchange'));
    await wait();
    reply(Response.json(minted));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal($('hash').textContent,hash(practice));
    assert.equal($('trophy').hidden,true);
    assert.equal($('mintLink').hasAttribute('href'),false);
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
  const replayApi=require('../dist/mainnet-replay.cjs'),demo=replayApi.example;
  const result=await replayApi.mainnetReplay(demo.receipt,demo.digest,offline);
  assert.equal(result.kind,'finalized');
  assert.deepEqual(result.scores,[1449,1425]);
  assert.equal(Buffer.from(result.instruction,'base64').length,37);
  for(const mismatch of [false,true]){
    await page('?proof='+demo.digest,async url=>Response.json(url.includes('?proof=')?demo:
      mismatch?{...result,scores:[1449,0]}:result),async({$,state})=>{
      for(let i=0;i<50&&!$('chain').dataset.state;i++)await new Promise(r=>setTimeout(r,5));
      assert.equal(state(),'pass');
      assert.equal($('chain').dataset.state,mismatch?'error':'matched');
      assert.equal($('explorer').hidden,mismatch);
      if(!mismatch)assert.equal($('explorer').href,'https://explorer.solana.com/tx/'+result.signature);
    });
  }
  const ranked={...demo.receipt,mode:'sol',scoring:3},key=hash(ranked);
  for(const paid of [true,false]){
    const data={digest:key,winnerSeat:0,scores:result.scores,
      funding:'3'.repeat(88),fundingSlot:100,payout:paid?'4'.repeat(88):null,
      payoutSlot:paid?101:null,onChainReplay:paid?replayApi.program:null};
    await page('?proof='+key,async url=>Response.json(url.includes('?proof=')?{receipt:ranked,digest:key}:
      url.includes('?ranked=')?data:{...result,digest:key,kind:'simulation'}),async({$,state})=>{
      for(let i=0;i<50&&$('settlement').hidden;i++)await new Promise(r=>setTimeout(r,5));
      assert.equal(state(),'pass');
      assert.equal($('rankedEvidence').hidden,false);
      assert.equal($('settlement').hidden,false);
      assert.equal($('settlement').href,'https://explorer.solana.com/tx/'+(data.payout||data.funding));
      assert.match($('authStatus').textContent,paid?/Payout finalized/:/No verified payout/);
    });
  }
  await page('',offline,async({w,$,state,wait})=>{
    assert.equal(state(),'empty');
    async function upload(file){
      Object.defineProperty($('file'),'files',{value:[file],configurable:true});
      $('file').dispatchEvent(new w.Event('change'));await wait();
    }
    const raw=new TextEncoder().encode(JSON.stringify(bunt));
    await upload({size:raw.length,arrayBuffer:async()=>raw.buffer});
    assert.equal(state(),'pass');
    assert.match($('bunts').textContent,/2 bunt hits/);
    await upload({size:2*1024*1024+1});
    assert.equal(state(),'error');
    assert.equal($('bunts').hidden,true);
    assert.equal($('bunts').textContent,'');
    assert.equal($('hash').textContent,'');
    assert.match($('message').textContent,/2 MiB/);
  });
  console.log('PASS local game records and downloads, archived digest, forfeit, tamper checks and file limits');
})().catch(e=>{console.error(e);process.exitCode=1});
