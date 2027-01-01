//! A command produces the tentative book plus a small list of host effects.
//! Effects must succeed inside the same conditional store update. Broadcasting
//! belongs exclusively to the post-commit worker (advance).
use super::*;

pub(super) fn validate(a: &V) -> Outcome {
    let b = &a["body"];
    let action = string(&b["action"]);
    let price_keys = [
        "price", "entry", "amount", "terms", "fee", "house", "pot", "prize", "payout", "winner",
        "wallet",
    ];
    require(
        price_keys.iter().all(|k| b.get(*k).is_none())
            && (matches!(action, "create" | "bid" | "challenge" | "join")
                || b.get("stake").is_none()),
        400,
        "Match terms are fixed.",
    )?;
    if let Some(link) = b.get("linkOnly") {
        require(
            action == "create" && link.is_boolean() && (link != true || b.get("match").is_none()),
            400,
            "Create a link invite separately from matchmaking.",
        )?;
    }
    require(
        b.get("network").is_none_or(|v| v == "solana:mainnet")
            && b.get("cluster").is_none_or(|v| v == "mainnet-beta"),
        400,
        "Mainnet only.",
    )?;
    require(
        a["enabled"] == true || matches!(action, "board" | "tick"),
        503,
        "Mainnet entries are closed.",
    )?;
    if matches!(action, "create" | "bid" | "challenge") {
        require(
            rules::valid(number(&b["stake"])),
            400,
            "Choose 0.01 to 5 SOL with up to four decimal places.",
        )?;
    }
    Ok(V::Null)
}

fn config(book: &V, bank: &V) -> Outcome<()> {
    for key in ["program", "referee", "houseAddress"] {
        require(
            bank.is_null() || book[key] == bank[key],
            503,
            "Escrow configuration mismatch.",
        )?;
    }
    Ok(())
}

pub(super) fn read(mut a: V) -> Outcome {
    let mut book = a["book"].take();
    let now = number(&a["now"]).max(number(&book["at"]));
    if book.is_null() {
        book = board::empty()
    } else {
        config(&book, &a["bank"])?
    }
    if entries(&book["rooms"]).any(|(_, r)| board::due(r, now)) {
        return Ok(V::Null);
    }
    book["at"] = now.into();
    Ok(book)
}

fn identity(a: &V, book: &V) -> Outcome<(String, String)> {
    let b = &a["body"];
    let s = &book["sessions"][string(&a["id"])];
    let wallet = if b.get("login").is_some() {
        &a["verified"]
    } else {
        &s["wallet"]
    };
    require(
        wallet.is_string(),
        401,
        "Sign in to your wallet again to play.",
    )?;
    let player = name(if b["name"].is_null() {
        &s["name"]
    } else {
        &b["name"]
    })?;
    require(
        (s.is_null() || (&s["wallet"] == wallet && s["name"] == player))
            && b.get("sessionWallet").is_none_or(|v| v == wallet),
        403,
        "Wallet or player changed. Sign out and reconnect.",
    )?;
    Ok((string(wallet).to_owned(), player))
}
fn busy(book: &V, id: &V, wallet: &V) -> bool {
    entries(&book["rooms"]).any(|(_, r)| {
        board::active(r)
            && array(&r["players"])
                .iter()
                .any(|p| &p["wallet"] == wallet || &p["id"] == id)
    })
}
fn join(room: &mut V, mut guest: V, now: u64) -> Outcome<()> {
    guest["name"] = guest_name(room, string(&guest["name"])).into();
    room["players"]
        .as_array_mut()
        .ok_or("503:Missing players.")?
        .push(guest);
    room["phase"] = "sign".into();
    room["expires"] = (now + TURN).into();
    Ok(())
}

