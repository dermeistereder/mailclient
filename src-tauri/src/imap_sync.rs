//! Abgleich mit dem Mail-Server über IMAP: Ordner, neue Mails, gelesen/ungelesen,
//! gelöschte Mails. Läuft in einem Hintergrund-Thread.

use crate::db::{self, Account, Db};
use crate::{google, mail, secrets, utf7};
use imap::types::{Flag, NameAttribute};
use std::collections::HashMap;
use std::net::TcpStream;

pub type Session = imap::Session<native_tls::TlsStream<TcpStream>>;

/// Wie viele der neuesten Mails beim ersten Abgleich eines Ordners geladen werden.
const INITIAL_INBOX: usize = 1000;
const INITIAL_OTHER: usize = 300;
/// Mails über dieser Größe werden erst beim Öffnen vollständig geladen.
const MAX_EAGER_SIZE: u32 = 3 * 1024 * 1024;
const BATCH: usize = 50;

fn e<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

/// Zugangsdaten eines Kontos: Passwort oder (bei Google-Anmeldung) ein Zugriffstoken.
pub enum Cred {
    Password(String),
    Token(String),
}

impl Cred {
    pub fn secret(&self) -> &str {
        match self {
            Cred::Password(s) | Cred::Token(s) => s,
        }
    }
}

pub fn credentials(acc: &Account) -> Result<Cred, String> {
    let stored = secrets::get_password(acc.id)?;
    if acc.auth_type == "oauth" {
        Ok(Cred::Token(google::access_token(acc.id, &stored)?))
    } else {
        Ok(Cred::Password(stored))
    }
}

struct XOAuth2<'a> {
    user: &'a str,
    token: &'a str,
}

impl imap::Authenticator for XOAuth2<'_> {
    type Response = String;
    fn process(&self, _: &[u8]) -> Self::Response {
        format!("user={}\x01auth=Bearer {}\x01\x01", self.user, self.token)
    }
}

/// Höchstens so lange auf den Verbindungsaufbau bzw. eine Antwort des Servers warten.
const CONNECT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);
const IO_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

fn tcp_connect(host: &str, port: u16) -> Result<TcpStream, String> {
    use std::net::ToSocketAddrs;
    let addrs = (host, port)
        .to_socket_addrs()
        .map_err(|err| format!("Server {host} nicht gefunden: {err}"))?;
    let mut last = String::from("keine Adresse");
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT) {
            Ok(s) => {
                s.set_read_timeout(Some(IO_TIMEOUT)).map_err(e)?;
                s.set_write_timeout(Some(IO_TIMEOUT)).map_err(e)?;
                return Ok(s);
            }
            Err(err) => last = err.to_string(),
        }
    }
    Err(format!("Server {host} antwortet nicht ({last})"))
}

pub fn connect(acc: &Account, cred: &Cred) -> Result<Session, String> {
    let tls = native_tls::TlsConnector::builder().build().map_err(e)?;
    let host = acc.imap_host.as_str();
    let fail = |err: String| format!("Verbindung zu {host} fehlgeschlagen: {err}");
    let tcp = tcp_connect(host, acc.imap_port).map_err(fail)?;
    let client = if acc.imap_security == "starttls" {
        let mut plain = imap::Client::new(tcp);
        plain.read_greeting().map_err(|err| fail(err.to_string()))?;
        plain.secure(host, &tls).map_err(|err| fail(err.to_string()))?
    } else {
        let stream = tls.connect(host, tcp).map_err(|err| fail(err.to_string()))?;
        let mut c = imap::Client::new(stream);
        c.read_greeting().map_err(|err| fail(err.to_string()))?;
        c
    };
    match cred {
        Cred::Password(pw) => client
            .login(&acc.username, pw)
            .map_err(|(err, _)| format!("Anmeldung bei {host} fehlgeschlagen: {err}")),
        Cred::Token(tok) => client
            .authenticate("XOAUTH2", &XOAuth2 { user: &acc.username, token: tok })
            .map_err(|(err, _)| {
                google::forget(acc.id);
                format!("Anmeldung bei {host} fehlgeschlagen: {err}")
            }),
    }
}

pub fn open(db: &Db, account_id: i64) -> Result<(Account, Session), String> {
    let conn = db.conn()?;
    let acc = db::get_account(&conn, account_id)?;
    drop(conn);
    let cred = credentials(&acc)?;
    let s = connect(&acc, &cred)?;
    Ok((acc, s))
}

