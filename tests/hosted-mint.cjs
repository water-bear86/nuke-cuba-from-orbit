'use strict';
const assert=require('node:assert/strict');
const {mock}=require('node:test');
const {runHosted}=require('../dist/hosted-mint.cjs');
const publication=require('../dist/publication.cjs');
const {example}=require('../dist/mainnet-replay.cjs');
const bs58=require('node:module').createRequire(require.resolve('../dist/transfers.cjs'))('bs58').default;
const address=n=>bs58.encode(Buffer.alloc(32,n));
const digest='aa'.repeat(32),id='bb'.repeat(12),owner=address(1),referee=address(2);
const receipt={id,mode:'sol',scoring:3};
const record={proof:{receiptDigest:digest},payout:'finalized'};
const spec={digest,id,owner,uri:'https://example.com',name:'Game',resultMemo:'NCFO3:result:ranked:'+digest};
const key='trophy-wire-'+id;
const empty={checked:0,confirmed:0,delayed:0,errors:0};
const delayed={...empty,checked:1,delayed:1},fail={...empty,checked:1,errors:1};
const passed={...empty,checked:1,confirmed:1};
const clone=structuredClone;
function mockTx(n){
  const sig=Buffer.alloc(64,n);
  const message=Buffer.concat([Buffer.of(1,0,0,1),Buffer.alloc(32,23),Buffer.alloc(32,42),Buffer.of(0)]);
  return {signature:bs58.encode(sig),wire:Buffer.concat([Buffer.of(1),sig,message]).toString('base64')};
}
function setup(){
  const rows=new Map([['proof-'+digest,clone(receipt)],['proof-turns-'+digest,clone(record)]]);
  const store={
    read:async k=>clone(rows.get(k)),
    async create(k,v){assert.equal(k,key);assert(!rows.has(k));rows.set(k,clone(v))},
    async update(k,fn){
      for(;;){
        const old=rows.get(k),value=await fn(clone(old));
        if(rows.get(k)===old){rows.set(k,clone(value));return value}
      }
    }
  };
  const queue={
    jobs:[digest,digest],completions:[],
    async list(){return {digests:this.jobs,issuer:address(3),referee,tree:publication.tree}},
    async complete(hash,sig){
      assert.equal(hash,digest);
      if(this.offline)throw Error('Untrusted error with sensitive data');
      this.completions.push(sig);this.jobs=[];
    }
  };
  const service={
    address:address(3),state:'pending',prepared:0,sent:[],
    async prepare(args){assert.equal(args.owner,owner);return mockTx(++this.prepared)},
    async simulate(){return {err:null,fee:5000,accounts:[{lamports:1_905_000}]}},
    async status(){return this.state},
    async send(tx){
      assert.equal(rows.get(key).wire,tx.wire);
      this.sent.push(tx);throw Error('Ambiguous delivery');
    }
  };
  const request=async(method,args)=>{
    assert.equal(method,'getBalance');assert.equal(args[0],service.address);
    return {value:2_000_000};
  };
  const run=()=>runHosted({store,queue,service,referee,request});
  return {rows,service,queue,run};
}
(async()=>{
  // check-ranked.cjs tests the real proof and payout validation. Here the
  // substitute only accepts the exact archived fixture and expected referee.
  const checker=mock.method(publication,'publication',async(hash,data,ref,request,delegate)=>{
    assert.equal(delegate,address(3));
    assert.equal(hash,digest);assert.deepEqual(data,{...record,receipt});
    assert.equal(ref,referee);assert.equal(typeof request,'function');return spec;
  });
  try{
    const {run,rows,service,queue}=setup();
    assert.deepEqual(await run(),delayed);
    assert(!rows.has('trophy-'+id));
    assert.equal(service.sent.length,1);
    assert.deepEqual(await run(),delayed);
    assert.equal(service.sent.length,1);
    rows.get(key).nextSend=0;
    assert.deepEqual(await run(),delayed);
    assert.deepEqual(service.sent,[mockTx(1),mockTx(1)]);
    assert.equal(queue.completions.length,0);
    service.state='confirmed';queue.offline=true;
    assert.deepEqual(await run(),fail);
    assert(!rows.get(key).wire);
    queue.offline=false;
    assert.deepEqual(await run(),passed);
    assert.deepEqual(queue.completions,[mockTx(1).signature]);
    assert.equal(service.prepared,1);
    assert.deepEqual(await run(),empty);
    const mismatch=setup();mismatch.service.address=address(4);
    assert.deepEqual(await mismatch.run(),{...empty,errors:1});
    assert.equal(mismatch.service.prepared,0);
    const race=setup();
    await Promise.all([race.run(),race.run(),race.run()]);
    assert.equal(race.service.sent.length,1);
    const stale=setup();
    stale.rows.set('trophy-'+id,{owner,digest,status:'confirmed',signature:mockTx(5).signature});
    assert.deepEqual(await stale.run(),passed);
    assert.equal(stale.service.prepared,0);
    for(const v of [{err:{error:true}},{fee:50_000},{accounts:[{lamports:1_899_999}]},{accounts:[{lamports:0}]}]){
      const low=setup(),simulate=low.service.simulate;
      low.service.simulate=async()=>({...await simulate(),...v});
      assert.deepEqual(await low.run(),fail);
      assert.equal(low.service.sent.length,0);assert(!low.rows.has(key));
    }
    const unpaid=setup(),calls=checker.mock.callCount();
    unpaid.rows.get('proof-turns-'+digest).payout=null;
    assert.deepEqual(await unpaid.run(),fail);
    unpaid.rows.set('proof-turns-'+digest,record);
    unpaid.rows.set('proof-'+digest,{...receipt,mode:'free'});
    assert.deepEqual(await unpaid.run(),fail);
    unpaid.queue.jobs=[example.digest,'0'.repeat(64),'1'.repeat(64)];
    assert.deepEqual(await unpaid.run(),{...empty,checked:2,errors:2});
    assert.equal(checker.mock.callCount(),calls);
    assert.equal(unpaid.service.prepared,0);
    const rejected=setup();rejected.rows.get('proof-turns-'+digest).payout='wrong';
    assert.deepEqual(await rejected.run(),fail);assert.equal(rejected.service.prepared,0);
    console.log('PASS hosted mint eligibility, budget, duplicate delivery, durable journal, callback retry and sanitized errors');
  }finally{checker.mock.restore()}
})().catch(e=>{console.error(e);process.exitCode=1});
