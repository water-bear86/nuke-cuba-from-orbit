use super::*;
use std::cmp::Ordering;
use std::collections::HashSet;

pub(super) fn empty() -> V {
    json!({"at":0,"house":0,"king":null,"streaks":{},"rooms":{},"events":[],"total":0})
}

pub(super) fn active(r: &V) -> bool {
    matches!(string(&r["phase"]), "open" | "sign" | "confirm" | "play")
}

pub(super) fn invited(book: &V, r: &V, id: &V) -> bool {
    if r["linkOnly"] == true {
        return false;
    }
    &r["target"]["owner"] == id
        || (!r["bid"].is_null() && &book["king"]["owner"] == id && r["bid"] == book["king"]["id"])
}

pub(super) fn forget(book: &mut V, id: &str) {
    for field in ["sessions", "online"] {
        if let Some(v) = book.get_mut(field) {
            remove(v, id);
        }
    }
}

pub(super) fn presence(book: &mut V, id: &str, now: u64, uid: &V, user: Option<(&str, &str)>) {
    if let Some((wallet, player)) = user {
        // A new verified login replaces the old online session for this wallet.
        for field in ["sessions", "online"] {
            let stale: Vec<_> = entries(&book[field])
                .filter(|(key, p)| key.as_str() != id && p["wallet"] == wallet)
                .map(|(key, _)| key.clone())
                .collect();
            for key in stale {
                forget(book, &key);
            }
        }
        book["sessions"][id] = json!({"name":player,"wallet":wallet,"until":now+SESSION});
    }
    let session = &book["sessions"][id];
    if session.is_null() {
        return;
    }
    let prior = &book["online"][id];
    let token = if prior["wallet"] == session["wallet"] {
        &prior["id"]
    } else {
        uid
    };
    book["online"][id] = json!({"id":token,"wallet":session["wallet"],"name":session["name"],
        "until":(now+ONLINE).min(number(&session["until"]))});
}

fn leaders(book: &V) -> Vec<&V> {
    let mut list: Vec<_> = entries(&book["streaks"]).map(|(_, value)| value).collect();
    list.sort_by(|a, b| {
        let x = number(&a["streak"]);
        let y = number(&b["streak"]);
        let i = number(&a["achieved"]);
        let j = number(&b["achieved"]);
        if (x, i) == (y, j) {
            Ordering::Equal
        } else if rules::leader(x, i, y, j) == 0 {
            Ordering::Less
        } else {
            Ordering::Greater
        }
    });
    list
}

pub(super) fn settle(book: &mut V, room: &mut V, uid: &V) {
    if room["phase"] != "play" {
        return;
    }
    let Some(index @ 0..=1) = room["winner"].as_u64() else {
        return;
    };
    let i = index as usize;
    let at = number(&room["ended"]).max(number(&book["at"]));
    book["at"] = at.into();
    room["phase"] = "final".into();
    room["expires"] = (at + 3 * DAY).into();
    let total = number(&book["total"]) + 1;
    book["total"] = total.into();
    let w = &room["players"][i];
    let winner = string(&w["wallet"]);
    let loser = string(&room["players"][1 - i]["wallet"]);
    remove(&mut book["streaks"], loser);
    let streak = number(&book["streaks"][winner]["streak"]) + 1;
    book["streaks"][winner] =
        json!({"wallet":winner,"name":w["name"],"owner":w["id"],"streak":streak,"achieved":total});
    // A loss clears the entire run. Any existing leader can inherit the seat.
    let leader = leaders(book)[0].clone();
    let changed = leader["wallet"] != book["king"]["wallet"];
    if changed {
        book["king"] = json!({"id":uid,"wallet":leader["wallet"],"name":leader["name"],"owner":leader["owner"],"since":at});
        if let Some(rooms) = book["rooms"].as_object_mut() {
            for r in rooms.values_mut() {
                if !r["bid"].is_null()
                    && &r["bid"] != uid
                    && matches!(string(&r["phase"]), "open" | "sign")
                {
                    r["phase"] = "closed".into();
                    remove(r, "funding");
                }
            }
        }
    } else if w["wallet"] == book["king"]["wallet"] {
        book["king"]["name"] = w["name"].clone();
        book["king"]["owner"] = w["id"].clone();
    }
    let took = changed && leader["wallet"] == winner;
    let event = json!({"at":at,"kind":if took {"take"}else{"win"},"name":w["name"],
        "amount":rules::terms(number(&room["stake"]))["prize"],"match":room["id"]});
    if let Some(events) = book["events"].as_array_mut() {
        events.insert(0, event);
        events.truncate(6);
    }
    room["took"] = took.into();
    room["crowned"] = if changed {
        leader["name"].clone()
    } else {
        V::Null
    };
    room["streak"] = streak.into();
}

