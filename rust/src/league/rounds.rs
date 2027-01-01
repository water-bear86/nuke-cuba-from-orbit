use super::*;

pub(super) fn score(seed: &V, inputs: &V, started: u64, now: u64, extra: bool) -> Outcome {
    score_with_clock(seed, inputs, started, now, extra, false)
}

fn score_with_clock(
    seed: &V,
    inputs: &V,
    started: u64,
    now: u64,
    extra: bool,
    v3: bool,
) -> Outcome {
    require(
        now.saturating_sub(started) >= if extra { 1900 } else { 10_500 },
        400,
        "Round ended too soon.",
    )?;
    let seed = number(seed) as u32;
    if v3 {
        game::ranked_v3::score_round(seed, inputs, extra)
    } else {
        game::score(seed, inputs, extra)
    }
    .map_err(|_| "400:Invalid round.".to_owned())
}

fn zero() -> V {
    json!({"feet": 0, "hits": 0, "hr": 0})
}
fn add(total: &mut V, result: &V) {
    for key in ["feet", "hr", "hits"] {
        total[key] = (number(&total[key]) + number(&result[key])).into();
    }
}

pub(super) fn start(room: &mut V, now: u64, seed: &V) -> Outcome<()> {
    room["seed"] = seed.clone();
    if room["round"].is_null() {
        room["round"] = 0.into();
    }
    // Start the log only at the first pitch of a new game. Pre-upgrade rooms
    // without a complete history can finish but cannot issue a receipt.
    let round = number(&room["round"]);
    if round == 0 {
        room["played"] = json!([]);
    }
    if let Some(log) = room.get_mut("played").and_then(V::as_array_mut) {
        log.push(json!({"seed":seed, "inputs":[null,null]}));
    }
    room["deadline"] = V::Null;
    let ranked = room["mode"] == "sol";
    for player in room["players"]
        .as_array_mut()
        .ok_or("503:Missing players.")?
    {
        if ranked {
            player["shots"] = json!([]);
            remove(player, "pitch");
        }
        player["start"] = now.into();
        player["ready"] = false.into();
        if player["score"].is_null() {
            player["score"] = zero();
        }
    }
    Ok(())
}

pub(super) fn submit(room: &mut V, i: usize, body: &V, now: u64, seed: &V) -> Outcome<()> {
    if !room["winner"].is_null() {
        return Ok(());
    }
    let current = number(&room["round"]);
    let round = if body["round"].is_null() {
        0
    } else {
        body["round"].as_u64().ok_or("400:Wrong inning.")?
    };
    require(round <= current, 400, "Wrong inning.")?;
    require(
        i < array(&room["players"]).len(),
        403,
        "You are a spectator.",
    )?;
    let p = &mut room["players"][i];
    if p["ready"] == true || round < current {
        return Ok(());
    }
    let began = number(&p["start"]);
    let result = score_with_clock(
        &room["seed"],
        &body["inputs"],
        began,
        now,
        current > 0,
        game::ranked_v3::enabled(room),
    )?;
    // Only after the scorer accepted the round. Stale or retried submissions
    // have already returned and cannot overwrite an earlier seat's log.
    if let Some(entry) = room["played"].get_mut(current as usize) {
        entry["inputs"][i] = body["inputs"].clone();
    }
    let players = &mut room["players"];
    add(&mut players[i]["score"], &result);
    players[i]["ready"] = true.into();
    if array(players).len() < 2 {
        return Ok(());
    }
    if array(players).iter().any(|p| p["ready"] != true) {
        room["deadline"] = (now + TURN).into();
        return Ok(());
    }
    let winner = rules::round(
        number(&players[0]["score"]["feet"]),
        number(&players[1]["score"]["feet"]),
    );
    if winner == 2 {
        room["round"] = (current + 1).into();
        start(room, now, seed)?;
    } else {
        room["winner"] = winner.into();
        room["ended"] = now.into();
    }
    Ok(())
}

