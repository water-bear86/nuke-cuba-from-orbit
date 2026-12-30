//! Camera-space poses shared by live action and instant replay.
//! Positions remain normalized until the last projection into the viewport.
use crate::arcade::{BLAST, JUMP, SHOCK, SPLASH};
use serde::Deserialize;
use serde_json::{json, Value};
use std::f64::consts::{PI, TAU};

type Point = [f64; 2];

fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}
fn unit(t: f64) -> f64 {
    t.clamp(0., 1.)
}
fn ease(t: f64) -> f64 {
    let t = unit(t);
    t * t * (3. - 2. * t)
}

#[derive(Deserialize)]
struct Ball {
    origin: f64,
    duration: f64,
    window: f64,
    curve: f64,
    wide: bool,
}

#[derive(Deserialize)]
struct Approach {
    t: f64,
    w: f64,
    u: f64,
    zx: f64,
    zy: f64,
    sy: f64,
    pitch: Ball,
}

fn down(a: Approach) -> Point {
    let Approach {
        t,
        w,
        u,
        zx,
        zy,
        sy,
        pitch: p,
    } = a;
    let end = (0.073 * w).max(zx - if p.wide { 0.179 * u } else { 0. });
    let x = p.origin * w;
    let y = sy + u * 0.071;
    let margin = p.window / p.duration;
    let stop = 1. - margin;
    let dx = ((end - x) * 0.2).clamp(-u * 0.022, u * 0.022);
    // The final segment is linear, so the contact window has the same
    // duration on every display, even when the ball started wide.
    if t >= stop {
        let d = (t - 1.) / margin;
        [end + dx * d, zy + d * 0.058 * u]
    } else {
        let k = t / stop;
        [
            mix(x, end - dx, k) + (PI * k).sin() * p.curve * w,
            mix(y, zy - 0.058 * u, k * (0.8 + 0.2 * k)),
        ]
    }
}

#[derive(Deserialize)]
struct Escape {
    w: f64,
    h: f64,
    u: f64,
    ground: f64,
    bx: f64,
    ux: f64,
    age: f64,
    reduce: bool,
}

fn escape(e: Escape) -> Value {
    let Escape {
        w,
        h,
        u,
        ground,
        bx,
        ux,
        age,
        reduce,
    } = e;
    let run = unit(age / JUMP);
    let jump = unit((age - JUMP) / (SPLASH - JUMP));
    let wet = age - SPLASH;
    let zoom = if reduce {
        1.
    } else {
        ease((age - 0.18) / 1.33)
    };
    let wall = h * mix(730. / 941., 0.817, zoom);
    let pan = (w * 0.215).min(w - ux - u * 0.1) * zoom;
    let waterline = h * 0.684;
    let size = u * mix(0.346, 0.228, run);
    let x = bx - w * (0.13 * run + 0.068 * jump);
    let step = if reduce {
        0.
    } else {
        (run * PI * 7.).sin().abs()
    };
    let feet = mix(ground, wall + h * 0.092, run);
    let mut shadows = Vec::with_capacity(5);
    if run < 1. {
        shadows.push(json!([x, feet, size * 0.3, size * 0.046]));
        if !reduce {
            for i in 0..4 {
                let k = (run * 5. + f64::from(i) * 0.25).fract();
                shadows.push(json!([
                    x + size * (0.2 + k * 0.46),
                    feet - k * size * 0.13,
                    size * 0.065 * (1. - k),
                    size * 0.037 * (1. - k),
                    "#ffd7a6ab"
                ]));
            }
        }
    }
    let mut pose = json!({"camera":[pan,zoom,wall],"shadows":shadows,"waterline":waterline});
    if wet < 0.17 {
        let peak = if reduce {
            (0.19 * u).max(0.14 * h)
        } else {
            0.335 * u
        };
        let cy = mix(
            feet - size * 0.5,
            waterline - size * if reduce { 0.5 } else { 0.39 },
            jump,
        ) - peak * 4. * jump * (1. - jump)
            - size * 0.063 * step
            + u * unit(wet / 0.17) * 0.32;
        let frame = if jump > 0. {
            if jump < 0.27 {
                0
            } else {
                3
            }
        } else {
            (run * 14.).floor() as u8 % 4
        };
        let angle = if reduce {
            0.
        } else {
            -1.83 * ease((jump - 0.21) / 0.77)
        };
        pose["dive"] = json!({
            "position":[x,cy],"angle":angle,"actor":[frame,4,1,0,size*0.5,size,0.5],
            "smoke":[-size*0.086,-size*0.47,size,3]
        });
    } else if wet > 0.44 {
        let rise = ease((wet - 0.44) / 0.21);
        let bob = if reduce {
            0.
        } else {
            (wet * 14.).sin() * u * 0.008
        };
        pose["swim"] = json!([
            1,
            4,
            1,
            x,
            waterline + size * (1. - 0.42 * rise) + bob,
            size,
            0.41
        ]);
    }
    if wet >= 0. {
        pose["splash"] = json!([x, waterline, wet]);
    }
    pose
}

