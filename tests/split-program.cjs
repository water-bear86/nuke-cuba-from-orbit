'use strict';
// Offline only. Build escrow/split/build.sh before running this file.
// Construct the instruction and expected state independently of the web adapter.
const assert = require('node:assert/strict');
const { createHash, createPrivateKey, createPublicKey, sign } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { LiteSVM, FailedTransactionMetadata, InstructionErrorFieldless } = require('litesvm');
const load = require('node:module').createRequire(require.resolve('../dist/transfers.cjs'));
const { getProgramDerivedAddress } = load('@solana/addresses');
const { AccountRole: role } = load('@solana/instructions');
const { createTransactionMessage, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions } = load('@solana/transaction-messages');
const { compileTransaction, getTransactionDecoder } = load('@solana/transactions');
const { GENESIS } = load('./transfers.cjs');
const recover = require('../escrow/refund.cjs');
const bs58 = load('bs58').default;
const binary = readFileSync(join(__dirname, '../escrow/split/target/sbpfv3-solana-solana/release/orbital_split.so'));
const hash = createHash('sha256').update(binary).digest('hex');
assert.equal(hash, '810ef443afc9f13e2d980b60d5af28c17fa2231b7cc62d50699bc61fcefb93c5');
const system = '11111111111111111111111111111111';
const house = '7kr6QQYM4aTQNindD5XwEGYpUS3cv5UyUx22ReYen9Q';
const keys = new Map();
// Public test-only identities with no relationship to a deployed program or wallet.
function fixture(n) {
  const key = createPrivateKey({type:'pkcs8',format:'der',
    key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,n)])});
  const wallet = bs58.encode(createPublicKey(key).export({type:'spki',format:'der'}).subarray(-32));
  keys.set(wallet,key);
  return wallet;
}
const [host, guest, judge, payer, program, other, poor] = [1,2,3,4,5,6,7].map(fixture);
const vm = new LiteSVM();
vm.addProgram(program,binary);
for (const id of [host,guest,judge,payer,other,house]) vm.airdrop(id,100_000_000_000n);
const now = 1_800_000_000, cutoff = now + 300, expiry = now + 86_400;
let sequence = 0, count = 0;
async function room(stake = 10_000_000n, until = expiry, rival = guest, prefix = 'duel3') {
  const identity = Buffer.alloc(28);
  identity.writeUInt32LE(++sequence);
  identity.writeBigInt64LE(BigInt(until),12);
  identity.writeBigUInt64LE(stake,20);
  const participants = [host,rival,judge].map(k=>bs58.decode(k));
  const [pot] = await getProgramDerivedAddress({programAddress:program,
    seeds:[Buffer.from(prefix),identity,...participants]});
  return {pot,identity,stake,rival,header:Buffer.concat([Buffer.from('NCF3'),identity,...participants])};
}
const meta = (address,role)=>({address,role});
function run(label, r, op, time, success, edit, sponsor) {
  vm.expireBlockhash();
  const clock = vm.getClock();
  clock.unixTimestamp = BigInt(time);
  vm.setClock(clock);
  const award = op===1 || op===2;
  const ix = {programAddress:program,data:Buffer.concat([Buffer.from([op]),r.identity]),accounts:[
    meta(r.pot,role.WRITABLE),
    meta(host,op===4?role.WRITABLE_SIGNER:role.WRITABLE),
    meta(r.rival,op===5?role.WRITABLE_SIGNER:role.WRITABLE),
    meta(judge,award?role.READONLY_SIGNER:role.READONLY),
    meta(house,award?role.WRITABLE:role.READONLY),
    meta(system,role.READONLY)
  ]};
  const instructions = [ix];
  if (edit) edit(ix,instructions);
  const feePayer = sponsor || (!success ? payer : op===4 ? host : op===5 ? guest : judge);
  let msg = setTransactionMessageFeePayer(feePayer,createTransactionMessage({version:'legacy'}));
  msg = setTransactionMessageLifetimeUsingBlockhash({blockhash:vm.latestBlockhash(),lastValidBlockHeight:1000n},msg);
  const tx = compileTransaction(appendTransactionMessageInstructions(instructions,msg));
  const signers = Object.keys(tx.signatures);
  if (success) assert.deepEqual(signers,[feePayer],label + ' must only require one signer');
  const signatures = Object.fromEntries(signers.map(k=>[k,sign(null,tx.messageBytes,keys.get(k))]));
  const snapshot = ()=>[host,guest,judge,house,other,poor,r.pot].map(k=>vm.getAccount(k));
  const before = snapshot(), balance = vm.getBalance(payer);
  const result = vm.sendTransaction({...tx,signatures});
  const failed = result instanceof FailedTransactionMetadata;
  const logs = (failed?result.meta():result).logs().join('\n');
  const detail = label+'\n'+logs;
  assert.equal(!failed,success,detail);
  const fee = BigInt(signers.length)*5000n;
  assert.equal(balance-vm.getBalance(payer),feePayer===payer ? fee : 0n,detail);
  const after = snapshot();
  count++;
  if (failed) {
    const error = result.err();
    assert.equal(error.index,instructions.length-1,detail);
    assert(logs.includes('Program '+program+' invoke [1]'),detail);
    assert(!['ProgramFailedToComplete','ProgramFailedToCompile','ComputationalBudgetExceeded']
      .includes(InstructionErrorFieldless[error.err()]),detail);
    assert.deepEqual(after,before,label+' must roll back');
    return;
  }
  const paid = before.at(-1).data?.[128] || 0;
  const stake = r.stake, prior = before.at(-1).lamports || 0n;
  const expected = [0n,0n,0n,0n,0n,0n,0n];
  if (op===4 || op===5) {
    expected[op-4] = -stake;
    expected[6] = stake;
    const mask = paid | (op===4?1:2);
    assert.equal(after.at(-1).programAddress,program,detail);
    assert.deepEqual(Buffer.from(after.at(-1).data),Buffer.concat([r.header,Buffer.from([mask])]),detail);
  } else {
    const a = paid&1 ? stake : 0n, b = paid&2 ? stake : 0n;
    const extra = prior-a-b;
    if (award) {
      expected[3] = 2n*stake*3n/100n;
      expected[op-1] = 2n*stake-expected[3]+extra;
    } else {
      expected[0] += a;
      expected[1] += b;
      expected[paid===2?1:0] += extra;
    }
    expected[6] = -prior;
    assert(!after.at(-1).exists,detail);
  }
  const delta = after.map((a,i)=>(a.lamports || 0n)-(before[i].lamports || 0n));
  if (feePayer!==payer) delta[[host,guest,judge].indexOf(feePayer)] += fee;
  assert.deepEqual(delta,expected,detail);
  assert.equal(delta.reduce((a,b)=>a+b),0n,detail);
}

