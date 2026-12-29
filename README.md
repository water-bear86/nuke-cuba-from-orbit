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

Open [PvP](https://www.nukecubafromorbit.com/?pvp=1) for a daily King of the Hill contest and asynchronous 1v1 challenges. Six pitches, one wooden bat and identical pitches for both sides. Your score is the total distance of uncaught hits. Solo points and unlocks stay separate.

- **King of the Hill** resets at midnight UTC. The highest score holds the crown. Ties favor the reigning player.
- **Free 1v1** lets you bat first, then share a link with a friend. The link lasts 24 hours. Each player has five minutes to complete their turn. Look under **Last duel** in the same browser to see the result.
- **SOL 1v1** uses Solana Devnet test tokens only. A compatible Wallet Standard wallet signs a login message. After a decisive result, the losing player can approve an optional 0.01 test SOL transfer directly to the winner. No escrow or automatic transfer. A draw has no payment.

The server calculates scores from submitted swing times. The client controls those timings. This is a casual game and the results are unsuitable for real-money settlement. Player names and hill results are public. Anyone with a duel link can view its result and the wallet addresses used in that duel. The server expires match records after three days. Clearing browser storage loses your player session.

## Run locally

Solo mode runs from [dist/](dist/) on a static web server. With Python 3, run this from the repository root.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000/).

For online play, deploy `dist/` as the Vercel project root with no framework preset. Connect a private Blob store to the project, which supplies `BLOB_READ_WRITE_TOKEN` to `api/pvp.js`. Keep this variable on the server. For local multiplayer development, use `vercel dev` inside `dist/` with a separate private test store.

## Tests

The optional test suite uses Node.js and npm. It simulates gameplay at desktop and phone sizes, including reduced motion, scoring, catches, bat unlocks and replay.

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