#[derive(Deserialize)]
struct View {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl View {
    fn project(&self, x: f64, y: f64) -> Point {
        [self.x + self.w * x, self.y + self.h * y]
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Flight {
    to_x: f64,
    to_y: f64,
    fielders: [Point; 7],
    closest: usize,
    hang: f64,
    reach: f64,
    gap: f64,
    caught: bool,
    bunt: bool,
    home: bool,
    dir: f64,
    #[serde(default)]
    blast: bool,
}

#[derive(Deserialize)]
struct Outfield {
    view: View,
    fly: Flight,
    w: f64,
    h: f64,
    u: f64,
    age: f64,
    clock: f64,
    flight: bool,
    reduce: bool,
}

fn scorch_delay(distance: f64, reduce: bool) -> Option<f64> {
    (distance <= BLAST).then(|| {
        if reduce {
            0.
        } else {
            SHOCK * (1. - (1. - distance / BLAST).cbrt())
        }
    })
}

fn outfield(scene: Outfield) -> Value {
    let Outfield {
        view: v,
        fly: f,
        w,
        h,
        u,
        age,
        clock,
        flight,
        reduce,
    } = scene;
    let t = if flight { unit(age / f.hang) } else { 1. };
    let [tx, ty] = v.project(f.to_x, f.to_y);
    let chase = unit((t * f.hang - 0.23) / (f.hang - 0.23));
    let size = v.h.min(w * 0.89);
    let mut glove = None;
    let mut actors = Vec::with_capacity(7);
    for (i, &[start_x, start_y]) in f.fielders.iter().enumerate() {
        let primary = i == f.closest;
        let progress = if primary {
            chase * (f.reach / f.gap.max(0.001)).min(1.)
        } else {
            chase * 0.09
        };
        let x = mix(start_x, f.to_x, progress);
        let y = mix(start_y, f.to_y, progress).max(0.331);
        let [mut fx, fy] = v.project(x, y);
        let flip = start_x < f.to_x;
        let height = size * (0.099 + y * 0.084);
        // Blast and catch radius use the same field coordinates on mobile.
        if f.blast {
            let distance = ((x - f.to_x) * 1.35).hypot(y - f.to_y);
            if let Some(delay) = scorch_delay(distance, reduce).filter(|&d| age >= d) {
                actors.push(json!({"scorched":[fx,fy,height,flip,delay]}));
                continue;
            }
        }
        let snag = primary && f.caught && t > 0.83;
        let running = chase > 0. && flight && !reduce && (primary || i < 3);
        let step = if snag {
            3
        } else if running {
            1 + ((clock * 10.).floor() as usize + i) % 2
        } else {
            0
        };
        let jump = if snag && flight {
            height * 0.15 * (PI * (t - 0.83) / 0.17).sin()
        } else {
            0.
        };
        if snag {
            let offset = if flip { height * 0.45 } else { -height * 0.45 };
            fx -= offset * unit((t - 0.83) / 0.17);
            glove = Some([fx + offset, fy - jump - height * 0.85]);
        }
        let anchor = [0.58, 0.535, 0.48, 0.575][step];
        actors.push(json!({"shadow":[fx,fy,height*0.31,height*0.051],"actor":[step,2,2,fx,fy-jump,height,anchor,flip]}));
    }
    let runners = if flight {
        t * 0.59
    } else {
        0.59 + (age / 0.86).min(1.) * 0.41
    };
    let mut frame = json!({"actors":actors,"runners":runners});
    if f.blast {
        frame["ground"] = json!([tx, ty, size]);
        let layer = if age > SHOCK { "behind" } else { "front" };
        frame[layer] = json!([tx, ty, size, age]);
    }
    if flight {
        if !f.home {
            let radius = size * 0.032;
            frame["target"] = json!([tx, ty, radius, radius * 0.37]);
        }
        let [hx, hy] = v.project(0.5, 0.882);
        let s = 1. - (1. - t).powf(1.18);
        let mut x = mix(hx, tx, s);
        let shadow_y = mix(hy, ty, s);
        let lift = if f.bunt {
            v.h * if f.caught { 0.117 } else { 0.044 }
        } else if f.home {
            v.h * 0.28 + v.y * 0.52
        } else {
            v.h * 0.305 + v.y * 0.34
        };
        let mut y = shadow_y - lift * 4. * t * (1. - t);
        if let Some([gx, gy]) = glove {
            let k = ease((t - 0.83) / 0.17);
            x = mix(x, gx, k);
            y = mix(y, gy, k);
        }
        if shadow_y > v.y + v.h * 0.31 {
            frame["shadow"] = json!([x, shadow_y, size * 0.02, size * 0.007]);
        }
        let scale = mix(if f.bunt { 0.066 } else { 0.118 }, 0.049, t) * size;
        frame["bomb"] = json!([x, y, scale, PI + f.dir * 0.38 + t * TAU, !reduce && !f.bunt]);
    } else {
        if let Some([x, y]) = glove {
            frame["bomb"] = json!([x, y, size * 0.043, 0.23, false]);
        }
        frame["ump"] = json!([
            w * 0.83,
            (h * 0.96).min(v.y + v.h * 0.96),
            (u * 0.225).min(w * 0.24)
        ]);
    }
    frame
}

pub fn dispatch(action: &str, args: Value) -> Result<Value, String> {
    let invalid = |_| "Invalid field frame".to_string();
    Ok(match action {
        "field.down" => {
            let [x, y] = down(serde_json::from_value(args).map_err(invalid)?);
            json!({"x":x,"y":y})
        }
        "field.escape" => escape(serde_json::from_value(args).map_err(invalid)?),
        "field.outfield" => outfield(serde_json::from_value(args).map_err(invalid)?),
        _ => return Err("Unknown field command".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pitch_crosses_the_aim_point_at_the_same_time() {
        for (w, u) in [(1280., 720.), (390., 479.7)] {
            let [x, y] = down(Approach {
                t: 1.,
                w,
                u,
                zx: w * 0.4,
                zy: u * 0.7,
                sy: 150.,
                pitch: Ball {
                    origin: 0.6,
                    duration: 1.45,
                    window: 0.19,
                    curve: 0.05,
                    wide: false,
                },
            });
            assert_eq!([x, y], [w * 0.4, u * 0.7]);
        }
    }
    #[test]
    fn blast_has_a_finite_radius_and_delay() {
        assert_eq!(scorch_delay(0., false), Some(0.));
        assert_eq!(scorch_delay(BLAST, false), Some(SHOCK));
        assert_eq!(scorch_delay(BLAST, true), Some(0.));
        assert_eq!(scorch_delay(BLAST + 0.001, false), None);
    }
    #[test]
    fn dive_submerges_then_surfaces_clean() {
        let pose = |age| {
            escape(Escape {
                w: 1280.,
                h: 720.,
                u: 720.,
                ground: 671.,
                bx: 655.,
                ux: 819.,
                age,
                reduce: false,
            })
        };
        assert_eq!(pose(0.4)["shadows"].as_array().unwrap().len(), 5);
        assert!(pose(JUMP)["dive"].is_object());
        assert!(pose(SPLASH)["splash"].is_array());
        assert!(pose(SPLASH + 0.23)["dive"].is_null());
        assert!(pose(SPLASH + 0.5)["swim"].is_array());
    }
}