async function recovery(mask, sponsor) {
  const r = await room();
  if (mask&1) run('prepare host recovery',r,4,now,true);
  if (mask&2) run('prepare guest recovery',r,5,now,true);
  const opens = mask===3 ? expiry : cutoff;
  let time = opens-1, mutable = false, invalidMask = false, wrongAddress = false;
  const loader = fixture(9);
  const account = (owner,executable,bytes)=>({value:{owner,executable,data:[Buffer.from(bytes).toString('base64'),'base64']}});
  // Supply the same finalized account layout as the loader, without
  // contacting an endpoint or using a project key.
  async function rpc(method,args) {
    switch (method) {
      case 'getGenesisHash':return GENESIS;
      case 'getAccountInfo':{
        const owner = 'BPFLoaderUpgradeab1e11111111111111111111111';
        if (args[0]===program)
          return account(owner,true,Buffer.concat([Buffer.from([2,0,0,0]),bs58.decode(loader)]));
        if (args[0]===loader) {
          const bytes = Buffer.concat([Buffer.alloc(45),binary]);
          bytes[0]=3;bytes[12]=+mutable;
          return account(owner,false,bytes);
        }
        assert.equal(args[0],r.pot);
        const pot = vm.getAccount(r.pot);
        if (!pot.exists) return {value:null};
        const bytes = Buffer.from(pot.data);
        if (invalidMask) bytes[128]=4;
        if (wrongAddress) bytes[4]^=1;
        return account(pot.programAddress,false,bytes);
      }
      case 'getSlot':return 123;
      case 'getBlockTime':return time;
      case 'getLatestBlockhash':return {value:{blockhash:vm.latestBlockhash(),lastValidBlockHeight:1000}};
      default:assert.fail('Unexpected RPC');
    }
  }
  const build = ()=>recover(r.pot,sponsor,rpc);
  await assert.rejects(build,/Refunds open at/);
  time = opens;
  mutable = true;await assert.rejects(build,/upgradable/);mutable = false;
  invalidMask = true;await assert.rejects(build,/deposit mask/);invalidMask = false;
  wrongAddress = true;await assert.rejects(build,/Incorrect match address/);wrongAddress = false;
  vm.expireBlockhash();
  const clock = vm.getClock();
  clock.unixTimestamp = BigInt(time);vm.setClock(clock);
  const before = [host,guest,house].map(k=>vm.getBalance(k));
  const result = await build();
  assert.deepEqual(result.recipients,[host,guest].filter((_,i)=>mask&(1<<i)));
  assert.equal(result.paidMask,mask);
  assert.equal(result.refundLamportsEach,Number(r.stake));
  assert.equal(result.refundOpensAt,new Date(opens*1000).toISOString());
  assert.equal(result.excessRecipient,mask===2?guest:host);
  const tx = getTransactionDecoder().decode(Buffer.from(result.unsignedTransactionBase64,'base64'));
  assert.deepEqual(Object.keys(tx.signatures),[sponsor]);
  assert.equal(tx.signatures[sponsor],null);
  const signatures = {[sponsor]:sign(null,tx.messageBytes,keys.get(sponsor))};
  const sent = vm.sendTransaction({...tx,signatures});
  assert(!(sent instanceof FailedTransactionMetadata),'independent recovery failed');
  assert(!vm.getAccount(r.pot).exists);
  const deltas = [host,guest,house].map((k,i)=>vm.getBalance(k)-before[i]+(k===sponsor?5000n:0n));
  assert.deepEqual(deltas,[mask&1?r.stake:0n,mask&2?r.stake:0n,0n]);
  await assert.rejects(build,/closed or unavailable/);
  count++;
}