fn open(book: &mut V, a: &V, player: V, now: u64) -> Outcome {
    let b = &a["body"];
    let action = string(&b["action"]);
    let id = &a["id"];
    let stake = number(&b["stake"]);
    let link_only = action == "create" && b["linkOnly"] == true;
    let queued = action == "create" && !link_only && b["match"] == true;
    if queued {
        // Stable sort preserves arrival order on equal millisecond deadlines.
        let mut candidates: Vec<_> = entries(&book["rooms"])
            .filter(|(_, r)| {
                let host = &r["players"][0];
                r["queued"] == true
                    && r["linkOnly"] != true
                    && r["phase"] == "open"
                    && r["bid"].is_null()
                    && r["target"].is_null()
                    && rules::queue(number(&r["stake"]), stake, now, number(&r["expires"]))
                    && &host["id"] != id
                    && host["wallet"] != player["wallet"]
                    && !string(&host["name"]).eq_ignore_ascii_case(string(&player["name"]))
            })
            .map(|(k, r)| (k.clone(), number(&r["expires"])))
            .collect();
        candidates.sort_by_key(|(_, expires)| *expires);
        for (key, _) in candidates.into_iter().take(3) {
            let r = &mut book["rooms"][&key];
            // This field comes from a trusted balance RPC, never the client.
            if array(&a["short"]).iter().any(|v| v == &key) {
                r["phase"] = "closed".into();
                r["expires"] = (now + TURN).into();
                continue;
            }
            join(r, player, now)?;
            return Ok(json!({"effect":"join","room":key,"queued":true}));
        }
    }
    let mut bid = V::Null;
    let mut target = V::Null;
    if action == "bid" {
        let king = &book["king"];
        require(
            !king.is_null() && b["reign"] == king["id"],
            409,
            "That reign ended.",
        )?;
        require(
            king["wallet"] != player["wallet"] && &king["owner"] != id,
            400,
            "You hold the seat.",
        )?;
        require(
            !entries(&book["rooms"]).any(|(_, r)| {
                r["bid"] == king["id"] && matches!(string(&r["phase"]), "sign" | "confirm" | "play")
            }),
            409,
            "Seat battle in progress.",
        )?;
        bid = king["id"].clone();
    } else if action == "challenge" {
        let (owner, p) = entries(&book["online"])
            .find(|(_, p)| p["id"] == b["target"] && number(&p["until"]) > now)
            .ok_or("409:That player went offline.")?;
        require(
            owner != id && p["wallet"] != player["wallet"],
            400,
            "Choose a different opponent.",
        )?;
        require(
            !string(&p["name"]).eq_ignore_ascii_case(string(&player["name"])),
            409,
            "Pick a different player name.",
        )?;
        require(
            !busy(book, &json!(owner), &p["wallet"]),
            409,
            "That player is already in a duel.",
        )?;
        target = json!({"owner":owner,"wallet":p["wallet"],"name":p["name"]});
    }
    let key = string(&a["uid"]);
    require(
        hex_id(&a["uid"], 24) && book["rooms"].get(key).is_none(),
        409,
        "Retry with a new match ID.",
    )?;
    // Pin the rules at room creation. Existing queue entries and funding
    // transactions must finish with the version their host originally saw.
    let mut room = json!({"id":key,"mode":"sol","scoring":3,"phase":"open","bid":bid,"queued":queued,
        "stake":stake,"round":0,"expires":now+TURN,"players":[player]});
    if !target.is_null() {
        room["target"] = target;
    }
    if link_only {
        room["linkOnly"] = true.into();
    }
    book["rooms"][key] = room;
    Ok(json!({"effect":"host","room":key}))
}

