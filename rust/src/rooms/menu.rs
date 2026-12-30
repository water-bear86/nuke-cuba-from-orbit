use super::*;

const WALLET_PICKER: &str = r#"<select id="boardWallet" aria-label="Solana wallet" hidden></select><select id="boardAccount" aria-label="Player account" hidden></select><small id="accountHelp" hidden></small>"#;

fn rows(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}

pub(super) fn changed(x: &V) -> bool {
    let previous = &x["previous"];
    let fresh = &x["fresh"];
    let shared = [
        "session",
        "king",
        "own",
        "bids",
        "incoming",
        "leaders",
        "latest",
        "enabled",
        "feeWallet",
    ];
    let board = ["onlineCount", "rivals", "open"];
    shared.iter().any(|&k| previous[k] != fresh[k])
        || (x["hill"] != true
            && (previous["me"]["id"] != fresh["me"]["id"]
                || board.iter().any(|&k| previous[k] != fresh[k])))
}

pub(super) fn fight(x: &V) -> Result<V, String> {
    let info = &x["info"];
    let data = &x["dataset"];
    match x["button"].as_str() {
        Some("quickConnect") => return Ok(json!({"action":"connect"})),
        Some("quickDisconnect") => return Ok(json!({"action":"disconnect"})),
        Some("quickPost") => return Ok(json!({"action":"create"})),
        _ => {}
    }
    if data["decline"].is_string() {
        return Ok(json!({"action":"decline","id":data["decline"]}));
    }
    if let Some(id) = data["room"].as_str() {
        if rows(&info["own"]).iter().any(|r| r["id"] == id) {
            return Ok(json!({"action":"open","id":id}));
        }
        let room = ["incoming", "bids", "open"]
            .iter()
            .flat_map(|&k| rows(&info[k]))
            .find(|r| r["id"] == id)
            .ok_or("That offer has ended.")?;
        return Ok(json!({"action":"join","room":room}));
    }
    if data["king"].is_string() && info["king"]["id"] == data["king"] {
        return Ok(json!({"action":"bid"}));
    }
    if let Some(id) = data["rival"].as_str() {
        let target = rows(&info["rivals"])
            .iter()
            .find(|r| r["id"] == id && r["busy"] != true)
            .ok_or("That player is unavailable.")?;
        return Ok(json!({"action":"challenge","target":target}));
    }
    Err("That offer has ended.".to_owned())
}

fn picker(stake: u64) -> String {
    let mut buttons = String::new();
    for n in rules::PRESETS {
        write!(
            buttons,
            r#"<button type="button" data-stake="{n}">{}</button>"#,
            rules::format(n)
        )
        .unwrap();
    }
    format!(
        r#"<div class="stakes"><div class="pickLabel" aria-live="polite">Entry <strong>{} SOL</strong></div>
        <div class="pickGrid" role="group" aria-label="Entry in SOL">{buttons}<button type="button" data-stake="custom">Custom</button></div>
        <label class="customSize" hidden>Custom SOL <input inputmode="decimal" placeholder="0.01 to 5" autocomplete="off" aria-describedby="stakeHelp"></label>
        <div id="stakeHelp" role="status" hidden>Enter 0.01 to 5 SOL, up to 4 decimals.</div></div>"#,
        rules::format(stake)
    )
}

fn hill(info: &V, stake: u64) -> String {
    let king = &info["king"];
    let (name, streak) = if king.is_null() {
        ("VACANT".into(), "OPEN".into())
    } else {
        (
            text(&king["name"]),
            format!("{} IN A ROW", n(&king["streak"])),
        )
    };
    let label = if info["enabled"] == true {
        "RANKED"
    } else {
        "ENTRIES CLOSED"
    };
    let mut body = format!(
        r##"<div class="lineup throne">
    <img class="hillBanner" src="hill.webp" width="1440" height="480" alt="Umpire Toly and a red Lada on a hill above Havana at sunset">
    <div class="champ"><svg aria-hidden="true"><use href="#cup"/></svg><strong>{name}</strong><b>{streak}</b></div>
    {}<div class="note">SOLANA MAINNET · {label}</div>"##,
        picker(stake)
    );
    for (i, player) in rows(&info["leaders"]).iter().take(3).enumerate() {
        let star = if player["king"] == true { " ★" } else { "" };
        write!(
            body,
            r#"<div class="stat"><span>{}. {}{star}</span><b>{} straight</b></div>"#,
            i + 1,
            text(&player["name"]),
            n(&player["streak"])
        )
        .unwrap();
    }
    let description = if king["mine"] == true {
        "You hold the crown. Keep winning or sit tight."
    } else {
        "Longest win streak takes the crown. One loss resets it."
    };
    write!(
        body,
        r#"</div><p>{description}</p><div class="nameSlot"></div>"#
    )
    .unwrap();
    if info["enabled"] == true && info["session"].is_null() && rows(&info["own"]).is_empty() {
        body.push_str(WALLET_PICKER);
    }
    body
}

