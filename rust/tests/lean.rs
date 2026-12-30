//! The Lean program emits replayable examples. These are correspondence
//! checks at implementation boundaries, not a proof of the compiler or host.
use orbital::rules::*;

#[test]
fn agrees_with_lean() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../proofs/vectors.csv");
    let vectors = std::fs::read_to_string(path).expect("run proofs/check.sh --write");
    let mut lines = vectors.lines();
    assert_eq!(lines.next(), Some("rule,a,b,c,d,expected"));
    let mut coverage = std::collections::BTreeSet::new();
    for row in lines {
        let (rule, rest) = row.split_once(',').unwrap();
        let [a, b, c, d, expected]: [u64; 5] = rest
            .split(',')
            .map(|v| v.parse().unwrap())
            .collect::<Vec<_>>()
            .try_into()
            .unwrap();
        let actual = match rule {
            "valid" => valid(a) as u64,
            "house" | "prize" => terms(a)[rule].as_u64().unwrap(),
            "funds" => funds(a, b, c, d).unwrap(),
            "round" => round(a, b) as u64,
            "pitches" => pitches(a) as u64,
            "leader" => leader(a, b, c, d) as u64,
            "queue" => queue(a, b, c, d) as u64,
            "exit" => exit(a, b, c, d != 0) as u64,
            "refund" => refund(a, b, c).unwrap(),
            "advance" | "walk" => {
                use serde_json::json;
                let mut state = orbital::game::dispatch("game.solo", json!({"bat":0})).unwrap();
                state["bases"] = json!(a);
                state["balls"] = json!(3);
                let op = if rule == "walk" {
                    "game.take"
                } else {
                    "game.advance"
                };
                let turn =
                    orbital::game::dispatch(op, json!({"state":state,"outside":true,"bases":b}))
                        .unwrap();
                let result = &turn["state"];
                result["bases"].as_u64().unwrap() + 8 * result["runs"].as_u64().unwrap()
            }
            _ => panic!("unknown Lean vector: {row}"),
        };
        assert_eq!(actual, expected, "{row}");
        coverage.insert(rule);
    }
    assert_eq!(coverage.len(), 12);
}

#[test]
fn match_history_agrees_with_lean() {
    let cases = include_str!("../../proofs/results.csv");
    let mut lines = cases.lines();
    assert_eq!(lines.next(), Some("history,expected"));
    let distance = |x: &str| {
        if x == "-" {
            None
        } else {
            Some(x.parse::<u64>().unwrap())
        }
    };
    let mut count = 0;
    for row in lines {
        let (history, label) = row.split_once(',').unwrap();
        let innings: Vec<_> = history
            .split('|')
            .filter(|s| !s.is_empty())
            .map(|s| {
                let (a, b) = s.split_once(':').unwrap();
                [distance(a), distance(b)]
            })
            .collect();
        assert_eq!(
            orbital::receipt::decide(&innings).unwrap_or(2),
            label.parse::<usize>().unwrap(),
            "{row}"
        );
        count += 1;
    }
    assert_eq!(count, 821);
}

#[test]
fn proof_of_bunt_agrees_with_lean() {
    use serde_json::{json, Value};
    let mut lines = include_str!("../../proofs/bunts.csv").lines();
    assert_eq!(lines.next(), Some("seed,pitch,ms,expected"));
    assert_eq!(lines.clone().count(), 264);
    let mut covered = [[false; 2]; orbital::game::PITCHES_PER_ROUND];
    for row in lines {
        let [seed, pitch, ms, expected]: [u32; 4] = row
            .split(',')
            .map(|s| s.parse().unwrap())
            .collect::<Vec<_>>()
            .try_into()
            .unwrap();
        let idx = pitch as usize - 1;
        let mut inputs = vec![Value::Null; covered.len()];
        inputs[idx] = json!([ms, "bunt"]);
        let hits = u32::from(expected > 0);
        let receipt = json!({"v":1,"mode":"practice","seed":seed,"inputs":inputs,
                            "score":{"feet":expected,"hr":0,"hits":hits}});
        let replay = orbital::receipt::verify(&receipt).unwrap_or_else(|e| panic!("{row}: {e}"));
        let first = if expected == 0 {
            Value::Null
        } else {
            json!({"round":1,"pitch":pitch,"feet":expected})
        };
        assert_eq!(
            replay["bunts"],
            json!([{"count":hits,"first":first}]),
            "{row}"
        );
        covered[idx][hits as usize] = true;
    }
    assert!(covered.iter().all(|outcomes| outcomes == &[true, true]));
}

#[test]
fn walkoff_bunt_decides_the_first_extra_inning() {
    use serde_json::{json, Value};
    let example: Value =
        serde_json::from_str(include_str!("../../proofs/examples/walkoff.json")).unwrap();
    let receipt = &example["receipt"];
    let replay = orbital::receipt::verify(receipt).unwrap();
    assert_eq!(receipt["rounds"][1]["seed"], 3_832_624_029_u32);
    assert_eq!(
        receipt["rounds"][1]["inputs"],
        json!([[[1565, "bunt"]], [null]])
    );
    assert_eq!(replay["history"], json!([[1425, 1425], [24, 0]]));
    assert_eq!(replay["winner"], 0);
    assert_eq!(
        replay["bunts"],
        json!([
            {"count":1,"first":{"round":2,"pitch":1,"feet":24}},
            {"count":0,"first":null}
        ])
    );
}
