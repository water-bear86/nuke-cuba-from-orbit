//! Fixed-width ranked scoring. Keep the historical replay engine unchanged.
//! The matching on-chain implementation is escrow/lean/Scoring.lean.
use super::{drive, pitches, Bunt, BuntProof, Flight, Move, Pitch, PITCHES_PER_ROUND};
use serde_json::{json, Value};

pub(crate) fn enabled(record: &Value) -> bool {
    matches!(record["mode"].as_str(), Some("free" | "sol")) && record["scoring"] == 3
}

/// Target in whole milliseconds, with the third pitch draw rounded half up.
/// Overtime starts at pitch zero with a fresh seed.
pub fn target_ms(seed: u32, index: usize) -> u32 {
    if index >= PITCHES_PER_ROUND {
        return 0;
    }
    let mut state = seed.wrapping_add((index as u32 + 1).wrapping_mul(0x9e37_79b1));
    for _ in 0..3 {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
    }
    let offset = ((u64::from(state) * 230 + (1 << 31)) >> 32) as u32;
    1520 - 84 * index as u32 + offset
}

// Exact catch intervals from enumerating the seven fielders at every possible
// integer timing offset. The test below compares these intervals to drive().
fn fielded(i: usize, movement: Move, delta: i32) -> bool {
    let d = delta.unsigned_abs();
    match movement {
        Move::Left => d >= [138, 76, 99, u32::MAX, u32::MAX, 120][i],
        Move::Right => d >= [138, u32::MAX, u32::MAX, 89, 92, 147][i],
        Move::Bunt if delta < 0 => d >= [132, 132, 131, 130, 158, 128][i],
        Move::Bunt => d >= [129, 128, 127, 127, 154, 125][i],
        Move::Normal => match i {
            0 => d >= 153,
            1 => matches!(delta, -178..=-119 | 41..=71 | 191..=192),
            2 => matches!(delta, -191..=-133 | 41..=56 | 172..=192),
            3 => matches!(delta, -192..=-177 | -62..=-41 | 128..=188),
            4 => matches!(delta, -235..=-228 | -87..=-80 | 146..=222),
            _ => matches!(delta, -192..=-144 | 41..=45 | 157..=192),
        },
    }
}

fn window(i: usize) -> u32 {
    if i == 4 {
        235
    } else {
        192
    }
}

// A catch or a miss scores zero. Delta is bounded by the input's 0..=2000 ms.
fn points(i: usize, movement: Move, delta: i32) -> (u32, bool) {
    let w = window(i);
    let d = delta.unsigned_abs();
    if d > w || fielded(i, movement, delta) {
        return (0, false);
    }
    let bunt = movement == Move::Bunt;
    let home = !bunt && (w - d) * 1000 > (if i == 4 { 660 } else { 789 }) * w;
    let scaled = if bunt {
        24 * w + 48 * d
    } else if home {
        475 * w - 65 * d
    } else {
        422 * w - 288 * d
    };
    ((scaled + w / 2) / w, home)
}

fn timing(target: u32, input: &Value) -> Result<(i32, Move), String> {
    let shot = input
        .as_array()
        .filter(|v| v.len() == 2)
        .ok_or("Bad swing")?;
    let ms = shot[0].as_u64().filter(|&n| n <= 2000).ok_or("Bad swing")?;
    let movement = match shot[1].as_str() {
        Some("") => Move::Normal,
        Some("left") => Move::Left,
        Some("right") => Move::Right,
        Some("bunt") => Move::Bunt,
        _ => return Err("Bad swing".into()),
    };
    Ok((ms as i32 - target as i32, movement))
}

/// Never expose the server's full-precision draws as visual coordinates.
/// Both seats share a cosmetic path derived entirely from public identifiers.
pub(crate) fn live_pitch(seed: u32, room: &str, round: u64, i: usize) -> Value {
    let visual = room.bytes().fold(round as u32, |s, b| {
        s.wrapping_mul(31).wrapping_add(u32::from(b))
    });
    let mut pitch = Pitch::duel(visual, i);
    pitch.duration = f64::from(target_ms(seed, i)) / 1000.;
    json!(pitch)
}

