[![Toly Presents: Nuke Cuba From Orbit. Fudel at bat, Tremp in the field.](dist/duel.jpg)](https://www.nukecubafromorbit.com/)

# Toly Presents: Nuke Cuba From Orbit

Bottom of the ninth. Fudel trails Tremp 3–0. America is pitching nukes from orbit and Toly is behind the plate.

**[Play ball](https://www.nukecubafromorbit.com/)**

> Satire. Dont nuke anyone, we wouldnt endorse that behaviour.

An unofficial, fan-made parody.

## How to play

Pick a bat. The first pitch waits for you. Tap, click or press **Space** when the ring turns green. Let wide pitches go.

Toly Cam cuts in automatically after hits, catches and strikeouts. Tap **Skip** or press **Space** to get straight to the next pitch. For the full replay, press **R** or choose **Instant replay** on the pause or final score screen.

Every bat has its own sound on contact. Press **M** or tap the speaker to mute or unmute. Pause to adjust the game volume. It starts at 30% and your browser remembers your setting.

Score four runs before Tremp gets three outs. A tie sends you to extra innings with a runner on second. If a Tremp drops one, watch his hat.

Two bats are ready to go. Career points unlock four more. Your browser remembers your points, best score and last bat. Keep an eye on the chalk around home plate.

## PvP

Open [PvP](https://www.nukecubafromorbit.com/?pvp=1). Both players get the same six pitches and a wooden bat. Uncaught hits count in feet. If the scores match, both sides get one identical extra pitch at a time until someone wins. No extra entry, no inning limit and no split prize.

- **Free 1v1** lets you bat first and share a link with a friend for 24 hours. Return through **Last duel** in the same browser.
- **Ranked 1v1** uses Solana Mainnet only. Each player approves 1 SOL in a single shared transaction. The host pays the entry network fee. Offers expire after five minutes. An ignored offer costs nothing.
- **Practice** lets you try the pitches solo. Free games and practice leave ranked streaks and career points alone.

In ranked play the server sends one pitch at a time and scores a swing when it arrives. Network latency affects the timing. Once a player finishes an inning, the opponent has five minutes to finish or forfeit. For a free invitation this clock starts when the guest joins. Equal scores go to sudden death for as long as the match is active.

### King of the Hill

| Per completed match | SOL | Share of both entries |
| --- | ---: | ---: |
| Winner | 1.94 | 97% |
| House | 0.06 | 3% |
| Loser | 0 | 0% |

The longest active winning streak holds the crown. Each ranked win adds one. Losing or forfeiting resets your streak to zero. When players have the same streak, whoever reached it first leads. Extra pitches cost nothing and count toward a single result.

**Challenge king** invites the current king to play for the same fixed entry. The king can accept, decline or sit out. Beating the king ends their streak. Whoever has the longest surviving streak gets the crown, including a player who sat out that match.

The crown is for bragging rights. Your streak holds while you sit out, however long that takes. Only losing or forfeiting a ranked game breaks it. Each match pays the winner directly after the 3% house fee.

### Player-funded escrow

Ranked entries stay closed until a verified Mainnet program and result signer are configured. Free 1v1 and practice remain open. The [program](escrow/src/lib.rs) has been exercised locally in LiteSVM. It has not been independently audited.

Both players sign the same entry transaction. It locks exactly 1 SOL each in a separate program-owned account for the match. The host pays the entry network fee. The referee needs no SOL and has no withdrawal instruction. The game server still decides who won. A dishonest referee could favor either player or withhold a result. Server timing cannot prevent automated swings or collusion.

The winner signs **Claim 1.94 SOL** and pays the network fee. The program checks the referee and winning player signatures, pays only the winning wallet and sends the 0.06 SOL house share in the same transaction. A claim must land before the displayed deadline, set to 24 hours from matchup. Keep your browser session to resume, see receipts or answer bids. Addresses and receipts are public.

After the deadline, unclaimed escrow can only return 1 SOL to each player. No house fee applies. This also covers an interrupted game. A recorded win still counts for the crown. Choose **Refund both** from the result screen. The caller pays the network fee. If the site is unavailable, find the escrow address in the entry transaction and run the following with the dependencies installed.

```sh
node escrow/refund.cjs ESCROW_ADDRESS YOUR_PLAYER_ADDRESS
```

This builds an unsigned Mainnet transaction from the escrow account itself. Verify the two original recipients, then sign and send the base64 transaction with a compatible wallet before its blockhash expires. The command takes public addresses only. Re-run it for a fresh blockhash. The program allows anyone to trigger this fixed refund after expiry.

## Run locally

Solo mode runs from [dist/](dist/) on a static web server. With Python 3, run this from the repository root.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000/).

For online play, deploy `dist/` as the Vercel project root with no framework preset. Connect a private Blob store to the project, which supplies `BLOB_READ_WRITE_TOKEN` to `api/pvp.js`. Keep this variable on the server. For local multiplayer development, use `vercel dev` inside `dist/` with a separate private test store.

The production function needs `PVP_ESCROW_PROGRAM` for an immutable loader-v3 program matching the pinned build, `PVP_HOUSE_ADDRESS` set to `7kr6QQYM4aTQNindD5XwEGYpUS3cv5UyUx22ReYen9Q`, and an isolated, unfunded Ed25519 result key in `PVP_REFEREE_KEY` (server-only base64 PKCS#8 DER). Never use a player or house key. Preview deployments ignore these settings. `PVP_MAINNET_RPC` optionally selects an HTTPS endpoint. The server checks genesis, upgrade authority and executable bytes before opening entries. The ledger binds the program, referee and house. Leave these identities stable while matches are active.

Set a random server-only `CRON_SECRET` for production. The every-minute Vercel cron in [vercel.json](dist/vercel.json) processes forfeits and retries signed transactions. The server persists signatures before broadcasting. A claim or refund closes the match account.

## Tests

The optional test suite uses Node.js, npm and Solana platform-tools v1.54. Set SBF_TOOLS to the platform-tools directory if installed outside the default Solana cache. It simulates gameplay at desktop and phone sizes, including reduced motion, scoring, catches, bat unlocks and replay. The PvP tests use LiteSVM to exercise signed transactions, balance changes, repeat submissions, offline settlement and overtime without network funds.

```sh
npm --prefix dist ci
npm --prefix tests ci
./escrow/build.sh --locked
npm --prefix tests test
```

## License

The original game code is available under the [MIT License](LICENSE). The bundled fonts [Press Start 2P](dist/press-LICENSE.txt) and [Silkscreen](dist/silk-LICENSE.txt) retain their SIL Open Font Licenses.

## Donate

If you found this to be useful, consider donating by sending magic internet monies to:

```text
sol: 8qjvgQJL4jkqL3fWrREc95t1aHQengJsjh2UjQ7QpjX2
evm: 0xa2c0abd1a1fcb5aee12f80651ae7f646371a66ed
```
