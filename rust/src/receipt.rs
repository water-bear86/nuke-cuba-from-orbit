//! Re-score an exported transcript. No storage or network access. The source
//! of the transcript (local, league, or token) is a separate question.
use crate::{game, rules};
use serde_json::{json, Value as V};

type Check<T> = Result<T, String>;
fn exact(v: &V, keys: &[&str]) -> Check<()> {
    if v.as_object().map(|m| m.len()) != Some(keys.len())
        || keys.iter().any(|k| v.get(*k).is_none())
    {
        return Err("Unexpected result fields.".into());
    }
    Ok(())
}
fn seed(v: &V) -> Check<u32> {
    v.as_u64()
        .and_then(|s| s.try_into().ok())
        .ok_or_else(|| "Invalid pitch seed.".into())
}

// Each pair is the incremental distance, or None for an incomplete seat.
// At every legal continuation, both cumulative scores are equal.
pub fn decide(history: &[[Option<u64>; 2]]) -> Option<usize> {
    let (last, earlier) = history.split_last()?;
    if !earlier
        .iter()
        .all(|pair| matches!(pair,[Some(a),Some(b)] if a==b))
    {
        return None;
    }
    match *last {
        [Some(a), Some(b)] if a != b => Some(rules::round(a, b)),
        [Some(_), None] => Some(0),
        [None, Some(_)] => Some(1),
        _ => None,
    }
}
fn replay_duel(r: &V) -> Check<V> {
    let v3 = game::ranked_v3::enabled(r);
    let mut fields = vec!["v", "mode", "id", "players", "rounds", "winner", "forfeit"];
    if v3 {
        fields.push("scoring");
    }
    exact(r, &fields)?;
    let id = r["id"].as_str().unwrap_or("");
    if id.len() != 24
        || !id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err("Invalid match ID.".into());
    }
    let players = r["players"]
        .as_array()
        .filter(|p| p.len() == 2)
        .ok_or("Missing players.")?;
    let mut first_name: Option<&str> = None;
    for p in players {
        exact(p, &["name", "score"])?;
        let name = p["name"].as_str().unwrap_or("");
        if !crate::league::valid_name(name) || (!v3 && name.bytes().any(|b| b.is_ascii_lowercase()))
        {
            return Err("Invalid player name.".into());
        }
        if v3 && first_name.is_some_and(|host| host.eq_ignore_ascii_case(name)) {
            return Err("Players must use distinct names.".into());
        }
        first_name = Some(name);
    }
    let rounds = r["rounds"]
        .as_array()
        .filter(|v| !v.is_empty())
        .ok_or("No rounds.")?;
    let forfeit = !r["forfeit"].is_null();
    if forfeit {
        let f = &r["forfeit"];
        exact(f, &["deadline", "ended"])?;
        if f["deadline"]
            .as_u64()
            .is_none_or(|n| n == 0 || n > 9_007_199_254_740_991)
            || f["deadline"] != f["ended"]
        {
            return Err("Invalid forfeit deadline.".into());
        }
    }
    let mut totals = [
        json!({"feet":0,"hits":0,"hr":0}),
        json!({"feet":0,"hits":0,"hr":0}),
    ];
    let mut history = Vec::with_capacity(rounds.len());
    let mut bunts = [game::BuntProof::default(), game::BuntProof::default()];
    for (n, round) in rounds.iter().enumerate() {
        exact(round, &["seed", "inputs"])?;
        let seed = seed(&round["seed"])?;
        let inputs = round["inputs"]
            .as_array()
            .filter(|v| v.len() == 2)
            .ok_or("Missing seat.")?;
        let mut feet = [None; 2];
        let count = rules::pitches(n as u64);
        for (i, turn) in inputs.iter().enumerate() {
            if turn.is_null() {
                continue;
            }
            let shots = turn.as_array().ok_or("Invalid inputs.")?;
            if r["mode"] == "sol" && !shots.is_empty() && shots.len() < count {
                // A partial last turn must be valid, but does not score.
                let mut padded = shots.clone();
                padded.resize(count, V::Null);
                if v3 {
                    game::ranked_v3::score_round(seed, &V::Array(padded), n > 0)?;
                } else {
                    game::score(seed, &V::Array(padded), n > 0)?;
                }
                continue;
            }
            let score = if v3 {
                game::ranked_v3::replay(seed, turn, n, &mut bunts[i])?
            } else {
                game::score_round(seed, turn, n, &mut bunts[i])?
            };
            for key in ["feet", "hr", "hits"] {
                let value = totals[i][key].as_u64().unwrap() + score[key].as_u64().unwrap();
                totals[i][key] = value.into();
            }
            feet[i] = score["feet"].as_u64();
        }
        history.push(feet);
    }
    let winner = decide(&history).ok_or("Illegal overtime or unfinished match.")?;
    if forfeit != history.last().unwrap().contains(&None) || r["winner"] != winner {
        return Err("Winner or forfeit does not match the innings.".into());
    }
    for i in 0..2 {
        if totals[i] != players[i]["score"] {
            return Err("Player score does not match the swings.".into());
        }
    }
    Ok(
        json!({"mode":r["mode"],"winner":winner,"score":totals,"history":history,
              "forfeit":forfeit,"bunts":bunts}),
    )
}
pub fn verify(r: &V) -> Check<V> {
    if r["v"] != 1 {
        return Err("Unsupported game record.".into());
    }
    match r["mode"].as_str() {
        Some("free" | "sol") => replay_duel(r),
        Some("practice") => {
            exact(r, &["v", "mode", "seed", "inputs", "score"])?;
            let mut bunts = game::BuntProof::default();
            let score = game::score_round(seed(&r["seed"])?, &r["inputs"], 0, &mut bunts)?;
            if r["score"] != score {
                return Err("Practice score does not match.".into());
            }
            Ok(json!({"mode":"practice","score":score,"bunts":[bunts]}))
        }
        Some("solo") => {
            let (score, bunts) = game::verify_solo_bunts(r)?;
            Ok(json!({"mode":"solo","score":score,"bunts":[bunts]}))
        }
        _ => Err("Unknown game type.".into()),
    }
}