async function accountChanges() {
  // After a seat funds, a wallet balance or account type can change. A
  // minimum unsolicited extra lamport must not strand a funded seat.
  for (const [target,op,both] of [[host,3,false],[guest,3,false],[judge,3,false],[house,3,false],
      [host,3,true],[guest,2,true],[host,2,true]]) {
    const r = await room();
    run('guest funds before account change',r,5,now,true);
    if (both) run('host funds before account change',r,4,now,true);
    const original = vm.getAccount(target);
    vm.setAccount({...vm.getAccount(program),address:target});
    try {
      run('account turned executable after funding',r,op,both&&op===3?expiry:cutoff,true,
        null,target===judge?payer:judge);
    } finally {
      vm.setAccount(original);
    }
  }
  for (const op of [2,3]) {
    const r = await room();
    if (op===2) run('host funds before emptying wallet',r,4,now,true);
    run('guest funds before host leaves',r,5,now,true);
    const original = vm.getAccount(host);
    const pot = vm.getAccount(r.pot);
    vm.setAccount({...pot,lamports:pot.lamports+1n});
    vm.setAccount({...original,lamports:0n});
    try {
      assert(!vm.getAccount(host).exists);
      run('one extra lamport goes to actual recipient',r,op,cutoff,true);
      assert(!vm.getAccount(host).exists);
    } finally {
      vm.setAccount(original);
    }
  }
}