/// The renderer uses the original flight path. Only the integer clock and
/// scoring rules decide contact, catches and credited feet.
pub(super) fn swing(
    seed: Option<u32>,
    pitch: &Pitch,
    input: &Value,
) -> Result<Option<Flight>, String> {
    let i = pitch.id;
    if i >= PITCHES_PER_ROUND {
        return Err("Bad pitch".into());
    }
    let target = match seed {
        Some(seed) => target_ms(seed, i),
        None if (0.0..=2.0).contains(&pitch.duration) => (pitch.duration * 1000.).round() as u32,
        None => return Err("Bad pitch duration".into()),
    };
    let (delta, movement) = timing(target, input)?;
    if delta.unsigned_abs() > window(i) {
        return Ok(None);
    }
    let mut flight = drive(pitch, f64::from(delta) / 1000., movement, 0);
    let (feet, home) = points(i, movement, delta);
    flight.caught = feet == 0;
    flight.home = home;
    flight.feet = feet;
    Ok(Some(flight))
}

#[derive(Default, serde::Serialize)]
struct Score {
    feet: u32,
    hr: u32,
    hits: u32,
    bunts: Vec<Bunt>,
}

/// Verify one complete seat. Partial turns are handled by the forfeit logic.
fn score_turn(seed: u32, inputs: &Value, extra: bool) -> Result<Score, String> {
    let inputs = inputs
        .as_array()
        .filter(|v| v.len() == pitches(extra as u64))
        .ok_or("Wrong pitch count")?;
    let mut score = Score::default();
    for (i, input) in inputs.iter().enumerate() {
        if input.is_null() {
            continue;
        }
        let (delta, movement) = timing(target_ms(seed, i), input)?;
        let (distance, home) = points(i, movement, delta);
        if distance > 0 {
            score.feet += distance;
            score.hr += u32::from(home);
            score.hits += 1;
            if movement == Move::Bunt {
                score.bunts.push(Bunt {
                    round: None,
                    pitch: i + 1,
                    feet: distance,
                });
            }
        }
    }
    Ok(score)
}

pub(crate) fn replay(
    seed: u32,
    inputs: &Value,
    round: usize,
    proof: &mut BuntProof,
) -> Result<Value, String> {
    let score = score_turn(seed, inputs, round != 0)?;
    proof.count += score.bunts.len();
    if let Some(bunt) = score.bunts.into_iter().next() {
        proof.first.get_or_insert(Bunt {
            round: Some(round + 1),
            ..bunt
        });
    }
    Ok(json!({"feet":score.feet, "hr":score.hr, "hits":score.hits}))
}

pub fn score_round(seed: u32, inputs: &Value, extra: bool) -> Result<Value, String> {
    Ok(json!(score_turn(seed, inputs, extra)?))
}

/// Replay the two seats together. Every extra inning requires a tie, and
/// only a completed game with a unique winner can yield a result.
pub fn score_game(args: &Value) -> Result<Value, String> {
    if args.get("op").is_some_and(|op| op != "score_v3") {
        return Err("Invalid scoring operation".into());
    }
    let rounds = args["rounds"]
        .as_array()
        .filter(|r| (1..=96).contains(&r.len()))
        .ok_or("Expected 1 to 96 rounds")?;
    let mut scores = [0_u32; 2];
    for (index, round) in rounds.iter().enumerate() {
        if scores[0] != scores[1] {
            return Err("Round after a winner was decided".into());
        }
        let seed = round["seed"]
            .as_u64()
            .and_then(|s| u32::try_from(s).ok())
            .ok_or("Invalid pitch seed")?;
        let turns = round["inputs"]
            .as_array()
            .filter(|turns| turns.len() == 2)
            .ok_or("Expected exactly two players")?;
        for (score, turn) in scores.iter_mut().zip(turns) {
            *score += score_turn(seed, turn, index != 0)?.feet;
        }
    }
    if scores[0] == scores[1] {
        return Err("A tie requires another inning".into());
    }
    Ok(json!({"scores":scores,"winner":usize::from(scores[1] > scores[0])}))
}

#[cfg(test)]
mod tests {
    use super::super::{drive, Pitch};
    use super::*;

    const MOVES: [Move; 4] = [Move::Normal, Move::Left, Move::Right, Move::Bunt];
    const WALKOFF: &str = include_str!("../../../proofs/examples/walkoff.json");

    #[test]
    fn every_contact_matches_the_seven_fielders() {
        let mut checked = 0;
        for i in 0..PITCHES_PER_ROUND {
            let pitch = Pitch::duel(0, i);
            let w = if i == 4 { 235 } else { 192 };
            for delta in -w..=w {
                for movement in MOVES {
                    let flight = drive(&pitch, f64::from(delta) / 1000.0, movement, 0);
                    let (distance, home) = points(i, movement, delta);
                    assert_eq!(distance == 0, flight.caught, "{i} {delta} {movement:?}");
                    assert_eq!(home, flight.home, "{i} {delta} {movement:?}");
                    checked += 1;
                }
            }
        }
        assert_eq!(checked, 9584);
    }

