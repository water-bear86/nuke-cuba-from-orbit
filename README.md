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

In ranked play the server sends one pitch at a time and scores a swing when it arrives. Network latency affects the timing. Once a player finishes an inning, the opponent has five minutes to finish or forfeit. For a free invitation this clock starts when the guest joins. If neither player has submitted the extra pitch, the match stays open.

### King of the Hill

| Per completed match | SOL | Share of both entries |
| --- | ---: | ---: |
| Winner | 1.50 | 75% |
| Hill pot | 0.44 | 22% |
| House | 0.06 | 3% |
| Loser | 0 | 0% |

The longest active winning streak holds the crown. Each ranked win adds one. Losing or forfeiting resets your streak to zero. When players have the same streak, whoever reached it first leads. Extra pitches cost nothing and count toward a single result.

**Challenge king** invites the current king to play for the same fixed entry. The king can accept, decline or sit out. Beating the king ends their streak. Whoever has the longest surviving streak gets the crown, including a player who sat out that match.

Hold the crown for 60 consecutive minutes to collect the pot on top of your match winnings. Defending successfully keeps the timer running. A takeover restarts it and carries the pot forward. Streaks last until a loss or the end of the contest. After a full hold, the payout locks in, standings clear and the next winner starts a fresh contest.

### Mainnet and custody

The server holds entries in a dedicated signing wallet and pays prizes automatically. A signed entry requires both players. The match fee applies once and the hill winner receives the full pot. Mainnet is separate from all earlier test results. Free 1v1 and practice stay available when ranked entries are closed.

Wallet addresses and transaction receipts are public. Keep your browser session to resume play or answer bids. A match remains open if neither player finishes. Server timing prevents uploading a fabricated score sheet, but automated swings and colluding wallets remain possible. The game uses a server wallet and a private ledger. It has no independent escrow or dispute resolution.

## Run locally

Solo mode runs from [dist/](dist/) on a static web server. With Python 3, run this from the repository root.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000/).

For online play, deploy `dist/` as the Vercel project root with no framework preset. Connect a private Blob store to the project, which supplies `BLOB_READ_WRITE_TOKEN` to `api/pvp.js`. Keep this variable on the server. For local multiplayer development, use `vercel dev` inside `dist/` with a separate private test store.

Ranked entries require a dedicated, backed-up Mainnet signer controlled by the operator. The production function reads `PVP_MAINNET_KEY` as base64 PKCS#8 Ed25519 DER. Keep signing material in server-only secret storage. Never commit it or use a personal wallet. A missing signer disables deposits. Preview deployments ignore signing keys. `PVP_MAINNET_RPC` selects an HTTPS endpoint. The server checks Mainnet identity before requesting a blockhash and broadcasting transactions.

By default the vault retains the house share, with payout network fees paid from its balance. If a separate `PVP_HOUSE_ADDRESS` receives the full fee alongside the match prize, the vault needs its own SOL reserve for network fees and minimum balance. The ledger pins both addresses. Changing either requires reconciling outstanding balances and migrating the ledger.

Set a random server-only `CRON_SECRET` for production. The every-minute Vercel cron in [vercel.json](dist/vercel.json) checks the crown deadline and pending transactions. The server saves the signed transaction before sending. An expired withdrawal with no confirmed outcome requires manual reconciliation. Check the recorded signature on the network before any intervention.

## Tests

The optional test suite uses Node.js and npm. It simulates gameplay at desktop and phone sizes, including reduced motion, scoring, catches, bat unlocks and replay. The PvP tests use LiteSVM to exercise signed transactions, balance changes, repeat submissions, offline settlement and overtime without network funds.

```sh
npm --prefix dist ci
npm --prefix tests ci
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
