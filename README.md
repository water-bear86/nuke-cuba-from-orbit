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
- **Ranked 1v1** uses Solana Devnet test tokens. Connect a Wallet Standard wallet that supports Devnet, message signing and transaction signing. Both players approve the same transaction for 1 test SOL each. The host also pays the network fee. An ignored offer expires after five minutes without charging either player.
- **Practice** lets you try the pitches solo. Practice and free games have no effect on the hill or solo career.

After one player posts a score in a full room, the opponent has five minutes to finish that inning or forfeit. For free invites the clock starts when the second player joins. If neither player has submitted an extra pitch, the match stays open.

### King of the Hill

Each ranked win pays 1.50 test SOL to the winner. The loser gets zero. Of the remaining 0.50, 70% (0.35) goes into the hill pot and 0.15 stays in the game vault before payout network fees.

The first winner takes the crown. Take the lead in ranked wins over the last 60 minutes to steal it. Matching the king's win count leaves the crown in place. The king can play or go offline and cannot change the price.

**Challenge king** offers a direct battle. The king can accept, decline or ignore it. Winning an accepted challenge takes the seat immediately, even from behind on wins. If the reign ends after both players commit, the match continues as an ordinary ranked duel.

A takeover restarts the 60-minute clock and carries the pot forward. A successful defense keeps the original deadline. Hold the crown for the full hour and the server pays the whole pot to your wallet, even if you're offline. You keep your match winnings. A payout resets the standings and opens the seat.

### Test network only

The game server holds test SOL and signs payouts. It recalculates scores from browser-reported swing times, which players can manipulate. Do not use real funds. Player names and standings are public. Anyone with a match link can see the players' wallet addresses and result. Keep the same browser session to resume a match or accept a bid.

Free records expire after three days without writes. Ranked results are available for 24 hours. Funded matches stay open until settled. Pending payments, aggregate totals and the latest hill award persist across deployments.

## Run locally

Solo mode runs from [dist/](dist/) on a static web server. With Python 3, run this from the repository root.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000/).

For online play, deploy `dist/` as the Vercel project root with no framework preset. Connect a private Blob store to the project, which supplies `BLOB_READ_WRITE_TOKEN` to `api/pvp.js`. Keep this variable on the server. For local multiplayer development, use `vercel dev` inside `dist/` with a separate private test store.

For ranked Devnet play, generate a dedicated Ed25519 test key and set `PVP_DEVNET_KEY` to its base64 PKCS#8 DER private key in sensitive, server-only settings. Use separate keys for production and preview, and never use an existing wallet. Keep the same key while any entries or prizes are outstanding. Without this key, only free games and practice are enabled.

Set a random server-only `CRON_SECRET` for production. The every-minute Vercel cron in [vercel.json](dist/vercel.json) checks the hour deadline and retries pending transactions. The server stores the signed transaction before sending it. A pending payout can take several checks to finalize.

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