    #[test]
    fn walkoff_and_malformed_inputs() {
        let fixture: Value = serde_json::from_str(WALKOFF).unwrap();
        let innings = &fixture["receipt"]["rounds"];
        let replay = |round: usize, seat: usize| {
            let r = &innings[round];
            score_round(
                r["seed"].as_u64().unwrap() as u32,
                &r["inputs"][seat],
                round > 0,
            )
            .unwrap()
        };
        for side in 0..2 {
            assert_eq!(
                replay(0, side),
                json!({"feet":1425,"hr":3,"hits":3,"bunts":[]})
            );
        }
        assert_eq!(
            replay(1, 0),
            json!({"feet":24,"hr":0,"hits":1,"bunts":[{"pitch":1,"feet":24}]})
        );
        assert_eq!(replay(1, 1), json!({"feet":0,"hr":0,"hits":0,"bunts":[]}));
        for bad in [
            json!([]),
            json!([null, null]),
            json!([[2001, ""]]),
            json!([[-1, ""]]),
            json!([[2.5, ""]]),
            json!([[123, "spin"]]),
            json!([[42,{"bunt":null}]]),
        ] {
            assert!(score_round(42, &bad, true).is_err());
        }
    }

    #[test]
    fn only_a_deciding_inning_returns_a_winner() {
        let fixture: Value = serde_json::from_str(WALKOFF).unwrap();
        let opening = &fixture["receipt"]["rounds"][0];
        let extra = &fixture["receipt"]["rounds"][1];
        let call = |rounds: Value| {
            let input = json!(["game.score_v3", {"op":"score_v3","rounds":rounds}]);
            serde_json::from_slice::<Value>(&crate::execute(&serde_json::to_vec(&input).unwrap()))
                .unwrap()
        };
        assert_eq!(
            call(json!([opening, extra])),
            json!([true, {"scores":[1449,1425],"winner":0}])
        );
        let mut guest = opening.clone();
        guest["inputs"][0] = json!([null, null, null, null, null, null]);
        assert_eq!(
            call(json!([guest])),
            json!([true, {"scores":[0,1425],"winner":1}])
        );
        for invalid in [
            json!([]),
            json!([opening]),
            json!([extra]),
            json!([guest, extra]),
            json!([opening, extra, extra]),
            json!([opening, {"seed":-1,"inputs":extra["inputs"]}]),
            json!([opening, {"seed":4294967296_u64,"inputs":extra["inputs"]}]),
            json!([opening, {"seed":0,"inputs":[[null]]}]),
            json!([opening, {"seed":0,"inputs":[[null],[null],[null]]}]),
        ] {
            assert_eq!(call(invalid)[0], false);
        }
        let tied = json!({"seed":0,"inputs":[[null],[null]]});
        let mut rounds = vec![opening.clone()];
        rounds.resize(95, tied.clone());
        rounds.push(extra.clone());
        assert_eq!(call(json!(rounds))[0], true);
        rounds.insert(1, tied);
        assert_eq!(call(json!(rounds))[0], false);
    }

    // Generated on demand to avoid checking 288,144 values into Git.
    #[test]
    #[ignore = "run tests/check-scoring.sh with Lean 4.36.0"]
    fn compare_lean_vectors() {
        let path = std::env::var_os("DUEL_SCORING_VECTORS").unwrap();
        let file = std::fs::read_to_string(path).unwrap();
        let mut rows = file.lines();
        for seed in [0, 42, 0x80000000, u32::MAX, 321594667, 3832624029] {
            for i in 0..PITCHES_PER_ROUND {
                let mut row = rows.next().unwrap().split_whitespace();
                assert_eq!(row.next().unwrap().parse::<u32>().unwrap(), seed);
                assert_eq!(row.next().unwrap().parse::<usize>().unwrap(), i);
                let target = target_ms(seed, i);
                assert_eq!(row.next().unwrap().parse::<u32>().unwrap(), target);
                let mut vector = row.next().unwrap().split(',');
                for ms in 0..=2000 {
                    for movement in MOVES {
                        let expected = vector.next().unwrap().parse::<u32>().unwrap();
                        let score = points(i, movement, ms - target as i32);
                        assert_eq!(score.0, expected, "{seed} {i} {ms} {movement:?}");
                    }
                }
                assert_eq!(vector.next(), None);
                assert_eq!(row.next(), None);
            }
        }
        assert_eq!(rows.next(), None);
    }
}
