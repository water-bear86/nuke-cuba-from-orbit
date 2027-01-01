//! Battleboard view for the browser. Only validated hex IDs become attributes.
//! All names, including wallet abbreviations and aria text, are escaped.
use crate::rules;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fmt::Write as _;

const KING_ICON: &str = r##"<svg class="bbBadge" viewBox="0 0 18 16" role="img" aria-label="King"><path fill="#f0801f" d="M2 5h14v6h-2v4H4v-4H2z"/><path fill="#ffdb3f" d="M0 3h2v2h2v2h2V5h2V1h2v4h2v2h2V5h2V3h2v6h-2v2H2V9H0zM4 12h10v2H4z"/><path fill="#fff8ad" d="M0 2h2v2H0zM8 0h2v2H8zM16 2h2v2h-2z"/><path fill="#f24b42" d="M8 7h2v2H8z"/></svg>"##;
const MAX_SAFE: u64 = (1u64 << 53) - 1;

fn escape(s: &str) -> String {
    let mut result = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => result.push_str("&amp;"),
            '<' => result.push_str("&lt;"),
            '>' => result.push_str("&gt;"),
            '"' => result.push_str("&quot;"),
            '\'' => result.push_str("&#39;"),
            other => result.push(other),
        }
    }
    result
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn count(v: &Value) -> u64 {
    v.as_u64().filter(|n| *n <= MAX_SAFE).unwrap_or_default()
}
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|b| b.is_ascii_hexdigit())
}

// Keep the first position but last value for a repeated offer. A throne bid
// may occur in both the player's inbox and the seat-bid feed.
fn unique<'a>(source: impl Iterator<Item = &'a Value>, now: Option<u64>) -> Vec<&'a Value> {
    let mut positions = HashMap::new();
    let mut result = Vec::new();
    for row in source {
        let id = text(&row["id"]);
        if !valid_id(id) {
            continue;
        }
        if let Some(&index) = positions.get(id) {
            result[index] = row
        } else {
            positions.insert(id, result.len());
            result.push(row)
        }
    }
    if let Some(now) = now {
        result.retain(|r| {
            let end = count(&r["expires"]);
            end == 0 || end > now
        });
    }
    result
}

fn badge(id: &str, king: bool) -> String {
    if king {
        return KING_ICON.to_string();
    }
    let color = u8::from_str_radix(&id[id.len().saturating_sub(2)..], 16).unwrap_or_default() % 5;
    format!(
        r##"<svg class="bbBadge cap{color}" viewBox="0 0 18 16" aria-hidden="true"><path fill="currentColor" d="M6 1h3v2h3v2h2v5h3v2H8v2H1V7h1V5h2V3h2z"/><path fill="#000041" opacity=".42" d="M1 8h2V5h2v5H4v2h4v2H1zM8 10h9v2H8z"/><path fill="#fffbea" d="M8 5h3v3H8zM5 9h9v1H5z"/></svg>"##
    )
}

fn button(kind: &str, id: &str, label: &str, detail: &str) -> String {
    let detail = escape(detail);
    format!(
        r#"<button type="button" data-{kind}="{id}" aria-label="{label} {detail}">{label}</button>"#
    )
}

fn clock(end: u64, now: u64) -> String {
    let seconds = end.saturating_sub(now).div_ceil(1000);
    format!("{}:{:02}", seconds / 60, seconds % 60)
}

