# Replay verification and experimental escrow in Lean

## Mainnet replay program

[Verifier.lean](Verifier.lean) and [Scoring.lean](Scoring.lean) compile to a separate read-only [Mainnet program](https://explorer.solana.com/address/3hWGiDjq4RtDDYADhALWMPoDfad9B1J4s3Hr19w5F1HH). The deployment is upgradeable. Its 7,864-byte binary has SHA-256 `603a97044716ba9d92ee500aca311c18120002d3e147277883a8469054a870ac`. Rebuild with `./escrow/lean/build.sh`, then run `node tests/v3.cjs --verifier-only` and `./tests/check-scoring.sh`. The compiler checks lowering, optimization, ELF, frame layout and spill safety. Its read-bounds proof is incomplete. No independent audit or complete theorem about all executions is claimed.

Use the System Program as the only read-only account. Opcode 6 checks one round. Opcode 7 checks six opening pitches per seat followed by up to 95 one-pitch tiebreaks. Every round must tie except the last. Encode each round as a little-endian u32 pitch seed followed by host then guest shots. Shots are little-endian u16 values of four times the elapsed milliseconds plus 0 for normal, 1 for left, 2 for right or 3 for bunt. Use 0xffff for a take. The program emits one log with marker 7, both totals in feet and two zeros. No instruction can fund or pay an escrow.

The [exhibition record](../../dist/walkoff-transaction.json) was finalized at slot 487758036. Only round inputs are in that transaction. The game archive provides display names, match ID and other metadata. Simulations for decisive V3 free and ranked matches through 96 rounds return the slot, program ID, instruction bytes and totals from the pinned build. The server and RPC remain trusted for the response. Anyone can replay the same bytes independently.

For [ranked V3](../../README.md#ranked-v3), both wallets sign a funding memo binding the pitch commitment and browser turn keys. The payout memo binds the receipt and signed moves. Claims can append opcode 7 for a decisive game of up to 64 rounds after a successful simulation. Longer games, forfeits and unavailable simulations omit that instruction. A score disagreement stops the server from offering the claim. The immutable Rust V2 escrow checks the winner and referee signatures independently of the replay. The server still measures timing and decides forfeits.

## Local escrow candidates

[GameV3.lean](GameV3.lean) adds one wallet-authorized session per seat, a salted seed commitment, referee co-signatures on each turn, integer scoring, overtime commitments, a 300-second response window and an expiry refund. Build with `./escrow/lean/build.sh --candidate` and run `node tests/v3.cjs` in LiteSVM. The additional whole-program spill check is unresolved for this candidate. The live server verifies turn signatures off-chain and uses V2 escrow for settlement. This candidate remains local. Do not fund it.

### V2 compatibility build

Experimental local build for LiteSVM. The live game still pins the immutable Rust program. This directory has no deployment or signing step and uses no network funds.

[Escrow.lean](Escrow.lean) implements all four instructions. The six accounts are the escrow, host, guest, referee, house and System Program. The 29 instruction bytes are the action, 12-byte match ID, signed 64-bit expiry and unsigned 64-bit stake in little-endian order. The address uses the original duel seeds, including both players and the referee. Changing program ID changes the escrow address.

| Action | Required conditions | Result |
| --- | --- | --- |
| 0 | Both players sign, expiry is 85,800 to 87,000 seconds away | Transfer equal stakes, allocate and assign the escrow, save the 128-byte NCF2 record |
| 1 or 2 | Referee and named winner sign before expiry | Pay the host or guest 97% and the pinned house 3% of both stakes |
| 3 | At or after expiry, anyone can trigger | Return one stake to each player without a house fee |

Both exits send unsolicited lamports to the host, clear the record and close the account. The referee attests to the winner. The program does not replay a game, validate a trophy or grant funds for a bunt.

## Reproduce the local comparison

Use Node.js, Solana platform-tools v1.54 and Lean 4.36.0 via elan or PATH. The standalone gameplay proof suite still uses its own pinned Lean 4.19.0. Run from the repository root.

```sh
npm --prefix dist ci
npm --prefix tests ci
./escrow/build.sh --locked
./escrow/lean/build.sh
node tests/escrow.cjs
```

The build checks out [lean-svm at abbdd19](https://github.com/aeyakovenko/lean-svm/tree/abbdd199f20c6680c1a6fc7edda2536b58c20fc8) under the ignored target directory. Set LEAN_SVM_DIR to reuse a clean checkout at that revision. The comparison checks the Rust reference hash, runs identical signed transactions on two isolated VMs and compares acceptance, balances, record bytes, ownership, closure and rollback. The 47 cases include expiry boundaries, duplicate claims in a transaction, invalid signatures or roles, insufficient funds and malformed accounts. Error numbers and compute costs can differ.

The tested Lean binary is 9,136 bytes. Its SHA-256 is `524b5f401147062884621b67ca73a57c5183beec24cd6ab33f35688a1134a258`.

## Verification boundary

[Proofs.lean](Proofs.lean) links the fixed-width functions used by the entrypoint in [Policy.lean](Policy.lean) to the shared [rule model](../../proofs/Rules.lean). It proves the entry grid, exact split without overflow, signed time ordering, funding window and signature and deadline predicates. It takes signature flags as inputs.

The strict compiler checks and spill-frame checks passed. The additional account read-bounds checker does not cover this program's stack buffers. The separate kernel proof for the complete executable remains open. Its final step requires a `calls_clear_lemma` for the data the entrypoint makes visible to cross-program invocations. The [compiler audit notes](https://github.com/aeyakovenko/lean-svm/blob/abbdd199f20c6680c1a6fc7edda2536b58c20fc8/AUDIT.md) describe these limits.

These checks establish specific properties and test cases. They do not establish equivalence for every possible transaction. The candidate is unaudited and should stay isolated from real deposits. Existing funded games and their refund paths must remain on the original program.
