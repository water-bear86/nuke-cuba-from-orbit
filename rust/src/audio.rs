//! Short 12 kHz arcade effects and cue scheduling. The browser owns WebAudio
//! and the optional sample bank. Sampling noise never consumes gameplay RNG.
use serde_json::{json, Value};
use std::cell::RefCell;
const RATE: f64 = 12_000.;
thread_local! {static PCM:RefCell<Vec<f32>>=const {RefCell::new(Vec::new())};}

fn synth(wave: u32, from: f64, to: f64, duration: f64, attack: f64, mut seed: u32) -> Vec<f32> {
    if !(0.0..=4.0).contains(&duration) || from <= 0. || to <= 0. || attack <= 0. {
        return vec![];
    }
    let len = (RATE * duration).ceil() as usize;
    let steps = (duration * 65.).round().max(4.);
    let (mut phase, mut noise) = (0., 0.);
    (0..len)
        .map(|i| {
            let p = i as f64 / len as f64;
            let step = (p * steps).floor() / steps;
            phase += from * (to / from).powf(step) / RATE;
            if phase >= 1. {
                phase -= 1.;
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                noise = seed as f64 / 2147483648. - 1.;
            }
            let x = match wave {
                0 => noise,
                1 if phase < 0.32 => 0.92,
                1 => -0.43,
                2 => (phase * 4. - 2.).abs() - 1.,
                _ => (phase * std::f64::consts::TAU).sin(),
            };
            let env = (i as f64 / (RATE * attack)).min(1.)
                * (1. - p).powf(if wave == 0 { 1.65 } else { 0.95 });
            ((x * env * 32. + 0.5).floor() / 32.) as f32
        })
        .collect()
}

#[no_mangle]
pub extern "C" fn synthesize(
    wave: u32,
    from: f64,
    to: f64,
    duration: f64,
    attack: f64,
    seed: u32,
) -> usize {
    let samples = synth(wave, from, to, duration, attack, seed);
    let count = samples.len();
    PCM.set(samples);
    count
}

#[no_mangle]
pub extern "C" fn samples() -> *const f32 {
    PCM.with_borrow(|s| s.as_ptr())
}

#[derive(Default)]
struct Mix(Vec<Value>);
impl Mix {
    fn fx(&mut self, wave: u8, a: f64, b: f64, seconds: f64, volume: f64, delay: f64) {
        self.0
            .push(json!([wave, a, b, seconds, volume, delay, 0.002]));
    }
    fn clip(&mut self, name: &str, volume: f64, speed: f64, delay: f64) {
        self.0.push(json!([name, volume, speed, delay]));
    }
    fn blast(&mut self, size: f64, replay: bool) {
        let speed = if replay { 0.85 } else { 1. };
        self.clip("boom", 0.87 * size, speed, 0.);
        self.fx(0, 4700. * speed, 235., 0.37 / speed, 0.36 * size, 0.);
        self.fx(2, 191., 42., 0.245 / speed, 0.33 * size, 0.);
        self.fx(0, 1740., 106., 0.231, 0.18 * size, 0.114);
    }
    fn bat(&mut self, index: usize, bunt: bool, replay: bool) {
        let speed = if replay { 0.78 } else { 1. } * if bunt { 1.18 } else { 1. };
        let level = if replay { 0.73 } else { 1. } * if bunt { 0.52 } else { 1. };
        if index == 0 {
            self.clip("crack", 1.1 * level, 1.12 * speed, 0.)
        }
        if index == 3 {
            self.clip("mitt", 0.65 * level, 1.34 * speed, 0.)
        }
        let mut fx = |wave, a: f64, b: f64, d: f64, v: f64, delay: f64| {
            self.fx(
                wave,
                a * speed,
                b * speed,
                d / speed,
                v * level,
                delay / speed,
            )
        };
        match index {
            0 => {
                fx(0, 5300., 960., 0.073, 0.59, 0.);
                fx(2, 580., 108., 0.104, 0.37, 0.);
                fx(0, 3900., 2200., 0.028, 0.28, 0.019);
            }
            1 => {
                fx(0, 4100., 1400., 0.055, 0.37, 0.);
                fx(3, 970., 888., 0.266, 0.26, 0.);
                fx(3, 2150., 2060., 0.164, 0.115, 0.);
                fx(2, 231., 138., 0.093, 0.25, 0.);
            }
            2 => {
                fx(1, 2710., 1490., 0.061, 0.24, 0.);
                fx(3, 1580., 1560., 0.33, 0.17, 0.);
                fx(3, 1603., 1578., 0.26, 0.13, 0.);
                fx(3, 2740., 2570., 0.221, 0.093, 0.);
            }
            3 => {
                fx(2, 555., 134., 0.084, 0.47, 0.);
                fx(1, 240., 790., 0.129, 0.29, 0.067);
            }
            4 => {
                fx(1, 120., 1100., 0.19, 0.26, 0.);
                fx(0, 4450., 160., 0.47, 0.41, 0.021);
                for i in 0..4 {
                    fx(2, 198., 74., 0.078, 0.29, 0.05 + f64::from(i) * 0.064);
                }
            }
            5 => {
                fx(1, 87., 510., 0.205, 0.27, 0.);
                fx(2, 110., 56., 0.52, 0.32, 0.);
                fx(1, 1490., 96., 0.395, 0.21, 0.134);
            }
            _ => {}
        }
    }
}

