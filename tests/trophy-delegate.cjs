'use strict';
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const load=require('node:module').createRequire(require.resolve('../dist/trophy-delegate.cjs'));
const {openDelegate,cron,publicStatus}=load('./trophy-delegate.cjs');
const {tree,issuer}=load('./publication.cjs');
const {GENESIS}=load('./transfers.cjs');
const {getTreeConfigAccountDataSerializer,MPL_BUBBLEGUM_PROGRAM_ID,Version,DecompressibleState}=load('@metaplex-foundation/mpl-bubblegum');
const rows=new Map();
const store={
  read:async k=>structuredClone(rows.get(k)),
  async create(k,v){assert(!rows.has(k));rows.set(k,structuredClone(v))},
  async update(k,fn){const v=await fn(await this.read(k));rows.set(k,structuredClone(v));return v}
};
const env={VERCEL_ENV:'production',CNFT_TREE:tree,TROPHY_WRAP_KEY:randomBytes(32).toString('base64')};
const referee=load('bs58').default.encode(randomBytes(32));
let delegate=issuer,balance=0;
async function request(op){
  if(op==='getGenesisHash')return GENESIS;
  if(op==='getBalance')return {value:balance};
  if(op==='getAccountInfo'){
    const bytes=getTreeConfigAccountDataSerializer().serialize({treeCreator:issuer,treeDelegate:delegate,
      isPublic:false,version:Version.V2,totalMintCapacity:16384n,numMinted:1n,isDecompressible:DecompressibleState.Disabled});
    return {value:{owner:MPL_BUBBLEGUM_PROGRAM_ID,data:[Buffer.from(bytes).toString('base64'),'base64']}};
  }
  throw Error(op);
}
const config={store,env,request,referee};
(async()=>{
  await assert.rejects(openDelegate({...config,env:{...env,VERCEL_ENV:'preview'}}));
  const [a,b]=await Promise.all([openDelegate(config),openDelegate(config)]);
  assert.equal(a.service.address,b.service.address);
  assert.equal(a.proof,b.proof);
  assert.notEqual(a.service.address,issuer);
  assert.equal(rows.size,1);
  const record=await store.read('trophy-delegate-v1');
  assert.deepEqual(Object.keys(record),['version','address','sealed']);
  await assert.rejects(openDelegate({...config,referee:issuer}));
  await assert.rejects(openDelegate({...config,env:{...env,TROPHY_WRAP_KEY:randomBytes(32).toString('base64')}}));
  assert.equal((await cron(config)).enabled,false);
  const status=await publicStatus(store,referee);
  assert.equal(status.address,record.address);
  assert.equal(status.proof,a.proof);
  assert(!JSON.stringify(status).includes(record.sealed));
  assert(!JSON.stringify(status).includes(env.TROPHY_WRAP_KEY));
  delegate=record.address;
  balance=9905000;
  assert.equal((await cron(config)).enabled,false);
  env.CNFT_DELEGATE=delegate;
  assert.deepEqual(await cron(config),{address:delegate,enabled:true,checked:0,confirmed:0,delayed:0,errors:0});
  assert.equal((await publicStatus(store,referee)).state,'active');
  balance=900000;
  assert.equal((await cron(config)).enabled,false);
  rows.delete('trophy-delegate-v1');
  await assert.rejects(openDelegate(config),/Missing delegate/);
  assert.equal(rows.size,1);
  console.log('PASS hosted generation, encrypted storage, race handling, signed identity, pin, on-chain delegation and budget gates');
})().catch(e=>{console.error(e.message);process.exitCode=1});