fn role_for(path: &str, attrs: &[NameAttribute]) -> Option<&'static str> {
    for a in attrs {
        if let NameAttribute::Custom(c) = a {
            match c.to_ascii_lowercase().as_str() {
                "\\sent" => return Some("sent"),
                "\\drafts" => return Some("drafts"),
                "\\trash" => return Some("trash"),
                "\\junk" => return Some("junk"),
                "\\archive" => return Some("archive"),
                "\\all" => return Some("all"),
                _ => {}
            }
        }
    }
    let last = path.rsplit(['/', '.']).next().unwrap_or(path).to_lowercase();
    if path.eq_ignore_ascii_case("INBOX") {
        return Some("inbox");
    }
    match last.as_str() {
        "sent" | "sent items" | "sent messages" | "gesendet" | "gesendete objekte" | "gesendete elemente" => Some("sent"),
        "drafts" | "entwürfe" | "entwurf" => Some("drafts"),
        "trash" | "deleted" | "deleted items" | "deleted messages" | "papierkorb" | "gelöschte objekte" | "gelöschte elemente" => Some("trash"),
        "junk" | "spam" | "junk-e-mail" | "junk e-mail" => Some("junk"),
        "archive" | "archiv" => Some("archive"),
        _ => None,
    }
}

pub fn sync_folders(db: &Db, acc: &Account, s: &mut Session) -> Result<(), String> {
    let names = s.list(None, Some("*")).map_err(e)?;
    let conn = db.conn()?;
    let mut keep = Vec::new();
    for n in names.iter() {
        let raw = n.name();
        let path_decoded = utf7::decode(raw);
        let delim = n.delimiter();
        let display = match delim {
            Some(d) if !d.is_empty() => path_decoded.rsplit(d).next().unwrap_or(&path_decoded).to_string(),
            _ => path_decoded.clone(),
        };
        let display = if raw.eq_ignore_ascii_case("INBOX") { "Posteingang".to_string() } else { display };
        let selectable = !n.attributes().iter().any(|a| matches!(a, NameAttribute::NoSelect));
        let role = role_for(&path_decoded, n.attributes());
        // Gmail: "[Gmail]/Alle Nachrichten" würde jede Mail doppelt laden.
        if role == Some("all") {
            continue;
        }
        let id = db::upsert_folder(&conn, acc.id, raw, &display, delim, role, selectable)?;
        keep.push(id);
    }
    db::remove_missing_folders(&conn, acc.id, &keep)
}

fn flags_of(f: &imap::types::Fetch) -> (bool, bool) {
    let fl = f.flags();
    (
        fl.iter().any(|x| matches!(x, Flag::Seen)),
        fl.iter().any(|x| matches!(x, Flag::Flagged)),
    )
}

fn uid_set(uids: &[u32]) -> String {
    uids.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",")
}

fn store_fetch(db: &Db, acc: &Account, folder_id: i64, fetches: &imap::types::ZeroCopy<Vec<imap::types::Fetch>>, full: bool) -> Result<Vec<i64>, String> {
    let conn = db.conn()?;
    let mut new_ids = Vec::new();
    conn.execute_batch("BEGIN").map_err(e)?;
    for f in fetches.iter() {
        let Some(uid) = f.uid else { continue };
        let raw = if full { f.body() } else { f.header() };
        let Some(raw) = raw else { continue };
        let (seen, flagged) = flags_of(f);
        let date = f.internal_date().map(|d| d.timestamp()).unwrap_or(0);
        let p = mail::parse(raw, uid, date, seen, flagged, full);
        if let Some(id) = db::insert_message(&conn, acc.id, folder_id, &p.msg)? {
            new_ids.push(id);
        }
        for a in p.from.iter() {
            db::remember_contact(&conn, &a.email, &a.name, false, p.msg.date)?;
        }
        // Wem man selbst geschrieben hat, wird bei den Vorschlägen bevorzugt.
        if p.msg.from_addr.eq_ignore_ascii_case(&acc.email) {
            for a in p.to.iter().chain(p.cc.iter()) {
                db::remember_contact(&conn, &a.email, &a.name, true, p.msg.date)?;
            }
        }
    }
    conn.execute_batch("COMMIT").map_err(e)?;
    Ok(new_ids)
}