// The ingress clock is captured before the first read and reused on every CAS retry.
pub(super) fn pitch(room: &mut V, i: usize, args: &V, now: u64) -> Outcome<()> {
    let body = &args["body"];
    let round = number(&room["round"]);
    let seed = number(&room["seed"]) as u32;
    let v3 = game::ranked_v3::enabled(room);
    require(
        i < array(&room["players"]).len(),
        403,
        "You are a spectator.",
    )?;
    let p = &room["players"][i];
    let index = array(&p["shots"]).len();
    if body["action"] == "swing" && !p["last"].is_null() && p["last"]["id"] == body["pitchId"] {
        return Ok(());
    }
    require(
        p["ready"] != true
            && body["round"].as_u64() == Some(round)
            && body["index"].as_u64() == Some(index as u64)
            && index < rules::pitches(round),
        409,
        "Refresh your inning.",
    )?;
    require(
        ["inputs", "ms", "score"]
            .iter()
            .all(|key| body.get(*key).is_none()),
        400,
        "Live swings only.",
    )?;
    if body["action"] == "pitch" {
        if p["pitch"].is_null() {
            let ball = if v3 {
                game::ranked_v3::live_pitch(seed, string(&room["id"]), round, index)
            } else {
                game::duel_pitch(seed, index)
            };
            // Leave room for the opening announcement, then keep the same
            // rhythm between regular pitches. Never move an issued start
            // when a player reconnects or a response has to be retried.
            let windup = match (v3, round, index) {
                (false, _, _) => 2100,
                (true, 0, 0) => 1400,
                (true, 0, _) => 850,
                (true, _, _) => 1900,
            };
            let mut start = now + windup;
            if v3 && round == 0 && index + 1 == rules::pitches(round) {
                start = start.max(number(&p["start"]) + 10_500);
            }
            room["players"][i]["pitch"] =
                json!({"id": args["pitchId"], "start": start, "ball": ball});
        }
        return Ok(());
    }
    let pitch = &p["pitch"];
    require(
        !pitch.is_null() && pitch["id"] == body["pitchId"],
        409,
        "Wrong pitch.",
    )?;
    let mv = body.get("move").ok_or("400:Invalid swing.")?;
    require(
        mv.is_null() || matches!(mv.as_str(), Some("" | "left" | "right" | "bunt")),
        400,
        "Invalid swing.",
    )?;
    let elapsed = number(&args["received"])
        .checked_sub(number(&pitch["start"]))
        .ok_or("409:Wait for the pitch.")?;
    let input = if elapsed > 2000 || mv.is_null() {
        V::Null
    } else {
        json!([elapsed, mv])
    };
    let last = json!({"id": pitch["id"], "input": input});
    let p = &mut room["players"][i];
    p["last"] = last;
    remove(p, "pitch");
    let shots = p["shots"].as_array_mut().ok_or("503:Missing shots.")?;
    shots.push(input);
    if shots.len() == rules::pitches(round) {
        let turn = json!({"round": round, "inputs": shots});
        submit(room, i, &turn, now, &args["seed"])?;
    }
    Ok(())
}

pub(super) fn forfeit(room: &mut V, now: u64) {
    if !room["winner"].is_null() || room["deadline"].is_null() || number(&room["deadline"]) > now {
        return;
    }
    if let Some(i) = array(&room["players"])
        .iter()
        .position(|p| p["ready"] == true)
    {
        room["winner"] = i.into();
        room["forfeit"] = true.into();
        room["ended"] = room["deadline"].clone();
        // An unfinished ranked inning has pitches but earns no points.
        let other = 1 - i;
        let round = number(&room["round"]) as usize;
        if !array(&room["players"][other]["shots"]).is_empty() && room["played"].is_array() {
            room["played"][round]["inputs"][other] = room["players"][other]["shots"].clone();
        }
    }
}

