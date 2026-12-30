//! Match pacing, replay direction, camera framing and sprite effects.
//! The browser supplies its monotonic clock and a fresh random replay roll.
use serde_json::{json, Value};

const IMPACT: f64 = 0.15;
const RUN: f64 = 0.82;
pub(crate) const JUMP: f64 = 0.84;
pub(crate) const SPLASH: f64 = 1.70;
pub(crate) const BLAST: f64 = 0.19;
pub(crate) const SHOCK: f64 = 0.32;

// Events can coincide after a late frame. A bitmask keeps per-frame calls
// allocation free while preserving ordering for audio and sprite changes.
const LAUNCH: u32 = 1;
const WAIT: u32 = 2;
const MISS: u32 = 4;
const FLY: u32 = 8;
const LAND: u32 = 16;
const HIT: u32 = 32;
const ESCAPE: u32 = 64;
const NEXT: u32 = 128;
const STEP: u32 = 256;
const LEAP: u32 = 512;
const WET: u32 = 1024;
const HIGHLIGHT: u32 = 2048;
const RETURN: u32 = 4096;
const ORBIT: u32 = 8192;

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn frame_events(
    phase: u32,
    prev: f64,
    age: f64,
    elapsed: f64,
    duration: f64,
    window: f64,
    hang: f64,
    flags: u32,
) -> u32 {
    let edge = |at| prev < at && age >= at;
    let mut out = 0;
    match phase {
        0 if flags & 1 != 0 => out |= LAUNCH,
        1 if flags & 2 != 0 && elapsed >= duration => out |= WAIT,
        1 if elapsed > duration + window => out |= MISS,
        2 if age > 0.255 => out |= FLY,
        3 if age >= hang => out |= LAND,
        4 => {
            if edge(IMPACT) {
                out |= HIT;
            }
            if flags & 4 != 0 && age >= RUN {
                out |= ESCAPE;
            } else if age > 1.32 {
                out |= NEXT;
            }
        }
        5 => {
            if age < JUMP && (age * 10.).floor() != (prev * 10.).floor() {
                out |= STEP;
            }
            if edge(JUMP) {
                out |= LEAP;
            }
            if edge(SPLASH) {
                out |= WET;
            }
            if age > SPLASH + 1.14 {
                out |= HIGHLIGHT;
            }
        }
        6 => {
            if age >= 1.15 && flags & 8 == 0 {
                out |= RETURN;
            }
            if age >= 2.91 {
                out |= HIGHLIGHT;
            }
        }
        7 if age > 1.53 => out |= if flags & 16 != 0 { ORBIT } else { HIGHLIGHT },
        8 if age > 1.26 => out |= NEXT,
        _ => {}
    }
    out
}

#[no_mangle]
pub extern "C" fn replay_roll(roll: u32) -> bool {
    u64::from(roll) * 100 < (1_u64 << 32) * 35
}

#[no_mangle]
pub extern "C" fn swing_window(
    elapsed: f64,
    duration: f64,
    window: f64,
    warm: bool,
    wide: bool,
) -> i32 {
    if warm && elapsed - duration < -window {
        -1
    } else if wide || (elapsed - duration).abs() > window {
        0
    } else {
        1
    }
}

fn timeline(x: &Value) -> Result<Value, String> {
    let quick = x["quick"] == true;
    let clips = x["clips"].as_array().ok_or("Missing clips")?;
    let mut scenes = vec![
        json!({"phase":"stinger","clip":0,"offset":0,"seconds":if x["reduce"]==true {0.55} else {0.82},"speed":1}),
    ];
    for (i, c) in clips.iter().enumerate() {
        let mut add = |name: &str, end: f64, speed: f64, offset: f64| {
            scenes.push(json!({"phase":name,"clip":i,"offset":offset,"seconds":(end-offset)/speed,"speed":speed}));
        };
        let duration = c["duration"].as_f64().ok_or("Missing duration")?;
        let rate = |short, full| if quick { short } else { full };
        if !quick {
            add("pitch", duration, 1.32, 0.);
        }
        let strike = c["strike"].as_u64().unwrap_or(0);
        if let Some(hang) = c["fly"]["hang"].as_f64() {
            if quick {
                add("pitch", duration, 1., (duration - 0.23).max(0.));
            }
            add("contact", 0.255, rate(0.68, 0.55), 0.);
            add("fly", hang, rate(1.62, 0.78), 0.);
            add("result", rate(0.65, 1.15), 1., 0.);
            if c["orbital"] == true {
                add("orbit", rate(2.29, 2.8), rate(1.52, 1.), 0.);
            } else {
                add("ump", rate(0.91, 1.52), 1., 0.);
            }
        } else if strike > 0 {
            add("strike", rate(0.67, 0.82), rate(1.18, 0.8), 0.);
            if strike == 3 {
                add("ump", rate(0.91, 1.52), 1., 0.);
                add(
                    "escape",
                    SPLASH + rate(0.74, 1.1),
                    rate(1.29, 1.),
                    rate(JUMP - 0.17, 0.),
                );
            }
        } else {
            add("verdict", 1.1, 1., 0.);
        }
    }
    Ok(Value::Array(scenes))
}

