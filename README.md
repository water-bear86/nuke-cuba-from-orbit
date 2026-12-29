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

## Run locally

The entire game lives in [dist/](dist/). Serve that directory with any static web server. With Python 3, run this from the repository root.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [localhost:8000](http://localhost:8000/). The game runs directly from the HTML, CSS, JavaScript and bundled assets. To host a copy, publish the contents of `dist/` at the site root.

## Tests

The optional test suite uses Node.js and npm. It simulates gameplay at desktop and phone sizes, including reduced motion, scoring, catches, bat unlocks and replay.

```sh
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
