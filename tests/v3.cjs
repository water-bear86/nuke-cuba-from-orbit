'use strict';
// node tests/v3.cjs [path/to/v3.so]
// Isolated LiteSVM only. All signing keys are deterministic public test fixtures.
const assert=require('node:assert/strict');
const {createPrivateKey,createPublicKey,sign}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {LiteSVM,FailedTransactionMetadata,InstructionErrorFieldless}=require('litesvm');
const load=require('node:module').createRequire(require.resolve('../dist/v3.cjs'));
const {AccountRole}=load('@solana/instructions');
const {getCompiledTransactionMessageDecoder,decompileTransactionMessage}=load('@solana/transaction-messages');
const {compileTransaction}=load('@solana/transactions');
const bs58=load('bs58').default;
const {FEE_ADDRESS}=load('./transfers.cjs');
const v3=load('./v3.cjs');
const {checkLogs,program:liveProgram}=load('./mainnet-replay.cjs');
const {receipt}=require('../proofs/examples/walkoff.json');
const [opening,extra]=receipt.rounds;
const salts=[Buffer.alloc(16,0xaa),Buffer.alloc(16,0xbb)];
const commit=i=>v3.commitment(receipt.rounds[i].seed,salts[i]);
const post=(round,seat)=>({round,seed:receipt.rounds[round].seed,salt:salts[round],inputs:receipt.rounds[round].inputs[seat]});

// Host lands just inside each catch boundary. The same shots one ms later are caught.
const edges={seed:opening.seed,inputs:[
  [[1796,'left'],[1639,'left'],[1567,'left'],[1462,'right'],[1370,'right'],[1307,'bunt']],
  [[1797,'left'],[1640,'left'],[1568,'left'],[1463,'right'],[1371,'right'],[1308,'bunt']]
]};

const keys=new Map();
function fixture(n){
  const key=createPrivateKey({format:'der',type:'pkcs8',key:Buffer.concat([
    Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,n)])});
  const wallet=bs58.encode(createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32));
  keys.set(wallet,key);
  return wallet;
}
const [host,guest,referee,payer,program,sessionA,sessionB,other]=[1,2,3,4,5,6,7,8].map(fixture);
const now=1_800_000_000,expiry=now+86_400;
async function match(id,stake=1_000_000_000){
  const room={id,program,stake,referee,refundAt:expiry*1000,
    players:[{wallet:host,session:sessionA},{wallet:guest,session:sessionB}]};
  room.escrow=await v3.derive(room);
  return room;
}
const decode=tx=>structuredClone(decompileTransactionMessage(getCompiledTransactionMessageDecoder().decode(tx.messageBytes)));
function codecs(room){
  assert.equal(v3.packRound(extra).toString('hex'),'9d3371e47718ffff');
  assert.equal(v3.packRound(opening).toString('hex'),'2b252b13ec197018f416ffffffffffffec197018f416ffffffffffff');
  assert.equal(commit(0).toString('hex'),'2139486b410f643234df06b6ff0f0f72e7f8e840e9403767e6c3237b1daa4840');
  for(const sample of [opening,extra,edges,{seed:0xffffffff,inputs:[[[0,'']],[[2000,'bunt']]]}]){
    assert.deepEqual(v3.unpackRound(v3.packRound(sample)),sample);
  }
  for(const shot of [undefined,[0,'bogus'],[1.5,''],[2001,''],[-1,''],['0',''],[]]){
    assert.throws(()=>v3.packShot(shot));
  }
  assert.throws(()=>v3.packRound({...opening,seed:-1}));
  assert.throws(()=>v3.packRound({...opening,seed:2**32}));
  assert.throws(()=>v3.packRound({...opening,inputs:[opening.inputs[0],[null]]}));
  assert.throws(()=>v3.unpackRound(Buffer.alloc(9)));
  assert.throws(()=>v3.unpackRound(Buffer.from('9d3371e47718feff','hex')));
  assert.throws(()=>v3.verifyGame(program,payer,hash,[]));
  assert.throws(()=>v3.verifyGame(program,payer,hash,[extra]));
  assert.throws(()=>v3.readRecord(Buffer.alloc(256)));
  assert.throws(()=>v3.commitment(opening.seed,Buffer.alloc(17)));
  const hash={blockhash:program,lastValidBlockHeight:1000n};
  const fund={commitment:commit(0)};
  assert.throws(()=>v3.compile({...room,referee:sessionB},0,payer,hash,fund),/Duplicate/);
  assert.throws(()=>v3.compile(room,1,payer,hash,{...post(0,0),round:1}));
  assert.throws(()=>v3.compile(room,4,payer,hash,{...fund,round:0}));
  assert.throws(()=>v3.compile(room,6,payer,hash,opening));
  const tx=v3.verifyRound(program,payer,hash,opening);
  assert.deepEqual(Object.keys(tx.signatures),[payer]);
  const [ix]=decode(tx).instructions;
  assert.deepEqual(ix.accounts,[{address:'11111111111111111111111111111111',role:AccountRole.READONLY}]);
  assert.deepEqual(Buffer.from(ix.data),Buffer.concat([Buffer.from([6]),v3.packRound(opening)]));
  const expected=[[host,guest],[sessionA,referee],[sessionB,referee],[],[referee],[]];
  for(const [op,fields] of [fund,post(0,0),post(0,1),{},{round:1,commitment:commit(1)},{}].entries()){
    const tx=v3.compile(room,op,payer,hash,fields);
    assert.deepEqual(Object.keys(tx.signatures).sort(),[payer,...expected[op]].sort());
    assert(Object.values(tx.signatures).every(s=>s===null));
  }
}