fn receipt(room: &V) -> Option<V> {
    let winner = room["winner"].as_u64().filter(|&n| n <= 1)?;
    let log = room["played"].as_array()?;
    if log.len() as u64 != number(&room["round"]) + 1 || array(&room["players"]).len() != 2 {
        return None;
    }
    // Keep the shareable record independent of the private match, wallet,
    // escrow, and live pitch objects even when those acquire new fields.
    let players: Vec<_> = array(&room["players"])
        .iter()
        .map(|p| json!({"name":p["name"],"score":copy_keys(&p["score"], &["feet","hr","hits"])}))
        .collect();
    let forfeit = if room["forfeit"] == true {
        copy_keys(room, &["deadline", "ended"])
    } else {
        V::Null
    };
    let mut record = json!({"v":1,"mode":room["mode"],"id":room["id"],"players":players,
        "rounds":log,"winner":winner,"forfeit":forfeit});
    if game::ranked_v3::enabled(room) {
        record["scoring"] = 3.into();
    }
    Some(record)
}

pub(super) fn summary(room: &V, id: &V, now: u64) -> Outcome {
    let index = seat(room, id);
    let mut out = copy_keys(
        room,
        &["id", "mode", "deadline", "winner", "forfeit", "expires"],
    );
    out["seat"] = index.map_or_else(|| V::from(-1), V::from);
    if game::ranked_v3::enabled(room) {
        out["scoring"] = 3.into();
    }
    out["round"] = number(&room["round"]).into();
    out["time"] = now.into();
    let players = array(&room["players"]);
    out["busy"] = (players.len() == 2).into();
    let mut public: Vec<_> = players
        .iter()
        .map(|p| copy_keys(p, &["name", "wallet", "score", "ready"]))
        .collect();
    if let Some(i) = index.filter(|&i| {
        !room["seed"].is_null() && room["winner"].is_null() && players[i]["ready"] != true
    }) {
        if room["mode"] == "sol" {
            let p = &players[i];
            let shots = array(&p["shots"]);
            out["turn"] = copy_keys(p, &["pitch"]);
            out["turn"]["index"] = shots.len().into();
            // The HUD can follow the other batter without exposing any
            // pitch, signature, choice or provisional score to their rival.
            if players.len() == 2 {
                out["turn"]["rivalPitches"] = array(&players[1 - i]["shots"]).len().into();
            }
            if !shots.is_empty() {
                let round = number(&room["round"]);
                let seed = number(&room["seed"]) as u32;
                let mut inputs = shots.to_vec();
                inputs.resize(rules::pitches(round), V::Null);
                let result = if game::ranked_v3::enabled(room) {
                    game::ranked_v3::score_round(seed, &V::Array(inputs), round > 0)?
                } else {
                    game::score(seed, &V::Array(inputs), round > 0)?
                };
                add(&mut public[i]["score"], &result);
            }
        } else {
            out["seed"] = room["seed"].clone();
        }
    }
    out["players"] = V::Array(public);
    if let Some(record) = receipt(room) {
        out["receipt"] = record;
    }
    Ok(out)
}

