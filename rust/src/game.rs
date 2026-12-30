//! One baseball engine for the browser and referee. The referee rebuilds every
//! pitch from a seed and only accepts a timestamp and a swing direction.
pub mod ranked_v3;
mod solo_receipt;
use crate::rules::pitches;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
pub use solo_receipt::verify_solo;
pub(crate) use solo_receipt::verify_solo_bunts;

pub const PITCHES_PER_ROUND: usize = pitches(0);

#[derive(Serialize)]
pub(crate) struct Bat {
    pub(crate) name: &'static str,
    pub(crate) perk: &'static str,
    pub(crate) cost: u32,
    window: f64,
    power: f64,
}

pub(crate) const BATS: [Bat; 6] = [
    Bat {
        name: "Wooden bat",
        perk: "Classic swing. Full power on a clean hit.",
        cost: 0,
        window: 1.,
        power: 0.,
    },
    Bat {
        name: "Aluminium bat",
        perk: "Wider timing window. A little less distance.",
        cost: 0,
        window: 1.2,
        power: -0.05,
    },
    Bat {
        name: "Titanium bat",
        perk: "Harder hits carry an extra 15%.",
        cost: 2_000,
        window: 1.,
        power: 0.15,
    },
    Bat {
        name: "Corked bat",
        perk: "Easy doubles. Very legal. Ask Toly.",
        cost: 5_500,
        window: 1.15,
        power: 0.1,
    },
    Bat {
        name: "Rocket bat",
        perk: "Extra thrust. More homers. Much louder.",
        cost: 11_000,
        window: 1.,
        power: 0.42,
    },
    Bat {
        name: "Soviet prototype",
        perk: "Hit a walk-off homer. Keep looking up.",
        cost: 20_000,
        window: 1.2,
        power: 0.56,
    },
];

#[derive(Serialize, Deserialize, Debug)]
struct Pitch {
    id: usize,
    warm: bool,
    wide: bool,
    gold: bool,
    origin: f64,
    curve: f64,
    duration: f64,
    window: f64,
}

impl Pitch {
    fn duel(seed: u32, id: usize) -> Self {
        // All three draws are local to the pitch, including on reconnection.
        let mut stream = seed.wrapping_add((id as u32).wrapping_add(1).wrapping_mul(0x9e37_79b1));
        let mut draw = || {
            stream = stream.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            f64::from(stream) / 4_294_967_296.
        };
        let gold = id == 4;
        Self {
            id,
            warm: false,
            wide: false,
            gold,
            origin: 0.24 + draw() * 0.52,
            curve: (draw() - 0.5) * 0.22,
            duration: 1.52 - 0.084 * id as f64 + draw() * 0.23,
            window: if gold { 0.235 } else { 0.192 },
        }
    }

    fn roll_wide(id: usize) -> bool {
        id > 1 && id % 6 != 4 && id % 7 != 3
    }

    fn solo(id: usize, bat: &Bat, rolls: &[f64]) -> Result<Self, String> {
        const ORIGINS: [f64; 10] = [0.28, 0.71, 0.43, 0.57, 0.34, 0.65, 0.51, 0.27, 0.60, 0.44];
        let mut rolls = rolls.iter().copied();
        let mut draw = || {
            rolls
                .next()
                .filter(|n| (0.0..1.0).contains(n))
                .ok_or("Invalid pitch roll")
        };
        let warm = id == 0;
        let gold = id % 6 == 4;
        let wide = !gold && (id % 7 == 3 || (Self::roll_wide(id) && draw()? < 0.09));
        let duration = if warm {
            1.46
        } else {
            let bonus = if gold { 0.19 } else { 0. };
            (1.48 - 0.032 * id as f64 - bonus + draw()? * 0.24 - 0.12).max(0.82)
        };
        Ok(Self {
            id,
            warm,
            wide,
            gold,
            duration,
            origin: ORIGINS[id % ORIGINS.len()],
            curve: if warm { 0. } else { (draw()? - 0.5) * 0.2 },
            window: (duration * 0.165).clamp(0.154, 0.222) * bat.window,
        })
    }
}

