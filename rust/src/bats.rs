//! Integer drawing commands used both in the locker and by the batter.
//! Rectangles are emitted in painter order to preserve translucent highlights.
use crate::game::BATS;
use serde_json::{json, Value};

type Rect = (i16, i16, i16, i16, &'static str);
const INK: &str = "#110923";
const GOLD: &str = "#ffd033";
const ICE: &str = "#a5faff";
const COLORS: [[&str; 6]; 6] = [
    [
        "#703321", "#b95f26", "#ed9845", "#ffd282", "#fff3b3", "#7e2f1f",
    ],
    [
        "#35356b", "#676f9d", "#a0bad1", "#e1faff", "#fff", "#1153a5",
    ],
    [
        "#192469", "#2268af", "#31bbff", "#6cffff", "#fff", "#193067",
    ],
    [
        "#56213b", "#b35b20", "#fb9e20", "#ffdf4d", "#ffffba", "#7a131c",
    ],
    [
        "#462368", "#833e94", "#c560dd", "#ffa1f3", "#fff9ff", "#511880",
    ],
    [
        "#651138", "#ba182c", "#ff3832", "#ff8055", "#ffedd8", "#780123",
    ],
];

fn band(out: &mut Vec<Rect>, id: usize, y: i16, h: i16, r: i16) {
    let [dark, mid, base, light, shine, _] = COLORS[id];
    out.extend([
        (15 - r, y, 2 * r + 2, h, INK),
        (16 - r, y, 2 * r, h, dark),
        (16 - r, y, 2 * r - 2, h, mid),
        (17 - r, y, 1.max(2 * r - 5), h, base),
        (17 - r, y, 1.max((r * 48 + 50) / 100), h, light),
        (18 - r, y, 1, h, shine),
    ]);
}

fn stripe(out: &mut Vec<Rect>, y: i16, color: &'static str) {
    out.extend([
        (8, y, 16, 3, color),
        (8, y, 2, 3, "#fff6"),
        (20, y, 4, 3, "#22113666"),
    ]);
}

fn motif(out: &mut Vec<Rect>, rows: &[&str], y: i16, color: &'static str) {
    for (i, row) in rows.iter().enumerate() {
        let left = 16 - row.len() as i16 / 2;
        for (j, b) in row.bytes().enumerate() {
            if b == b'#' {
                out.push((left + j as i16, y + i as i16, 1, 1, color));
            }
        }
    }
}

fn art(id: usize) -> Vec<Rect> {
    let mut out = Vec::with_capacity(180);
    out.extend([(11, 3, 10, 2, INK), (9, 4, 14, 3, INK), (8, 6, 16, 3, INK)]);
    for (y, h, r) in [
        (5, 1, 5),
        (6, 2, 7),
        (8, 34, 8),
        (42, 7, 7),
        (49, 6, 6),
        (55, 5, 5),
        (60, 6, 4),
        (66, 36, 3),
    ] {
        band(&mut out, id, y, h, r);
    }
    out.push((11, 100, 10, 2, INK));
    band(&mut out, id, 102, 4, 5);
    out.extend([
        (11, 106, 10, 2, INK),
        (12, 72, 8, 28, INK),
        (13, 73, 6, 26, COLORS[id][5]),
    ]);
    for y in (74..98).step_by(4) {
        out.extend([
            (13, y, 3, 1, "#ffffffad"),
            (16, y - 1, 3, 1, "#fff6"),
            (13, y + 1, 3, 1, "#160f3870"),
            (16, y, 3, 1, "#160f3870"),
        ]);
    }
    out.push((12, 69, 8, 2, if id == 0 { "#eab778" } else { ICE }));
    match id {
        0 => {
            for (x, y, h) in [
                (14, 10, 14),
                (18, 16, 13),
                (13, 30, 8),
                (16, 32, 13),
                (20, 8, 7),
            ] {
                out.extend([(x, y, 1, h, "#94431a99"), (x + 1, y + 1, 1, h, "#ffce7277")]);
            }
            stripe(&mut out, 37, "#79282a");
            stripe(&mut out, 41, "#752729");
        }
        1 => {
            stripe(&mut out, 10, "#1e469c");
            stripe(&mut out, 35, "#175eba");
            stripe(&mut out, 39, "#15206a");
            for y in [20, 24, 28] {
                out.extend([
                    (9, y, 5, 2, "#1153a5"),
                    (14, y - 1, 5, 2, "#1153a5"),
                    (19, y - 2, 5, 2, "#1153a5"),
                ]);
            }
        }
        2 => {
            stripe(&mut out, 11, INK);
            stripe(&mut out, 36, INK);
            motif(
                &mut out,
                &[
                    "     ####",
                    "    #### ",
                    "   ####  ",
                    "  ####   ",
                    " ####    ",
                    "#########",
                    "   ##### ",
                    "   ####  ",
                    "  ####   ",
                    "  ###    ",
                    " ##      ",
                    " #       ",
                ],
                17,
                "#ffffff",
            );
            out.extend([(12, 50, 8, 2, ICE), (12, 54, 8, 1, ICE)]);
        }
        3 => {
            band(&mut out, id, 3, 5, 5);
            out.push((11, 2, 10, 2, INK));
            stripe(&mut out, 9, "#c52532");
            stripe(&mut out, 37, "#b71937");
            for y in [17, 22, 27, 32] {
                out.extend([
                    (8, y, 5, 3, "#ca2521"),
                    (13, y - 1, 6, 3, "#e8391f"),
                    (19, y - 2, 5, 3, "#ac2227"),
                ]);
            }
        }
        4 => {
            stripe(&mut out, 10, "#64f8ff");
            stripe(&mut out, 15, INK);
            for y in [22, 27, 32] {
                out.extend([(12, y, 8, 3, INK), (13, y, 6, 1, ICE)]);
            }
            for x in [3, 22] {
                out.extend([
                    (x, 37, 7, 18, INK),
                    (x + 1, 38, 5, 15, "#fc393a"),
                    (x + 2, 39, 2, 11, "#ffb741"),
                    (x + 1, 54, 5, 6, "#ff7b16"),
                    (x + 2, 54, 3, 9, "#fffb88"),
                ]);
            }
            stripe(&mut out, 39, "#ffe842");
            out.push((12, 56, 8, 4, ICE));
        }
        _ => {
            stripe(&mut out, 9, GOLD);
            stripe(&mut out, 37, GOLD);
            stripe(&mut out, 41, "#ffe696");
            motif(
                &mut out,
                &[
                    "      #      ",
                    "     ###     ",
                    "     ###     ",
                    "    #####    ",
                    "#############",
                    " ########### ",
                    "  #########  ",
                    "   #######   ",
                    "   #######   ",
                    "  #### ####  ",
                    "  ##     ##  ",
                ],
                18,
                GOLD,
            );
            out.extend([(11, 51, 10, 3, GOLD), (12, 60, 8, 3, GOLD)]);
        }
    }
    out
}

fn locker(points: u64) -> Value {
    Value::Array(BATS.iter().map(|bat|{
        let short=u64::from(bat.cost).saturating_sub(points);
        let label=if short>0 {format!("{}, unlocks at {} career points",bat.name,bat.cost)}else{bat.name.to_owned()};
        json!({"name":bat.name,"perk":bat.perk,"label":label,"locked":short>0,"short":short})
    }).collect())
}

pub fn dispatch(action: &str, args: Value) -> Result<Value, String> {
    match action {
        "bats.art" => Ok(
            json!({"width":32,"height":112,"layers":(0..COLORS.len()).map(art).collect::<Vec<_>>()}),
        ),
        "bats.locker" => Ok(locker(args["points"].as_u64().unwrap_or_default())),
        _ => Err("Unknown bat operation".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_bats_fit_the_sprite() {
        assert_eq!(BATS.len(), COLORS.len());
        for id in 0..BATS.len() {
            for (x, y, w, h, _) in art(id) {
                assert!(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 32 && y + h <= 112);
            }
        }
    }
    #[test]
    fn exact_unlock_points() {
        for (i, bat) in BATS.iter().enumerate() {
            let amount = u64::from(bat.cost);
            assert_eq!(locker(amount)[i]["locked"], false);
            if amount > 0 {
                let previous = locker(amount - 1);
                assert_eq!(previous[i]["locked"], true);
                assert_eq!(previous[i]["short"], 1);
            }
        }
    }
}