let count=0,peakCU=0n;
function execute(vm,room,label,op,fields,{time=now,reject=false,edit,delta=[0n,0n,0n,0n]}={}){
  vm.expireBlockhash();
  const clock=vm.getClock();
  clock.unixTimestamp=BigInt(time);
  vm.setClock(clock);
  const hash={blockhash:vm.latestBlockhash(),lastValidBlockHeight:1000n};
  const simulate=op===6||op===7;
  let tx=op===7?v3.verifyGame(program,payer,hash,fields):simulate?v3.verifyRound(program,payer,hash,fields):v3.compile(room,op,payer,hash,fields);
  if(edit){
    const msg=decode(tx);
    edit(msg.instructions[0]);
    tx=compileTransaction(msg);
  }
  const signatures=Object.fromEntries(Object.keys(tx.signatures).map(k=>[k,sign(null,tx.messageBytes,keys.get(k))]));
  const signed={...tx,signatures};
  const snapshot=()=>[host,guest,FEE_ADDRESS,room.escrow,referee,sessionA,sessionB,other].map(k=>vm.getAccount(k));
  const before=snapshot(),paid=vm.getBalance(payer);
  const result=simulate?vm.simulateTransaction(signed):vm.sendTransaction(signed);
  const failed=result instanceof FailedTransactionMetadata;
  const meta=failed||simulate?result.meta():result;
  const context=label+'\n'+meta.logs().join('\n');
  assert.equal(failed,reject,context);
  assert.equal(paid-vm.getBalance(payer),simulate?0n:5000n*BigInt(Object.keys(signatures).length),context);
  const after=snapshot();
  if(simulate||failed)assert.deepEqual(after,before,context);
  if(failed){
    const error=result.err();
    assert.equal(error.index,0,context);
    assert(context.includes('Program '+program+' invoke [1]'),context);
    assert(!['ProgramFailedToComplete','ProgramFailedToCompile','ComputationalBudgetExceeded']
      .includes(InstructionErrorFieldless[error.err()]),context);
  }else if(!simulate){
    const changes=after.map((account,i)=>(account.lamports??0n)-(before[i].lamports??0n));
    assert.deepEqual(changes,[...delta,0n,0n,0n,0n],context);
    assert.equal(changes.reduce((x,y)=>x+y,0n),0n,context);
    if(delta[3]<0n)assert(!after[3].exists,label+' must close escrow');
    else assert.equal(after[3].programAddress,program,context);
  }
  count++;
  if(meta.computeUnitsConsumed()>peakCU)peakCU=meta.computeUnitsConsumed();
  if(simulate&&!failed){
    return checkLogs(meta.logs().map(line=>line.replace(program,liveProgram)));
  }
}

