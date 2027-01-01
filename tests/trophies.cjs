'use strict';
const assert=require('node:assert/strict');
const {issue}=require('../dist/trophies.cjs');
const load=require('node:module').createRequire(require.resolve('../dist/trophies.cjs'));
const bs58=load('bs58').default;
const id='ab'.repeat(12),key='trophy-'+id;
const owner=bs58.encode(Buffer.alloc(32,12));
const other=bs58.encode(Buffer.alloc(32,22));
const args={id,owner,digest:'01'.repeat(32),name:'Proof of Bunt',uri:'https://example.org/receipt.json'};
args.resultMemo='NCFO3:result:'+args.digest+':24:0';

// No RPC or real signer. Different candidate signatures make races observable.
function mockTx(n){
  const sig=Buffer.alloc(64,n);
  const message=Buffer.concat([Buffer.of(1,0,0,1),Buffer.alloc(32,23),Buffer.alloc(32,42),Buffer.of(0)]);
  return {signature:bs58.encode(sig),wire:Buffer.concat([Buffer.of(1),sig,message]).toString('base64')};
}
function setup(){
  const rows=new Map(),sent=[],prepared=[],queried=[];
  const store={
    async read(k){return structuredClone(rows.get(k))},
    async create(k,v){
      if(rows.has(k))throw Error('collision');
      rows.set(k,structuredClone(v));
    },
    async update(k,fn){
      // Yield on each attempt so concurrent requests can race this CAS.
      for(;;){
        const before=rows.get(k),after=await fn(structuredClone(before));
        if(rows.get(k)!==before)continue;
        if(JSON.stringify(before)!==JSON.stringify(after))rows.set(k,structuredClone(after));
        return after;
      }
    }
  };
  const issuer={
    state:'pending',
    async prepare(params){prepared.push(params);return mockTx(prepared.length)},
    async status(signature){queried.push(signature);return this.state},
    async send(tx){sent.push({...tx,durable:rows.get(key)?.wire===tx.wire})}
  };
  const run=opts=>issue({...args,store,issuer,...opts});
  return {run,rows,sent,prepared,queried,store,issuer};
}

(async()=>{
  const {run,rows,sent,prepared,queried,issuer}=setup();
  const first=await Promise.all(Array.from({length:12},()=>run()));
  const {signature,wire}=rows.get(key);
  assert(prepared.length>1,'exercise create collisions');
  assert.deepEqual(prepared[0],{owner,uri:args.uri,name:args.name,digest:args.digest,resultMemo:args.resultMemo});
  for(const result of first)assert.deepEqual(result,{signature,status:'pending'});
  assert.deepEqual(sent,[{signature,wire,durable:true}]);
  assert.equal(new Set(queried).size,1);
  const starts=prepared.length;
  for(const change of [{owner:other},{digest:'02'.repeat(32),resultMemo:'NCFO3:result:'+'02'.repeat(32)}]){
    await assert.rejects(run(change),{status:409});
  }
  await assert.rejects(run({id:'../'+id}),{status:400});
  await assert.rejects(run({owner:''}),{status:400});
  await assert.rejects(run({digest:''}),{status:400});
  await assert.rejects(run({resultMemo:'NCFO3:result:bad'}),{status:400});
  rows.get(key).nextSend=0;
  issuer.state='unknown';
  assert.deepEqual(await run(),first[0]);
  issuer.state='pending';
  const lookup=issuer.status;
  issuer.status=async()=>{throw Error('RPC timeout')};
  assert.deepEqual(await run(),first[0]);
  assert.equal(sent.length,1);
  issuer.status=lookup;
  const send=issuer.send;
  issuer.send=async tx=>{await send(tx);throw Error('ambiguous delivery')};
  assert.deepEqual(await run(),first[0]);
  assert.deepEqual(sent,[{signature,wire,durable:true},{signature,wire,durable:true}]);
  issuer.state='confirmed';
  assert.deepEqual(await run(),{signature,status:'confirmed'});
  assert(!('wire' in rows.get(key)));
  issuer.state='failed';
  assert.deepEqual(await run(),{signature,status:'confirmed'});
  assert.equal(prepared.length,starts);
  assert.equal(sent.length,2);
  rows.get(key).id='ee'.repeat(12);
  await assert.rejects(run(),{status:409});

  const conflict=setup();
  const outcomes=await Promise.allSettled([conflict.run(),conflict.run({owner:other})]);
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(outcomes.find(r=>r.status==='rejected').reason.status,409);
  assert.equal(conflict.sent.length,1);
  conflict.issuer.state='failed';
  const fixed=await conflict.run();
  assert.equal(fixed.status,'failed');
  conflict.issuer.state='pending';
  assert.deepEqual(await conflict.run(),fixed);
  assert.equal(conflict.sent.length,1);
  assert.equal(conflict.prepared.length,2);
  const renewal=setup();
  await renewal.run();
  const stale=renewal.rows.get(key).signature;
  renewal.issuer.expired=async(wire,signatures)=>{
    assert.equal(wire,renewal.rows.get(key).wire);
    assert.equal(signatures[0],stale);
    return signatures.length===1;
  };
  const revived=await renewal.run();
  assert.equal(revived.status,'pending');
  assert.notEqual(revived.signature,stale);
  assert.deepEqual(renewal.rows.get(key).retired,[stale]);
  assert.equal(renewal.sent.length,2);
  assert.equal(renewal.sent[1].durable,true);

  const blocked=setup();
  blocked.store.create=async()=>{throw Error('write failed')};
  await assert.rejects(blocked.run(),{status:503});
  assert.equal(blocked.sent.length,0);
  const malformed=setup();
  malformed.issuer.prepare=async()=>({...mockTx(1),signature:mockTx(2).signature});
  await assert.rejects(malformed.run(),{status:503});
  assert.equal(malformed.sent.length,0);
  const interrupted=setup(),create=interrupted.store.create;
  interrupted.store.create=async(...args)=>{await create(...args);throw Error('lost response')};
  await interrupted.run();
  assert.equal(interrupted.sent.length,1);
  assert(interrupted.sent[0].durable);
  console.log('PASS trophy write before send, concurrent claims, conflict rejection, ambiguous retries and terminal states');
})().catch(e=>{console.error(e);process.exitCode=1});