pub fn duel_pitch(seed: u32, index: usize) -> Value {
    json!(Pitch::duel(seed, index))
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Move {
    #[serde(rename = "")]
    Normal,
    Bunt,
    Left,
    Right,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Flight {
    home: bool,
    to_x: f64,
    to_y: f64,
    fielders: [[f64; 2]; 7],
    closest: usize,
    hang: f64,
    reach: f64,
    gap: f64,
    caught: bool,
    bases: u8,
    feet: u32,
    dir: i8,
    bunt: bool,
    aimed: bool,
}

// Evidence is derived during scoring, never accepted from a receipt. Keep the
// first successful play so a reader can find it even in a long overtime game.
#[derive(Default, Serialize)]
pub(crate) struct BuntProof {
    count: usize,
    first: Option<Bunt>,
}

#[derive(Serialize)]
struct Bunt {
    #[serde(skip_serializing_if = "Option::is_none")]
    round: Option<usize>,
    pitch: usize,
    feet: u32,
}

impl BuntProof {
    fn observe(&mut self, f: &Flight, round: Option<usize>, pitch: usize) {
        if f.bunt && !f.caught {
            self.count += 1;
            self.first.get_or_insert(Bunt {
                round,
                pitch,
                feet: f.feet,
            });
        }
    }
}

// The diamond is normalized to the outfield camera. Scale the axes to match
// the camera before measuring a fielder's running distance.
fn drive(p: &Pitch, delta: f64, movement: Move, bat: usize) -> Flight {
    let error = (delta.abs() / p.window).min(1.);
    let quality = 1. - error;
    let bunt = movement == Move::Bunt;
    let aimed = matches!(movement, Move::Left | Move::Right);
    let power = BATS[bat].power;
    let threshold = if p.gold { 0.66 } else { 0.789 };
    let home = !bunt && quality > threshold - power * 0.38;
    let dir: i8 = match movement {
        Move::Left => -1,
        Move::Right => 1,
        _ if delta < 0. || (bunt && delta == 0.) => -1,
        _ => 1,
    };
    let spread = match movement {
        Move::Bunt => 0.08 + 0.105 * error,
        Move::Left | Move::Right => 0.165 + 0.14 * error,
        Move::Normal => 0.335 * error,
    };
    let to_x = 0.5 + f64::from(dir) * spread;
    let (to_y, hang, distance) = if bunt {
        (0.745 - 0.16 * error, 0.74 + error * 0.18, 24. + error * 48.)
    } else if home {
        (0.206, 1.42, (410. + quality * 65.) * (1. + power))
    } else {
        (
            0.314 + error * 0.157 - power * 0.055,
            0.87 + quality * 0.43,
            (134. + quality * 288.) * (1. + power),
        )
    };
    let shifted = (p.id as f64 * 1.29).sin() * 0.062;
    let fielders = [
        [0.18 + shifted, 0.447],
        [0.5 + shifted, 0.39],
        [0.82 + shifted, 0.447],
        [0.317, 0.584],
        [0.678, 0.584],
        [0.207, 0.66],
        [0.792, 0.66],
    ];
    let mut closest = 0;
    let mut gap = f64::INFINITY;
    for (i, &[x, y]) in fielders.iter().enumerate() {
        let separation = ((x - to_x) * 1.35).hypot(y - to_y);
        if separation < gap {
            closest = i;
            gap = separation;
        }
    }
    let speed = 0.082 + (p.id as f64 * 0.0015).min(0.023);
    let reach = (hang - 0.23) * speed + 0.014;
    let caught = !home && gap <= reach;
    let double = quality > if bat == 3 { 0.3 } else { 0.56 };
    let bases = if home {
        4
    } else if caught {
        0
    } else if !bunt && double {
        2
    } else {
        1
    };
    Flight {
        home,
        to_x,
        to_y,
        fielders,
        closest,
        hang,
        reach,
        gap,
        caught,
        bases,
        feet: distance.round() as u32,
        dir,
        bunt,
        aimed,
    }
}

fn swing(p: &Pitch, input: &Value) -> Result<Option<Flight>, String> {
    let values = input
        .as_array()
        .filter(|v| v.len() == 2)
        .ok_or("Bad swing")?;
    let ms = values[0]
        .as_f64()
        .filter(|ms| ms.fract() == 0. && (0.0..=2000.).contains(ms))
        .ok_or("Bad swing")?;
    if !values[1].is_string() {
        return Err("Bad swing".into());
    }
    let movement: Move = serde_json::from_value(values[1].clone()).map_err(|_| "Bad swing")?;
    let delta = ms / 1000. - p.duration;
    Ok((delta.abs() <= p.window).then(|| drive(p, delta, movement, 0)))
}

pub fn score(seed: u32, inputs: &Value, extra: bool) -> Result<Value, String> {
    score_round(seed, inputs, usize::from(extra), &mut BuntProof::default())
}

pub(crate) fn score_round(
    seed: u32,
    inputs: &Value,
    round: usize,
    bunts: &mut BuntProof,
) -> Result<Value, String> {
    let inputs = inputs
        .as_array()
        .filter(|v| v.len() == pitches(round as u64))
        .ok_or("Wrong pitch count")?;
    let (mut feet, mut hr, mut hits) = (0, 0, 0);
    for (id, input) in inputs.iter().enumerate() {
        if input.is_null() {
            continue;
        }
        if let Some(f) = swing(&Pitch::duel(seed, id), input)? {
            bunts.observe(&f, Some(round + 1), id + 1);
            if !f.caught {
                feet += f.feet;
                hr += u32::from(f.home);
                hits += 1;
            }
        }
    }
    Ok(json!({"feet":feet,"hr":hr,"hits":hits}))
}

#[derive(Serialize, Deserialize, Default)]
struct Game {
    bat: usize,
    runs: u32,
    opponent: Option<u32>,
    inning: u32,
    outs: u32,
    balls: u32,
    strikes: u32,
    pitches: usize,
    bases: u8,
    hits: u32,
    homers: u32,
    points: u32,
    over: bool,
    won: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    seed: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scoring: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    limit: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    inputs: Option<Vec<Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    feet: Option<u64>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Landing {
    caught: bool,
    bases: u8,
    feet: u32,
    home: bool,
    bunt: bool,
    input: Value,
}

impl Game {
    fn solo(bat: usize) -> Self {
        Self {
            bat,
            inning: 9,
            opponent: Some(3),
            ..Self::default()
        }
    }

    fn duel(seed: u32, extra: bool) -> Self {
        Self {
            seed: Some(seed),
            limit: Some(pitches(extra as u64)),
            inputs: Some(Vec::new()),
            feet: Some(0),
            opponent: None,
            ..Self::solo(0)
        }
    }

    fn draws(&self) -> usize {
        if self.limit.is_some() || self.pitches == 0 {
            0
        } else {
            2 + usize::from(Pitch::roll_wide(self.pitches))
        }
    }

    fn next(&mut self, rolls: &[f64]) -> Result<Pitch, String> {
        let id = self.pitches;
        let p = if let Some(limit) = self.limit {
            if id >= limit {
                return Err("Round complete".into());
            }
            let seed = self.seed.unwrap_or_default();
            let mut pitch = Pitch::duel(seed, id);
            if self.scoring == Some(3) {
                pitch.duration = f64::from(ranked_v3::target_ms(seed, id)) / 1000.;
            }
            pitch
        } else {
            Pitch::solo(id, &BATS[self.bat], rolls)?
        };
        self.pitches += 1;
        Ok(p)
    }

    fn advance(&mut self, bases: u8) -> Result<u32, String> {
        if !(1..=4).contains(&bases) {
            return Err("Invalid advance".into());
        }
        // Bits above third are scoring runners, including the batter on a homer.
        let runners = ((self.bases << 1) | 1) << (bases - 1);
        self.bases = runners & 7;
        let added = (runners >> 3).count_ones();
        self.runs += added;
        Ok(added)
    }

    fn finish_ab(&mut self) {
        self.balls = 0;
        self.strikes = 0;
    }

    fn check(&mut self) {
        if let Some(limit) = self.limit {
            self.over = self.pitches == limit;
        } else if let Some(opponent) = self.opponent {
            if self.runs > opponent {
                self.won = true;
                self.over = true;
                self.points += 1000 + 250 * 3u32.saturating_sub(self.outs);
            } else if self.outs == 3 && self.runs < opponent {
                self.over = true;
            }
        }
    }

    fn extra(&mut self) -> bool {
        if !self.over && self.outs == 3 && self.opponent == Some(self.runs) {
            self.inning += 1;
            self.outs = 0;
            self.bases = 2;
            self.finish_ab();
            true
        } else {
            false
        }
    }

    fn take(&mut self, outside: bool) -> Value {
        if let Some(inputs) = &mut self.inputs {
            inputs.push(Value::Null)
        }
        if outside && self.limit.is_none() {
            self.balls += 1;
            if self.balls < 4 {
                return json!({"title":format!("BALL {}", self.balls),"why":"Outside","pose":0});
            }
            self.finish_ab();
            let added = u32::from(self.bases == 7);
            self.bases = (self.bases | (self.bases + 1)) & 7;
            self.runs += added;
            self.points += 100 + 500 * added;
            self.check();
            return json!({"title":"WALK!","why":if added>0 {"Walked in a run"}else{"Take your base"},"pose":2});
        }
        self.strikes += 1;
        if self.strikes < 3 {
            if self.limit.is_some() {
                self.check()
            }
            return json!({"title":format!("STRIKE {}",self.strikes),"pose":1});
        }
        self.finish_ab();
        self.outs += 1;
        self.check();
        let s = if self.outs == 1 { "" } else { "s" };
        json!({"title":"STRIKEOUT!","why":format!("{} out{s}",self.outs),"pose":1})
    }

    fn land(&mut self, f: Landing) -> Result<Value, String> {
        if let Some(inputs) = &mut self.inputs {
            inputs.push(f.input)
        }
        self.finish_ab();
        if f.caught {
            self.outs += 1;
            self.check();
            return Ok(json!({"title":"CAUGHT!","why":"Tremp makes the grab","pose":1}));
        }
        if let Some(feet) = &mut self.feet {
            *feet += u64::from(f.feet)
        }
        self.hits += 1;
        self.homers += u32::from(f.home);
        let added = self.advance(f.bases)?;
        self.points += u32::from(f.bases) * 100 + 500 * added;
        self.check();
        let title = if added == 4 {
            "GRAND SLAM!"
        } else if f.home {
            "HOME RUN!"
        } else if f.bunt {
            "BUNT!"
        } else if f.bases == 2 {
            "DOUBLE!"
        } else {
            "SINGLE!"
        };
        let why = match added {
            0 => format!("{} FT  /  SAFE", f.feet),
            1 => format!("{} FT  /  +1 RUN", f.feet),
            n => format!("{} FT  /  +{n} RUNS", f.feet),
        };
        Ok(json!({"title":title,"why":why,"pose":2}))
    }
}

fn read<T: serde::de::DeserializeOwned>(value: &Value) -> Result<T, String> {
    serde_json::from_value(value.clone()).map_err(|_| "Invalid game input".to_owned())
}

/// The solo state comes from the local renderer. Paid games use score() on
/// server-owned pitch timestamps and never accept a serialized Game as a result.
pub fn dispatch(action: &str, args: Value) -> Result<Value, String> {
    let seed = || args["seed"].as_u64().unwrap_or(0) as u32;
    let extra = args["extra"] == true;
    match action {
        "game.bats" => return Ok(json!(BATS)),
        "game.length" => return Ok(json!(PITCHES_PER_ROUND)),
        "game.solo" => {
            let bat: usize = read(&args["bat"])?;
            if bat >= BATS.len() {
                return Err("Bad bat".into());
            }
            return Ok(json!(Game::solo(bat)));
        }
        "game.duel" => {
            let mut game = Game::duel(seed(), extra);
            if args["scoring"] == 3 {
                game.scoring = Some(3);
                // A live ranked room sends only the current pitch. A missing
                // seed must stay distinct from a legitimate free-game seed 0.
                game.seed = read(&args["seed"])?;
            }
            return Ok(json!(game));
        }
        "game.score" => return score(seed(), &args["inputs"], extra),
        "game.score_v3" => return ranked_v3::score_game(&args),
        "game.score_round_v3" => {
            return ranked_v3::score_round(read(&args["seed"])?, &args["inputs"], extra)
        }
        "game.swing" => {
            let pitch: Pitch = read(&args["pitch"])?;
            let flight = if args["scoring"] == 3 {
                ranked_v3::swing(read(&args["seed"])?, &pitch, &args["input"])?
            } else {
                swing(&pitch, &args["input"])?
            };
            let Some(flight) = flight else {
                return Ok(Value::Null);
            };
            let mut out = json!(flight);
            out["input"] = args["input"].clone();
            return Ok(out);
        }
        _ => {}
    }
    let mut g: Game = read(&args["state"])?;
    if g.bat >= BATS.len() || g.bases > 7 {
        return Err("Invalid game state".into());
    }
    let result = match action {
        "game.draws" => return Ok(json!(g.draws())),
        "game.drive" => {
            return Ok(json!(drive(
                &read(&args["pitch"])?,
                read(&args["delta"])?,
                read(&args["move"])?,
                g.bat
            )))
        }
        "game.pitch" => json!(g.next(&read::<Vec<f64>>(&args["rolls"])?)?),
        "game.advance" => json!(g.advance(read(&args["bases"])?)?),
        "game.extra" => json!(g.extra()),
        "game.take" => g.take(args["outside"] == true),
        "game.land" => g.land(read(&args["flight"])?)?,
        "game.check" => {
            g.check();
            Value::Null
        }
        "game.finishAB" => {
            g.finish_ab();
            Value::Null
        }
        _ => return Err("Unknown game command".into()),
    };
    Ok(json!({"state":g,"result":result}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_baserunner_scores_or_occupies_one_base() {
        for occupied in 0u8..8 {
            for distance in 1..=4 {
                let mut g = Game::solo(0);
                g.bases = occupied;
                let runs = g.advance(distance).unwrap();
                assert_eq!(1 + occupied.count_ones(), g.bases.count_ones() + runs);
                assert_eq!(g.runs, runs);
            }
        }
        let mut loaded = Game::solo(0);
        loaded.bases = 7;
        let call = loaded
            .land(Landing {
                home: true,
                bases: 4,
                feet: 475,
                ..Landing::default()
            })
            .unwrap();
        assert_eq!(call["title"], "GRAND SLAM!");
        assert_eq!(loaded.points, 4150);
        assert!(loaded.won && loaded.over);
    }

    #[test]
    fn walk_strikeout_and_extra_inning() {
        let mut g = Game::solo(0);
        g.bases = 7;
        for _ in 0..4 {
            g.take(true);
        }
        assert_eq!((g.bases, g.runs, g.points), (7, 1, 600));
        g.runs = 3;
        for _ in 0..9 {
            g.take(false);
        }
        assert!(g.extra());
        assert_eq!(
            (g.bases, g.inning, g.outs, g.strikes, g.balls),
            (2, 10, 0, 0, 0)
        );
    }

    #[test]
    fn perfect_round_and_sudden_death() {
        for seed in [0, 42, 0x80000000, u32::MAX] {
            for extra in [false, true] {
                let count = pitches(extra as u64);
                let inputs: Vec<_> = (0..count)
                    .map(|i| {
                        let p = Pitch::duel(seed, i);
                        json!([(p.duration * 1000.).round() as u32, ""])
                    })
                    .collect();
                assert_eq!(
                    score(seed, &json!(inputs), extra).unwrap(),
                    json!({"feet":475*count,"hr":count,"hits":count})
                );
                let mut g = Game::duel(seed, extra);
                for _ in 0..count {
                    g.next(&[]).unwrap();
                    g.take(true);
                }
                assert!(g.over && !g.won && !g.extra());
                assert!(g.next(&[]).is_err());
            }
        }
    }

    #[test]
    fn reject_malformed_swings_before_scoring() {
        for input in [
            json!([1]),
            json!([[1000]]),
            json!([[1000, "", "extra"]]),
            json!([[2001, ""]]),
            json!([[-1, ""]]),
            json!([[1555.5, ""]]),
            json!([[1100, "down"]]),
            json!([[true, ""]]),
            json!([["1540", ""]]),
        ] {
            assert_eq!(score(0, &input, true).unwrap_err(), "Bad swing");
        }
        assert_eq!(
            score(0, &json!([null]), false).unwrap_err(),
            "Wrong pitch count"
        );
        assert_eq!(
            score(0, &json!([null]), true).unwrap(),
            json!({"feet":0,"hr":0,"hits":0})
        );
    }

    #[test]
    fn pitcher_draws_follow_the_solo_schedule() {
        let mut g = Game::solo(1);
        for id in 0..50 {
            let n = g.draws();
            assert_eq!(
                n,
                if id == 0 {
                    0
                } else if id > 1 && id % 6 != 4 && id % 7 != 3 {
                    3
                } else {
                    2
                }
            );
            let p = g.next(&vec![0.2; n]).unwrap();
            assert_eq!(p.gold, id % 6 == 4);
            assert_eq!(p.wide, id % 7 == 3 && !p.gold);
            assert!(p.duration >= 0.82 && p.window > 0.154);
        }
    }
}
