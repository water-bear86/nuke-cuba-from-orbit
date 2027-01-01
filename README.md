[![Toly Presents: Nuke Cuba From Orbit. Fudel at bat, Tremp in the field.](dist/duel.jpg)](https://www.nukecubafromorbit.com/)

# Toly Presents: Nuke Cuba From Orbit

Bottom of the ninth. Fudel trails Tremp 3–0. America is pitching nukes from orbit and Toly is behind the plate.

**[Play ball](https://www.nukecubafromorbit.com/)**

> Satire. Dont nuke anyone, we wouldnt endorse that behaviour.

An unofficial, fan-made parody.

## Proof of Game

[Check the 24-foot walk-off](https://www.nukecubafromorbit.com/verify.html?proof=cac315d4ac826c0edcd17a72efa9a29a6c0393b4f2e254ae567def61828fe1b6) · [Finalized Mainnet transaction](https://explorer.solana.com/tx/3McQXPjM4Z9Ys1cH6ZoFykcrq5EdRB6mXxT3LMwFNVbYGsCBhhPR84KyrpearwH7kXKrAuCgTCYQY9PF4pDVrSwc)

The [Lean replay program](escrow/lean/Verifier.lean) scored the exhibition 1,449 to 1,425 on Solana. **Check result** runs Rust locally. For archived V3 free and ranked duels decided on distance in up to 96 rounds, it also compares both totals with a read-only Mainnet simulation. Checking a score costs no SOL and creates no transaction. Forfeits, longer games, solo, practice, legacy matches and uploaded files use local scoring.

### Ranked V3

1. New ranked matches use [split escrow](#split-escrow-for-new-matches). Each player signs one transaction for their own entry. Older V2 rooms keep their original shared transaction. Every funding memo binds the match ID, both public turn keys and a SHA-256 commitment to the secret that determines every round’s pitches, including overtime.
2. Your browser signs each move for a specific match, round and pitch without another wallet prompt. It stores a separate, non-exportable Ed25519 key per wallet in IndexedDB. **Keep using the same browser and keep its site data until the match ends.** Losing that key can prevent you from playing your remaining turns.
3. At the end, **Signed turns** publishes the secret, signed moves, server timestamps and funding signatures alongside the receipt. Anyone can reconstruct the pitch schedule and check the score. The commitment fixes the schedule in advance. The server still chooses the original secret, measures timing and calls forfeits. Signatures cannot establish who physically pressed a key.
4. The payout memo commits to the receipt and signed evidence. For games decided on distance in up to 64 rounds, the server compares the score with the Lean replay. After a successful comparison it includes the replay instruction in the payout transaction. A score mismatch stops the payout. If the replay service is unavailable, the game runs longer or someone forfeits, the payout can proceed with the memo alone. This works for both automatic split payouts and older V2 claims.

The [Lean verifier](escrow/lean/README.md) is read-only. Both Rust escrow programs rely on the referee to choose the winner. Neither enforces the replay score. The split program has been verified on Mainnet. End-to-end testing used local fixtures without staking real SOL.

To check a ranked result independently, use the 64-character digest from its proof link. The [checker](scripts/check-ranked.cjs) reads the public archive and Solana Mainnet. Set `PVP_MAINNET_RPC` to choose your own HTTPS endpoint.

```sh
npm ci --prefix dist
node scripts/check-ranked.cjs RECEIPT_SHA256
```

It checks the funding signatures, seed reveal, signed moves, score and any supplied payout, including the winner and 3% house fee. The RPC supplies finality and account balances. Exit code 2 means funding was verified but no payout signature was supplied.

## How to play

Pick a bat. The first pitch waits for you. Tap, click or press **Space** when the ring turns green. Let wide pitches go.

Toly Cam picks occasional highlights at random. A short broadcast graphic opens each replay. Tap **Skip** or press **Space** to get straight to the next pitch. For the full replay, press **R** or choose **Instant replay** on the pause or final score screen.

Every bat has its own sound on contact. Press **M** or tap the speaker to mute or unmute. Pause to adjust the game volume. It starts at 30% and your browser remembers your setting.

Score four runs before Tremp gets three outs. A tie sends you to extra innings with a runner on second. If a Tremp drops one, watch his hat.

Two bats are ready to go. Career points unlock four more. Your browser remembers your points, best score and last bat. Keep an eye on the chalk around home plate.

## PvP

Open [PvP](https://www.nukecubafromorbit.com/?pvp=1). Both players get the same six pitches and a wooden bat. Uncaught hits count in feet. If the scores match, both sides get one identical extra pitch at a time until someone wins. No extra entry, no inning limit and no split prize.

- **Free 1v1** lets you bat first and share a link with a friend for 24 hours. Return through **Last duel** in the same browser.
- **Ranked 1v1** uses Solana Mainnet only. The host sets the entry and the opponent matches it. Choose 0.01, 0.05, 0.1, 0.25, 0.5, 1 or 5 SOL, or enter a custom amount from 0.01 to 5 SOL with up to four decimal places. The lobby shows the entry. Both players see the winner payout before approving the escrow deposit. Each player pays their own entry network fee. Offers expire after five minutes. An ignored offer costs nothing.
- **Practice** lets you try the pitches solo. Free games and practice leave ranked streaks and career points alone.

In ranked play the server sends one pitch at a time and scores a swing when it arrives. Network latency affects the timing. Once a player finishes an inning, the opponent has five minutes to finish or forfeit. For a free invitation this clock starts when the guest joins. Equal scores go to sudden death for as long as the match is active.

### [King of the Hill and Battleboard](https://www.nukecubafromorbit.com/?pvp=board)

PvP opens King of the Hill with the live Battleboard directly below it. Pick your entry once on the hill. **Connect wallet** signs you in and lists you under Rivals for challenges. Sign-in checks your balance without moving SOL. The session lasts up to 12 hours in this browser. **Sign out** ends it immediately. Inactive players disappear after 90 seconds and return when they reopen the board.

**Dugout chat** sits below the Battleboard and in the waiting room. Anyone can read it; posting uses your signed-in player handle without another wallet prompt. Messages are plain text, limited to 160 characters and disappear from the public feed after an hour. Posting is limited to one message every five seconds and five per minute. Chat lives in separate storage and does not hold up match payments or gameplay.

Choose a public handle using 2 to 12 letters, numbers or underscores. **Edit** lets you change it for future matches by signing a message with the same wallet. **View card** shows the winner and opponent with the capitalization they chose for that match. A handle is a display name. Only the wallet that entered the match can receive the prize.

Use a funded Mainnet player account. The escrow requires two players, a referee and a fee recipient with different addresses. If the wallet only shares the fee account, switch accounts in your wallet. The board lists available accounts and excludes the fee address.

Entry starts at 0.01 SOL. **Find match** pairs you with the oldest available player queued at the same stake. If nobody is waiting, your entry appears under Open duels for up to five minutes. Use **Leave queue** to cancel while you wait.

**Create link** makes an unlisted ranked duel at the selected entry. It stays out of matchmaking and the public board. The first eligible player with the link can join within five minutes. Keep the room open to approve the entry.

**Challenge** invites a specific rival. Use **Join** for an open match or **Accept** for an invitation at the posted entry. Only the named rival can accept a direct challenge. Once matched, review the escrow transaction in your wallet. Play starts automatically when both entries are confirmed. If you dismiss the wallet prompt, use **Pay** to retry.

The server checks the host’s Mainnet balance before listing an offer, both wallets when the players match and each payer before accepting their payment. Each wallet must cover the stake, its network fee and the rent reserve. A balance check does not lock funds. The referee covers the network fee for automatic payouts and refunds.

Use the [live Battleboard](https://www.nukecubafromorbit.com/?pvp=board) for SOL matches. Check the handle and wallet above the hill. If you left the room, choose **Pay entry** beside your existing match. Check the payment status for each seat. A finalized payment stays attached to your seat even if the other player’s transaction expires. The game never retries a wallet prompt on its own after a rejection.

If you lose the browser session after funding, sign in with the original wallet. Open **Your escrow** to check pending payouts and refunds. Recovery also works below the minimum entry balance. New matches settle automatically. [Older V2 rooms](#older-v2-rooms) still require a wallet signature and network fee for a claim or refund. Playing requires the original browser’s turn key.

### Ranked results and payouts

| Example at 1 SOL each | SOL | Share of both entries |
| --- | ---: | ---: |
| Winner | 1.94 | 97% |
| House | 0.06 | 3% |
| Loser | 0 | 0% |

The longest active winning streak holds the crown. Each ranked win adds one, regardless of stake. Losing or forfeiting resets your streak to zero. When players have the same streak, whoever reached it first leads. Extra pitches cost nothing and count toward a single result.

**Challenge king** invites the current king to play at the challenger’s chosen price. The king cannot change it. The king can accept, decline or sit out. Beating the king ends their streak. Whoever has the longest surviving streak gets the crown, including a player who sat out that match.

The crown is for bragging rights. Your streak holds while you sit out, however long that takes. Only losing or forfeiting a ranked game breaks it. Each match pays the winner directly after the 3% house fee.

### Split escrow for new matches

**New ranked rooms use the [immutable Mainnet split program](https://explorer.solana.com/address/GWqL22A5FNWkS5eEww8FG7ZytCY1rZZxDJkV7ogEa9DQ).** The deployed program matches the pinned [Rust build](escrow/split/src/lib.rs). Existing V2 deposits stay in their original escrow. The split program has not been independently audited. A live, two-player match with real stakes has yet to be verified end to end.

Each player signs a separate transaction for their own stake and pays its network fee. Either player can pay first. Both transactions use the same escrow address and funding memo. The room shows each payment as **Unpaid**, **Confirming** or **Paid**, with a link for each finalized deposit. If you decline, use **Pay** in the room or **Pay entry** on the Battleboard. A confirmed payment stays attached to your seat while you wait.

The funding clock starts **when two players match**. The earlier five-minute window for finding an opponent is separate.

| When | What happens |
| --- | --- |
| First five minutes | Each seat can pay once. Play starts as soon as both deposits finalize. An early winner sees a countdown until settlement can start. |
| Funding closes | No further deposits can land. If only one player paid, the referee automatically refunds that player’s stake. The server waits for pending transactions to resolve before deciding which seats paid. |
| After funding closes and before 24 hours from matchup | With two deposits and a result, the referee automatically pays the winning wallet 97% of both stakes and the house 3%. The winner does not need to sign again. |
| At 24 hours from matchup | If both stakes remain unsettled, only a full refund to the two original wallets is allowed, even if the game recorded a winner. |

Refunds carry no house fee. Network fees already paid are separate. The program enforces the recipients, amounts and time limits. It relies on the referee to choose the winner and cannot verify the score itself. Automatic settlement needs a running worker, a working RPC and a funded referee. Confirmation may take longer than the countdown.

If the worker is unavailable, anyone can pay the network fee to trigger a split refund once eligible. The [recovery tool](escrow/refund.cjs) reads the finalized account, checks the program and prints the recipients and an unsigned transaction. Use public addresses only. Verify the recipients before signing and sending in your wallet. The caller cannot redirect a refund.

```sh
node escrow/refund.cjs ESCROW_ADDRESS FEE_PAYER_ADDRESS
```

For a completed split duel, the [ranked checker](dist/ranked-check.cjs) verifies both funding transactions against the same escrow, checks the deployed program against the pinned build and checks any supplied payout. It still relies on RPC for transaction finality and balances.

### Older V2 rooms

Rooms created with the [immutable V2 program](https://explorer.solana.com/address/77BX7ZKtBoeBmecYFcJq1HmEdoQGA3J8AmsLqqVw7P6M) keep their original escrow and claim rules. This program runs sBPF v3. Ranked entries close if the configured program fails verification or the result signer is missing. Free 1v1 and practice remain open. The [escrow source](escrow/src/lib.rs) was tested locally in LiteSVM. It has not been independently audited. The deployed binary is 11,784 bytes with SHA-256 `bae9b05bf1ae5d9cf74e3cec9daa895087ad20410528f83665be2467a5c8682a`.

Use **Sign entry** on the board or **Approve** in the room. Both players sign the same entry transaction. If the transaction expires, both must approve its replacement. It locks the same chosen stake from each player in a separate program-owned account. The amount is part of the signed transaction, the account address derivation and the on-chain record. The host pays the entry network fee. The V2 transaction does not charge the referee a fee. The game server still decides who won. A dishonest referee could favor either player or withhold a result. Server timing cannot prevent automated swings or collusion.

The game asks the connected winner to approve the payout once when the result appears. If you dismiss the prompt or need to reconnect, use **Claim** with the winning wallet. The winner pays the network fee. The program checks both the referee and winner signatures and sends 97% of the combined entries directly to that wallet and 3% to the house. A claim must land before the displayed deadline, set to 24 hours from matchup. Keep your browser session to resume, see receipts or answer bids. Addresses and receipts are public.

After the deadline, unclaimed escrow can only return the original entry to each player. No house fee applies. This also covers an interrupted game. A recorded win still counts for the crown. Choose **Refund both** from the result screen. The caller pays the network fee. If the site is unavailable, find the escrow address in the entry transaction and run the following with the dependencies installed.

```sh
node escrow/refund.cjs ESCROW_ADDRESS YOUR_PLAYER_ADDRESS
```

This builds an unsigned Mainnet transaction from the escrow account itself. Verify the two original recipients, then sign and send the base64 transaction with a compatible wallet before its blockhash expires. The command takes public addresses only. Re-run it for a fresh blockhash. The program allows anyone to trigger this refund after expiry.

The [Lean escrow](escrow/lean/) is a separate local implementation compiled to sBPF v3. Its 47 signed LiteSVM comparison cases use the same transactions as the pinned Rust program. Production continues to use Rust.

## Proof of Bunt

<img src="proofs/examples/walkoff.svg" alt="Proof of Bunt trophy for Fudel's 24-foot overtime single" width="320">

Three homers apiece. Fudel wins on a 24-foot bunt. Verify [the recorded match](proofs/examples/walkoff.json) offline.

```sh
node scripts/check-result.cjs proofs/examples/walkoff.json cac315d4ac826c0edcd17a72efa9a29a6c0393b4f2e254ae567def61828fe1b6
```

The scorer replays the pitches to count successful bunt singles for each player and identify their first one. A miss, a catch or a partial turn earns nothing. If the winner has a qualifying bunt, their trophy gets the **Proof of Bunt** ribbon and name. This does not affect scoring, escrow or mint eligibility. [Lean checks](proofs/Bunts.lean) cover the tally and first hit, with 264 examples compared against Rust.

## Final Call

<img src="proofs/examples/overtime.svg" alt="Sample trophy from a free match decided in overtime" width="320">

The [sample match](proofs/examples/overtime.json) tied at 1,425 feet before Fudel hit a 475-foot homer in overtime. This is a preview game with no mint or payment. Check it from the repository root.

```sh
node scripts/check-result.cjs proofs/examples/overtime.json
```

Choose **Check result** or **Copy proof** on a new game's final screen. The verifier runs the same Rust scoring code locally. Solo results carry pitch rolls, bat choice and swing times. Practice and 1v1 results carry pitch seeds and accepted inputs. Previous innings must tie. Both players must finish the last inning with unequal scores unless a forfeit is recorded. Partial innings earn no distance.

The game only publishes a duel record once a winner exists. A share link to an archived duel includes its SHA-256 digest. The public transcript includes player names, result, match ID, rounds and any forfeit deadline. Session tokens, private wallet material and live pitch credentials stay out. Solo and practice links carry a local transcript in the URL fragment. Save JSON for a portable copy. Older matches without complete records do not get reconstructed.

To check the scoring without a server, run the following with Node.js from this checkout. Supply the expected digest from the mint or the proof link for an independent comparison.

```sh
node scripts/check-result.cjs result.json
node scripts/check-result.cjs result.json EXPECTED_SHA256
```

A matching result shows that the supplied inputs reproduce the recorded score. It cannot establish who played, server clock accuracy, honest seed selection or a payout. A locally constructed transcript can also be internally consistent. Keep the exact engine version and JSON for future verification.

## Winner cNFTs

[Exhibition trophy](https://explorer.solana.com/tx/2LMyArF6BDdWndhJDgw3XVBwpepBCLePD5Rt55MN4FHjTYP7Bvij7Y29jMF3ucTRy8H9BNvVwR6XYj4wiezb4bQH) · [Private Bubblegum V2 tree](https://explorer.solana.com/address/7EBVXc3NLmqUZnNW8mjdLBpxeori1BwLaSHCD1sRtptX) · [Check the score](https://www.nukecubafromorbit.com/verify.html?proof=cac315d4ac826c0edcd17a72efa9a29a6c0393b4f2e254ae567def61828fe1b6)

Each paid V3 game queues a trophy after the payout finalizes. The winner receives a cNFT without another wallet prompt. The final score, winning seat, innings, finish type, winner’s bunt count, receipt SHA-256 and payout signature appear in a public memo in the same Solana transaction as the mint. The exhibition trophy points to the finalized replay and belongs to the wallet that published it. It is the only exhibition. Free duels, refunded entries, practice, solo and legacy games do not enter the production queue.

The production Vercel cron checks the signed turns, referee, wallet signatures, stake, payout, fees and winner before each mint. The [publisher](dist/hosted-mint.cjs) is hosted. There is no local polling requirement. The tree creator retains the authority to revoke or replace the delegate. The deployment wallet, tree creator and original exhibition signer do not sign new ranked mints.

The [delegate](dist/trophy-delegate.cjs) is generated inside the production function. The private Blob store keeps its authenticated ciphertext. The encryption key is a separate production-only Secret named `TROPHY_WRAP_KEY` containing 32 random bytes encoded as base64. Never log or expose either key. Keep the encrypted record and wrapping key together across deployments. Losing either requires rotating the delegate with the tree creator. Each cron run checks the server-only `CNFT_DELEGATE` public key against both the decrypted key and the private tree's finalized delegate before enabling issuance. The public [publisher status](https://www.nukecubafromorbit.com/api/pvp?publisher=1) shows the signed public identity, most recent check and fee balance in lamports. Check the delegate against the tree on Mainnet before topping it up. No funds are pulled from escrow or automatically replenished.

The worker simulates the mint and checks the fee budget, then persists its signed bytes in a private journal before broadcasting. Subsequent attempts only retry those bytes. If a signature is ambiguous or expires, inspect it on Mainnet before recovery. Never delete the journal to retry. If the worker goes offline or runs low on funds, trophies wait independently of payouts.

The site [checks](dist/mint-read.cjs) the finalized mint, memo, issuer, tree, metadata, original owner and leaf before displaying the link. The mint uses zero royalties and an immutable URI containing the receipt digest. The full transcript and card are served from the game archive. The digest covers the UTF-8 bytes of `JSON.stringify(receipt)` in the original key order. The archive depends on domain and storage availability. The server still measures timing and calls forfeits.

## Rust and Lean

The browser and the Vercel referee load the same [Rust engine](rust/src/lib.rs) from [orbital.wasm](dist/orbital.wasm). Rust handles pitches, scoring, bat stats, field movement, replay timing, audio synthesis, queue selection, the crown, match transitions and stake calculations. The [split escrow](escrow/split/) and [older V2 escrow](escrow/src/) each have their own Rust build and account format.

JavaScript connects the engine to Canvas, Web Audio, inputs, wallet prompts, HTTP, private Blob storage and the Solana SDK. The server independently computes ranked results. Wallet keys stay in the wallet. Turn keys stay in the browser.

[Lean 4](proofs/README.md) checks the rule model and generates examples for the Rust tests. These examples compare the two implementations on selected inputs. The proofs do not cover the compiler, deployed program, wallet or network.

The repository includes the compiled engine. To change it, use stable Rust with the WebAssembly target and the [pinned Lean version](proofs/lean-toolchain). Run these from the repository root.

```sh
rustup target add wasm32-unknown-unknown
./proofs/check.sh
cargo test --locked --manifest-path rust/Cargo.toml
./rust/build.sh
```

Commit the updated Wasm file alongside changes to the engine. Vercel serves the file directly and bundles it with the referee function.

## Run locally

Solo mode runs from [dist/](dist/) on a static web server. With Python 3, run this from the repository root.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000/).

For online play, deploy `dist/` as the Vercel project root with no framework preset. Connect a private Blob store to the project, which supplies `BLOB_READ_WRITE_TOKEN` to `api/pvp.js`. Keep this variable on the server. For local multiplayer development, use `vercel dev` inside `dist/` with a separate private test store.

The game and verifier use Vercel Web Analytics for page views. The analytics hook sends the page path without query strings or fragments, keeping duel links and replay data out of the page URL.

The production function needs `PVP_ESCROW_PROGRAM` for the immutable V2 loader-v3 program matching the pinned build, `PVP_HOUSE_ADDRESS` set to `7kr6QQYM4aTQNindD5XwEGYpUS3cv5UyUx22ReYen9Q`, and an isolated Ed25519 result key in `PVP_REFEREE_KEY` (server-only base64 PKCS#8 DER). Never use a player or house key. Preview deployments ignore these settings. `PVP_MAINNET_RPC` optionally selects an HTTPS endpoint. The server checks genesis, upgrade authority and executable bytes before opening entries. The ledger binds the program, referee and house. Leave these identities stable while matches are active.

Set a random server-only `CRON_SECRET` for production. The Vercel cron in [vercel.json](dist/vercel.json) runs every minute to process forfeits, automatic settlement and retries of signed transactions. The server persists signatures before broadcasting. A payout or refund closes the match account.

### Production split payments

Vercel production sets `PVP_SPLIT_PROGRAM` to `GWqL22A5FNWkS5eEww8FG7ZytCY1rZZxDJkV7ogEa9DQ` for new rooms. Keep `PVP_ESCROW_PROGRAM` set to the V2 address for older rooms. Keep both program addresses and the same referee configured while matches or settlements are outstanding.

The **referee pays network fees** on automatic payouts and refunds. Fund its public address separately and monitor it. The [entry check](dist/transfers.cjs) requires at least the RPC rent-exempt minimum for a zero-byte account plus 50,000 lamports (0.00005 SOL). Below that threshold new split entries pause. Budget enough to settle every outstanding match. The referee's fee balance is separate from player deposits and the cNFT delegate.

## Tests

The integration suite uses Node.js, npm and Solana platform-tools v1.54. Set SBF_TOOLS to the platform-tools directory if installed outside the default Solana cache. It simulates gameplay at desktop and phone sizes, including reduced motion, scoring, catches, bat unlocks and replay. The PvP tests use LiteSVM to exercise signed transactions, balance changes, repeat submissions, offline settlement and overtime without network funds.

```sh
npm --prefix dist ci
npm --prefix tests ci
./escrow/build.sh --locked
./escrow/split/build.sh
npm --prefix tests test
```

To check the split flow separately after installing the dependencies, run these offline tests from the repository root. They use a local Solana VM, a browser wallet double and recorded or simulated RPC responses. No Mainnet keys or SOL are needed.

```sh
./escrow/split/build.sh
node tests/split-program.cjs
node tests/split-state.cjs
node tests/split-client.cjs
node tests/split-ranked.cjs
```

The build produces `escrow/split/target/sbpfv3-solana-solana/release/orbital_split.so`. The pinned binary is 12,648 bytes with SHA-256 `810ef443afc9f13e2d980b60d5af28c17fa2231b7cc62d50699bc61fcefb93c5`. The tests cover independent deposits, both refund deadlines, wallet prompts, matching payment receipts and ranked proof verification.

## License

The original game code is available under the [MIT License](LICENSE). The bundled fonts [Press Start 2P](dist/press-LICENSE.txt) and [Silkscreen](dist/silk-LICENSE.txt) retain their SIL Open Font Licenses.

## Donate

If you found this to be useful, consider donating by sending magic internet monies to:

```text
sol: 8qjvgQJL4jkqL3fWrREc95t1aHQengJsjh2UjQ7QpjX2
evm: 0xa2c0abd1a1fcb5aee12f80651ae7f646371a66ed
```
