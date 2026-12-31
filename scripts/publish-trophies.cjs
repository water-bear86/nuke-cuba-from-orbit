'use strict';
// Local signer. Its only input from the server is a list of receipt hashes.
// The local ledger is append-once per match before any network submission.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {issuer,tree,publication,confirmedMint,origin}=require('../dist/publication.cjs');
const {rpc,GENESIS}=require('../dist/transfers.cjs');
const {example}=require('../dist/mainnet-replay.cjs');
const {verifyMatch}=require('../dist/results.cjs');
const pattern=/^[a-f0-9]{64}$/;
const api=origin+'/api/pvp';
async function json(endpoint,options={}){
  const res=await fetch(api+endpoint,{...options,signal:AbortSignal.timeout(16000),redirect:'error',cache:'no-store'});
  assert(res.ok,'Public proof service returned '+res.status);
  const text=await res.text();
  assert(text.length<8*1024*1024,'Oversized proof');
  return JSON.parse(text);
}
async function publish(spec,dir,service,request=rpc){
  assert.equal(service.address,issuer);
  assert(/^[a-f0-9]{24}$/.test(spec.id)&&pattern.test(spec.digest));
  const file=path.join(dir,spec.id+'.json');
  const read=()=>JSON.parse(fs.readFileSync(file,'utf8'));
  if(!fs.existsSync(file)){
    const tx=await service.prepare(spec);
    const balance=(await request('getBalance',[issuer,{commitment:'confirmed'}])).value;
    const v=await service.simulate(tx);
    assert.equal(v.err,null,'Simulation failed');
    const after=v.accounts[0].lamports;
    assert(Number.isSafeInteger(balance)&&Number.isSafeInteger(after)&&after>=890880&&
      balance>after&&balance-after<=100000&&v.fee<=10000,'Issuer budget check failed');
    // A losing concurrent process must not send its transaction.
    fs.writeFileSync(file,JSON.stringify({spec,tx}),{flag:'wx',mode:0o600,flush:true});
  }
  const saved=read();
  assert.deepEqual(saved.spec,spec,'Conflicting receipt for this match');
  const {tx}=saved;
  const state=await service.status(tx.signature);
  assert.notEqual(state,'failed','Inspect finalized failure before recovery');
  if(state==='pending'){
    await service.send(tx);
    console.log('Submitted',spec.digest,tx.signature);
    for(let i=0;i<10;i++){
      await new Promise(resolve=>setTimeout(resolve,2500));
      if(await service.status(tx.signature)!=='pending')break;
    }
  }
  return confirmedMint(spec,tx.signature,request);
}
async function main(){
  process.umask(0o077);
  const root=path.resolve(process.env.NCFO_ISSUER_DIR);
  const dir=path.join(root,'ledger');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const exhibition=process.argv[2]==='--exhibition';
  const queue=exhibition?{digests:[example.digest]}:await json('?mintQueue=1');
  assert(Array.isArray(queue.digests)&&queue.digests.length<=16);
  if(!exhibition){
    assert.equal(queue.referee,process.env.NCFO_REFEREE);
    assert.equal(queue.issuer,issuer);
    assert.equal(queue.tree,tree);
  }
  if(!queue.digests.length)return;
  const keyfile=path.join(root,'issuer.json');
  assert(!(fs.statSync(keyfile).mode&0o077),'Issuer key must be owner-only');
  const service=require('../dist/bubblegum.cjs').issuer({tree,rpc,
    secret:Buffer.from(JSON.parse(fs.readFileSync(keyfile,'utf8'))).toString('base64')});
  assert.equal(service.address,issuer);
  assert.equal(await rpc('getGenesisHash',[]),GENESIS);
  for(const digest of queue.digests){
    try{
      assert(pattern.test(digest)&&((digest===example.digest)===exhibition));
      const record=exhibition?example:await json('?turns='+digest);
      const spec=await publication(digest,record,process.env.NCFO_REFEREE);
      const meta=await json('?metadata='+digest);
      assert.equal(meta.name,spec.name);
      assert.equal(meta.digest,digest);
      assert.equal(verifyMatch(meta.receipt),digest);
      const result=await publish(spec,dir,service);
      console.log('Confirmed',JSON.stringify({digest,...result}));
      if(exhibition)continue;
      // Only public data goes back to the archive. The site re-reads Solana.
      const reply=await json('',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'publishTrophy',digest,signature:result.signature})});
      assert.equal(reply.assetId,result.assetId);
    }catch(e){
      console.error('Publication delayed',digest,e.name,String(e.message).slice(0,92));
      process.exitCode=1;
    }
  }
}
if(require.main===module)main().catch(e=>{console.error('Issuer unavailable',e.name,String(e.message).slice(0,92));process.exitCode=1});
module.exports={publish};