pub(super) fn due(r: &V, now: u64) -> bool {
    if r["phase"] == "play" {
        number(&r["refundAt"]) <= now || (!r["deadline"].is_null() && number(&r["deadline"]) <= now)
    } else {
        r["phase"] != "confirm"
            && (r["deposit"].is_null() || !r["paid"].is_null() || !r["refunded"].is_null())
            && number(&r["expires"]) <= now
    }
}

pub(super) fn reconcile(book: &mut V, now: u64, uid: &V) -> u64 {
    let now = now.max(number(&book["at"]));
    let stale: Vec<_> = entries(&book["sessions"])
        .filter(|(_, s)| number(&s["until"]) <= now)
        .map(|(key, _)| key.clone())
        .collect();
    for key in stale {
        forget(book, &key)
    }
    if let Some(online) = book.get_mut("online").and_then(V::as_object_mut) {
        online.retain(|_, p| number(&p["until"]) > now);
    }
    // Deadline order fixes precedence when several forfeits mature in one update.
    let mut deadlines: Vec<_> = entries(&book["rooms"])
        .filter(|(_, r)| {
            let deadline = number(&r["deadline"]);
            r["phase"] == "play"
                && !r["deadline"].is_null()
                && deadline <= now
                && deadline < number(&r["refundAt"])
        })
        .map(|(id, r)| (id.clone(), number(&r["deadline"])))
        .collect();
    deadlines.sort_by_key(|(_, t)| *t);
    for (offset, (key, _)) in deadlines.into_iter().enumerate() {
        let mut r = book["rooms"][&key].take();
        rounds::forfeit(&mut r, now);
        // Changes processed in the same pass cannot share a reign identifier.
        let reign = if offset == 0 {
            uid.clone()
        } else {
            let base = u128::from_str_radix(string(uid), 16).unwrap_or_default();
            V::String(format!(
                "{:024x}",
                base.wrapping_add(offset as u128) & ((1u128 << 96) - 1)
            ))
        };
        settle(book, &mut r, &reign);
        book["rooms"][&key] = r;
    }
    book["at"] = now.into();
    if let Some(rooms) = book["rooms"].as_object_mut() {
        rooms.retain(|_, r| {
            if r["phase"] == "play" && now >= number(&r["refundAt"]) {
                r["phase"] = "expired".into();
                r["ended"] = r["refundAt"].clone();
                r["expires"] = (now + 3 * DAY).into();
            }
            // Unsettled receipts must stay accessible for refund or claim.
            if r["phase"] == "play"
                || !r["funding"]["wire"].is_null()
                || !r["payout"].is_null()
                || (!r["deposit"].is_null() && r["paid"].is_null() && r["refunded"].is_null())
            {
                return true;
            }
            if number(&r["expires"]) <= now {
                if matches!(string(&r["phase"]), "final" | "expired" | "closed") {
                    return false;
                }
                r["phase"] = "closed".into();
                r["expires"] = (now + TURN).into();
                remove(r, "funding");
            }
            true
        });
    }
    now
}