pub fn dispatch(action: &str, x: Value) -> Result<Value, String> {
    let mut m = Mix::default();
    let replay = x["mode"] == "replay";
    let live = x["mode"] == "live";
    let index = x["index"].as_u64().unwrap_or(0) as usize;
    let d = x["duration"].as_f64().unwrap_or_default();
    match action {
        "audio.pickup" => {
            let f = *[385., 431., 462., 362., 330., 309.]
                .get(index)
                .ok_or("Unknown bat")?;
            m.fx(0, 2550., 700., 0.034, 0.11, 0.);
            m.fx(2, f, f * 0.69, 0.057, 0.13, 0.009);
        }
        "audio.pitch" if d >= 0.055 => {
            let length = d.min(0.38);
            let (from, to) = if x["wide"] == true {
                (690, 170)
            } else if x["gold"] == true {
                (1320, 330)
            } else {
                (1050, 330)
            };
            m.0.push(json!([
                2,
                from,
                to,
                length,
                0.105,
                d - length,
                length * 0.42
            ]));
            m.fx(0, 2200., 450., 0.095, 0.093, 0.);
        }
        "audio.pitch" => {}
        "audio.swing" => m.0.push(json!([0, 3750, 690, 0.135, 0.17, 0, 0.018])),
        "audio.bat" => m.bat(index, x["bunt"] == true, replay),
        "audio.blast" => m.blast(x["size"].as_f64().unwrap_or(1.), replay),
        "audio.strike" => m.blast(0.5 + index as f64 * 0.14, replay),
        "audio.ball" => {
            m.clip("mitt", 0.67, 1.1, 0.);
            m.fx(
                2,
                320.,
                if x["walk"] == true { 860. } else { 159. },
                0.134,
                0.18,
                0.,
            );
        }
        "audio.result" if x["caught"] == true => {
            m.clip("mitt", 0.92, 0.95, 0.);
            m.fx(1, 273., 104., 0.127, 0.21, 0.);
        }
        "audio.result" if x["home"] == true => {
            m.fx(1, 389., 1330., 0.18, 0.15, 0.);
            m.fx(0, 4160., 410., 0.24, 0.15, 0.04);
            if live {
                m.clip(
                    if x["before"] == 7 { "slam" } else { "home" },
                    0.39,
                    1.18,
                    0.065,
                );
            }
        }
        "audio.result" => m.blast(if x["bunt"] == true { 0.68 } else { 1. }, replay),
        "audio.step" => m.fx(0, 1330., 540., 0.056, 0.135, 0.),
        "audio.jump" => {
            m.fx(2, 270., 916., d * 0.46, 0.138, 0.);
            m.fx(2, 938., 130., d * 0.54, 0.113, d * 0.46);
            if live {
                m.clip("swim", 0.42, 1.18, 0.)
            }
        }
        "audio.splash" => {
            m.clip("water", 0.46, 1.18, 0.);
            m.fx(0, 4900., 690., 0.351, 0.23, 0.);
            m.fx(3, 232., 641., 0.09, 0.18, 0.18);
            m.fx(3, 340., 964., 0.11, 0.148, 0.28);
        }
        "audio.rocket" => {
            m.0.push(json!([1, 88, 1680, 1.12, 0.19, 0, 0.24]));
            m.0.push(json!([0, 630, 3950, 0.94, 0.19, 0, 0.32]));
        }
        "audio.rewind" => {
            for delay in [0., 0.078] {
                m.fx(1, 1270., 290., 0.086, 0.115, delay)
            }
        }
        "audio.ruling" => m.fx(2, 497., 166., 0.085, 0.18, 0.),
        "audio.finish" => {
            if x["won"] == true {
                m.clip("walkoff", 0.4, 1.17, 0.);
                m.fx(1, 319., 1500., 0.39, 0.14, 0.);
            } else {
                m.fx(1, 520., 78., 0.39, 0.14, 0.);
            }
        }
        _ => return Err("Unknown cue".into()),
    }
    Ok(Value::Array(m.0))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn six_unique_hits_and_quiet_pickups() {
        let mut hits = std::collections::HashSet::new();
        for index in 0..6 {
            let args = json!({"index":index});
            let pick = dispatch("audio.pickup", args.clone()).unwrap();
            assert!(pick
                .as_array()
                .unwrap()
                .iter()
                .all(|c| c[0].is_number() && c[4].as_f64().unwrap() < 0.15));
            hits.insert(dispatch("audio.bat", args).unwrap().to_string());
        }
        assert_eq!(hits.len(), 6);
        for wave in 0..4 {
            let data = synth(wave, 2100., 700., 0.1, 0.002, 317);
            assert_eq!(data.len(), 1200);
            assert!(data.iter().any(|v| *v != 0.));
            assert!(data.iter().all(|v| v.is_finite() && v.abs() <= 1.));
        }
    }
}