fn apply_inner(book: &mut V, a: &V, now: u64) -> Outcome {
    let b = &a["body"];
    let action = string(&b["action"]);
    let id = &a["id"];
    let key = string(&b["room"]);
    match action {
        "offline" | "heartbeat" | "presence" => {
            if action == "offline" {
                board::forget(book, string(id));
            } else if action == "heartbeat" {
                board::presence(book, string(id), now, &a["uid"], None);
            } else {
                require(
                    a["verified"].is_string(),
                    401,
                    "Sign in to your wallet again to play.",
                )?;
                let player = name(&b["name"])?;
                board::presence(
                    book,
                    string(id),
                    now,
                    &a["uid"],
                    Some((string(&a["verified"]), &player)),
                );
                return Ok(
                    json!({"effect":"presence","sessionId":id,"wallet":a["verified"],"stake":rules::MIN,
                    "recoverable":board::recoverable(book, &a["verified"])}),
                );
            }
            return Ok(json!({}));
        }
        "create" | "bid" | "challenge" => {
            let (wallet, player) = identity(a, book)?;
            let user = json!({"name":player,"id":id,"wallet":wallet});
            require(
                !busy(book, id, &user["wallet"]),
                409,
                "Finish or cancel your open duel first.",
            )?;
            return open(book, a, user, now);
        }
        _ => {}
    }
    let r = &book["rooms"][key];
    require(
        hex_id(&b["room"], 24) && !r.is_null(),
        404,
        "Challenge not found.",
    )?;
    let index = match action {
        "status" | "prepareClaim" | "claim" => board::settlement_seat(book, r, id),
        _ => seat(r, id),
    };
    require(
        r["target"].is_null() || index.is_some() || &r["target"]["owner"] == id,
        403,
        "Private challenge.",
    )?;
    let mut result = json!({"room":key,"seat":index});
    match action {
        "status" => {
            if index.is_some() && r["phase"] == "sign" && now >= number(&r["funding"]["checkAt"]) {
                result["effect"] = "check".into();
            }
            return Ok(result);
        }
        "cancel" => {
            require(
                (index.is_some() || board::invited(book, r, id))
                    && matches!(string(&r["phase"]), "open" | "sign"),
                409,
                "Already underway.",
            )?;
            let room = &mut book["rooms"][key];
            room["phase"] = "closed".into();
            room["expires"] = (now + TURN).into();
            remove(room, "funding");
            return Ok(result);
        }
        "join" => {
            require(
                r["phase"] == "open" && index.is_none(),
                409,
                "Seat unavailable.",
            )?;
            require(
                b["stake"] == r["stake"],
                409,
                "Match the posted stake or refresh the offer.",
            )?;
            let (wallet, player) = identity(a, book)?;
            require(
                r["players"][0]["wallet"] != wallet,
                400,
                "Use a different wallet from the host.",
            )?;
            if !r["target"].is_null() {
                require(
                    &r["target"]["owner"] == id && r["target"]["wallet"] == wallet,
                    403,
                    "Only the invited player can accept.",
                )?;
            }
            if !r["bid"].is_null() {
                let king = &book["king"];
                require(
                    king["id"] == r["bid"] && king["wallet"] == wallet && &king["owner"] == id,
                    403,
                    "Only the reigning king can accept.",
                )?;
            }
            let guest = json!({"name":player,"id":id,"wallet":wallet});
            require(
                !busy(book, id, &guest["wallet"]),
                409,
                "Finish or cancel your open duel first.",
            )?;
            require(
                !string(&r["players"][0]["name"]).eq_ignore_ascii_case(&player),
                400,
                "Pick a different player name.",
            )?;
            join(&mut book["rooms"][key], guest, now)?;
            result["effect"] = "join".into();
            return Ok(result);
        }
        _ => {}
    }
    let i = index.ok_or("403:You are a spectator.")?;
    match action {
        "prepareClaim" => result["effect"] = "offer".into(),
        "claim" => {
            if r["paid"].is_null() && r["refunded"].is_null() && r["payout"].is_null() {
                result["effect"] = "claim".into();
            }
        }
        "preflight" | "sign" => {
            if action == "sign" {
                if matches!(string(&r["phase"]), "confirm" | "play" | "final") {
                    return Ok(result);
                }
                require(r["phase"] == "sign", 409, "Entry closed.")?;
                require(
                    r["bid"].is_null() || r["bid"] == book["king"]["id"],
                    409,
                    "That reign ended. Cancel this bid.",
                )?;
            }
            require(
                r["phase"] == "sign" && b["blockhash"] == r["funding"]["hash"]["blockhash"],
                409,
                "Refresh before signing.",
            )?;
            result["effect"] = action.into();
        }
        _ => {
            require(
                matches!(action, "pitch" | "swing"),
                409,
                "Ranked games require live swings.",
            )?;
            if r["phase"] == "final" {
                return Ok(result);
            }
            require(
                r["phase"] == "play",
                409,
                "Both entries must finalize first.",
            )?;
            let mut room = book["rooms"][key].take();
            rounds::pitch(&mut room, i, a, now)?;
            board::settle(book, &mut room, &a["uid"]);
            book["rooms"][key] = room;
        }
    }
    Ok(result)
}

