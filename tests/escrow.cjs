'use strict';
// node tests/escrow.cjs [--rust-only | path/to/lean-escrow.so]
// No RPC. Sign each transaction once and send the same bytes to isolated VMs.
const assert = require('node:assert/strict');
const { createHash, createPrivateKey, createPublicKey, sign } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { LiteSVM, FailedTransactionMetadata, InstructionErrorFieldless } = require('litesvm');
const load = require('node:module').createRequire(require.resolve('../dist/transfers.cjs'));
const { compile, derive, FEE_ADDRESS } = load('./transfers.cjs');
const { getProgramDerivedAddress } = load('@solana/addresses');
const { AccountRole } = load('@solana/instructions');
const { getCompiledTransactionMessageDecoder, decompileTransactionMessage } = load('@solana/transaction-messages');
const { compileTransaction } = load('@solana/transactions');
const bs58 = load('bs58').default;

// Public deterministic fixtures keep the same program address and PDA bumps across runs.
const keys = new Map();
function fixture(n) {
  const key = createPrivateKey({
    format: 'der', type: 'pkcs8',
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, n)])
  });
  const wallet = bs58.encode(createPublicKey(key).export({format: 'der', type: 'spki'}).subarray(-32));
  keys.set(wallet, key);
  return wallet;
}
const [host, guest, referee, payer, program, other, poor] = [1, 2, 3, 4, 5, 6, 7].map(fixture);
const now = 1_800_000_000;
const tracked = [host, guest, referee, FEE_ADDRESS, other, poor];
const rust = readFileSync(join(__dirname, '../escrow/target/sbpfv3-solana-solana/release/orbital_escrow.so'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(digest(rust), 'bae9b05bf1ae5d9cf74e3cec9daa895087ad20410528f83665be2467a5c8682a',
  'Expected the pinned escrow reference build');
const programs = { Rust: rust };
if (process.argv[2] !== '--rust-only') {
  programs.Lean = readFileSync(process.argv[2] || join(__dirname, '../escrow/target/lean/escrow.so'));
  assert.notEqual(digest(programs.Lean), digest(rust), 'Candidate must differ from Rust');
}
const machines = Object.entries(programs).map(([name, binary]) => {
  const vm = new LiteSVM();
  vm.addProgram(program, binary);
  for (const wallet of [host, guest, payer, other, FEE_ADDRESS]) vm.airdrop(wallet, 100_000_000_000n);
  return {name, vm};
});

async function match(id, stake = 1_000_000_000, window = 86_400, second = guest) {
  const room = {id: id.repeat(12), program, referee, players: [{wallet: host}, {wallet: second}],
    refundAt: (now + window) * 1000, stake};
  room.escrow = await derive(room);
  return room;
}

// Build the exact record independently of the Solana program.
function record(room) {
  const fields = Buffer.alloc(16);
  fields.writeBigInt64LE(BigInt(room.refundAt / 1000));
  fields.writeBigUInt64LE(BigInt(room.stake), 8);
  return Buffer.concat([Buffer.from('NCF2'), Buffer.from(room.id, 'hex'), fields,
    ...room.players.map(p => bs58.decode(p.wallet)), bs58.decode(room.referee)]);
}

let count = 0;
function run(label, room, op, time, accept, edit) {
  // A fresh blockhash forces repeats through the program instead of the replay cache.
  for (const {vm} of machines) {
    vm.expireBlockhash();
    const clock = vm.getClock();
    clock.unixTimestamp = BigInt(time);
    vm.setClock(clock);
  }
  const blockhash = machines[0].vm.latestBlockhash();
  // Use game-style fee payers on successful funding and claims. A separate
  // sponsor allows permissionless refunds and tests with missing player roles.
  const sponsor = accept && op !== 3 ? (op === 2 ? guest : host) : payer;
  let tx = compile(room, op, sponsor, {blockhash, lastValidBlockHeight: 1000n});
  let index = 0;
  if (edit) {
    const msg = structuredClone(decompileTransactionMessage(getCompiledTransactionMessageDecoder().decode(tx.messageBytes)));
    edit(msg.instructions[0], msg.instructions);
    index = msg.instructions.length - 1;
    tx = compileTransaction(msg);
  }
  const signatures = Object.fromEntries(Object.keys(tx.signatures).map(k => [k, sign(null, tx.messageBytes, keys.get(k))]));
  const signed = {...tx, signatures};
  const addresses = [...tracked, room.escrow];
  const results = machines.map(({name, vm}) => {
    const context = name + ' ' + label;
    assert.equal(vm.latestBlockhash(), blockhash, context);
    const snapshot = () => addresses.map(key => vm.getAccount(key));
    const before = snapshot();
    const paid = vm.getBalance(payer);
    const result = vm.sendTransaction(signed);
    const failed = result instanceof FailedTransactionMetadata;
    const logs = (failed ? result.meta() : result).logs().join('\n');
    assert.equal(!failed, accept, context + '\n' + logs);
    const networkFee = 5000n * BigInt(Object.keys(signatures).length);
    assert.equal(paid - vm.getBalance(payer), sponsor === payer ? networkFee : 0n, context);
    const after = snapshot();
    if (failed) {
      const error = result.err();
      assert.equal(error.index, index, context + '\n' + logs);
      assert(logs.includes('Program ' + program + ' invoke [1]'), context);
      assert(!['ProgramFailedToComplete', 'ProgramFailedToCompile', 'ComputationalBudgetExceeded']
        .includes(InstructionErrorFieldless[error.err()]), context + '\n' + logs);
      assert.deepEqual(after, before, context + ' must roll back');
    } else {
      const stake = BigInt(room.stake), total = 2n * stake;
      const dust = before.at(-1).lamports ?? 0n;
      const fee = total * 3n / 100n;
      const prize = total - fee;
      const extra = dust - total;
      const expected = [
        [-stake, -stake, 0n, 0n, 0n, 0n, total],
        [prize + extra, 0n, 0n, fee, 0n, 0n, -dust],
        [extra, prize, 0n, fee, 0n, 0n, -dust],
        [stake + extra, stake, 0n, 0n, 0n, 0n, -dust]
      ][op];
      const delta = after.map((a, i) => (a.lamports ?? 0n) - (before[i].lamports ?? 0n));
      if (sponsor !== payer) delta[addresses.indexOf(sponsor)] += networkFee;
      assert.deepEqual(delta, expected, context);
      assert.equal(delta.reduce((a, b) => a + b), 0n, context);
      const pot = after.at(-1);
      if (op === 0) {
        assert.equal(pot.programAddress, program, context);
        assert.deepEqual(Buffer.from(pot.data), record(room), context);
      } else assert(!pot.exists, context + ' must close the escrow');
    }
    return after;
  });
  if (results.length === 2) assert.deepEqual(results[1], results[0], 'Account parity for ' + label);
  count++;
}

async function main() {
  const room = await match('a1');
  const expiry = room.refundAt / 1000;
  const reject = (label, op, edit, time = now) => run(label, room, op, time, false, edit);
  const role = (i, role) => ix => { ix.accounts[i].role = role };
  const replace = (i, address) => ix => { ix.accounts[i].address = address };
  const twice = (ix, instructions) => instructions.push(ix);
  run('fund both entries', room, 0, now, true);
  reject('already funded', 0);
  reject('unsigned referee', 1, role(3, AccountRole.READONLY));
  reject('unsigned winner', 1, role(1, AccountRole.WRITABLE));
  reject('unsigned guest winner', 2, role(2, AccountRole.WRITABLE));
  reject('wrong referee', 1, replace(3, other));
  reject('wrong player', 1, replace(1, other));
  reject('wrong house', 1, replace(4, other));
  reject('read-only house', 2, role(4, AccountRole.READONLY));
  reject('wrong match', 2, ix => { ix.data[1] ^= 1 });
  reject('changed deadline', 2, ix => { ix.data[13] ^= 1 });
  reject('changed stake', 2, ix => Buffer.from(ix.data.buffer, ix.data.byteOffset).writeBigUInt64LE(10_000_000n, 21));
  // These are synthetic VM fixtures, independent of the valid wire inputs.
  // A valid PDA alone does not authenticate the contents or owner of its record.
  function corrupt(label, alter) {
    const saved = machines.map(({vm}) => vm.getAccount(room.escrow));
    machines.forEach(({vm}, i) => {
      const pot = structuredClone(saved[i]);
      alter(pot);
      vm.setAccount(pot);
    });
    reject(label, 1);
    machines.forEach(({vm}, i) => vm.setAccount(saved[i]));
  }
  corrupt('incorrect escrow owner', pot => { pot.programAddress = other });
  corrupt('incomplete stake pool', pot => { pot.lamports -= 1n });
  corrupt('incorrect record length', pot => { pot.data = pot.data.slice(0, 127) });
  for (const offset of [0, 31, 63, 95, 127]) {
    corrupt('incorrect record byte ' + offset, pot => { pot.data[offset] ^= 1 });
  }
  reject('two awards in one transaction', 1, twice);
  reject('premature refund', 3, null, expiry - 1);
  run('host wins just before expiry', room, 1, expiry - 1, true);
  reject('second award', 2, null, expiry - 1);
  reject('refund after award', 3, null, expiry);

  const small = await match('b2', 10_000_000, 85_800);
  for (const {vm} of machines) vm.airdrop(small.escrow, 2_000_001n);
  run('minimum entry and earliest deadline with unsolicited funds', small, 0, now, true);
  run('guest wins, excess to host', small, 2, now + 1, true);
  const large = await match('c3', 5_000_000_000, 87_000);
  run('maximum entry and latest deadline', large, 0, now, true);
  for (const {vm} of machines) vm.airdrop(large.escrow, 2_000_003n);
  run('award at expiry', large, 1, now + 87_000, false);
  run('two refunds in one transaction', large, 3, now + 87_000, false, twice);
  run('permissionless refund at expiry', large, 3, now + 87_000, true);
  run('second refund', large, 3, now + 87_001, false);

  reject('missing host signature', 0, role(1, AccountRole.WRITABLE));
  reject('missing guest signature', 0, role(2, AccountRole.WRITABLE));
  reject('incorrect escrow address', 0, replace(0, other));
  reject('wrong system account', 0, replace(5, other));
  reject('short data', 0, ix => { ix.data = ix.data.slice(0, 28) });
  reject('missing account', 0, ix => ix.accounts.pop());
  reject('unknown operation', 0, ix => { ix.data[0] = 4 });
  run('duplicated player', await match('d4', room.stake, 86_400, host), 0, now, false);
  run('insolvent guest rolls back host transfer', await match('d5', room.stake, 86_400, poor), 0, now, false);
  for (const window of [85_799, 87_001]) {
    run('invalid funding window ' + window, await match('d6', room.stake, window), 0, now, false);
  }
  // Invalid terms need matching PDAs so failures actually exercise the bounds checks.
  for (const [deadline, stake] of [[-1, room.stake], [expiry, 9_900_000], [expiry, 5_000_100_000], [expiry, 10_000_001]]) {
    const bytes = record({...room, refundAt: deadline * 1000, stake}).subarray(4, 32);
    const seeds = [Buffer.from('duel'), bytes, ...[host, guest, referee].map(k => bs58.decode(k))];
    const [escrow] = await getProgramDerivedAddress({programAddress: program, seeds});
    run('invalid terms ' + deadline + '/' + stake, {...room, escrow}, 0, now, false, ix => ix.data.set(bytes, 1));
  }
  console.log('PASS', count, 'local signed escrow cases on', Object.keys(programs).join(' and '));
}

main().catch(error => { console.error(error); process.exitCode = 1 });