fn streak(n: &Value) -> String {
    match count(n) {
        0 => "No streak".into(),
        k => format!("{k} in a row"),
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Group {
    Settlement,
    Own,
    Incoming,
    Public,
    Rivals,
}

struct Board {
    enabled: bool,
    busy: bool,
    now: u64,
    stake: u64,
    king_id: String,
}

impl Board {
    fn challenge(&self, kind: &str, id: &str, label: &str, name: &str) -> String {
        let selected = rules::format(self.stake);
        let name = escape(name);
        format!(
            r#"<button type="button" data-{kind}="{id}" title="{label} {name}">{label}<span class="bbChallengeStake">{selected} SOL</span></button>"#
        )
    }

    fn offer(&self, r: &Value, group: Group) -> String {
        let id = text(&r["id"]);
        let mine = matches!(group, Group::Own | Group::Settlement);
        let invite = group == Group::Incoming;
        let bid = r["bid"] == true;
        let host = text(&r["names"][0]);
        let name = if mine {
            let other = if r["seat"] == 1 { 0 } else { 1 };
            [text(&r["names"][other]), text(&r["targetName"])]
                .into_iter()
                .find(|s| !s.is_empty())
                .unwrap_or(if bid {
                    "King"
                } else if r["linkOnly"] == true {
                    "Invite link"
                } else {
                    "Open to all"
                })
        } else if host.is_empty() {
            "Player"
        } else {
            host
        };
        let phase = text(&r["phase"]);
        let split = r["splitProgram"].is_string();
        let seat = usize::from(r["seat"] == 1);
        let own_state = text(&r["entryStates"][seat]);
        let rival_state = text(&r["entryStates"][1 - seat]);
        let settlement = text(&r["settlement"]);
        let amount_key = if settlement == "claim" {
            "prize"
        } else {
            "entry"
        };
        let amount = format!("{} SOL", rules::format(count(&r["terms"][amount_key])));
        let subtitle = if group == Group::Settlement {
            match settlement {
                _ if split && phase == "expired" => "Refund pending",
                _ if split => "Payout pending",
                "refund" => "Refund ready",
                "claim" => "Winnings ready",
                _ => "Confirming",
            }
            .into()
        } else if mine {
            match phase {
                "sign" if split && own_state == "paid" => "Waiting for rival",
                "sign" if split && own_state == "pending" => "Confirming",
                "sign" if split && rival_state == "paid" => "Rival paid",
                "sign" if split => "Matched",
                "sign" if r["signed"] == true => "Waiting for rival",
                "sign" if r["fundingRenewed"] == true => "Sign again",
                "sign" if r["otherSigned"] == true => "Rival signed",
                "sign" if r["signed"] == false => "Matched",
                "sign" => "Sign entry",
                "confirm" => "Confirming",
                "play" if r["recovered"] == true => "Original browser only",
                "play" if r["ready"] == true => "Waiting for rival",
                "play" => "Ready to play",
                _ => "Waiting",
            }
            .into()
        } else if bid {
            format!("Seat bid · {}", streak(&r["streak"]))
        } else {
            streak(&r["streak"])
        };
        let mut controls = if group == Group::Own
            && phase == "sign"
            && r["signed"] == false
            && (!split || (own_state == "unpaid" && r["recovered"] != true))
        {
            button(
                "room",
                id,
                if split { "Pay entry" } else { "Sign entry" },
                &format!("{name} at {amount}"),
            )
        } else if group == Group::Own
            && split
            && phase == "play"
            && r["recovered"] != true
            && r["ready"] != true
        {
            button("room", id, "Play", name)
        } else if mine {
            button("room", id, "View", name)
        } else if !self.enabled {
            "Closed".into()
        } else if self.busy {
            "Busy".into()
        } else {
            button(
                "room",
                id,
                if invite { "Accept" } else { "Join" },
                &format!("{name} at {amount}"),
            )
        };
        if invite && self.enabled {
            controls.push_str(&button("decline", id, "Pass", name));
        }
        let mut expiry = String::new();
        if let Some(end) = r["expires"]
            .as_u64()
            .filter(|n| *n <= MAX_SAFE && (!mine || matches!(phase, "open" | "sign")))
        {
            let remaining = clock(end, self.now);
            expiry = format!(r#"<time data-expires="{end}">{remaining}</time>"#);
        }
        let badge = badge(id, r["king"] == true || mine && bid);
        let name = escape(name);
        format!(
            r#"<li class="bbRow"><div class="bbWho">{badge}<div><b>{name}</b><small>{subtitle}</small></div></div><div class="bbStake">{amount}{expiry}</div><div class="bbMove">{controls}</div></li>"#
        )
    }

    fn rival(&self, r: &Value) -> String {
        let king_id = self.king_id.as_str();
        let id = text(&r["id"]);
        let name = text(&r["name"]);
        let king = r["king"] == true || id == king_id;
        let icon = badge(id, king);
        let class = if king { " bbKing" } else { "" };
        let streak = streak(&r["streak"]);
        let controls = if r["busy"] == true {
            "In game".into()
        } else if self.busy {
            "Busy".into()
        } else if !self.enabled {
            "Closed".into()
        } else if king && valid_id(king_id) {
            self.challenge("king", king_id, "Challenge king", name)
        } else {
            self.challenge("rival", id, "Challenge", name)
        };
        let name = escape(name);
        format!(
            r#"<li class="bbRow bbRival{class}"><div class="bbWho">{icon}<div><b>{name}</b><small>{streak}</small></div></div><div class="bbMove">{controls}</div></li>"#
        )
    }

    fn section(&self, html: &mut String, group: Group, rows: &[&Value]) {
        if rows.is_empty() {
            return;
        }
        let (title, class) = match group {
            Group::Settlement => ("Your escrow", "bbSettlements"),
            Group::Own => ("Your match", "bbMine"),
            Group::Incoming => ("Incoming", "bbInbox"),
            Group::Public => ("Open duels", "bbPublic"),
            Group::Rivals => ("Rivals", "bbPlayers"),
        };
        write!(
            html,
            r#"<section class="bbGroup {class}"><h3>{title} <span>{}</span></h3><ul>"#,
            rows.len()
        )
        .unwrap();
        for row in rows {
            let content = if group == Group::Rivals {
                self.rival(row)
            } else {
                self.offer(row, group)
            };
            html.push_str(&content);
        }
        html.push_str("</ul></section>");
    }

    fn controls(&self, html: &mut String, session: &Value) {
        if !self.enabled && !session.is_object() {
            html.push_str(r#"<div class="nameSlot"></div>"#);
            return;
        }
        html.push_str(r#"<div class="bbQuick"><div class="bbAccess">"#);
        if session.is_object() {
            let name = escape(text(&session["name"]));
            let wallet = text(&session["wallet"]);
            let prefix = escape(&wallet.chars().take(4).collect::<String>());
            let suffix = escape(
                &wallet
                    .chars()
                    .skip(wallet.chars().count().saturating_sub(4))
                    .collect::<String>(),
            );
            write!(html,r#"<div class="bbIdentity"><b>{name}</b><code>{prefix}…{suffix}</code></div><button type="button" id="quickDisconnect">Sign out</button></div>"#).unwrap();
        } else {
            html.push_str(r#"<div class="nameSlot"></div><select id="boardWallet" aria-label="Solana wallet" hidden></select><button type="button" id="quickConnect">Connect wallet</button></div><select id="boardAccount" aria-label="Player account" hidden></select><small id="accountHelp" hidden></small>"#);
        }
        if self.enabled && !self.busy {
            html.push_str(r#"<div class="bbChallenge"><button type="button" id="quickPost">Find match</button><button type="button" id="createLink">Create link</button></div>"#);
        }
        html.push_str(r#"<div id="boardStatus" role="status"></div></div>"#);
    }
}

fn render(info: &Value) -> String {
    let now = count(&info["time"]);
    let own = unique(rows(&info["own"]).iter(), None);
    let settlements = unique(
        rows(&info["latest"])
            .iter()
            .filter(|r| matches!(text(&r["settlement"]), "claim" | "refund" | "pending")),
        None,
    );
    let mut rivals = unique(rows(&info["rivals"]).iter(), None);
    let incoming = unique(
        rows(&info["incoming"]).iter().chain(rows(&info["bids"])),
        Some(now),
    );
    let open = unique(rows(&info["open"]).iter(), Some(now));
    let stake = info["stake"]
        .as_u64()
        .filter(|v| rules::valid(*v))
        .unwrap_or(rules::DEFAULT);
    let board = Board {
        enabled: info["enabled"] == true && info["session"]["recoveryOnly"] != true,
        busy: !own.is_empty(),
        now,
        stake,
        king_id: text(&info["king"]["id"]).into(),
    };
    let king = &info["king"];
    let online = if info["onlineCount"].is_number() {
        format!("{} online", count(&info["onlineCount"]))
    } else {
        format!(
            "{} rival{} online",
            rivals.len(),
            if rivals.len() == 1 { "" } else { "s" }
        )
    };
    // A standing king can receive a seat bid while offline. If online, use
    // their existing row so there is only one way to challenge the king.
    if board.enabled
        && !board.busy
        && valid_id(&board.king_id)
        && king["mine"] != true
        && !rivals.iter().any(|p| p["king"] == true)
    {
        rivals.insert(0, king);
    }
    let mut html = String::new();
    board.controls(&mut html, &info["session"]);
    write!(html, r#"<section class="battleboard" aria-label="Battleboard"><div class="bbTop"><h3>Battleboard</h3><span class="bbOnline">{online}</span></div>"#).unwrap();
    board.section(&mut html, Group::Own, &own);
    board.section(&mut html, Group::Incoming, &incoming);
    board.section(&mut html, Group::Settlement, &settlements);
    board.section(&mut html, Group::Public, &open);
    board.section(&mut html, Group::Rivals, &rivals);
    if settlements.is_empty()
        && own.is_empty()
        && incoming.is_empty()
        && open.is_empty()
        && rivals.is_empty()
    {
        let prompt = if board.enabled {
            "No open duels yet."
        } else {
            "Free duels are open."
        };
        write!(html, r#"<p class="bbEmpty">{prompt}</p>"#).unwrap();
    }
    html.push_str("</section>");
    html
}

pub fn dispatch(action: &str, args: Value) -> Result<Value, String> {
    Ok(match action {
        "board.render" => json!(render(&args)),
        "board.clock" => json!(clock(count(&args["expires"]), count(&args["now"]))),
        "board.tick" => {
            let now = count(&args["now"]);
            Value::Array(
                rows(&args["ends"])
                    .iter()
                    .map(|v| {
                        let end = count(v);
                        json!({"label":clock(end,now),"expired":end<=now})
                    })
                    .collect(),
            )
        }
        "board.stake" => json!(args
            .as_u64()
            .filter(|n| rules::valid(*n))
            .map(|n| format!("{} SOL", rules::format(n)))
            .unwrap_or_default()),
        _ => return Err("Unknown board command".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn board_only_uses_public_fields() {
        let page = render(&json!({
            "enabled":true,"session":{"wallet":"<abcDEADBEEFend>","name":"<b>"},
            "rivals":[{"id":"abc","name":"\"><svg onload='test'>"},{"id":"evil\"","name":"BADID"}],
            "king":{"id":"ab","name":"<&\"'"},"nonce":"SECRET"
        }));
        for invalid in ["<svg onload", "BADID", "SECRET", "DEADBEEF"] {
            assert!(!page.contains(invalid));
        }
        assert!(page.contains("&lt;&amp;&quot;&#39;"));
    }
    #[test]
    fn one_active_offer_per_inbox() {
        let offer = json!({"id":"aaa","terms":{"entry":10000000},"expires":2000});
        let page = render(
            &json!({"time":1000,"enabled":true,"incoming":[offer],"bids":[offer],"open":[{"id":"bbb","expires":1000}]}),
        );
        assert_eq!(page.matches("data-room=").count(), 1);
        assert!(page.contains("data-decline=\"aaa\""));
        assert!(!page.contains("bbPublic"));
        assert_eq!(clock(60001, 0), "1:01");
        assert_eq!(clock(999, 1000), "0:00");
    }
}