pub(super) fn apply(mut a: V) -> Outcome {
    let mut book = a["book"].take();
    if book.is_null() {
        book = board::empty();
    }
    if !a["bank"].is_null() {
        for key in ["program", "referee", "houseAddress"] {
            if book[key].is_null() {
                book[key] = a["bank"][key].clone();
            }
        }
        config(&book, &a["bank"])?;
    }
    let now = number(&a["now"]).max(number(&book["at"]));
    let action = string(&a["body"]["action"]);
    // Read polls must not race live pitches just to prune stale presence data.
    // Match deadlines still run in order, and apply_inner enforces private
    // challenges and blockhash refresh on both paths.
    // Concurrent tabs share the same 90 second presence lease. The board
    // normally asks for renewal when less than 50 seconds remain.
    let duplicate_heartbeat = action == "heartbeat"
        && number(&book["online"][string(&a["id"])]["until"]).saturating_sub(now) > ONLINE * 2 / 3;
    let poll = action == "status" || duplicate_heartbeat;
    if poll && !entries(&book["rooms"]).any(|(_, room)| board::due(room, now)) {
        book["at"] = now.into();
    } else {
        board::reconcile(&mut book, now, &a["reignId"]);
    }
    let mut out = if a["body"].is_null() || duplicate_heartbeat {
        json!({})
    } else {
        apply_inner(&mut book, &a, now)?
    };
    out["book"] = book;
    Ok(out)
}

pub(super) fn after_sign(mut a: V) -> Outcome {
    let mut room = a["room"].take();
    let now = number(&a["now"]);
    if !a["hash"].is_null() {
        // A replacement blockhash invalidates both players' signatures.
        let renewed = room["funding"]["hash"]["blockhash"].is_string();
        room["funding"] = json!({"hash":a["hash"],"sigs":[null,null],"checkAt":now+50_000});
        if renewed {
            room["funding"]["renewed"] = true.into();
        }
    } else if a["checked"] == true {
        room["funding"]["checkAt"] = (now + 10_000).into();
    } else if !room["funding"]["wire"].is_null() {
        remove(&mut room["funding"], "renewed");
        room["phase"] = "confirm".into();
    }
    Ok(room)
}

pub(super) fn advance(mut a: V) -> Outcome {
    let mut book = a["book"].take();
    config(&book, &a["bank"])?;
    let now = board::reconcile(&mut book, number(&a["now"]), &a["uid"]);
    let key = string(&a["room"]);
    let Some(r) = book["rooms"].get_mut(key) else {
        return Ok(book);
    };
    let paid = match string(&a["status"]) {
        "paid" => true,
        "failed" => false,
        _ => return Ok(book),
    };
    // A worker may finish after the transaction was replaced or another
    // worker committed it. Apply only the wire that is still pending.
    let payout = a["payout"] == true;
    let field = if payout { "payout" } else { "funding" };
    let sig = &a["tx"]["sig"];
    if !sig.is_string() || r[field]["sig"] != *sig || (!payout && r["phase"] != "confirm") {
        return Ok(book);
    }
    let op = number(&r[field]["op"]);
    remove(r, field);
    if payout {
        if paid {
            r["expires"] = (now + 3 * DAY).into();
            if op == 3 {
                r["refunded"] = sig.clone();
            } else {
                r["paid"] = sig.clone();
                let cut = number(&rules::terms(number(&r["stake"]))["house"]);
                book["house"] = (number(&book["house"]) + cut).into();
            }
        }
    } else if !paid {
        r["phase"] = "closed".into();
        r["expires"] = (now + TURN).into();
    } else {
        r["deposit"] = sig.clone();
        r["phase"] = "play".into();
        rounds::start(r, now, &a["seed"])?;
    }
    Ok(book)
}