fn view(w: f64, h: f64, hud: f64) -> Value {
    let u = h.min(w * 1.23);
    let ground = h * 0.932;
    let zx = w * 0.5 - u * 0.13;
    let bx = zx + u * 0.145;
    let dw = (h * 2.24).min(w.max((w * 1.14).min(h * 1.24)));
    let dh = h.min(dw / 1.24);
    json!({"u":u,"px":(u*0.004).round().max(1.6),"ground":ground,"zx":zx,"zy":ground-u*0.181,
      "bx":bx,"ux":bx+u*0.234,"sy":(h*0.19).max((h*0.29).min(hud+u*0.084+7.)),
      "view":{"x":(w-dw)*0.5,"y":h-dh,"w":dw,"h":dh}})
}

fn bases(before: u64, count: f64, caught: bool, result: bool, t: f64) -> Value {
    const DIAMOND: [(f64, f64); 5] = [
        (0.5, 0.882),
        (0.734, 0.669),
        (0.5, 0.544),
        (0.259, 0.669),
        (0.5, 0.882),
    ];
    let progress = if caught {
        (std::f64::consts::PI * t).sin() * 0.21
    } else {
        (t * count).min(count)
    };
    let mut paths = Vec::new();
    for i in 0..4 {
        if (i > 0 && before & (1 << (i - 1)) == 0) || (i == 0 && caught && result) {
            continue;
        }
        let k = f64::from(i) + progress;
        if !(0.0..4.0).contains(&k) {
            continue;
        }
        let j = k.floor() as usize;
        let (ax, ay) = DIAMOND[j];
        let (bx, by) = DIAMOND[j + 1];
        let f = k - j as f64;
        paths.push(json!([ax + (bx - ax) * f, ay + (by - ay) * f, j < 2]));
    }
    json!({"paths":paths,"stopped":progress==count})
}

pub fn dispatch(action: &str, x: Value) -> Result<Value, String> {
    Ok(match action {
        "arcade.config" => json!({
            "impactAt":IMPACT,"jumpAt":JUMP,"splashAt":SPLASH,"blastRadius":BLAST,"shockTime":SHOCK,
            "phase":{"ready":0,"pitch":1,"contact":2,"fly":3,"strike":4,"escape":5,"orbit":6,"result":7,"verdict":8},
            "events":{"launch":LAUNCH,"wait":WAIT,"miss":MISS,"fly":FLY,"land":LAND,"hit":HIT,"escape":ESCAPE,"next":NEXT,
                "step":STEP,"leap":LEAP,"wet":WET,"highlight":HIGHLIGHT,"returned":RETURN,"orbit":ORBIT}
        }),
        "arcade.timeline" => return timeline(&x),
        "arcade.view" => view(
            x["w"].as_f64().unwrap_or(1.),
            x["h"].as_f64().unwrap_or(1.),
            x["hud"].as_f64().unwrap_or(0.),
        ),
        "arcade.runners" => bases(
            x["before"].as_u64().unwrap_or(0),
            x["bases"].as_f64().unwrap_or(0.),
            x["caught"] == true,
            x["result"] == true,
            x["t"].as_f64().unwrap_or(0.),
        ),
        "arcade.career" => {
            let points = x["points"].as_u64().unwrap_or(0);
            let earned = x["earned"].as_u64().unwrap_or(0);
            let career = x["career"]
                .as_u64()
                .unwrap_or(0)
                .max(x["saved"].as_u64().unwrap_or(0));
            json!(career.saturating_add(points.saturating_sub(earned)))
        }
        _ => return Err("Unknown arcade command.".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn simultaneous_strike_and_escape() {
        assert_eq!(frame_events(4, 0., 0.9, 0., 1., 0.1, 0., 4), HIT | ESCAPE);
        assert_eq!(frame_events(4, 0.15, 0.7, 0., 1., 0.1, 0., 0), 0);
    }
    #[test]
    fn wait_on_first_pitch_and_replay_boundary() {
        assert_eq!(frame_events(1, 0., 1.9, 1.9, 1.46, 0.2, 0., 2), WAIT);
        assert!(replay_roll(1503238553));
        assert!(!replay_roll(1503238554));
    }
    #[test]
    fn strikeout_has_one_opening_graphic() {
        let clips = vec![
            json!({"duration":1.2,"strike":1}),
            json!({"duration":1.2,"strike":2}),
            json!({"duration":1.2,"strike":3}),
        ];
        let scenes = timeline(&json!({"clips":clips,"quick":true})).unwrap();
        let phases: Vec<_> = scenes
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["phase"].as_str().unwrap())
            .collect();
        assert_eq!(
            phases,
            ["stinger", "strike", "strike", "strike", "ump", "escape"]
        );
    }
}