async function main() {
  const no = (label,r,op,time,edit)=>run(label,r,op,time,false,edit);
  const yes = (label,r,op,time,sponsor)=>run(label,r,op,time,true,null,sponsor);
  const twice = (ix,list)=>list.push(ix);
  const change = (i,address)=>ix=>{ ix.accounts[i].address=address };
  const set = (i,role)=>ix=>{ ix.accounts[i].role=role };
  for (const first of [4,5]) {
    const second = 9-first;
    const r = await room(first===4?10_000_000n:5_000_000_000n);
    vm.airdrop(r.pot,2_000_001n);
    no('dust alone cannot refund',r,3,expiry);
    no('dust alone cannot pay',r,1,cutoff);
    no('double charge rolls back',r,first,now,twice);
    yes('fund first player',r,first,now);
    no('same player cannot retry deposit',r,first,now);
    no('cannot pay winner on one entry',r,1,cutoff);
    no('late second deposit',r,second,cutoff);
    yes('fund other player',r,second,cutoff-1);
    no('third deposit',r,second,cutoff-1);
    no('premature award',r,1,cutoff-1);
    no('judge signature required',r,2,cutoff,set(3,role.READONLY));
    no('wrong judge',r,2,cutoff,change(3,other));
    no('wrong player',r,2,cutoff,change(2,other));
    no('wrong house',r,2,cutoff,change(4,other));
    no('read-only house',r,2,cutoff,set(4,role.READONLY));
    no('no full refund before timeout',r,3,expiry-1);
    no('twice in one transaction',r,1,cutoff,twice);
    yes('automatic award',r,first-3,first===4?cutoff:expiry-1);
    no('no replay after payout',r,4,cutoff);
    no('no double award',r,2,cutoff);
    no('no refund after payout',r,3,expiry);

    const solo = await room();
    // Enough unsolicited SOL for both entries still cannot stand in for signatures.
    vm.airdrop(solo.pot,solo.stake*2n);
    yes('lone player funds',solo,first,now);
    no('dust cannot authorize payment',solo,2,cutoff);
    no('early single refund',solo,3,cutoff-1);
    yes('only contributing seat refunded',solo,3,cutoff,first===4?judge:payer);
    no('no replay after single refund',solo,second,cutoff);
    no('no duplicate single refund',solo,3,expiry);
  }
  const r = await room(100_000_000n);
  yes('host starts',r,4,now);
  yes('guest completes',r,5,now);
  vm.airdrop(r.pot,2_000_003n);
  const intact = vm.getAccount(r.pot);
  for (const edit of [p=>p.lamports=2n*r.stake-1n,
      p=>p.programAddress=other,p=>p.data=p.data.slice(0,128),p=>p.data[128]=0,p=>p.data[128]=4,
      ...[0,31,63,95,127].map(i=>p=>p.data[i]^=1)]) {
    const changed = structuredClone(intact);
    edit(changed);vm.setAccount(changed);
    no('malformed state',r,1,cutoff);
    vm.setAccount(intact);
  }
  no('late judge cannot override refund',r,1,expiry);
  no('duplicate refund rolls back',r,3,expiry,twice);
  yes('permissionless full refund',r,3,expiry,payer);
  no('second full refund',r,3,expiry);

  const bad = await room();
  no('missing host signature',bad,4,now,set(1,role.WRITABLE));
  no('missing guest signature',bad,5,now,set(2,role.WRITABLE));
  no('wrong program account',bad,5,now,change(5,other));
  no('wrong escrow account',bad,5,now,change(0,other));
  no('nonpayer must be writable',bad,4,now,set(2,role.READONLY));
  no('wrong instruction size',bad,5,now,ix=>{ix.data=ix.data.slice(0,-1)});
  no('missing account',bad,4,now,ix=>ix.accounts.pop());
  no('wrong identity',bad,4,now,ix=>{ix.data[2]^=1});
  no('wrong expiry',bad,4,now,ix=>{ix.data[13]^=1});
  no('wrong stake',bad,4,now,ix=>ix.data.writeBigUInt64LE(50_000_000n,21));
  no('V2 joint funding removed',bad,0,now);
  no('unsupported operation',bad,6,now);
  no('duplicate players',await room(undefined,expiry,host),4,now);
  no('V2 PDA rejected',await room(undefined,expiry,guest,'duel'),4,now);
  no('cutoff boundary',bad,4,cutoff);
  no('far future deadline',await room(undefined,now+87_001),4,now);
  for (const amount of [9_900_000n,5_000_100_000n,10_000_001n]) no('stake range and step',await room(amount),4,now);
  const low = await room(undefined,expiry,poor);
  yes('host funds while guest is underfunded',low,4,now);
  no('guest cannot complete deposit',low,5,now);
  yes('host can still recover',low,3,cutoff);
  await accountChanges();
  await recovery(1,host);
  await recovery(2,payer);
  await recovery(3,judge);
  console.log('PASS',count,'offline split escrow cases,',binary.length,'bytes, SHA-256',hash);
}
main().catch(e=>{console.error(e);process.exitCode=1});