/// Gleicht einen Ordner ab. Liefert die IDs neu hinzugekommener Mails im Posteingang
/// (nicht beim allerersten Abgleich, damit nicht hunderte Hinweise auf einmal kommen).
pub fn sync_folder(db: &Db, acc: &Account, s: &mut Session, f: &db::FolderSync) -> Result<Vec<i64>, String> {
    let first_sync = f.last_uid == 0;
    let mut new_ids = Vec::new();
    let mb = s.select(&f.path).map_err(e)?;
    let conn = db.conn()?;
    let mut last_uid = f.last_uid;
    if f.uidvalidity.is_some() && mb.uid_validity != f.uidvalidity {
        // Der Server hat die Nummerierung zurückgesetzt: Ordner neu laden.
        db::clear_folder_messages(&conn, f.id)?;
        last_uid = 0;
    }
    drop(conn);

    // 1) Neue Mails
    let mut new_uids: Vec<u32> = if mb.exists == 0 {
        vec![]
    } else if last_uid == 0 {
        let mut all: Vec<u32> = s.uid_search("ALL").map_err(e)?.into_iter().collect();
        all.sort_unstable();
        let max = if f.role.as_deref() == Some("inbox") { INITIAL_INBOX } else { INITIAL_OTHER };
        let start = all.len().saturating_sub(max);
        all[start..].to_vec()
    } else {
        let found = s.uid_search(format!("UID {}:*", last_uid + 1)).map_err(e)?;
        found.into_iter().filter(|u| *u > last_uid).collect()
    };
    new_uids.sort_unstable();
    // Neueste zuerst laden, damit der Posteingang schnell gefüllt ist.
    new_uids.reverse();

    for chunk in new_uids.chunks(BATCH) {
        let sizes = s.uid_fetch(uid_set(chunk), "(UID RFC822.SIZE)").map_err(e)?;
        let mut small = Vec::new();
        let mut big = Vec::new();
        for x in sizes.iter() {
            if let Some(u) = x.uid {
                if x.size.unwrap_or(0) > MAX_EAGER_SIZE { big.push(u) } else { small.push(u) }
            }
        }
        if !small.is_empty() {
            let fx = s
                .uid_fetch(uid_set(&small), "(UID FLAGS INTERNALDATE BODY.PEEK[])")
                .map_err(e)?;
            new_ids.extend(store_fetch(db, acc, f.id, &fx, true)?);
        }
        if !big.is_empty() {
            let fx = s
                .uid_fetch(uid_set(&big), "(UID FLAGS INTERNALDATE BODY.PEEK[HEADER])")
                .map_err(e)?;
            new_ids.extend(store_fetch(db, acc, f.id, &fx, false)?);
        }
    }
    if let Some(max) = new_uids.iter().max() {
        last_uid = last_uid.max(*max);
    }
    let conn = db.conn()?;
    db::set_folder_state(&conn, f.id, mb.uid_validity, last_uid)?;

    // 2) Gelesen/markiert abgleichen und am Server gelöschte Mails entfernen
    let known = db::known_uids(&conn, f.id)?;
    if !known.is_empty() && mb.exists > 0 {
        let min = known.iter().map(|k| k.1).min().unwrap_or(1);
        let fx = s.uid_fetch(format!("{min}:{last_uid}"), "(UID FLAGS)").map_err(e)?;
        let mut on_server: HashMap<u32, (bool, bool)> = HashMap::new();
        for x in fx.iter() {
            if let Some(u) = x.uid {
                on_server.insert(u, flags_of(x));
            }
        }
        conn.execute_batch("BEGIN").map_err(e)?;
        for (id, uid, seen, flagged) in known {
            match on_server.get(&uid) {
                None => db::delete_message_row(&conn, id)?,
                Some(&(s2, f2)) if s2 != seen || f2 != flagged => db::set_flags(&conn, id, s2, f2)?,
                _ => {}
            }
        }
        conn.execute_batch("COMMIT").map_err(e)?;
    } else if mb.exists == 0 && !known.is_empty() {
        db::clear_folder_messages(&conn, f.id)?;
    }
    if first_sync || f.role.as_deref() != Some("inbox") {
        new_ids.clear();
    }
    Ok(new_ids)
}

