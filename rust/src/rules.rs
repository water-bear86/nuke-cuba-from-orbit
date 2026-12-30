//! Lamports and milliseconds only. Lean's executable model is in proofs/.
use serde_json::{json, Value};

pub const MIN: u64 = 10_000_000;
pub const MAX: u64 = 5_000_000_000;
pub const STEP: u64 = 100_000;
pub const DEFAULT: u64 = 1_000_000_000;
pub const PRESETS: [u64; 7] = [
    MIN,
    50_000_000,
    100_000_000,
    250_000_000,
    500_000_000,
    DEFAULT,
    MAX,
];

pub const fn valid(n: u64) -> bool {
    n >= MIN && n <= MAX && n.is_multiple_of(STEP)
}

pub fn terms(n: u64) -> Value {
    if !valid(n) {
        return Value::Null;
    }
    let total = n * 2;
    let house = total / 100 * 3;
    json!({"entry":n,"prize":total-house,"house":house})
}

pub const fn queue(host: u64, guest: u64, now: u64, expires: u64) -> bool {
    valid(host) && host == guest && now < expires
}

pub const fn pitches(round: u64) -> usize {
    if round == 0 {
        6
    } else {
        1
    }
}
pub const fn round(a: u64, b: u64) -> usize {
    if a > b {
        0
    } else if b > a {
        1
    } else {
        2
    }
}

pub const fn leader(a: u64, a_order: u64, b: u64, b_order: u64) -> usize {
    if a > b || (a == b && a_order <= b_order) {
        0
    } else {
        1
    }
}

const SOL: u64 = 1_000_000_000;
const JS_SAFE: u64 = (1 << 53) - 1;

pub fn parse(text: &str) -> Option<u64> {
    let mut parts = text.trim().split(['.', ',']);
    let whole = parts.next()?;
    let frac = parts.next().unwrap_or("");
    if parts.next().is_some()
        || whole.len() > 1
        || frac.len() > 4
        || !whole
            .bytes()
            .chain(frac.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let units = whole.parse::<u64>().unwrap_or(0);
    let tail = frac.parse::<u64>().unwrap_or(0);
    let n = units * SOL + tail * 10_u64.pow((9 - frac.len()) as u32);
    valid(n).then_some(n)
}

pub fn format(n: u64) -> String {
    let units = n / SOL;
    let tail = n % SOL;
    if tail == 0 {
        return units.to_string();
    }
    format!("{units}.{tail:09}").trim_end_matches('0').into()
}

pub fn funds(stake: u64, reserve: u64, claim: u64, entry: u64) -> Option<u64> {
    stake
        .checked_add(reserve)?
        .checked_add(claim)?
        .checked_add(entry)
        .filter(|n| *n <= JS_SAFE)
}

pub fn exit(now: u64, expiry: u64, op: u64, signed: bool) -> bool {
    match op {
        1 | 2 => now < expiry && signed,
        3 => now >= expiry,
        _ => false,
    }
}

pub fn refund(stake: u64, extra: u64, recipient: u64) -> Option<u64> {
    match recipient {
        0 => stake.checked_add(extra),
        1 => Some(stake),
        2 => Some(0),
        _ => None,
    }
}

pub fn dispatch(action: &str, x: Value) -> Result<Value, String> {
    let n = x.as_u64().filter(|v| *v <= JS_SAFE);
    Ok(match action {
        "rules.config" => {
            json!({"presets":PRESETS,"min":MIN,"max":MAX,"step":STEP,"defaultEntry":DEFAULT})
        }
        "rules.valid" => json!(n.is_some_and(valid)),
        "rules.terms" => terms(n.filter(|v| valid(*v)).ok_or("Invalid entry.")?),
        "rules.parse" => json!(x.as_str().and_then(parse)),
        "rules.format" => json!(format(n.ok_or("Invalid SOL amount.")?)),
        "rules.funds" => {
            let v = |k: &str| {
                x[k].as_u64()
                    .filter(|n| *n <= JS_SAFE)
                    .ok_or("503:Cannot verify funds. Try again.")
            };
            let stake = v("stake")?;
            if !valid(stake) {
                return Err("Invalid entry.".into());
            }
            let balance = v("balance")?;
            let reserve = v("reserve")?;
            let required = funds(stake, reserve, v("claim")?, v("entry")?)
                .ok_or("503:Cannot verify funds. Try again.")?;
            if balance < required {
                return Err(format!("409:Insufficient SOL. Need {} SOL including fees and rent reserve. Available {} SOL.",format(required),format(balance)));
            }
            json!({"balance":balance,"required":required,"stake":stake,"fees":required-stake-reserve,"reserve":reserve})
        }
        "rules.identity" => {
            let id = x["id"]
                .as_str()
                .filter(|s| {
                    s.len() == 24
                        && s.bytes()
                            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                })
                .ok_or("Invalid match.")?;
            let until = x["refundAt"]
                .as_u64()
                .filter(|v| *v <= JS_SAFE)
                .ok_or("Invalid match.")?
                / 1000;
            let stake = x["stake"]
                .as_u64()
                .filter(|v| valid(*v))
                .ok_or("Invalid entry.")?;
            let mut data = [0u8; 28];
            for (i, byte) in data[..12].iter_mut().enumerate() {
                *byte =
                    u8::from_str_radix(&id[i * 2..i * 2 + 2], 16).map_err(|_| "Invalid match.")?;
            }
            data[12..20].copy_from_slice(&until.to_le_bytes());
            data[20..].copy_from_slice(&stake.to_le_bytes());
            json!(data)
        }
        "rules.settlement" => {
            if !x["deposit"].is_string()
                || ["paid", "refunded", "payout"]
                    .iter()
                    .any(|k| !x[k].is_null())
            {
                return Err("409:No open settlement.".into());
            }
            let now = x["now"].as_u64().ok_or("Invalid time.")?;
            let expiry = x["refundAt"].as_u64().ok_or("Invalid expiry.")?;
            let seat = x["seat"]
                .as_u64()
                .filter(|s| *s < 2)
                .ok_or("Invalid seat.")?;
            if exit(now, expiry, 3, false) {
                json!(3)
            } else if x["phase"] == "final" && x["winner"] == seat {
                json!(seat + 1)
            } else {
                return Err("403:Only the winner can claim.".into());
            }
        }
        _ => return Err("Unknown rule.".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_entry_roundtrips() {
        for n in (MIN..=MAX).step_by(STEP as usize) {
            assert_eq!(parse(&format(n)), Some(n));
            let t = terms(n);
            let house = t["house"].as_u64().unwrap();
            assert_eq!(t["prize"].as_u64().unwrap() + house, 2 * n);
            assert_eq!(house * 100, 6 * n);
        }
        assert!(funds(MAX, u64::MAX, 1, 1).is_none());
        assert_eq!(format(0), "0");
        assert_eq!(format(1), "0.000000001");
    }
}