pub(super) fn view(a: &V) -> Outcome {
    let book = &a["book"];
    let r = &book["rooms"][string(&a["room"])];
    require(!r.is_null(), 404, "Challenge not found.")?;
    let now = number(&book["at"]);
    let original = seat(r, &a["id"]);
    let seat = board::settlement_seat(book, r, &a["id"]);
    let mut data = if original != seat {
        // A recovered browser has no authority over live pitches.
        let mut view = rounds::summary(r, &V::Null, now)?;
        view["seat"] = json!(seat);
        view["recovered"] = true.into();
        view
    } else {
        rounds::summary(r, &a["id"], now)?
    };
    let funding = &r["funding"];
    let signed = seat.is_some_and(|i| !funding["sigs"][i].is_null());
    let refundable = !r["deposit"].is_null()
        && r["paid"].is_null()
        && r["refunded"].is_null()
        && r["refundAt"].as_u64().is_some_and(|end| now >= end);
    for field in [
        "phase", "took", "crowned", "streak", "paid", "refunded", "escrow", "refundAt", "linkOnly",
    ] {
        if let Some(v) = r.get(field) {
            data[field] = v.clone();
        }
    }
    for (field, v) in [
        ("payment", r.get("deposit")),
        ("king", book["king"].get("name")),
        ("fundingId", funding["hash"].get("blockhash")),
        ("targetName", r["target"].get("name")),
    ] {
        if let Some(value) = v {
            data[field] = value.clone();
        }
    }
    data["terms"] = rules::terms(number(&r["stake"]));
    data["bid"] = (!r["bid"].is_null()).into();
    data["canAccept"] = board::invited(book, r, &a["id"]).into();
    data["direct"] = (!r["target"].is_null()).into();
    data["queued"] = (r["queued"] == true).into();
    data["signed"] = signed.into();
    board::signing_status(&mut data, r, original);
    data["claimPending"] = (!r["payout"].is_null()).into();
    data["canRefund"] = refundable.into();
    if a["body"]["action"] == "swing" {
        if let Some(i) = seat {
            let last = &r["players"][i]["last"];
            if !last.is_null() && last["id"] == a["body"]["pitchId"] {
                data["call"] = last.clone();
            }
        }
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signing_progress_is_private_and_resets_on_expiry() {
        let mut book = board::empty();
        let room = json!({"id":"game","mode":"sol","phase":"sign","stake":rules::MIN,
            "players":[{"id":"a","wallet":"alice"},{"id":"b","wallet":"bob"}]});
        let progress = |book: &V, id: &str, signed: bool, other: bool, renewed: bool| {
            let room = view(&json!({"book":book,"room":"game","id":id})).unwrap();
            let lobby = board::lobby(book, &json!(id));
            for row in [&room, &lobby["own"][0]] {
                assert_eq!(row["signed"], signed);
                assert_eq!(row["otherSigned"], other);
                assert_eq!(row["fundingRenewed"], renewed);
                assert!(!row.to_string().contains("private-signature"));
            }
        };
        book["rooms"]["game"] =
            after_sign(json!({"room":room,"hash":{"blockhash":"one"}})).unwrap();
        book["rooms"]["game"]["funding"]["sigs"][0] = "private-signature".into();
        progress(&book, "a", true, false, false);
        progress(&book, "b", false, true, false);
        let spectator = view(&json!({"book":book,"room":"game","id":"c"})).unwrap();
        assert!(spectator.get("otherSigned").is_none());
        assert!(spectator.get("fundingRenewed").is_none());
        assert_eq!(board::lobby(&book, &json!("c"))["own"], json!([]));

        let room = &mut book["rooms"]["game"];
        *room = after_sign(json!({"room":room,"hash":{"blockhash":"two"}})).unwrap();
        *room = after_sign(json!({"room":room,"checked":true})).unwrap();
        progress(&book, "a", false, false, true);
        progress(&book, "b", false, false, true);
        let room = &mut book["rooms"]["game"];
        room["funding"]["sigs"] = json!(["a", "b"]);
        room["funding"]["wire"] = "transaction".into();
        *room = after_sign(json!({"room":room})).unwrap();
        assert_eq!(room["phase"], "confirm");
        assert!(room["funding"].get("renewed").is_none());
        let confirmed = board::lobby(&book, &json!("a"));
        assert!(confirmed["own"][0].get("fundingRenewed").is_none());
        assert!(confirmed["own"][0].get("otherSigned").is_none());
    }
}