/// Gleicht alle Ordner eines Kontos ab. Liefert neue Posteingangs-Mails und ggf. Fehler.
pub fn sync_account(db: &Db, account_id: i64, on_progress: &dyn Fn()) -> (Vec<i64>, Result<(), String>) {
    let mut new_ids = Vec::new();
    let res = sync_account_inner(db, account_id, on_progress, &mut new_ids);
    (new_ids, res)
}

fn sync_account_inner(db: &Db, account_id: i64, on_progress: &dyn Fn(), new_ids: &mut Vec<i64>) -> Result<(), String> {
    let (acc, mut s) = open(db, account_id)?;
    sync_folders(db, &acc, &mut s)?;
    let conn = db.conn()?;
    let mut folders = db::folder_sync_state(&conn, acc.id)?;
    drop(conn);
    // Posteingang zuerst, Papierkorb und Spam zuletzt.
    let rank = |r: &Option<String>| match r.as_deref() {
        Some("inbox") => 0,
        Some("sent") => 1,
        None => 2,
        Some("archive") | Some("drafts") => 3,
        _ => 4,
    };
    folders.sort_by_key(|f| rank(&f.role));
    let mut errors = Vec::new();
    for f in folders.iter() {
        match sync_folder(db, &acc, &mut s, f) {
            Ok(ids) => new_ids.extend(ids),
            Err(err) => errors.push(format!("{}: {err}", utf7::decode(&f.path))),
        }
        on_progress();
    }
    let _ = s.logout();
    if errors.is_empty() { Ok(()) } else { Err(errors.join("; ")) }
}

/// Holt die komplette Mail (mit Anhängen) vom Server.
pub fn fetch_raw(db: &Db, message_id: i64) -> Result<Vec<u8>, String> {
    let conn = db.conn()?;
    let m = db::get_message(&conn, message_id)?;
    let (_, path, _) = db::get_folder(&conn, m.folder_id)?;
    drop(conn);
    let (_, mut s) = open(db, m.account_id)?;
    s.select(&path).map_err(e)?;
    let fx = s.uid_fetch(m.uid.to_string(), "(UID BODY.PEEK[])").map_err(e)?;
    let _ = s.logout();
    let f = fx.iter().next().ok_or("Die Mail ist am Server nicht mehr vorhanden.")?;
    Ok(f.body().ok_or("Die Mail konnte nicht geladen werden.")?.to_vec())
}

/// Verschiebt Mails (auch aus verschiedenen Konten) in den Ordner mit der angegebenen Rolle
/// des jeweiligen Kontos, z. B. "junk" (Spam) oder "inbox" (Kein Spam).
pub fn move_to_role(db: &Db, ids: &[i64], role: &str) -> Result<(), String> {
    let conn = db.conn()?;
    let mut by_account: HashMap<i64, Vec<i64>> = HashMap::new();
    for (id, acc) in db::accounts_of(&conn, ids)? {
        by_account.entry(acc).or_default().push(id);
    }
    let mut targets = Vec::new();
    for (acc, ids) in by_account {
        match db::folder_by_role(&conn, acc, role)? {
            Some((folder, _)) => targets.push((ids, folder)),
            None => {
                let name = db::get_account(&conn, acc).map(|a| a.name).unwrap_or_default();
                let what = if role == "junk" { "Spam-Ordner" } else { "Posteingang" };
                return Err(format!("Das Konto „{name}“ hat keinen {what} am Server."));
            }
        }
    }
    drop(conn);
    for (ids, folder) in targets {
        move_messages(db, &ids, folder)?;
    }
    Ok(())
}

/// Lädt den vollständigen Inhalt einer großen Mail nach.
pub fn load_body(db: &Db, message_id: i64) -> Result<(), String> {
    let conn = db.conn()?;
    let m = db::get_message(&conn, message_id)?;
    let (_, path, _) = db::get_folder(&conn, m.folder_id)?;
    drop(conn);
    let (_, mut s) = open(db, m.account_id)?;
    s.select(&path).map_err(e)?;
    let fx = s.uid_fetch(m.uid.to_string(), "(UID FLAGS INTERNALDATE BODY.PEEK[])").map_err(e)?;
    let _ = s.logout();
    let f = fx.iter().next().ok_or("Mail ist am Server nicht mehr vorhanden")?;
    let raw = f.body().ok_or("Mail konnte nicht geladen werden")?;
    let p = mail::parse(raw, m.uid, m.date, m.seen, m.flagged, true);
    let conn = db.conn()?;
    db::update_body(&conn, message_id, &p.msg)
}

