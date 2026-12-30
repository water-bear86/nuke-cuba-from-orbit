use super::*;

pub(super) fn score(seed: &V, inputs: &V, started: u64, now: u64, extra: bool) -> Outcome {
    require(
        now.saturating_sub(started) >= if extra { 1900 } else { 10_500 },
        400,
        "Round ended too soon.",
    )?;
    game::score(number(seed) as u32, inputs, extra).map_err(|_| "400:Invalid round.".to_owned())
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
    let result = score(&room["seed"], &body["inputs"], began, now, current > 0)?;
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
    require(
        i < array(&room["players"]).len(),
        403,
        "You are a spectator.",
    )?;
    let p = &mut room["players"][i];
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
            p["pitch"] = json!({"id": args["pitchId"], "start": now + 2100, "ball": game::duel_pitch(seed, index)});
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
    p["last"] = json!({"id": pitch["id"], "input": input});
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
    }
}

pub(super) fn summary(room: &V, id: &V, now: u64) -> Outcome {
    let index = seat(room, id);
    let mut out = copy_keys(
        room,
        &["id", "mode", "deadline", "winner", "forfeit", "expires"],
    );
    out["seat"] = index.map_or_else(|| V::from(-1), V::from);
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
            if !shots.is_empty() {
                let mut inputs = shots.to_vec();
                inputs.resize(rules::pitches(0), V::Null);
                let result = game::score(number(&room["seed"]) as u32, &V::Array(inputs), false)?;
                add(&mut public[i]["score"], &result);
            }
        } else {
            out["seed"] = room["seed"].clone();
        }
    }
    out["players"] = V::Array(public);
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
            }
            return Ok(player);
        }
        "create" => {
            require(body["mode"] == "free", 400, "Choose a challenge type.")?;
            let mut room = json!({"id":a["uid"],"mode":"free","expires":now+DAY,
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
                    player != room["players"][0]["name"],
                    400,
                    "Pick a different player name.",
                )?;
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