pub(super) fn navigation(x: &V) -> V {
    let info = &x["info"];
    let own = rows(&info["own"]);
    let king = &info["king"];
    let is_hill = x["hill"] == true;
    let mut buttons = Vec::new();
    if is_hill {
        let count = rows(&info["incoming"]).len();
        let notice = if count > 0 {
            format!(" ({count} new)")
        } else {
            String::new()
        };
        buttons.push(json!(["board", format!("Battleboard{notice}"), "play"]));
    }
    if !own.is_empty() {
        buttons.push(json!([
            "own",
            "Your match",
            if is_hill { "small alt" } else { "play" }
        ]));
    } else if is_hill {
        if info["enabled"] == true {
            buttons.push(json!(["host", "Host duel", "small alt"]));
            if !king.is_null() && king["mine"] != true {
                buttons.push(json!(["bid", "Challenge king", "small alt"]));
            }
        }
        let bids = rows(&info["bids"]).len();
        if bids > 0 {
            buttons.push(json!(["bids", format!("Seat bids ({bids})"), "small alt"]));
        }
    }
    buttons.push(json!(["free", "Free 1v1"]));
    buttons.push(json!(["practice", "Practice"]));
    if !is_hill {
        buttons.push(json!(["hill", "King of the Hill"]));
        buttons.push(json!(["rules", "Rules"]));
    }
    if present(&x["last"]) && (is_hill || !own.iter().any(|r| r["id"] == x["last"])) {
        buttons.push(json!(["last", "Last duel"]));
    }
    if !rows(&info["latest"]).is_empty() {
        buttons.push(json!(["receipts", "Receipts"]));
    }
    if is_hill {
        buttons.push(json!(["rules", "Rules"]));
    }
    json!({"body":if is_hill{hill(info,n(&x["stake"]))}else{String::new()},"buttons":buttons})
}

pub(super) fn configure(x: &V) -> V {
    let r = &x["room"];
    let joining = !r.is_null();
    let sol = r["mode"] == "sol";
    let bid = r["bid"] == true;
    let active = sol && x["signedIn"] == true;
    let player = &r["players"][0];
    let title = if bid {
        "SEAT BATTLE".into()
    } else if joining && !sol {
        format!("BEAT {} FT", n(&player["score"]["feet"]))
    } else {
        "HEAD TO HEAD".into()
    };
    let mut body = String::from(r#"<div class="lineup">"#);
    if joining {
        write!(body, "Challenged by <b>{}</b>", text(&player["name"])).unwrap();
    } else {
        body.push_str("Play first. Send the link to a friend.");
    }
    body.push_str("<p>Six pitches each. Most feet wins. Sudden death on equal scores.</p>");
    if sol {
        body.push_str("<p><strong>SOLANA MAINNET</strong></p>");
        body.push_str(&quote(&r["terms"], false));
        if bid {
            body.push_str("<p>Beat the king to break their streak. The longest active streak gets the crown.</p>");
        }
        body.push_str(r#"<p class="note">We check both SOL balances before entry. Both players sign one escrow deposit. The server calls the winner. Claim within 24 hours of matchup or both stakes become refundable. Host pays the entry network fee. Winner pays the claim network fee.</p>"#);
        body.push_str(&details(&r["terms"]));
        if !active {
            body.push_str(WALLET_PICKER);
        }
    } else {
        body.push_str(r#"<p class="note">Free duel · No wallet · No ranked wins</p>"#);
    }
    body.push_str(r#"</div><p class="nameSlot"></p>"#);
    let mut buttons = Vec::new();
    buttons.push(json!([
        "start",
        if bid {
            "Accept bid"
        } else if sol {
            "Join duel"
        } else {
            "Play round"
        },
        "play"
    ]));
    if r["canAccept"] == true {
        buttons.push(json!(["decline", "Decline"]));
    }
    buttons.push(json!(["back", "Back to hill"]));
    json!({"title":title,"body":body,"buttons":buttons,"name":!active,
        "action":if joining{"join"}else{"create"},"mode":if sol{"sol"}else{"free"}})
}

pub(super) fn rules_page(stake: u64) -> String {
    format!(
        r#"<div class="lineup">
      <p>Same bat, same six pitches. Uncaught hits count in feet. Equal score? One pitch each until someone wins.</p>
      <p>After the first player posts a score, the other has five minutes to reply or forfeits.</p>
      <p><strong>Battleboard</strong><br>Connect your wallet to go online. Sign in once per 12-hour session, then pick a rival or use Find match to pair with another player at your entry. You can decline a direct challenge. Unanswered offers expire after five minutes.</p>
      <p><strong>Ranked · Mainnet only</strong><br>Pick 0.01 to 5 SOL. Your opponent matches that entry. The challenger sets the price of a seat bid. The king can accept or pass. Both players sign one escrow deposit.</p>
      <p>The server times each swing and calls the winner. Lag can affect hits. Claim within 24 hours of matchup. After that, only refunds are available.</p>
      <p>The longest active winning streak holds the crown. A loss or forfeit resets your streak. Equal streaks go to whoever got there first.</p>
      <p class="note">Every ranked win counts once at any stake. Sitting out and free games leave your streak intact.</p>
      <p class="ruleEnd">{}</p>
    </div>"#,
        payouts(&rules::terms(stake))
    )
}
