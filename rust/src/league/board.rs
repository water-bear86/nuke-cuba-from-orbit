use super::*;
use std::cmp::Ordering;
use std::collections::HashSet;

pub(super) fn empty() -> V {
    json!({"at":0,"house":0,"king":null,"streaks":{},"rooms":{},"events":[],"total":0})
}

pub(super) fn active(r: &V) -> bool {
    matches!(string(&r["phase"]), "open" | "sign" | "confirm" | "play")
}

pub(super) fn split(r: &V) -> bool {
    r["splitProgram"].is_string()
}

fn entry_state(entry: &V) -> &'static str {
    if !entry["sig"].is_string() {
        "unpaid"
    } else if entry["finalized"] == true {
        "paid"
    } else {
        "pending"
    }
}

fn has_entry(r: &V) -> bool {
    split(r) && array(&r["entries"]).iter().any(|e| e["sig"].is_string())
}

// From the first wallet prompt, a signature can be in flight. A crown
// change or cancellation must not invalidate the room under that prompt.
pub(super) fn entries_started(r: &V) -> bool {
    split(r) && (r["entryOffered"] == true || has_entry(r))
}

// Waiting for both RPC results matters even after the entry window closes.
// Only a confirmed single deposit can be sent to the partial refund worker.
pub(super) fn expire_entries(r: &mut V, now: u64) {
    if !split(r) || r["phase"] != "sign" || now < number(&r["expires"]) {
        return;
    }
    let states = [entry_state(&r["entries"][0]), entry_state(&r["entries"][1])];
    if states.contains(&"pending") || states == ["paid", "paid"] {
        return;
    }
    remove(r, "entryOffered");
    if states.contains(&"paid") {
        r["phase"] = "expired".into();
        r["ended"] = r["expires"].clone();
        r["expires"] = (now + 3 * DAY).into();
    } else {
        r["phase"] = "closed".into();
        r["expires"] = (now + TURN).into();
    }
}

// An unsigned offer has no money at risk. A persisted, fully signed deposit
// can already be on chain while the referee waits for finality.
fn funded_seat(r: &V, wallet: &V) -> Option<usize> {
    if r["mode"] != "sol" || !wallet.is_string() || array(&r["players"]).len() != 2 {
        return None;
    }
    let i = array(&r["players"])
        .iter()
        .position(|p| &p["wallet"] == wallet)?;
    if split(r) {
        return r["entries"][i]["sig"].is_string().then_some(i);
    }
    let pending = r["phase"] == "confirm"
        && r["funding"]["wire"].is_string()
        && r["funding"]["sig"].is_string();
    if !pending && !r["deposit"].is_string() {
        return None;
    }
    Some(i)
}

pub(super) fn recoverable(book: &V, wallet: &V) -> bool {
    entries(&book["rooms"]).any(|(_, r)| {
        r["paid"].is_null() && r["refunded"].is_null() && funded_seat(r, wallet).is_some()
    })
}

// Only a live, signature-verified server session can recover a different
// browser's seat. Never change the match's original IDs or its turn keys.
pub(super) fn settlement_seat(book: &V, r: &V, id: &V) -> Option<usize> {
    let session = &book["sessions"][string(id)];
    if number(&session["until"]) > number(&book["at"]) {
        if let Some(i) = funded_seat(r, &session["wallet"]) {
            return Some(i);
        }
    }
    seat(r, id)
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
    if session.is_null() || session["recoveryOnly"] == true {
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
                    && !entries_started(r)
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
    } else if has_entry(r) && r["paid"].is_null() && r["refunded"].is_null() {
        r["phase"] == "sign"
            && number(&r["expires"]) <= now
            && !array(&r["entries"])
                .iter()
                .any(|e| entry_state(e) == "pending")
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
            expire_entries(r, now);
            if r["phase"] == "play" && now >= number(&r["refundAt"]) {
                r["phase"] = "expired".into();
                r["ended"] = r["refundAt"].clone();
                r["expires"] = (now + 3 * DAY).into();
            }
            // Unsettled receipts must stay accessible for refund or claim.
            if r["phase"] == "play"
                || !r["funding"]["wire"].is_null()
                || !r["payout"].is_null()
                || ((!r["deposit"].is_null() || has_entry(r))
                    && r["paid"].is_null()
                    && r["refunded"].is_null())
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

// Never send any entry wire, signature or saveable wallet authorization.
pub(super) fn signing_status(out: &mut V, r: &V, owner: Option<usize>) {
    let Some(i @ 0..=1) = owner else {
        return;
    };
    if split(r) {
        let states = [entry_state(&r["entries"][0]), entry_state(&r["entries"][1])];
        out["signed"] = (states[i] != "unpaid").into();
        out["otherSigned"] = (states[1 - i] != "unpaid").into();
        out["entryStates"] = json!(states);
    } else if r["phase"] == "sign" {
        let funding = &r["funding"];
        out["signed"] = (!funding["sigs"][i].is_null()).into();
        out["otherSigned"] = (!funding["sigs"][1 - i].is_null()).into();
        out["fundingRenewed"] = (funding["renewed"] == true).into();
    }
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
        .filter(|r| r["phase"] != "closed" && settlement_seat(book, r, id).is_some())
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
        if split(r) {
            v["splitProgram"] = r["splitProgram"].clone();
        }
        v
    };
    let mine_row = |r: &V| {
        let mut row = show(r);
        let index = settlement_seat(book, r, id);
        let original = seat(r, id);
        row["seat"] = json!(index);
        signing_status(&mut row, r, if split(r) { index } else { original });
        if split(r) && r["phase"] == "play" {
            if let Some(i) = index {
                row["ready"] = (r["players"][i]["ready"] == true).into();
            }
        }
        if index != original {
            row["recovered"] = true.into();
        }
        if matches!(string(&r["phase"]), "final" | "expired")
            && (r["deposit"].is_string() || (split(r) && row["signed"] == true))
            && r["paid"].is_null()
            && r["refunded"].is_null()
        {
            if split(r) || !r["payout"].is_null() {
                row["settlement"] = "pending".into();
            } else if r["refundAt"].as_u64().is_some_and(|t| now >= t) {
                row["settlement"] = "refund".into();
            } else if index.is_some_and(|i| r["winner"] == i) {
                row["settlement"] = "claim".into();
            }
        }
        row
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
        .map(|(_, room)| mine_row(room))
        .collect();
    let own: Vec<_> = mine_rooms
        .into_iter()
        .filter(|r| !matches!(string(&r["phase"]), "final" | "expired"))
        .map(mine_row)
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
    let mut profile = V::Null;
    if number(&session["until"]) > now {
        profile = copy_keys(session, &["name", "wallet", "until"]);
        if session["recoveryOnly"] == true {
            profile["recoveryOnly"] = true.into();
        }
    }
    let champion = if king.is_null() {
        V::Null
    } else {
        json!({"id":king["id"],"name":king["name"],"mine":mine,"since":king["since"],"streak":streak(&king["wallet"])})
    };
    json!({"time":now,"total":book["total"],"network":"solana:mainnet",
        "terms":rules::terms(rules::DEFAULT),"stakes":{"presets":rules::PRESETS,"min":rules::MIN,"max":rules::MAX,"step":rules::STEP},
        "king":champion,"rivals":rivals,"onlineCount":present.len(),
        "me":if number(&me["until"])>now {copy_keys(me,&["id","name","until"])} else {V::Null},
        "session":profile,
        "incoming":incoming,"leaders":ranking,"own":own,"latest":latest,"bids":bids,"open":open})
}
