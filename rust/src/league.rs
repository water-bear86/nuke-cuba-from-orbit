//! Server-authoritative transitions over the existing JSON storage layout.
//! The host supplies time, randomness and verified wallet identity separately
//! from untrusted request bodies. No signing keys are passed to this module.
use crate::{game, rules};
use serde_json::{json, Value as V};

mod board;
mod matches;
mod rounds;

type Outcome<T = V> = Result<T, String>;
const TURN: u64 = 300_000;
const DAY: u64 = 86_400_000;
const ONLINE: u64 = 90_000;
const SESSION: u64 = 12 * 60 * 60 * 1000;

fn require(condition: bool, status: u16, message: &str) -> Outcome<()> {
    if condition {
        Ok(())
    } else {
        Err(format!("{status}:{message}"))
    }
}

fn number(v: &V) -> u64 {
    v.as_u64().unwrap_or_default()
}
fn string(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn array(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn entries(v: &V) -> impl Iterator<Item = (&String, &V)> {
    v.as_object().into_iter().flatten()
}
fn remove(v: &mut V, key: &str) {
    if let Some(map) = v.as_object_mut() {
        map.shift_remove(key);
    }
}
fn copy_keys(v: &V, keys: &[&str]) -> V {
    let mut result = json!({});
    for &key in keys {
        if let Some(value) = v.get(key) {
            result[key] = value.clone();
        }
    }
    result
}
fn hex_id(value: &V, len: usize) -> bool {
    let id = string(value);
    id.len() == len
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
pub(crate) fn valid_name(s: &str) -> bool {
    (2..=12).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}
fn name(value: &V) -> Outcome<String> {
    let s = string(value);
    require(
        valid_name(s),
        400,
        "Use 2 to 12 letters, numbers or underscores.",
    )?;
    Ok(s.to_owned())
}
// Old queued offers still use the uppercase-only receipt format.
fn guest_name(room: &V, handle: &str) -> String {
    if game::ranked_v3::enabled(room) {
        handle.to_owned()
    } else {
        handle.to_ascii_uppercase()
    }
}
fn seat(room: &V, id: &V) -> Option<usize> {
    array(&room["players"]).iter().position(|p| &p["id"] == id)
}

pub fn dispatch(action: &str, mut a: V) -> Outcome {
    let now = number(&a["now"]);
    match action {
        "league.constants" => Ok(json!({"TURN": TURN, "DAY": DAY})),
        "league.empty" => Ok(board::empty()),
        "league.lobby" => Ok(board::lobby(&a["book"], &a["id"])),
        "league.reconcile" => {
            let mut book = a["book"].take();
            board::reconcile(&mut book, now, &a["uid"]);
            Ok(book)
        }
        "league.settle" => {
            let mut book = a["book"].take();
            let mut room = a["room"].take();
            board::settle(&mut book, &mut room, &a["uid"]);
            Ok(json!({"book": book, "room": room}))
        }
        "league.validate" => matches::validate(&a),
        "league.read" => matches::read(a),
        "league.apply" => matches::apply(a),
        "league.afterSign" => matches::after_sign(a),
        "league.advance" => matches::advance(a),
        "league.view" => matches::view(&a),
        "league.name" => Ok(V::String(name(&a["value"])?)),
        "league.score" => rounds::score(
            &a["seed"],
            &a["inputs"],
            number(&a["started"]),
            now,
            a["extra"] == true,
        ),
        "league.summary" => rounds::summary(&a["room"], &a["id"], now),
        "league.free" => rounds::free(a),
        "league.start" | "league.submit" | "league.pitch" | "league.forfeit" => {
            let mut room = a["room"].take();
            let i = number(&a["seat"]) as usize;
            match action {
                "league.start" => rounds::start(&mut room, now, &a["seed"])?,
                "league.submit" => rounds::submit(&mut room, i, &a["body"], now, &a["seed"])?,
                "league.pitch" => rounds::pitch(&mut room, i, &a, now)?,
                _ => rounds::forfeit(&mut room, now),
            }
            Ok(room)
        }
        _ => Err("400:Unknown league operation.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn poll_skips_presence_cleanup_but_checks_access_and_deadlines() {
        let mut book = board::empty();
        let key = "e".repeat(24);
        book["rooms"][&key] = json!({"phase":"sign","expires":500,
            "players":[{"id":"alice"}],"target":{"owner":"bob"},"funding":{"checkAt":400}});
        book["online"]["gone"] = json!({"until":100});
        let poll = |id: &str, now: u64| {
            matches::apply(json!({"book":book,"id":id,"now":now,
                "body":{"action":"status","room":key}}))
        };
        let mut result = poll("alice", 350).unwrap();
        assert!(result["effect"].is_null());
        assert_eq!(result["book"]["at"], 350);
        result["book"]["at"] = book["at"].clone();
        assert_eq!(result["book"], book);
        assert!(poll("outsider", 351).unwrap_err().starts_with("403:"));
        assert_eq!(poll("alice", 400).unwrap()["effect"], "check");
        let closed = poll("alice", 500).unwrap();
        assert_eq!(closed["book"]["rooms"][&key]["phase"], "closed");
        assert!(closed["book"]["online"]["gone"].is_null());
    }

    #[test]
    fn concurrent_heartbeats_share_the_lease_and_expired_sessions_stay_offline() {
        let mut book = board::empty();
        board::presence(
            &mut book,
            "i",
            0,
            &json!("token"),
            Some(("wallet", "Player")),
        );
        let pulse = |now: u64| {
            matches::apply(json!({"book":book,"id":"i","now":now,
                "body":{"action":"heartbeat"}}))
            .unwrap()["book"]
                .clone()
        };
        assert_eq!(pulse(100)["online"], book["online"]);
        let renewed = pulse(41_000);
        assert_eq!(renewed["online"]["i"]["until"], ONLINE + 41_000);
        assert_eq!(renewed["online"]["i"]["id"], "token");
        assert!(pulse(SESSION)["online"]["i"].is_null());
    }

    #[test]
    fn finalization_is_idempotent_and_preserves_unrelated_state() {
        let mut book = board::empty();
        book["rooms"]["r"] = json!({"phase":"final","expires":9000,"stake":rules::MIN,
            "deposit":"in","payout":{"sig":"out","op":1},"players":[]});
        let apply = |book: V, room: &str, sig: &str, status: &str| {
            matches::advance(json!({"book":book,"room":room,"tx":{"sig":sig},"now":50,
                "status":status,"payout":true}))
            .unwrap()
        };
        let current = apply(book, "r", "old", "paid");
        assert_eq!(current["house"], 0);
        assert_eq!(current["rooms"]["r"]["payout"]["sig"], "out");
        assert_eq!(apply(current.clone(), "removed", "out", "paid"), current);
        assert_eq!(apply(current.clone(), "r", "out", "pending"), current);
        let paid = apply(current, "r", "out", "paid");
        assert_eq!(paid["house"], rules::terms(rules::MIN)["house"]);
        assert_eq!(paid["rooms"]["r"]["paid"], "out");
        assert_eq!(apply(paid.clone(), "r", "out", "paid"), paid);
    }

    #[test]
    fn queue_retains_fifo_order_across_serialization() {
        let mut book = board::empty();
        let oldest = "f".repeat(24);
        let newer = "a".repeat(24);
        for (key, who) in [(&oldest, "First"), (&newer, "Later")] {
            book["rooms"][key] = json!({"id":key,"phase":"open","queued":true,"expires":1000,
                "stake":rules::MIN,"players":[{"name":who,"id":who,"wallet":who}]});
        }
        book["sessions"]["i"] = json!({"wallet":"mine","name":"ALICE","until":2000});
        let args = json!({"id":"i","book":book,"now":10,"body":{"action":"create","stake":rules::MIN,"match":true}});
        let serialized = serde_json::to_vec(&args).unwrap();
        let plan = matches::apply(serde_json::from_slice(&serialized).unwrap()).unwrap();
        assert_eq!(plan["room"], oldest);
        assert_eq!(plan["effect"], "join");
        assert_eq!(plan["book"]["rooms"][newer]["phase"], "open");
        assert!(plan["book"]["rooms"][&oldest].get("scoring").is_none());
    }

    #[test]
    fn ranked_clock_is_pinned_at_creation_even_across_funding() {
        let mut book = board::empty();
        let id = "a".repeat(24);
        book["sessions"]["host"] = json!({"wallet":"mine","name":"ALICE","until":2000});
        let plan = matches::apply(json!({"id":"host","uid":id,"book":book,"now":10,
            "body":{"action":"create","stake":rules::MIN,"scoring":1}}))
        .unwrap();
        let mut book = plan["book"].clone();
        let room = &mut book["rooms"][&id];
        assert_eq!(room["scoring"], 3);
        room["phase"] = "confirm".into();
        room["funding"] = json!({"sig":"abc"});
        let fund = |book: &V| {
            matches::advance(json!({
                "book":book, "room":id, "tx":{"sig":"abc"}, "status":"paid",
                "seed":42, "now":100
            }))
            .unwrap()
        };
        let funded = fund(&book);
        assert_eq!(funded["rooms"][&id]["scoring"], 3);
        assert_eq!(funded["rooms"][&id]["seed"], 42);
        remove(&mut book["rooms"][&id], "scoring");
        let legacy = fund(&book);
        assert_eq!(legacy["rooms"][&id]["phase"], "play");
        assert!(legacy["rooms"][&id].get("scoring").is_none());
    }

    #[test]
    fn ranked_summary_reports_only_the_callers_live_pitch() {
        let mut room = json!({"mode":"sol","players":[{"id":"alice"},{"id":"bob"}]});
        rounds::start(&mut room, 100, &V::from(111)).unwrap();
        let args = json!({"body":{"action":"pitch","round":0,"index":0},"pitchId":"my-pitch"});
        rounds::pitch(&mut room, 0, &args, 110).unwrap();
        for who in ["alice", "bob", "spectator"] {
            let public = rounds::summary(&room, &json!(who), 111).unwrap();
            assert!(public.get("seed").is_none());
            assert_eq!(public["turn"]["pitch"]["id"] == "my-pitch", who == "alice");
            assert!(public["players"][0].get("shots").is_none());
            assert!(public["players"][0].get("id").is_none());
        }
    }
}
