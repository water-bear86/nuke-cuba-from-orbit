//! Browser match routing and presentation. A room snapshot never carries an
//! implicit right to open a wallet. Only an intent originating in this tab
//! can trigger a one-shot prompt after a confirmed match.
mod menu;
use crate::rules;
use serde_json::{json, Value as V};
use std::fmt::Write;

fn text(v: &V) -> String {
    let raw = match v {
        V::String(s) => s.clone(),
        V::Number(n) => n.to_string(),
        _ => String::new(),
    };
    raw.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn present(v: &V) -> bool {
    !matches!(v, V::Null | V::Bool(false)) && v != ""
}
fn n(v: &V) -> u64 {
    v.as_u64().unwrap_or_default()
}
fn seat(d: &V) -> Option<usize> {
    d["seat"].as_u64().filter(|&s| s < 2).map(|v| v as usize)
}
fn split(d: &V) -> bool {
    d["splitProgram"].is_string()
}
fn can_pay(d: &V) -> bool {
    !split(d)
        || (d["signed"] == false
            && d["recovered"] != true
            && seat(d).is_some_and(|i| d["entryStates"][i] == "unpaid"))
}
fn valid_intent(data: &V, intent: &V) -> bool {
    data["mode"] == "sol"
        && data["recovered"] != true
        && data["id"].is_string()
        && data["id"] == intent["id"]
        && rules::valid(n(&intent["stake"]))
        && intent["stake"] == data["terms"]["entry"]
        && intent["wallet"].is_string()
        && seat(data).is_some_and(|i| data["players"][i]["wallet"] == intent["wallet"])
}
fn changed(previous: &V, d: &V) -> bool {
    [
        "id",
        "mode",
        "seat",
        "recovered",
        "phase",
        "round",
        "winner",
        "paid",
        "players",
        "signed",
        "splitProgram",
        "entryStates",
        "entryPayments",
        "otherSigned",
        "fundingRenewed",
        "settlementStatus",
        "fundingId",
        "canRefund",
        "refunded",
        "claimPending",
        "deadline",
        "expires",
        "terms",
        "turn",
        "turnKeys",
        "commitment",
        "seed",
        "busy",
        "canAccept",
        "payment",
        "digest",
        "trophy",
        "trophyQueued",
        "entry",
    ]
    .iter()
    .any(|&k| previous[k] != d[k])
        || (split(d)
            && d["phase"] == "final"
            && n(&previous["time"]) < n(&d["refundAt"]).saturating_sub(86_100_000)
            && n(&d["time"]) >= n(&d["refundAt"]).saturating_sub(86_100_000))
}
fn configure(d: &V) -> bool {
    d["seat"] == -1
        && d["busy"] != true
        && d["winner"].is_null()
        && ((d["mode"] == "free" && d["players"][0]["ready"] == true)
            || (d["phase"] == "open" && (d["bid"] != true || d["canAccept"] == true)))
}
fn route(x: &V) -> V {
    let d = &x["data"];
    if !x["previous"].is_null() && !changed(&x["previous"], d) {
        return json!("idle");
    }
    if (x["status"] == true || !x["previous"].is_null()) && configure(d) {
        return json!("configure");
    }
    if x["hidden"] != true && d["recovered"] != true {
        // A deliberate Play from the board may resume an existing pitch.
        // An automatic payment continuation only starts the first pitch.
        let resume = split(d) && x["intent"]["resume"] == true;
        if valid_intent(d, &x["intent"])
            && x["intent"]["approved"] == true
            && d["phase"] == "play"
            && d["winner"].is_null()
            && (!split(d) || d["entryStates"] == json!(["paid", "paid"]))
            && d["round"] == 0
            && d["turn"]["index"].is_u64()
            && (resume || (d["turn"]["index"] == 0 && d["turn"]["pitch"].is_null()))
        {
            return json!("begin");
        }
        if d["phase"] != "expired"
            && (!split(d) || (d["phase"] == "play" && d["entryStates"] == json!(["paid", "paid"])))
            && d["winner"].is_null()
            && seat(d).is_some()
            && n(&d["round"]) > 0
            && (!d["seed"].is_null() || !d["turn"].is_null())
        {
            return json!("extra");
        }
    }
    json!("room")
}

fn quote(terms: &V, approval: bool) -> String {
    let entry = rules::format(n(&terms["entry"]));
    if !approval {
        return format!(r#"<div class="entryLine">Entry <strong>{entry} SOL</strong></div>"#);
    }
    let prize = rules::format(n(&terms["prize"]));
    format!(
        r#"<div class="prize" aria-live="polite"><div>Entry each<strong>{entry} SOL</strong></div><div>Winner receives<strong>{prize} SOL</strong></div></div>"#
    )
}

fn payouts(terms: &V) -> String {
    let [entry, prize, house] =
        ["entry", "prize", "house"].map(|key| rules::format(n(&terms[key])));
    format!("<strong>Payouts</strong><br>The house takes 3% of the two entries. The winner gets 97%. The loser gets 0 SOL.\
    <br>At {entry} SOL each, the winner gets {prize} SOL and the house gets {house} SOL.\
    <br>The host pays the entry network fee. The winner pays the claim network fee. Refunds return both stakes in full. The caller pays the refund network fee.")
}
fn split_payouts(terms: &V) -> String {
    let [entry, prize, house] =
        ["entry", "prize", "house"].map(|key| rules::format(n(&terms[key])));
    format!("Each pays {entry} SOL plus network fees. Winner gets {prize} SOL. House gets {house} SOL (3%). Loser gets 0 SOL.<br>Payments close five minutes after matching. A lone entry is refunded. Payouts start after the window closes. Unsettled stakes are refundable after 24 hours.")
}
fn split_details(terms: &V) -> String {
    format!(
        r#"<details class="payoutRules"><summary>Payment rules</summary><p>{}</p><p>The server times your swings and decides the winner. Your browser signs each play. Match records are public.</p></details>"#,
        split_payouts(terms)
    )
}
fn details(terms: &V) -> String {
    format!(
        r#"<details class="payoutRules"><summary>Payout rules</summary><p>{}</p></details>"#,
        payouts(terms)
    )
}
fn receipt(sig: &V) -> String {
    format!(
        r#"<a target="_blank" rel="noopener" href="https://explorer.solana.com/tx/{}">Receipt ↗</a>"#,
        text(sig)
    )
}

fn room(x: &V) -> V {
    let d = &x["data"];
    let intent = &x["intent"];
    let players = &d["players"];
    let seat = seat(d);
    let winner = d["winner"].as_u64().filter(|&i| i < 2).map(|i| i as usize);
    let sol = d["mode"] == "sol";
    let separate = sol && split(d);
    let phase = d["phase"].as_str().unwrap_or("");
    let extra = n(&d["round"]) > 0;
    let queued = d["queued"] == true;
    let open = phase == "open";
    let signing = phase == "sign" && seat.is_some();
    let refund = present(&d["refunded"])
        || d["canRefund"] == true
        || (separate && d["claimPending"] == true && matches!(phase, "expired" | "closed"));
    let title = if present(&d["refunded"]) {
        "REFUNDED"
    } else if refund && separate {
        "REFUNDING"
    } else if refund {
        "REFUND READY"
    } else if winner.is_some() {
        if winner == seat {
            "YOU WIN"
        } else if seat.is_none() {
            "FINAL SCORE"
        } else {
            "YOU LOSE"
        }
    } else if phase == "closed" {
        "CLOSED"
    } else if open && queued {
        "IN QUEUE"
    } else if d["recovered"] == true && (signing || phase == "play") {
        "ORIGINAL BROWSER"
    } else if signing && separate {
        if n(&d["time"]) >= n(&d["refundAt"]).saturating_sub(86_100_000) {
            "CHECKING ENTRIES"
        } else if can_pay(d) {
            "MATCH FOUND"
        } else if seat.is_some_and(|i| d["entryStates"][i] == "paid") {
            "ENTRY PAID"
        } else {
            "CONFIRMING"
        }
    } else if extra {
        "SUDDEN DEATH"
    } else if phase == "play" && seat.is_some_and(|i| players[i]["ready"] == true) {
        "ROUND DONE"
    } else if phase == "play" && d["recovered"] != true && seat.is_some() {
        "BATTER UP"
    } else if d["bid"] == true {
        "SEAT BATTLE"
    } else {
        "CHALLENGE"
    };
    let terms = &d["terms"];
    let entry = rules::format(n(&terms["entry"]));
    let prize = rules::format(n(&terms["prize"]));
    let mut body = String::from(r#"<div class="lineup duelScore">"#);
    for i in 0..2usize {
        let p = &players[i];
        let value = if p.is_null() {
            "Waiting".to_owned()
        } else if signing && separate {
            match d["entryStates"][i].as_str() {
                Some("paid") => "Paid",
                Some("pending") => "Confirming",
                Some("unpaid") => "Unpaid",
                _ => "Checking",
            }
            .to_owned()
        } else if signing {
            let field = if seat == Some(i) {
                "signed"
            } else {
                "otherSigned"
            };
            if d[field] == true {
                "Signed"
            } else {
                "Unsigned"
            }
            .to_owned()
        } else if !p["score"].is_null() {
            format!("{} FT", n(&p["score"]["feet"]))
        } else if refund || phase == "closed" {
            if d["entryStates"][i] == "paid" {
                "Paid"
            } else {
                "Closed"
            }
            .to_owned()
        } else {
            "Ready".to_owned()
        };
        let star = if winner == Some(i) { "★ " } else { "" };
        let name = if p.is_null() {
            "OPEN".to_owned()
        } else {
            text(&p["name"])
        };
        let you = if seat == Some(i) { " (you)" } else { "" };
        write!(
            body,
            r#"<div class="stat"><span>{star}{name}{you}</span><b>{value}</b></div>"#
        )
        .unwrap();
    }
    if sol && (signing || open || refund || phase == "confirm") {
        body.push_str(&quote(terms, signing))
    }
    if sol && (signing || open) {
        body.push_str(r#"<div class="feeLine">SOLANA MAINNET · 3% house fee</div>"#);
    }
    body.push_str("</div>");
    let mut buttons = Vec::new();
    let mut button =
        |action: &str, label: &str, class: &str| buttons.push(json!([action, label, class]));
    let mut end = &V::Null;
    let funding_end = json!(n(&d["refundAt"]).saturating_sub(86_100_000));
    let mut poll = true;
    let mut target = V::Null;
    let retrying = d["settlementStatus"] == "retrying";
    if separate && refund {
        if present(&d["refunded"]) {
            body.push_str("<p>Paid entries refunded.</p>");
            body.push_str(&receipt(&d["refunded"]));
            poll = false;
        } else {
            body.push_str("<p>Refunding paid entries automatically.</p>");
        }
    } else if refund {
        if let Some(i) = winner {
            write!(
                body,
                "<p>{} won. The claim window has closed.</p>",
                text(&players[i]["name"])
            )
            .unwrap();
        }
        write!(body, "<p>Both players get their {entry} SOL back.</p>").unwrap();
        if present(&d["refunded"]) {
            body.push_str(&receipt(&d["refunded"]));
            poll = false;
        } else if d["claimPending"] == true {
            body.push_str(if retrying {
                "<p>Retrying the signed refund. No need to sign again.</p>"
            } else {
                "<p>Confirming refund…</p>"
            });
        } else if seat.is_some() {
            body.push_str(r#"<p class="note">You pay the network fee for both refunds.</p>"#);
            button("claim", "Refund both", "play");
        }
    } else if let Some(i) = winner {
        // Payment may finalize before the proof archive catches up. Only
        // active scorecards retry. ReceiptUI handles the mint once queued.
        poll = sol
            && (!present(&d["paid"])
                || (separate
                    && d["receipt"]["scoring"] == 3
                    && (!present(&d["digest"])
                        || (d["trophyQueued"] != true && !present(&d["trophy"])))));
        if d["forfeit"] == true {
            write!(
                body,
                "<p>{} ran out of time.</p>",
                text(&players[1 - i]["name"])
            )
            .unwrap();
        }
        if sol {
            let name = text(&players[i]["name"]);
            write!(
                body,
                r#"<p class="duelWin"><strong>{name} wins {prize} SOL</strong><small>{} in a row for {name}</small></p>"#,
                n(&d["streak"])
            )
            .unwrap();
            if present(&d["crowned"]) {
                write!(body, "<p>{} takes the crown!</p>", text(&d["crowned"])).unwrap();
            }
            if present(&d["paid"]) {
                body.push_str(&receipt(&d["paid"]));
            } else if separate && n(&d["time"]) < n(&funding_end) {
                end = &funding_end;
                body.push_str("<p>Payout starts automatically when the clock hits zero.</p>");
            } else if separate {
                body.push_str(if retrying {
                    "<p>Retrying payout automatically…</p>"
                } else {
                    "<p>Sending winnings automatically…</p>"
                });
            } else if d["claimPending"] == true {
                body.push_str(if retrying {
                    "<p>Retrying the signed claim. No need to sign again.</p>"
                } else {
                    "<p>Confirming on Mainnet…</p>"
                });
            } else if winner == seat {
                body.push_str(r#"<p class="note">Sign to collect. You pay the network fee.</p>"#);
                button("claim", &format!("Claim {prize} SOL"), "play");
            } else {
                body.push_str("<p>Waiting for the winner to claim.</p>");
            }
        }
        if !sol {
            button("free", "New duel", "small alt");
        }
    } else if separate && matches!(phase, "closed" | "expired") {
        body.push_str("<p>Match closed. Any paid entries are refunded automatically.</p>");
        poll = false;
    } else if phase == "closed" {
        body.push_str("<p>Entry closed. No duel funded.</p>");
        poll = false;
    } else if signing && separate {
        end = &funding_end;
        if d["claimPending"] == true || n(&d["time"]) >= n(&funding_end) {
            body.push_str("<p>Checking final payments…</p>");
        } else if d["recovered"] == true {
            body.push_str("<p>Return to the browser where you entered.</p>");
        } else if can_pay(d) {
            body.push_str(r#"<p class="note">Network fees apply. If your rival skips payment, your stake returns automatically.</p>"#);
            body.push_str(&split_details(terms));
            button("approve", &format!("Pay {entry} SOL"), "play");
        } else if seat.is_some_and(|i| d["entryStates"][i] == "paid") {
            body.push_str("<p>Waiting for your rival’s payment…</p>");
        } else if retrying {
            body.push_str("<p>Checking your payment again…</p>");
        } else {
            body.push_str("<p>Play starts when both payments confirm.</p>");
        }
    } else if signing {
        if d["fundingRenewed"] == true {
            body.push_str("<p><strong>Previous approval expired.</strong> Both players need to sign the new transaction.</p>");
        }
        body.push_str("<p>Both players sign one deposit. Host pays the network fee.</p>");
        body.push_str(&details(terms));
        if d["signed"] == true {
            body.push_str("<p>Signed. Waiting for the other player.</p>");
        } else {
            if x["hidden"] == true {
                body.push_str("<p>Return to this tab and tap Approve to sign your entry.</p>");
            }
            button("approve", &format!("Approve {entry} SOL"), "play");
        }
        end = &d["expires"];
    } else if phase == "confirm" {
        body.push_str(if retrying {
            "<p>Both players signed. Retrying the deposit on Mainnet. No need to sign again.</p>"
        } else {
            "<p>Confirming both entries on Mainnet…</p>"
        });
    } else if d["recovered"] == true && phase == "play" {
        body.push_str(if separate {
            "<p>Play in the browser where you entered.</p>"
        } else {
            "<p>Entry confirmed. Play in the browser where you entered. You can claim or refund here when eligible.</p>"
        });
        end = &d["deadline"];
    } else if seat.is_some() && (!d["seed"].is_null() || !d["turn"].is_null()) {
        if extra {
            body.push_str("<p>One pitch each.</p>");
            button("play", "Next pitch", "play");
        } else {
            body.push_str("<p>Six pitches. Most feet wins.</p>");
            button("play", "Play round", "play");
            let rival = &players[1 - seat.unwrap_or_default()];
            if rival["ready"] == true {
                target = rival["score"]["feet"].clone();
            }
        }
        end = &d["deadline"];
    } else if seat == Some(0) && players.as_array().is_some_and(|p| p.len() == 1) {
        if d["direct"] == true {
            write!(
                body,
                "<p>Challenge sent to <strong>{}</strong>.</p>",
                text(&d["targetName"])
            )
            .unwrap();
        } else if d["bid"] == true {
            body.push_str("<p>Bid sent. Waiting for the king…</p>");
        } else if queued {
            body.push_str("<p>Searching for a rival…</p>");
        } else {
            if d["linkOnly"] == true {
                body.push_str("<p>Send this private link to a friend.</p>");
            } else if sol {
                body.push_str("<p>Open duel. First to join gets the seat.</p>");
            } else {
                body.push_str("<p>Share this link within 24 hours.</p>");
            }
            body.push_str(r#"<input aria-label="Challenge link" readonly>"#);
            button("copy", "Copy invite", "play");
        }
        if sol {
            end = &d["expires"];
        }
    } else {
        body.push_str("<p>Waiting for the other player…</p>");
        end = &d["deadline"];
    }
    let mut deposited = present(&d["payment"]);
    let mut payment_links = String::new();
    if separate && seat.is_some() {
        for i in 0..2 {
            let payment = &d["entryPayments"][i];
            if d["entryStates"][i] == "paid" && present(payment) {
                deposited = true;
                let owner = if seat == Some(i) { "Your" } else { "Rival’s" };
                write!(payment_links,r#"<a target="_blank" rel="noopener" href="https://explorer.solana.com/tx/{}">{owner} payment ↗</a>"#,text(payment)).unwrap();
            }
        }
    } else if sol && seat.is_some() && deposited {
        write!(body, r#"<p class="note"><a target="_blank" rel="noopener" href="https://explorer.solana.com/tx/{}">View confirmed deposit ↗</a></p>"#, text(&d["payment"])).unwrap();
    }
    if sol
        && seat.is_some()
        && present(&d["escrow"])
        && deposited
        && phase != "closed"
        && !present(&d["paid"])
        && !present(&d["refunded"])
    {
        write!(payment_links,r#"<a target="_blank" rel="noopener" href="https://explorer.solana.com/address/{}">Match escrow ↗</a>"#,text(&d["escrow"])).unwrap();
        if !refund && !separate {
            write!(
                body,
                "<p>Claim by {}. After that, both entries are refundable.</p>",
                text(&x["refundDate"])
            )
            .unwrap();
        }
    }
    if !payment_links.is_empty() {
        write!(body, r#"<details class="paymentLinks"><summary>Payment receipts</summary><div>{payment_links}</div></details>"#).unwrap();
    }
    if sol && open && seat.is_some() {
        body.push_str(if separate {
            r#"<p class="note">Stay here to pay once matched.</p>"#
        } else {
            r#"<p class="note">No SOL deposited. Both players must join and sign.</p>"#
        });
    }
    if !end.is_null() {
        let label = if separate && (signing || winner.is_some()) {
            "Funding closes in"
        } else if signing {
            "Match closes in"
        } else if d["deadline"].is_null() {
            "Offer expires in"
        } else if seat.is_some_and(|i| players[i]["ready"] == true) {
            "Rival has"
        } else {
            "Reply within"
        };
        write!(
            body,
            r#"<p class="note roomClock">{label} <time></time></p>"#
        )
        .unwrap();
    }
    if seat.is_some() && ((signing && !separate) || open) {
        button(
            "cancel",
            if open && queued {
                "Leave queue"
            } else {
                "Cancel entry"
            },
            "small",
        );
    }
    button("refresh", "Refresh", "small");
    button("board", "Back to hill", "small");
    let period = if !poll
        || (seat.is_none() && (sol || !players.as_array().is_some_and(|p| p.len() == 1)))
    {
        0
    } else if separate && present(&d["paid"]) {
        15000
    } else if phase == "confirm"
        || (signing
            && d["entryStates"]
                .as_array()
                .is_some_and(|states| states.iter().any(|s| s == "pending")))
    {
        2000
    } else if open || signing || phase == "play" || (!sol && winner.is_none()) {
        1500
    } else {
        5500
    };
    let valid = valid_intent(d, intent);
    let consume = valid
        && intent["approved"] != true
        && signing
        && d["signed"] != true
        && if separate {
            can_pay(d) && d["claimPending"] != true && n(&d["time"]) < n(&funding_end)
        } else {
            present(&d["entry"])
        };
    json!({"title":title,"body":body,"buttons":buttons,"period":period,"end":end,"target":target,
        "retain":valid&&!consume,"prompt":consume&&x["hidden"]!=true})
}

pub fn dispatch(action: &str, x: V) -> Result<V, String> {
    Ok(match action {
        "rooms.route" => route(&x),
        "rooms.show" => room(&x),
        "rooms.navigation" => menu::navigation(&x),
        "rooms.changed" => json!(menu::changed(&x)),
        "rooms.fight" => menu::fight(&x)?,
        "rooms.configure" => menu::configure(&x),
        "rooms.rules" if split(&x) => json!(menu::rules_page(n(&x["stake"]), true)),
        "rooms.rules" => json!(menu::rules_page(n(&x), false)),
        "rooms.payouts" => json!(payouts(&x)),

        _ => return Err("Unknown room operation.".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request() -> V {
        json!({"data":{"id":"room1","mode":"sol","phase":"sign","seat":0,"entry":"tx","terms":rules::terms(rules::MIN),
            "players":[{"name":"<Alice>","wallet":"mywallet"},{"name":"Bob","wallet":"other"}]},
            "intent":{"id":"room1","stake":rules::MIN,"wallet":"mywallet"}})
    }
    #[test]
    fn prompting_requires_a_local_matching_intent_and_consumes_it_once() {
        let mut x = request();
        let plan = room(&x);
        assert_eq!(plan["prompt"], true);
        assert_eq!(plan["retain"], false);
        assert!(!plan["body"].as_str().unwrap().contains("<Alice>"));
        x["hidden"] = true.into();
        assert_eq!(room(&x)["prompt"], false);
        assert_eq!(room(&x)["retain"], false);
        x["hidden"] = false.into();
        for key in ["id", "stake", "wallet"] {
            let mut stale = x.clone();
            stale["intent"][key] = V::Null;
            assert_eq!(room(&stale)["prompt"], false);
        }
        x["intent"] = V::Null;
        assert_eq!(room(&x)["prompt"], false);
    }
    #[test]
    fn only_approved_fresh_entries_start_automatically() {
        let mut x = request();
        x["data"]["round"] = 0.into();
        x["data"]["turn"] = json!({"index":0});
        x["data"]["phase"] = "play".into();
        assert_eq!(route(&x), "room");
        x["intent"]["approved"] = true.into();
        assert_eq!(route(&x), "begin");
        x["previous"] = x["data"].clone();
        x["data"]["time"] = 9000.into();
        assert_eq!(route(&x), "idle");
        x["data"]["turn"]["index"] = 1.into();
        assert_eq!(route(&x), "room");
    }
    #[test]
    fn closed_wallet_claim_window_allows_only_refund() {
        let mut x = request();
        x["data"]["winner"] = 0.into();
        x["data"]["phase"] = "final".into();
        x["data"]["canRefund"] = true.into();
        let plan = room(&x);
        assert_eq!(plan["title"], "REFUND READY");
        assert_eq!(plan["buttons"][0][1], "Refund both");
        assert_eq!(plan["prompt"], false);
    }
}