pub(super) fn lobby(book: &V, id: &V) -> V {
    let now = number(&book["at"]);
    let king = &book["king"];
    let mine = &king["owner"] == id;
    let streak = |w: &V| number(&book["streaks"][string(w)]["streak"]);
    let rooms: Vec<_> = entries(&book["rooms"]).map(|(_, r)| r).collect();
    let mine_rooms: Vec<_> = rooms
        .iter()
        .copied()
        .filter(|r| r["phase"] != "closed" && seat(r, id).is_some())
        .collect();
    let busy: HashSet<_> = rooms
        .iter()
        .filter(|r| active(r))
        .flat_map(|r| array(&r["players"]))
        .map(|p| string(&p["wallet"]))
        .collect();
    let present: Vec<_> = entries(&book["online"])
        .filter(|(_, p)| number(&p["until"]) > now)
        .collect();
    let mut rivals: Vec<_> = present
        .iter()
        .filter(|(key, _)| key.as_str() != string(id))
        .map(|(_, p)| {
            json!({"id":p["id"],"name":p["name"],"streak":streak(&p["wallet"]),
            "king":p["wallet"]==king["wallet"],"busy":busy.contains(string(&p["wallet"]))})
        })
        .collect();
    rivals.sort_by_key(|p| {
        (
            p["busy"] == true,
            std::cmp::Reverse(number(&p["streak"])),
            string(&p["name"]).to_owned(),
        )
    });
    let show = |r: &V| {
        let first = &r["players"][0]["wallet"];
        let names: Vec<_> = array(&r["players"]).iter().map(|p| &p["name"]).collect();
        let mut v = json!({"id":r["id"],"terms":rules::terms(number(&r["stake"])),"phase":r["phase"],
            "bid":!r["bid"].is_null(),"direct":!r["target"].is_null(),"queued":r["queued"]==true,
            "names":names,"expires":r["expires"],"streak":streak(first),"king":first==&king["wallet"]});
        if let Some(target) = r["target"].get("name") {
            v["targetName"] = target.clone();
        }
        if r["linkOnly"] == true {
            v["linkOnly"] = true.into();
        }
        v
    };
    let mut latest: Vec<_> = mine_rooms
        .iter()
        .copied()
        .filter(|r| matches!(string(&r["phase"]), "final" | "expired"))
        .collect();
    latest.sort_by_key(|r| std::cmp::Reverse(number(&r["ended"])));
    let latest: Vec<_> = latest
        .into_iter()
        .enumerate()
        .filter(|(i, r)| *i < 3 || (r["paid"].is_null() && r["refunded"].is_null()))
        .map(|(_, room)| show(room))
        .collect();
    let own: Vec<_> = mine_rooms
        .into_iter()
        .filter(|r| !matches!(string(&r["phase"]), "final" | "expired"))
        .map(|r| {
            let mut row = show(r);
            row["seat"] = json!(seat(r, id));
            row
        })
        .collect();
    let incoming: Vec<_> = rooms
        .iter()
        .rev()
        .copied()
        .filter(|r| r["phase"] == "open" && invited(book, r, id))
        .map(show)
        .collect();
    let bids: Vec<_> = rooms
        .iter()
        .copied()
        .filter(|r| {
            mine && r["phase"] == "open"
                && r["linkOnly"] != true
                && !r["bid"].is_null()
                && r["bid"] == king["id"]
        })
        .map(show)
        .collect();
    let open: Vec<_> = rooms
        .iter()
        .rev()
        .copied()
        .filter(|r| {
            r["phase"] == "open"
                && r["linkOnly"] != true
                && r["target"].is_null()
                && r["bid"].is_null()
                && &r["players"][0]["id"] != id
        })
        .map(show)
        .collect();
    let ranking: Vec<_> = leaders(book)
        .into_iter()
        .take(5)
        .map(|p| json!({"name":p["name"],"streak":p["streak"],"king":p["wallet"]==king["wallet"]}))
        .collect();
    let me = &book["online"][string(id)];
    let session = &book["sessions"][string(id)];
    let champion = if king.is_null() {
        V::Null
    } else {
        json!({"id":king["id"],"name":king["name"],"mine":mine,"since":king["since"],"streak":streak(&king["wallet"])})
    };
    json!({"time":now,"total":book["total"],"network":"solana:mainnet",
        "terms":rules::terms(rules::DEFAULT),"stakes":{"presets":rules::PRESETS,"min":rules::MIN,"max":rules::MAX,"step":rules::STEP},
        "king":champion,"rivals":rivals,"onlineCount":present.len(),
        "me":if number(&me["until"])>now {copy_keys(me,&["id","name","until"])} else {V::Null},
        "session":if number(&session["until"])>now {copy_keys(session,&["name","wallet","until"])} else {V::Null},
        "incoming":incoming,"leaders":ranking,"own":own,"latest":latest,"bids":bids,"open":open})
}