async function main(){
  const room=await match(receipt.id);
  codecs(room);
  const vm=new LiteSVM();
  const readonly=process.argv[2]==='--verifier-only';
  const name=readonly?'verifier.so':'v3.so';
  vm.addProgram(program,readFileSync(process.argv[readonly?3:2]||join(__dirname,'../escrow/target/lean/'+name)));
  for(const key of [host,guest,payer,FEE_ADDRESS])vm.airdrop(key,100_000_000_000n);
  const verify=(label,round,opts)=>execute(vm,room,label,6,round,opts);
  const reg=verify('verify regulation',opening),ot=verify('verify walk-off bunt',extra);
  assert.deepEqual(reg,[1425,1425]);
  assert.deepEqual(ot,[24,0]);
  assert.deepEqual(reg.map((v,i)=>v+ot[i]),receipt.players.map(p=>p.score.feet));
  assert.deepEqual(verify('fielding boundaries',edges),[217+310+275+290+310+55,0]);
  verify('malformed round length',extra,{reject:true,edit:ix=>{ix.data=ix.data.slice(0,-1)}});
  verify('noncanonical take',extra,{reject:true,edit:ix=>{ix.data[7]=0xfe}});
  const swap=(i,key)=>ix=>{ix.accounts[i].address=key};
  verify('incorrect account',extra,{reject:true,edit:swap(0,other)});

  const gameCheck=(label,rounds,opts)=>execute(vm,room,label,7,rounds,opts);
  assert.deepEqual(gameCheck('full walk-off',[opening,extra]),[1449,1425]);
  gameCheck('incomplete tie',[opening],{reject:true});
  gameCheck('already over',[opening,extra,extra],{reject:true});
  gameCheck('trailing byte',[opening,extra],{reject:true,edit:ix=>{ix.data=Buffer.concat([ix.data,Buffer.from([0])])}});
  const tie={...extra,inputs:[extra.inputs[0],extra.inputs[0]]};
  const long=[opening,...Array(94).fill(tie),extra];
  assert.deepEqual(gameCheck('96 innings',long),[3705,3681]);
  gameCheck('97 innings',long,{reject:true,edit:ix=>{ix.data=Buffer.concat([ix.data,v3.packRound(extra)])}});
  if(readonly){
    for(let op=0;op<6;op++)verify('reject escrow op '+op,opening,{reject:true,edit:ix=>{ix.data[0]=op}});
    console.log('Read-only LiteSVM passed '+count+' cases. Peak '+peakCU+' CU.');
    return;
  }
  const role=(i,value)=>ix=>{ix.accounts[i].role=value};
  const fund={commitment:commit(0)},bind={round:1,commitment:commit(1)};
  const run=(...args)=>execute(vm,room,...args);
  const reject=(label,op,fields,edit,time)=>run(label,op,fields,{reject:true,edit,time});
  const record=(round,status,commitment,score=0,deadline=0)=>{
    const {id,stake,refundAt,players}=room;
    assert.deepEqual(v3.readRecord(vm.getAccount(room.escrow).data),
      {id,stake,refundAt,referee,players,round,status,commitment,score,deadline});
  };
  const stake=BigInt(room.stake),pool=stake*2n,cut=pool*3n/100n,prize=pool-cut;
  const fundDelta=[-stake,-stake,0n,pool];
  reject('unsigned host',0,fund,role(1,AccountRole.WRITABLE));
  reject('unsigned guest',0,fund,role(2,AccountRole.WRITABLE));
  reject('duplicate session',0,fund,swap(7,sessionA));
  run('both wallets approve',0,fund,{delta:fundDelta});
  record(0,1,commit(0));
  reject('duplicate funding',0,fund);
  const a=post(0,0),b=post(0,1);
  reject('wrong seed',1,{...a,seed:a.seed+1});
  reject('wrong salt',1,{...a,salt:salts[1]});
  reject('wrong round',1,post(1,0));
  reject('invalid swing',1,a,ix=>{ix.data[53]=0x44;ix.data[54]=0x1f});
  reject('truncated turn',1,a,ix=>{ix.data=ix.data.slice(0,-2)});
  reject('missing referee signature',1,a,role(3,AccountRole.READONLY));
  reject('missing host session signature',1,a,role(6,AccountRole.READONLY));
  reject('wrong session',1,a,swap(6,other));
  reject('wrong referee',1,a,swap(3,other));
  reject('wrong house',1,a,swap(4,other));
  reject('wrong guest',1,a,swap(2,other));
  reject('premature forfeit',5,{});
  reject('overwrite commitment',4,bind);
  run('host posts',1,a);
  record(0,2,commit(0),1425,now+300);
  reject('duplicate post',1,a);
  reject('missing guest session signature',2,b,role(7,AccountRole.READONLY));
  reject('wrong seed on reply',2,{...b,seed:b.seed+1});
  reject('early forfeit',5,{},null,now+299);
  run('tie goes to extras',2,b,{time:now+299});
  record(1,0,Buffer.alloc(32));
  reject('post before next commitment',1,post(1,0));
  reject('unsigned bind',4,bind,role(3,AccountRole.READONLY));
  reject('wrong inning bind',4,{...bind,round:2});
  run('bind new pitch',4,bind,{time:now+300});
  record(1,1,commit(1));
  reject('replay regulation',1,a);
  run('guest takes',2,post(1,1),{time:now+301});
  record(1,3,commit(1),0,now+601);
  run('24-foot bunt wins',1,post(1,0),{time:now+302,delta:[prize,0n,cut,-pool]});
  reject('no double settlement',1,post(1,0));
  reject('no refund after payment',3,{},null,expiry);

  const game=async id=>{
    const r=await match(id.repeat(12));
    const send=(...args)=>execute(vm,r,...args);
    send('open '+id,0,fund,{delta:fundDelta});
    return send;
  };
  const regular=await game('ab');
  regular('guest posts first',2,b);
  regular('guest wins regulation',1,{...a,inputs:Array(6).fill(null)},{delta:[0n,prize,cut,-pool]});
  const slow=await game('ac');
  slow('host posts zero',1,{...a,inputs:Array(6).fill(null)});
  slow('late reply',2,b,{time:now+300,reject:true});
  slow('permissionless forfeit',5,{},{time:now+300,delta:[prize,0n,cut,-pool]});
  const idle=await game('ad');
  idle('premature refund',3,{},{time:expiry-1,reject:true});
  idle('stale post',1,a,{time:expiry,reject:true});
  idle('permissionless refund',3,{},{time:expiry,delta:[stake,stake,0n,-pool]});
  console.log('V3 LiteSVM passed '+count+' cases. Walk-off 1449 to 1425. Peak '+peakCU+' CU.');
}
main().catch(err=>{console.error(err);process.exitCode=1});
