# Gameplay and escrow rules in Lean 4

The model in [Rules.lean](Rules.lean) uses the standard library of Lean 4.19.0. Amounts are whole lamports. Run these commands from the repository root with the pinned Lean toolchain available.

```sh
./proofs/check.sh
cargo test --locked --manifest-path rust/Cargo.toml
```

The first command checks the proofs with warnings treated as errors. It runs [Vectors.lean](Vectors.lean), [Results.lean](Results.lean) and [Bunts.lean](Bunts.lean) and compares each output against its checked-in CSV. To update the fixtures after an intentional rule change, run `./proofs/check.sh --write`, inspect the diff and rerun the Rust tests. The script uses a temporary directory and has no package dependencies.

## Proof of Bunt

The [walk-off match](examples/walkoff.json) was tied at 1,425 feet. Fudel bunted the first pitch of overtime 24 feet to win. Replay the example offline.

```sh
node scripts/check-result.cjs proofs/examples/walkoff.json
```

For each player, [Bunts.lean](Bunts.lean) takes validated duel turns, keeping only the timestamps of swings marked as bunts. It rebuilds the pitches from the round seeds, checks timing and computes whether any of the seven fielders could make the catch. The theorems characterize every qualifying hit in both directions, bound and count the hits, and identify the earliest round and pitch. Misses, catches, other moves and incomplete turns earn nothing.

The proofs describe this executable model. They assume the transcript has passed validation. Lean and Rust use floating-point arithmetic, with square root in Lean and `hypot` in Rust for fielding distance. [bunts.csv](bunts.csv) compares 264 examples across all six pitches, including the wider fifth pitch. Each row gives the seed, one-based pitch, swing time in milliseconds and credited feet (zero for no hit). The Rust tests replay these inputs as practice receipts and check the actual walk-off receipt. These checks do not prove bit-for-bit equivalence, solo physics, player identity or input authenticity.

## What the theorems cover

- For each of the eight occupied-base masks and each hit length from one to four, the bit-shift algorithm gives the same bases and runs as moving every runner separately. Walks fill the first vacancy or score one run when the bases are loaded. Every runner and the batter either score or occupy a base.
- The entry grid runs from 10,000,000 through 5,000,000,000 lamports in increments of 100,000. Integer division gives exactly 3% to the house and 97% to the winner. Twice the maximum entry fits in a 64-bit unsigned integer.
- The host needs enough for the entry, rent reserve, possible claim fee and entry fee. The guest does not pay the entry fee. The fee estimates and reserve are inputs.
- Deposit expiry falls between 85,800 and 87,000 seconds after funding. At expiry a claim is disallowed and a refund is allowed. Both players recover the stake. Any additional lamports go to the host. Both exit paths conserve the balance. A closed escrow has no further transition.
- Queue candidates have equal valid entries, distinct sessions, wallets and normalized names, and live public offers. At most three candidates reach balance checking in one queue attempt. Sorting by expiry is an input to this model.
- The higher cumulative score wins. Equal scores add an inning with one pitch per side. Repeated ties need no new stake. A reply deadline at the refund boundary cannot trigger a forfeit.
- A win increments the winner’s streak, resets the loser’s streak and leaves other players’ streaks alone. The leading streak wins the crown, with earlier achievement breaking equal streaks.

These are proofs about executable Lean definitions. The Rust tests compare selected input and output pairs. They do not prove full source equivalence or verify the deployed binary, the wallet software, network timing, transaction persistence, signature verification, the referee’s honesty or eventual match completion. Escrow proofs assume a valid account record, successful transfers, sufficient destination capacity and correct signature flags. The integer model uses natural numbers and assumes nonnegative timestamps and representable inputs.

## Scored histories

[Results.lean](Results.lean) proves that each preceding inning of an accepted transcript must be a complete tie, the last inning determines a unique seat, and adding previous tied distances preserves the winner. In [results.csv](results.csv), each inning is a pair of distances separated by a colon, with a dash for an unfinished player. A single unfinished seat is admissible only in the last round with a recorded forfeit, which the Rust verifier checks separately. The labels are 0 for host, 1 for guest, and 2 for invalid. These Lean definitions take the distances as input. They do not prove the flight physics or certify the recorded inputs.

## Fixture format

Each record has a rule tag followed by five unsigned integers. Unused inputs are zero. Boolean values use 1 for true and 0 for false.

| Rule | a | b | c | d | Expected |
| --- | --- | --- | --- | --- | --- |
| valid | stake | | | | legal entry |
| prize | stake | | | | winner’s credit before any extra balance |
| house | stake | | | | fee |
| funds | stake | reserve | claim fee | entry fee or zero | minimum balance |
| refund | stake | extra | recipient | | refunded amount for host 0, guest 1 or house 2 |
| exit | now in seconds | expiry in seconds | operation | both signed | authorized under modeled time and signature checks |
| queue | host stake | guest stake | now in ms | expiry in ms | matching terms for an otherwise eligible offer |
| round | host feet | guest feet | | | host 0, guest 1, extra inning 2 |
| pitches | round index | | | | pitch count per player |
| advance | initial base mask | hit distance | | | new mask + 8 times runs scored |
| walk | initial base mask | | | | new mask + 8 times runs scored |
| leader | left streak | left achievement order | right streak | right achievement order | left 0 or right 1 |

Exit operations 1 and 2 mean host or guest wins. Operation 3 refunds both seats and requires no winner or referee signature.