pub(super) fn free(a: V) -> Outcome {
    let body = &a["body"];
    let id = &a["id"];
    let now = number(&a["now"]);
    let seed = &a["seed"];
    let action = string(&body["action"]);
    match action {
        "hill" => {
            return Ok(json!({"id":id, "name":name(&body["name"])?, "start":now,
            "attempt":a["attempt"],"seed":a["practiceSeed"]}))
        }
        "climb" => {
            require(hex_id(&body["attempt"], 16), 400, "Invalid practice round.")?;
            let mut player = a["current"].clone();
            require(!player.is_null(), 409, "Practice expired.")?;
            if player["score"].is_null() {
                player["score"] = score(
                    &player["seed"],
                    &body["inputs"],
                    number(&player["start"]),
                    now,
                    false,
                )?;
                player["receipt"] = json!({"v":1,"mode":"practice","seed":player["seed"],
                    "inputs":body["inputs"],"score":player["score"]});
            }
            return Ok(player);
        }
        "create" => {
            require(body["mode"] == "free", 400, "Choose a challenge type.")?;
            let mut room = json!({"id":a["uid"],"mode":"free","scoring":3,"expires":now+DAY,
                "players":[{"id":id,"name":name(&body["name"])?}]});
            start(&mut room, now, seed)?;
            return Ok(room);
        }
        _ => {}
    }
    let mut room = a["current"].clone();
    require(hex_id(&body["room"], 24), 400, "Invalid challenge link.")?;
    require(
        room["mode"] == "free" && !room["round"].is_null(),
        410,
        "This challenge has expired.",
    )?;
    if array(&room["players"]).len() < 2 || !room["winner"].is_null() {
        require(
            number(&room["expires"]) > now,
            410,
            "This challenge has expired.",
        )?;
    }
    forfeit(&mut room, now);
    let index = seat(&room, id);
    match action {
        "status" => {}
        "join" => {
            require(
                room["players"][0]["ready"] == true,
                409,
                "Waiting for the host to finish.",
            )?;
            require(index != Some(0), 400, "Share the link with another player.")?;
            if index != Some(1) {
                require(
                    array(&room["players"]).len() == 1,
                    409,
                    "Another player took this challenge.",
                )?;
                let player = name(&body["name"])?;
                require(
                    !player.eq_ignore_ascii_case(string(&room["players"][0]["name"])),
                    400,
                    "Pick a different player name.",
                )?;
                let player = guest_name(&room, &player);
                room["players"]
                    .as_array_mut()
                    .ok_or("503:Missing players.")?
                    .push(json!({"id":id,"name":player,"start":now,"ready":false,"score":zero()}));
                room["deadline"] = (now + TURN).into();
            }
        }
        _ => {
            let i = index.ok_or("403:You are a spectator.")?;
            require(action == "submit", 403, "Only funded duels can settle.")?;
            submit(&mut room, i, body, now, seed)?;
            room["expires"] = (now + DAY).into();
        }
    }
    Ok(room)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn duel(mode: &str) -> V {
        let mut room = json!({"mode":mode,"id":"0123456789abcdef01234567","players":[
            {"name":"ALICE","id":"private-session-1","wallet":"private-wallet-1"},
            {"name":"BOB","id":"private-session-2","wallet":"private-wallet-2"}
        ],"deposit":"private-transaction"});
        start(&mut room, 0, &json!(111)).unwrap();
        room
    }

    #[test]
    fn ranked_v3_clock_matches_the_live_pitch_reconnect_and_receipt() {
        let mut room = duel("sol");
        room["scoring"] = json!(3);
        start(&mut room, 0, &json!(42)).unwrap();
        let local = game::dispatch("game.duel", json!({"scoring":3})).unwrap();
        assert!(local.get("seed").is_none());
        let mut now = 0;
        for seat in 0..2 {
            for index in 0..6 {
                let id = format!("p-{seat}-{index}");
                let request =
                    json!({"body":{"action":"pitch","round":0,"index":index},"pitchId":id});
                pitch(&mut room, seat, &request, now).unwrap();
                let who = room["players"][seat]["id"].clone();
                let view = summary(&room, &who, now).unwrap();
                assert_eq!(view["scoring"], 3);
                assert_eq!(view["turn"]["rivalPitches"], if seat == 0 { 0 } else { 6 });
                assert!(!view.to_string().contains("\"seed\""));
                let start = number(&view["turn"]["pitch"]["start"]);
                assert_eq!(start - now, if index == 0 { 1400 } else { 850 });
                pitch(&mut room, seat, &request, now + 300).unwrap();
                assert_eq!(room["players"][seat]["pitch"]["start"], start);
                let ball = &view["turn"]["pitch"]["ball"];
                assert_eq!(ball["id"], index);
                assert_eq!(
                    ball["origin"],
                    game::ranked_v3::live_pitch(99, string(&room["id"]), 0, index)["origin"]
                );
                let contact = seat == 0 && index == 3;
                if contact {
                    assert_eq!(ball["duration"], 1.356);
                    let flight = game::dispatch(
                        "game.swing",
                        json!({
                            "pitch":ball, "scoring":3, "input":[1548,"left"]
                        }),
                    )
                    .unwrap();
                    assert_eq!(flight["feet"], 134);
                }
                let movement = contact.then_some("left");
                let shot = json!({"body":{"action":"swing","round":0,"index":index,
                    "move":movement,"pitchId":id},"received":start+1548});
                now += 3700;
                pitch(&mut room, seat, &shot, now).unwrap();
                if contact {
                    let resumed = summary(&room, &who, now).unwrap();
                    assert_eq!(resumed["players"][seat]["score"]["feet"], 134);
                    assert_eq!(resumed["turn"]["index"], 4);
                    assert_eq!(room["players"][seat]["score"]["feet"], 0);
                }
            }
        }
        let record = receipt(&room).unwrap();
        assert_eq!(record["scoring"], 3);
        assert_eq!(record["rounds"][0]["seed"], 42);
        let checked = crate::receipt::verify(&record).unwrap();
        assert_eq!(checked["score"][0]["feet"], 134);
        assert_eq!(checked["winner"], 0);
        let mut downgraded = record.clone();
        remove(&mut downgraded, "scoring");
        assert!(crate::receipt::verify(&downgraded).is_err());
    }

    #[test]
    fn ranked_v3_forfeit_checks_partial_inputs_without_crediting_them() {
        let mut room = duel("sol");
        room["scoring"] = json!(3);
        let target = game::ranked_v3::target_ms(111, 0);
        room["players"][0]["shots"] = json!([[target, "bunt"]]);
        submit(
            &mut room,
            1,
            &json!({"inputs":vec![V::Null;6]}),
            11_000,
            &json!(42),
        )
        .unwrap();
        forfeit(&mut room, 11_000 + TURN);
        let mut record = receipt(&room).unwrap();
        let checked = crate::receipt::verify(&record).unwrap();
        assert_eq!(checked["winner"], 1);
        assert_eq!(checked["score"][0]["feet"], 0);
        assert_eq!(checked["bunts"][0]["count"], 0);
        record["rounds"][0]["inputs"][0][0] = json!([2001, "bunt"]);
        assert!(crate::receipt::verify(&record).is_err());
    }

    #[test]
    fn free_v3_receipts_can_finish_beyond_the_transaction_limit() {
        let mut room = duel("free");
        room["scoring"] = json!(3);
        let seed = json!(42);
        for round in 0..=96 {
            let now = 11_000 + 2_000 * round;
            let count = rules::pitches(round);
            let mut turn = json!({"round":round, "inputs":vec![V::Null;count]});
            submit(&mut room, 0, &turn, now, &seed).unwrap();
            if round == 96 {
                turn["inputs"][0] = json!([1642, "bunt"]);
            }
            submit(&mut room, 1, &turn, now, &seed).unwrap();
        }
        let record = receipt(&room).unwrap();
        assert_eq!(record["rounds"].as_array().unwrap().len(), 97);
        assert!(game::ranked_v3::score_game(&record).is_err());
        let result = crate::receipt::verify(&record).unwrap();
        assert_eq!(result["winner"], 1);
        assert_eq!(result["score"][1]["feet"], 24);
        assert_eq!(result["bunts"][1]["first"]["round"], 97);
    }

    #[test]
    fn receipt_tracks_overtime_and_never_reveals_live_inputs() {
        let mut room = duel("free");
        let blank = json!([null, null, null, null, null, null]);
        let tied = json!({"inputs":blank});
        submit(&mut room, 0, &tied, 11_000, &json!(22)).unwrap();
        submit(&mut room, 1, &tied, 11_000, &json!(33)).unwrap();
        assert_eq!(room["round"], 1);
        let ms = (game::duel_pitch(33, 0)["duration"].as_f64().unwrap() * 1000.).round() as u64;
        let winner = json!({"round":1,"inputs":[[ms,"left"]]});
        submit(&mut room, 1, &winner, 13_000, &json!(44)).unwrap();
        for viewer in ["private-session-1", "private-session-2", "spectator"] {
            let public = summary(&room, &json!(viewer), 13_000).unwrap();
            assert!(public.get("played").is_none());
            assert!(public.get("receipt").is_none());
        }
        let loser = json!({"round":1,"inputs":[null]});
        submit(&mut room, 1, &loser, 13_000, &json!(55)).unwrap();
        submit(&mut room, 0, &loser, 13_000, &json!(66)).unwrap();
        let spectator = summary(&room, &json!("spectator"), 14_000).unwrap();
        let record = &spectator["receipt"];
        assert_eq!(
            *record,
            json!({"v":1,"id":room["id"],"mode":"free",
            "players":[{"name":"ALICE","score":zero()},
                       {"name":"BOB","score":game::score(33,&winner["inputs"],true).unwrap()}],
            "rounds":[{"seed":111,"inputs":[blank,blank]},
                      {"seed":33,"inputs":[[null],winner["inputs"]]}],
            "winner":1,"forfeit":null})
        );
        assert_eq!(
            *record,
            summary(&room, &json!("private-session-1"), 15_000).unwrap()["receipt"]
        );
        remove(&mut room, "played");
        assert!(summary(&room, &json!("spectator"), 16_000)
            .unwrap()
            .get("receipt")
            .is_none());
    }

    #[test]
    fn ranked_receipt_distinguishes_unfinished_and_scored_innings() {
        let mut room = duel("sol");
        let mut now = 0;
        for (seat, count) in [(0, 1), (1, 6)] {
            for index in 0..count {
                let id = format!("private-pitch-{seat}-{index}");
                let request =
                    json!({"body":{"action":"pitch","round":0,"index":index},"pitchId":id});
                pitch(&mut room, seat, &request, now).unwrap();
                now += 3_700;
                let swing = json!({"body":{"action":"swing","round":0,"index":index,
                    "move":"right","pitchId":id},"received":now});
                pitch(&mut room, seat, &swing, now).unwrap();
            }
        }
        let limit = now + TURN;
        forfeit(&mut room, limit - 1);
        assert!(receipt(&room).is_none());
        forfeit(&mut room, limit + 1);
        let record = receipt(&room).unwrap();
        assert_eq!(record["winner"], 1);
        assert_eq!(record["forfeit"], json!({"deadline":limit,"ended":limit}));
        assert_eq!(record["rounds"][0]["inputs"][0], json!([[1600, "right"]]));
        assert_eq!(record["players"][0]["score"], zero());
        assert_eq!(
            record["rounds"][0]["inputs"][1],
            json!(vec![json!([1600, "right"]); 6])
        );
        assert!(!record.to_string().contains("private-"));
    }

    #[test]
    fn retry_cannot_replace_a_scored_practice_receipt() {
        let blank = json!([null, null, null, null, null, null]);
        let mut a = json!({"now":11_000,"body":{"action":"climb","attempt":"0123456789abcdef","inputs":blank},
            "current":{"seed":99,"start":0,"id":"secret"}});
        a["current"] = free(a.clone()).unwrap();
        a["body"]["inputs"][0] = json!([1600, ""]);
        let player = free(a).unwrap();
        assert_eq!(
            player["receipt"],
            json!({"v":1,"mode":"practice","seed":99,"inputs":blank,"score":zero()})
        );
    }
}