pub fn set_seen(db: &Db, message_id: i64, seen: bool) -> Result<(), String> {
    let conn = db.conn()?;
    let m = db::get_message(&conn, message_id)?;
    let (_, path, _) = db::get_folder(&conn, m.folder_id)?;
    drop(conn);
    let (_, mut s) = open(db, m.account_id)?;
    s.select(&path).map_err(e)?;
    let q = if seen { "+FLAGS (\\Seen)" } else { "-FLAGS (\\Seen)" };
    s.uid_store(m.uid.to_string(), q).map_err(e)?;
    let _ = s.logout();
    Ok(())
}

/// Verschiebt Mails in einen anderen Ordner desselben Kontos (UID MOVE, sonst COPY + löschen).
pub fn move_messages(db: &Db, ids: &[i64], target_folder: i64) -> Result<(), String> {
    let conn = db.conn()?;
    let (t_acc, t_path, _) = db::get_folder(&conn, target_folder)?;
    let mut by_folder: HashMap<i64, Vec<(i64, u32)>> = HashMap::new();
    for id in ids {
        let m = db::get_message(&conn, *id)?;
        if m.account_id != t_acc {
            return Err("Mails können nur innerhalb desselben Kontos verschoben werden.".into());
        }
        if m.folder_id != target_folder {
            by_folder.entry(m.folder_id).or_default().push((m.id, m.uid));
        }
    }
    drop(conn);
    if by_folder.is_empty() {
        return Ok(());
    }
    let (_, mut s) = open(db, t_acc)?;
    let caps = s.capabilities().map_err(e)?;
    let has_move = caps.has_str("MOVE");
    drop(caps);
    for (folder_id, items) in by_folder {
        let conn = db.conn()?;
        let (_, path, _) = db::get_folder(&conn, folder_id)?;
        drop(conn);
        s.select(&path).map_err(e)?;
        let set = uid_set(&items.iter().map(|x| x.1).collect::<Vec<_>>());
        if has_move {
            s.uid_mv(&set, &t_path).map_err(e)?;
        } else {
            s.uid_copy(&set, &t_path).map_err(e)?;
            s.uid_store(&set, "+FLAGS (\\Deleted)").map_err(e)?;
            s.expunge().map_err(e)?;
        }
        let conn = db.conn()?;
        for (id, _) in items {
            db::delete_message_row(&conn, id)?;
        }
    }
    let _ = s.logout();
    Ok(())
}

/// Entfernt am Server alle Fassungen eines Entwurfs (erkannt an der Message-ID) aus dem
/// Entwürfe-Ordner, außer der neuesten, wenn `keep_newest` gesetzt ist.
/// Das ist die einzige Stelle, an der die App am Server löscht.
fn remove_draft_copies(s: &mut Session, drafts_path: &str, message_id: &str, keep_newest: bool) -> Result<(), String> {
    s.select(drafts_path).map_err(e)?;
    let id = message_id.replace('"', "");
    let mut uids: Vec<u32> = s
        .uid_search(format!("HEADER Message-ID \"{id}\""))
        .map_err(e)?
        .into_iter()
        .collect();
    uids.sort_unstable();
    if keep_newest {
        uids.pop();
    }
    if uids.is_empty() {
        return Ok(());
    }
    let set = uid_set(&uids);
    s.uid_store(&set, "+FLAGS (\\Deleted)").map_err(e)?;
    let caps = s.capabilities().map_err(e)?;
    let uidplus = caps.has_str("UIDPLUS");
    drop(caps);
    if uidplus {
        s.uid_expunge(&set).map_err(e)?;
    } else {
        s.expunge().map_err(e)?;
    }
    Ok(())
}

fn drafts_folder(db: &Db, account_id: i64) -> Result<db::FolderSync, String> {
    let conn = db.conn()?;
    db::folder_sync_state(&conn, account_id)?
        .into_iter()
        .find(|f| f.role.as_deref() == Some("drafts"))
        .ok_or_else(|| "Dieses Konto hat keinen Entwürfe-Ordner am Server.".to_string())
}

