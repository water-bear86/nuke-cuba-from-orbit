# Duel escrow in Lean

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
