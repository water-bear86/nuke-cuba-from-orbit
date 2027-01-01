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
        "splitProgram",
        "king",
        "own",
        "bids",
        "incoming",
        "leaders",
        "latest",
        "enabled",
        "feeWallet",
    ];
    shared.iter().any(|&k| previous[k] != fresh[k])
        || previous["me"]["id"] != fresh["me"]["id"]
        || ["onlineCount", "rivals", "open"]
            .iter()
            .any(|&k| previous[k] != fresh[k])
}

pub(super) fn fight(x: &V) -> Result<V, String> {
    let info = &x["info"];
    let data = &x["dataset"];
    match x["button"].as_str() {
        Some("quickConnect") => return Ok(json!({"action":"connect"})),
        Some("quickDisconnect") => return Ok(json!({"action":"disconnect"})),
        Some("createLink") => return Ok(json!({"action":"link"})),
        Some("quickPost") => return Ok(json!({"action":"create"})),
        _ => {}
    }
    if data["decline"].is_string() {
        return Ok(json!({"action":"decline","id":data["decline"]}));
    }
    if let Some(id) = data["room"].as_str() {
        if let Some(room) = rows(&info["own"]).iter().find(|r| r["id"] == id) {
            if room["phase"] == "sign"
                && room["signed"] == false
                && can_pay(room)
                && info["session"]["wallet"].is_string()
                && seat(room).is_some()
                && rules::valid(n(&room["terms"]["entry"]))
            {
                return Ok(json!({"action":"resumeEntry","room":room}));
            }
        }
        if rows(&info["own"])
            .iter()
            .chain(rows(&info["latest"]))
            .any(|r| r["id"] == id)
        {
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
        "RANKED · 3% FEE"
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
    write!(body, r#"</div><p class="hillNote">{description}</p>"#).unwrap();
    body
}

pub(super) fn navigation(x: &V) -> V {
    let info = &x["info"];
    let mut buttons = Vec::new();
    if !rows(&info["latest"]).is_empty() {
        buttons.push(json!(["receipts", "Receipts"]));
    }
    if present(&x["last"])
        && !rows(&info["own"])
            .iter()
            .chain(rows(&info["latest"]))
            .any(|r| r["id"] == x["last"])
    {
        buttons.push(json!(["last", "Last duel"]));
    }
    buttons.push(json!(["free", "Free 1v1"]));
    buttons.push(json!(["practice", "Practice"]));
    buttons.push(json!(["rules", "Rules"]));
    json!({"body":hill(info,n(&x["stake"])),"buttons":buttons})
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
        if split(r) {
            body.push_str(r#"<p class="note">Pay your entry once. Play starts when both payments confirm. The house takes 3% of the combined entries.</p>"#);
            write!(body,r#"<details class="payoutRules"><summary>Payout rules</summary><p>{}</p></details>"#,split_payouts(&r["terms"])).unwrap();
        } else {
            body.push_str(r#"<p class="note">We check both SOL balances before entry. Both players sign one escrow deposit. The server calls the winner. Claim within 24 hours of matchup or both stakes become refundable. Host pays the entry network fee. Winner pays the claim network fee.</p>"#);
            body.push_str(&details(&r["terms"]));
        }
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

pub(super) fn rules_page(stake: u64, separate: bool) -> String {
    let payment = if separate {
        "Each player makes a separate escrow payment. Funding closes five minutes after matching."
    } else {
        "Both players sign one escrow deposit."
    };
    let settlement = if separate {
        "Winnings and refunds go directly to the original wallets."
    } else {
        "Claim within 24 hours of matchup. After that, only refunds are available."
    };
    format!(
        r#"<div class="lineup">
      <p>Same bat, same six pitches. Uncaught hits count in feet. Equal score? One pitch each until someone wins.</p>
      <p>After the first player posts a score, the other has five minutes to reply or forfeits.</p>
      <p><strong>Battleboard</strong><br>Connect your wallet to go online. Sign in once per 12-hour session, then pick a rival or use Find match to pair with another player at your entry. Create link keeps your match off the board. The first eligible player with the link can join. You can decline a direct challenge. Unanswered offers expire after five minutes.</p>
      <p><strong>Ranked · Mainnet only</strong><br>Pick 0.01 to 5 SOL. Your opponent matches that entry. The challenger sets the price of a seat bid. The king can accept or pass. {payment}</p>
      <p>The server times each swing and calls the winner. Lag can affect hits. {settlement}</p>
      <p>The longest active winning streak holds the crown. A loss or forfeit resets your streak. Equal streaks go to whoever got there first.</p>
      <p class="note">Every ranked win counts once at any stake. Sitting out and free games leave your streak intact.</p>
      <p class="ruleEnd">{}</p>
    </div>"#,
        if separate {
            split_payouts(&rules::terms(stake))
        } else {
            payouts(&rules::terms(stake))
        }
    )
}