/// Legt einen Entwurf im Entwürfe-Ordner des Kontos ab und entfernt ältere Fassungen.
pub fn save_draft(db: &Db, account_id: i64, raw: &[u8], message_id: &str) -> Result<(), String> {
    let folder = drafts_folder(db, account_id)?;
    let (acc, mut s) = open(db, account_id)?;
    s.append_with_flags(&folder.path, raw, &[Flag::Seen, Flag::Draft]).map_err(e)?;
    remove_draft_copies(&mut s, &folder.path, message_id, true)?;
    let folder = drafts_folder(db, account_id)?;
    sync_folder(db, &acc, &mut s, &folder)?;
    let _ = s.logout();
    Ok(())
}

pub fn inbox_folder(db: &Db, account_id: i64) -> Result<db::FolderSync, String> {
    let conn = db.conn()?;
    db::folder_sync_state(&conn, account_id)?
        .into_iter()
        .find(|f| f.role.as_deref() == Some("inbox"))
        .ok_or_else(|| "Kein Posteingang gefunden".to_string())
}

/// Wartet am Server auf neue Mails im Posteingang (IMAP IDLE) und gleicht dann sofort ab.
/// Kehrt nach jeder Änderung mit den neuen Mails zurück; `None`, wenn das Konto gelöscht wurde.
pub fn idle_once(db: &Db, account_id: i64, s: &mut Session) -> Result<Vec<i64>, String> {
    let conn = db.conn()?;
    let acc = db::get_account(&conn, account_id)?;
    drop(conn);
    let inbox = inbox_folder(db, account_id)?;
    // Erst abgleichen (falls seit dem letzten Mal etwas kam), dann warten.
    let mut ids = sync_folder(db, &acc, s, &inbox)?;
    s.select(&inbox.path).map_err(e)?;
    s.idle().map_err(e)?.wait_keepalive().map_err(e)?;
    let inbox = inbox_folder(db, account_id)?;
    ids.extend(sync_folder(db, &acc, s, &inbox)?);
    Ok(ids)
}

/// Entfernt einen Entwurf ganz (nach dem Senden oder beim Wechsel auf ein anderes Konto).
pub fn discard_draft(db: &Db, account_id: i64, message_id: &str) -> Result<(), String> {
    let Ok(folder) = drafts_folder(db, account_id) else { return Ok(()) };
    let (acc, mut s) = open(db, account_id)?;
    remove_draft_copies(&mut s, &folder.path, message_id, false)?;
    let folder = drafts_folder(db, account_id)?;
    sync_folder(db, &acc, &mut s, &folder)?;
    let _ = s.logout();
    Ok(())
}

pub fn create_folder(db: &Db, account_id: i64, parent_folder: Option<i64>, name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Bitte einen Ordnernamen eingeben.".into());
    }
    let (acc, mut s) = open(db, account_id)?;
    let conn = db.conn()?;
    let path = match parent_folder {
        Some(pid) => {
            let (_, ppath, _) = db::get_folder(&conn, pid)?;
            let delim: Option<String> = conn
                .query_row("SELECT delimiter FROM folders WHERE id = ?1", [pid], |r| r.get(0))
                .map_err(e)?;
            format!("{}{}{}", ppath, delim.unwrap_or_else(|| "/".into()), utf7::encode(name))
        }
        None => utf7::encode(name),
    };
    drop(conn);
    s.create(&path).map_err(|err| format!("Ordner konnte nicht angelegt werden: {err}"))?;
    let _ = s.subscribe(&path);
    sync_folders(db, &acc, &mut s)?;
    let _ = s.logout();
    Ok(())
}

pub fn append_sent(db: &Db, account_id: i64, raw: &[u8]) -> Result<(), String> {
    let conn = db.conn()?;
    let acc = db::get_account(&conn, account_id)?;
    // Gmail und Outlook legen gesendete Mails selbst ab.
    let h = acc.imap_host.to_ascii_lowercase();
    if h.contains("gmail.com") || h.contains("googlemail.com") || h.contains("office365.com") || h.contains("outlook.com") {
        return Ok(());
    }
    let Some((_, path)) = db::folder_by_role(&conn, account_id, "sent")? else {
        return Ok(());
    };
    drop(conn);
    let (_, mut s) = open(db, account_id)?;
    s.append_with_flags(&path, raw, &[Flag::Seen]).map_err(e)?;
    let _ = s.logout();
    Ok(())
}

pub fn test_login(acc: &Account, cred: &Cred) -> Result<(), String> {
    let mut s = connect(acc, cred)?;
    let _ = s.logout();
    Ok(())
}

