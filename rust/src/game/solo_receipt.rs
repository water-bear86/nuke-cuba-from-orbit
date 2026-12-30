//! Replay the local solo transcript with the real pitch, swing and scoring
//! functions. This checks consistency, not who played or chose the random rolls.
use super::*;
use crate::arcade::swing_window;

type Play = (Vec<f64>, Option<(f64, Move)>);

fn replay(g: &mut Game, play: &Value, bunts: &mut BuntProof) -> Result<(), String> {
    let (rolls, input): Play = read(play)?;
    // Serde also accepts externally tagged objects for a unit enum. A game
    // transcript always records a literal move string, just like duel swings.
    if input.is_some() && !play[1][1].is_string() {
        return Err("Invalid solo swing.".into());
    }
    if g.over || rolls.len() != g.draws() {
        return Err("Unexpected pitch or random draw count.".into());
    }
    let p = g.next(&rolls)?;
    if !p.warm {
        g.extra();
    }
    let Some((time, movement)) = input else {
        // The tutorial holds the first pitch at the plate until a swing.
        if p.warm {
            return Err("Missing first swing.".into());
        }
        g.take(p.wide);
        return Ok(());
    };
    let last = if p.warm {
        p.duration
    } else {
        p.duration + p.window
    };
    let decision = swing_window(time, p.duration, p.window, p.warm, p.wide);
    if !(0.0..=last).contains(&time) || decision < 0 {
        return Err("Swing outside live pitch.".into());
    }
    if decision == 0 {
        // A chase or an early swing is a strike, even on a wide pitch.
        g.take(false);
    } else {
        let f = drive(&p, time - p.duration, movement, g.bat);
        bunts.observe(&f, None, g.pitches);
        g.land(Landing {
            caught: f.caught,
            bases: f.bases,
            feet: f.feet,
            home: f.home,
            bunt: f.bunt,
            input: Value::Null,
        })?;
    }
    Ok(())
}

pub fn verify_solo(receipt: &Value) -> Result<Value, String> {
    verify_solo_bunts(receipt).map(|(score, _)| score)
}

pub(crate) fn verify_solo_bunts(receipt: &Value) -> Result<(Value, BuntProof), String> {
    if receipt["v"] != 1
        || receipt["mode"] != "solo"
        || receipt.as_object().map(|x| x.len()) != Some(5)
    {
        return Err("Invalid solo record.".into());
    }
    let bat: usize = read(&receipt["bat"])?;
    if bat >= BATS.len() {
        return Err("Bad bat.".into());
    }
    let plays = receipt["plays"].as_array().ok_or("Missing plays.")?;
    let mut g = Game::solo(bat);
    let mut bunts = BuntProof::default();
    for play in plays {
        replay(&mut g, play, &mut bunts)?;
    }
    if !g.over {
        return Err("Unfinished solo game.".into());
    }
    let score = json!({"points":g.points,"runs":g.runs,"hits":g.hits,"homers":g.homers,
                         "pitches":g.pitches,"won":g.won,"inning":g.inning});
    if receipt["score"] != score {
        return Err("Solo result does not match the plays.".into());
    }
    Ok((score, bunts))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn transcript(homers: usize, extra: bool) -> Value {
        let mut game = Game::solo(0);
        let mut plays = Vec::new();
        for i in 0..homers + 9 + usize::from(extra) {
            let rolls = vec![0.5; game.draws()];
            let p = game.next(&rolls).unwrap();
            let t = if i < homers || i == homers + 9 {
                p.duration
            } else {
                0.25
            };
            plays.push(json!([rolls, [t, "left"]]));
        }
        let score = if extra {
            json!({"points":5850,"runs":5,"hits":4,"homers":4,"pitches":13,"won":true,"inning":10})
        } else {
            json!({"points":900,"runs":1,"hits":1,"homers":1,"pitches":10,"won":false,"inning":9})
        };
        json!({"v":1,"mode":"solo","bat":0,"plays":plays,"score":score})
    }

    #[test]
    fn solo_receipt_replays_strikes_chases_takes_and_extras() {
        let mut loss = transcript(1, false);
        loss["plays"][1][1] = Value::Null;
        assert_eq!(verify_solo(&loss).unwrap(), loss["score"]);
        // Pitch 4 is always wide. Taking instead of chasing changes the outcome.
        loss["plays"][3][1] = Value::Null;
        assert!(verify_solo(&loss).is_err());
        let win = transcript(3, true);
        assert_eq!(verify_solo(&win).unwrap(), win["score"]);
    }

    #[test]
    fn solo_receipt_rejects_modified_score_bad_input_and_truncation() {
        let loss = transcript(1, false);
        for (path, value) in [
            ("/bat", json!(6)),
            ("/score/points", json!(901)),
            ("/score/won", json!(true)),
            ("/plays/0/1", Value::Null),
            ("/plays/0/1/0", json!(0.5)),
            ("/plays/0/1/1", json!("bunt")),
            ("/plays/0/1/1", json!({"left":null})),
            ("/plays/1/1/1", json!("bad")),
            ("/plays/1/0", json!([0.0])),
            ("/plays/1/0/0", json!(1.0)),
            ("/plays/2/1/0", json!(2.9)),
            ("/plays/3/1/0", json!(-0.1)),
        ] {
            let mut bad = loss.clone();
            *bad.pointer_mut(path).unwrap() = value;
            assert!(verify_solo(&bad).is_err(), "{path}");
        }
        let mut altered = loss.clone();
        altered["plays"]
            .as_array_mut()
            .unwrap()
            .push(json!([[0.3, 0.3], null]));
        assert!(verify_solo(&altered).is_err());
        altered["plays"].as_array_mut().unwrap().truncate(9);
        assert!(verify_solo(&altered).is_err());
    }
}
