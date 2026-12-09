//! Lokale Datenbank (SQLite). Alle Mails aller Konten liegen in einer Tabelle,
//! dadurch sind der gemeinsame Posteingang und die Suche über alle Konten einfach und schnell.

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub type DbResult<T> = Result<T, String>;

fn e<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

#[derive(Clone)]
pub struct Db {
    path: PathBuf,
}

impl Db {
    pub fn open(path: &Path) -> DbResult<Self> {
        let db = Db { path: path.to_path_buf() };
        let conn = db.conn()?;
        migrate(&conn)?;
        Ok(db)
    }

    pub fn conn(&self) -> DbResult<Connection> {
        let conn = Connection::open(&self.path).map_err(e)?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=8000;",
        )
        .map_err(e)?;
        Ok(conn)
    }
}

fn migrate(conn: &Connection) -> DbResult<()> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS accounts (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT NOT NULL,
            display_name TEXT NOT NULL DEFAULT '',
            color TEXT NOT NULL DEFAULT '#1F5FCC',
            imap_host TEXT NOT NULL,
            imap_port INTEGER NOT NULL,
            imap_security TEXT NOT NULL,
            smtp_host TEXT NOT NULL,
            smtp_port INTEGER NOT NULL,
            smtp_security TEXT NOT NULL,
            username TEXT NOT NULL,
            signature TEXT NOT NULL DEFAULT '',
            sort INTEGER NOT NULL DEFAULT 0,
            last_error TEXT
        );
        CREATE TABLE IF NOT EXISTS folders (
            id INTEGER PRIMARY KEY,
            account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            path TEXT NOT NULL,
            name TEXT NOT NULL,
            delimiter TEXT,
            role TEXT,
            selectable INTEGER NOT NULL DEFAULT 1,
            uidvalidity INTEGER,
            last_uid INTEGER NOT NULL DEFAULT 0,
            UNIQUE(account_id, path)
        );
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY,
            account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
            uid INTEGER NOT NULL,
            message_id TEXT,
            subject TEXT NOT NULL DEFAULT '',
            from_name TEXT NOT NULL DEFAULT '',
            from_addr TEXT NOT NULL DEFAULT '',
            to_text TEXT NOT NULL DEFAULT '',
            cc_text TEXT NOT NULL DEFAULT '',
            date INTEGER NOT NULL DEFAULT 0,
            seen INTEGER NOT NULL DEFAULT 0,
            flagged INTEGER NOT NULL DEFAULT 0,
            preview TEXT NOT NULL DEFAULT '',
            body_text TEXT NOT NULL DEFAULT '',
            body_html TEXT,
            has_attachments INTEGER NOT NULL DEFAULT 0,
            body_loaded INTEGER NOT NULL DEFAULT 1,
            UNIQUE(folder_id, uid)
        );
        CREATE INDEX IF NOT EXISTS idx_messages_date ON messages(date DESC);
        CREATE INDEX IF NOT EXISTS idx_messages_folder ON messages(folder_id, date DESC);

        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
            subject, from_name, from_addr, to_text, body_text,
            content='messages', content_rowid='id',
            tokenize='unicode61 remove_diacritics 2'
        );
        CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
            INSERT INTO messages_fts(rowid, subject, from_name, from_addr, to_text, body_text)
            VALUES (new.id, new.subject, new.from_name, new.from_addr, new.to_text || ' ' || new.cc_text, new.body_text);
        END;
        CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, subject, from_name, from_addr, to_text, body_text)
            VALUES ('delete', old.id, old.subject, old.from_name, old.from_addr, old.to_text || ' ' || old.cc_text, old.body_text);
        END;
        CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF subject, from_name, from_addr, to_text, cc_text, body_text ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, subject, from_name, from_addr, to_text, body_text)
            VALUES ('delete', old.id, old.subject, old.from_name, old.from_addr, old.to_text || ' ' || old.cc_text, old.body_text);
            INSERT INTO messages_fts(rowid, subject, from_name, from_addr, to_text, body_text)
            VALUES (new.id, new.subject, new.from_name, new.from_addr, new.to_text || ' ' || new.cc_text, new.body_text);
        END;

        CREATE TABLE IF NOT EXISTS contacts (
            email TEXT PRIMARY KEY COLLATE NOCASE,
            name TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'seen',
            times_used INTEGER NOT NULL DEFAULT 0,
            last_used INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS trusted_senders (
            email TEXT PRIMARY KEY COLLATE NOCASE,
            added INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS identities (
            id INTEGER PRIMARY KEY,
            account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            email TEXT NOT NULL,
            display_name TEXT NOT NULL DEFAULT '',
            signature TEXT NOT NULL DEFAULT '',
            sort INTEGER NOT NULL DEFAULT 0
        );
        "#,
    )
    .map_err(e)?;
    // Spalten, die nach Version 0.1 dazugekommen sind
    add_column(conn, "accounts", "auth_type", "TEXT NOT NULL DEFAULT 'password'")?;
    add_column(conn, "accounts", "notify", "INTEGER NOT NULL DEFAULT 1")?;
    // hidden: 0 = sichtbar, 1 = im App-Papierkorb, 2 = aus der App entfernt (bleibt am Server)
    add_column(conn, "messages", "hidden", "INTEGER NOT NULL DEFAULT 0")?;
    add_column(conn, "messages", "bcc_text", "TEXT NOT NULL DEFAULT ''")?;
    add_column(conn, "messages", "attachments_json", "TEXT NOT NULL DEFAULT '[]'")?;
    // Newsletter abmelden (List-Unsubscribe, RFC 2369 / 8058)
    add_column(conn, "messages", "list_unsubscribe", "TEXT NOT NULL DEFAULT ''")?;
    add_column(conn, "messages", "unsubscribe_post", "INTEGER NOT NULL DEFAULT 0")?;
    add_column(conn, "messages", "unsubscribed", "INTEGER NOT NULL DEFAULT 0")?;
    Ok(())
}

fn add_column(conn: &Connection, table: &str, col: &str, def: &str) -> DbResult<()> {
    let exists: bool = conn
        .prepare(&format!("SELECT 1 FROM pragma_table_info('{table}') WHERE name = ?1"))
        .map_err(e)?
        .exists([col])
        .map_err(e)?;
    if !exists {
        conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {col} {def}")).map_err(e)?;
    }
    Ok(())
}

// ---------- Konten ----------

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: i64,
    pub name: String,
    pub email: String,
    pub display_name: String,
    pub color: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub imap_security: String,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub smtp_security: String,
    pub username: String,
    pub signature: String,
    pub sort: i64,
    pub last_error: Option<String>,
    /// "password" oder "oauth" (Anmeldung über Google)
    #[serde(default = "default_auth")]
    pub auth_type: String,
    /// Windows-Benachrichtigung bei neuen Mails
    #[serde(default = "default_true")]
    pub notify: bool,
}

fn default_true() -> bool {
    true
}

fn default_auth() -> String {
    "password".into()
}

fn account_from_row(r: &Row) -> rusqlite::Result<Account> {
    Ok(Account {
        id: r.get("id")?,
        name: r.get("name")?,
        email: r.get("email")?,
        display_name: r.get("display_name")?,
        color: r.get("color")?,
        imap_host: r.get("imap_host")?,
        imap_port: r.get("imap_port")?,
        imap_security: r.get("imap_security")?,
        smtp_host: r.get("smtp_host")?,
        smtp_port: r.get("smtp_port")?,
        smtp_security: r.get("smtp_security")?,
        username: r.get("username")?,
        signature: r.get("signature")?,
        sort: r.get("sort")?,
        last_error: r.get("last_error")?,
        auth_type: r.get("auth_type")?,
        notify: r.get::<_, i64>("notify")? != 0,
    })
}

pub fn list_accounts(conn: &Connection) -> DbResult<Vec<Account>> {
    let mut st = conn
        .prepare("SELECT * FROM accounts ORDER BY sort, id")
        .map_err(e)?;
    let rows = st.query_map([], account_from_row).map_err(e)?;
    rows.collect::<Result<_, _>>().map_err(e)
}

pub fn get_account(conn: &Connection, id: i64) -> DbResult<Account> {
    conn.query_row("SELECT * FROM accounts WHERE id = ?1", [id], account_from_row)
        .map_err(|_| "Konto nicht gefunden".to_string())
}

pub fn save_account(conn: &Connection, a: &Account) -> DbResult<i64> {
    if a.id > 0 {
        conn.execute(
            "UPDATE accounts SET name=?1, email=?2, display_name=?3, color=?4, imap_host=?5, imap_port=?6,
             imap_security=?7, smtp_host=?8, smtp_port=?9, smtp_security=?10, username=?11, signature=?12, auth_type=?14, notify=?15
             WHERE id=?13",
            params![
                a.name, a.email, a.display_name, a.color, a.imap_host, a.imap_port, a.imap_security,
                a.smtp_host, a.smtp_port, a.smtp_security, a.username, a.signature, a.id, a.auth_type, a.notify as i64
            ],
        )
        .map_err(e)?;
        Ok(a.id)
    } else {
        let sort: i64 = conn
            .query_row("SELECT COALESCE(MAX(sort), 0) + 1 FROM accounts", [], |r| r.get(0))
            .map_err(e)?;
        conn.execute(
            "INSERT INTO accounts (name, email, display_name, color, imap_host, imap_port, imap_security,
             smtp_host, smtp_port, smtp_security, username, signature, sort, auth_type, notify)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                a.name, a.email, a.display_name, a.color, a.imap_host, a.imap_port, a.imap_security,
                a.smtp_host, a.smtp_port, a.smtp_security, a.username, a.signature, sort, a.auth_type, a.notify as i64
            ],
        )
        .map_err(e)?;
        Ok(conn.last_insert_rowid())
    }
}

pub fn delete_account(conn: &Connection, id: i64) -> DbResult<()> {
    conn.execute("DELETE FROM accounts WHERE id = ?1", [id]).map_err(e)?;
    Ok(())
}

pub fn set_account_error(conn: &Connection, id: i64, err: Option<&str>) -> DbResult<()> {
    conn.execute("UPDATE accounts SET last_error = ?1 WHERE id = ?2", params![err, id])
        .map_err(e)?;
    Ok(())
}

// ---------- Ordner ----------

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: i64,
    pub account_id: i64,
    pub path: String,
    pub name: String,
    pub role: Option<String>,
    pub selectable: bool,
    pub delimiter: Option<String>,
    pub unread: i64,
}

pub fn list_folders(conn: &Connection) -> DbResult<Vec<Folder>> {
    let mut st = conn
        .prepare(
            "SELECT f.id, f.account_id, f.path, f.name, f.role, f.selectable, f.delimiter,
                    (SELECT COUNT(*) FROM messages m WHERE m.folder_id = f.id AND m.seen = 0 AND m.hidden = 0) AS unread
             FROM folders f ORDER BY f.account_id, f.path COLLATE NOCASE",
        )
        .map_err(e)?;
    let rows = st
        .query_map([], |r| {
            Ok(Folder {
                id: r.get(0)?,
                account_id: r.get(1)?,
                path: r.get(2)?,
                name: r.get(3)?,
                role: r.get(4)?,
                selectable: r.get::<_, i64>(5)? != 0,
                delimiter: r.get(6)?,
                unread: r.get(7)?,
            })
        })
        .map_err(e)?;
    rows.collect::<Result<_, _>>().map_err(e)
}

pub struct FolderSync {
    pub id: i64,
    pub path: String,
    pub role: Option<String>,
    pub uidvalidity: Option<u32>,
    pub last_uid: u32,
}

pub fn upsert_folder(
    conn: &Connection,
    account_id: i64,
    path: &str,
    name: &str,
    delimiter: Option<&str>,
    role: Option<&str>,
    selectable: bool,
) -> DbResult<i64> {
    conn.execute(
        "INSERT INTO folders (account_id, path, name, delimiter, role, selectable)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(account_id, path) DO UPDATE SET name=excluded.name, delimiter=excluded.delimiter,
             role=excluded.role, selectable=excluded.selectable",
        params![account_id, path, name, delimiter, role, selectable as i64],
    )
    .map_err(e)?;
    conn.query_row(
        "SELECT id FROM folders WHERE account_id = ?1 AND path = ?2",
        params![account_id, path],
        |r| r.get(0),
    )
    .map_err(e)
}

pub fn remove_missing_folders(conn: &Connection, account_id: i64, keep: &[i64]) -> DbResult<()> {
    let ids: Vec<String> = keep.iter().map(|i| i.to_string()).collect();
    let sql = if ids.is_empty() {
        "DELETE FROM folders WHERE account_id = ?1".to_string()
    } else {
        format!(
            "DELETE FROM folders WHERE account_id = ?1 AND id NOT IN ({})",
            ids.join(",")
        )
    };
    conn.execute(&sql, [account_id]).map_err(e)?;
    Ok(())
}

pub fn folder_sync_state(conn: &Connection, account_id: i64) -> DbResult<Vec<FolderSync>> {
    let mut st = conn
        .prepare(
            "SELECT id, path, role, uidvalidity, last_uid FROM folders
             WHERE account_id = ?1 AND selectable = 1",
        )
        .map_err(e)?;
    let rows = st
        .query_map([account_id], |r| {
            Ok(FolderSync {
                id: r.get(0)?,
                path: r.get(1)?,
                role: r.get(2)?,
                uidvalidity: r.get(3)?,
                last_uid: r.get(4)?,
            })
        })
        .map_err(e)?;
    rows.collect::<Result<_, _>>().map_err(e)
}

pub fn set_folder_state(conn: &Connection, id: i64, uidvalidity: Option<u32>, last_uid: u32) -> DbResult<()> {
    conn.execute(
        "UPDATE folders SET uidvalidity = ?1, last_uid = ?2 WHERE id = ?3",
        params![uidvalidity, last_uid, id],
    )
    .map_err(e)?;
    Ok(())
}

pub fn clear_folder_messages(conn: &Connection, folder_id: i64) -> DbResult<()> {
    conn.execute("DELETE FROM messages WHERE folder_id = ?1", [folder_id]).map_err(e)?;
    Ok(())
}

pub fn get_folder(conn: &Connection, id: i64) -> DbResult<(i64, String, Option<String>)> {
    conn.query_row(
        "SELECT account_id, path, role FROM folders WHERE id = ?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .map_err(|_| "Ordner nicht gefunden".to_string())
}

pub fn folder_by_role(conn: &Connection, account_id: i64, role: &str) -> DbResult<Option<(i64, String)>> {
    conn.query_row(
        "SELECT id, path FROM folders WHERE account_id = ?1 AND role = ?2 LIMIT 1",
        params![account_id, role],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(e)
}

// ---------- Nachrichten ----------

pub struct NewMessage {
    pub uid: u32,
    pub message_id: Option<String>,
    pub subject: String,
    pub from_name: String,
    pub from_addr: String,
    pub to_text: String,
    pub cc_text: String,
    pub bcc_text: String,
    pub date: i64,
    pub seen: bool,
    pub flagged: bool,
    pub preview: String,
    pub body_text: String,
    pub body_html: Option<String>,
    pub has_attachments: bool,
    pub body_loaded: bool,
    pub attachments_json: String,
    pub list_unsubscribe: String,
    pub unsubscribe_post: bool,
}

/// Gibt die ID zurück, wenn die Mail neu ist (None, wenn sie schon bekannt war).
pub fn insert_message(conn: &Connection, account_id: i64, folder_id: i64, m: &NewMessage) -> DbResult<Option<i64>> {
    let n = conn.execute(
        "INSERT OR IGNORE INTO messages (account_id, folder_id, uid, message_id, subject, from_name, from_addr,
            to_text, cc_text, date, seen, flagged, preview, body_text, body_html, has_attachments, body_loaded, bcc_text, attachments_json, list_unsubscribe, unsubscribe_post)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
        params![
            account_id, folder_id, m.uid, m.message_id, m.subject, m.from_name, m.from_addr, m.to_text,
            m.cc_text, m.date, m.seen as i64, m.flagged as i64, m.preview, m.body_text, m.body_html,
            m.has_attachments as i64, m.body_loaded as i64, m.bcc_text, m.attachments_json,
            m.list_unsubscribe, m.unsubscribe_post as i64
        ],
    )
    .map_err(e)?;
    Ok(if n > 0 { Some(conn.last_insert_rowid()) } else { None })
}

/// Für Benachrichtigungen: neue, ungelesene Mails aus Konten mit eingeschalteten Hinweisen.
pub fn notifiable(conn: &Connection, ids: &[i64]) -> DbResult<Vec<(MessageSummary, String)>> {
    let mut out = Vec::new();
    for id in ids {
        let row = conn
            .query_row(
                &format!(
                    "SELECT {SUMMARY_COLS}, a.name FROM messages m JOIN accounts a ON a.id = m.account_id
                     WHERE m.id = ?1 AND m.seen = 0 AND m.hidden = 0 AND a.notify = 1"
                ),
                [id],
                |r| Ok((summary_from_row(r)?, r.get::<_, String>(12)?)),
            )
            .optional()
            .map_err(e)?;
        if let Some(r) = row {
            out.push(r);
        }
    }
    Ok(out)
}

/// Ungelesene Mails in allen Posteingängen.
#[cfg(test)]
pub fn unread_inbox_total(conn: &Connection) -> DbResult<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM messages m JOIN folders f ON f.id = m.folder_id
         WHERE f.role = 'inbox' AND m.seen = 0 AND m.hidden = 0",
        [],
        |r| r.get(0),
    )
    .map_err(e)
}

/// Mails mit Anhängen, aber ohne Anhangsliste (aus älteren Versionen): beim Öffnen neu einlesen.
pub fn needs_attachment_list(conn: &Connection, id: i64) -> DbResult<bool> {
    conn.query_row(
        "SELECT has_attachments = 1 AND attachments_json = '[]' FROM messages WHERE id = ?1",
        [id],
        |r| r.get(0),
    )
    .map_err(e)
}

/// Mails nach Konto, für Aktionen über mehrere Konten hinweg.
pub fn accounts_of(conn: &Connection, ids: &[i64]) -> DbResult<Vec<(i64, i64)>> {
    let mut out = Vec::new();
    for id in ids {
        let acc: i64 = conn.query_row("SELECT account_id FROM messages WHERE id = ?1", [id], |r| r.get(0)).map_err(e)?;
        out.push((*id, acc));
    }
    Ok(out)
}

pub fn update_body(conn: &Connection, id: i64, m: &NewMessage) -> DbResult<()> {
    conn.execute(
        "UPDATE messages SET body_text = ?1, body_html = ?2, preview = ?3, has_attachments = ?4, body_loaded = 1,
            attachments_json = ?6,
            list_unsubscribe = CASE WHEN ?7 = '' THEN list_unsubscribe ELSE ?7 END,
            unsubscribe_post = CASE WHEN ?7 = '' THEN unsubscribe_post ELSE ?8 END
         WHERE id = ?5",
        params![m.body_text, m.body_html, m.preview, m.has_attachments as i64, id, m.attachments_json, m.list_unsubscribe, m.unsubscribe_post as i64],
    )
    .map_err(e)?;
    Ok(())
}

pub fn known_uids(conn: &Connection, folder_id: i64) -> DbResult<Vec<(i64, u32, bool, bool)>> {
    let mut st = conn
        .prepare("SELECT id, uid, seen, flagged FROM messages WHERE folder_id = ?1")
        .map_err(e)?;
    let rows = st
        .query_map([folder_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? != 0, r.get::<_, i64>(3)? != 0))
        })
        .map_err(e)?;
    rows.collect::<Result<_, _>>().map_err(e)
}

pub fn set_flags(conn: &Connection, id: i64, seen: bool, flagged: bool) -> DbResult<()> {
    conn.execute(
        "UPDATE messages SET seen = ?1, flagged = ?2 WHERE id = ?3",
        params![seen as i64, flagged as i64, id],
    )
    .map_err(e)?;
    Ok(())
}

/// Löschen nur in der App: beim ersten Mal in den App-Papierkorb, aus diesem ganz ausblenden.
pub fn hide_messages(conn: &Connection, ids: &[i64]) -> DbResult<()> {
    for id in ids {
        conn.execute(
            "UPDATE messages SET hidden = CASE WHEN hidden = 0 THEN 1 ELSE 2 END WHERE id = ?1",
            [id],
        )
        .map_err(e)?;
    }
    Ok(())
}

/// Merkt sich, dass man sich von diesem Absender abgemeldet hat (für alle seine Mails).
pub fn mark_unsubscribed(conn: &Connection, id: i64) -> DbResult<()> {
    conn.execute(
        "UPDATE messages SET unsubscribed = 1 WHERE from_addr = (SELECT from_addr FROM messages WHERE id = ?1) COLLATE NOCASE",
        [id],
    )
    .map_err(e)?;
    Ok(())
}

pub fn restore_messages(conn: &Connection, ids: &[i64]) -> DbResult<()> {
    for id in ids {
        conn.execute("UPDATE messages SET hidden = 0 WHERE id = ?1", [id]).map_err(e)?;
    }
    Ok(())
}

pub fn deleted_count(conn: &Connection) -> DbResult<i64> {
    conn.query_row("SELECT COUNT(*) FROM messages WHERE hidden = 1", [], |r| r.get(0)).map_err(e)
}

pub fn delete_message_row(conn: &Connection, id: i64) -> DbResult<()> {
    conn.execute("DELETE FROM messages WHERE id = ?1", [id]).map_err(e)?;
    Ok(())
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MessageSummary {
    pub id: i64,
    pub account_id: i64,
    pub folder_id: i64,
    pub subject: String,
    pub from_name: String,
    pub from_addr: String,
    pub date: i64,
    pub seen: bool,
    pub flagged: bool,
    pub preview: String,
    pub has_attachments: bool,
    /// Empfänger, für Gesendet und Entwürfe
    pub to_text: String,
}

const SUMMARY_COLS: &str = "m.id, m.account_id, m.folder_id, m.subject, m.from_name, m.from_addr, m.date,
    m.seen, m.flagged, m.preview, m.has_attachments, m.to_text";

fn summary_from_row(r: &Row) -> rusqlite::Result<MessageSummary> {
    Ok(MessageSummary {
        id: r.get(0)?,
        account_id: r.get(1)?,
        folder_id: r.get(2)?,
        subject: r.get(3)?,
        from_name: r.get(4)?,
        from_addr: r.get(5)?,
        date: r.get(6)?,
        seen: r.get::<_, i64>(7)? != 0,
        flagged: r.get::<_, i64>(8)? != 0,
        preview: r.get(9)?,
        has_attachments: r.get::<_, i64>(10)? != 0,
        to_text: r.get(11)?,
    })
}

#[derive(Deserialize, Debug)]
// rename_all_fields: Die Oberfläche schickt "folderId", nicht "folder_id".
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Scope {
    /// Gemeinsamer Posteingang: die Eingangsordner aller Konten.
    Unified,
    /// Ein Ordnertyp über alle Konten, z. B. alle "Gesendet"-Ordner.
    Role { role: String },
    Folder { folder_id: i64 },
    /// Der App-eigene Papierkorb: lokal gelöschte Mails (am Server unverändert).
    Deleted,
}

pub fn list_messages(conn: &Connection, scope: &Scope, limit: i64, offset: i64) -> DbResult<Vec<MessageSummary>> {
    let (filter, arg): (&str, rusqlite::types::Value) = match scope {
        Scope::Unified => (
            "m.hidden = 0 AND m.folder_id IN (SELECT id FROM folders WHERE role = 'inbox')",
            rusqlite::types::Value::Null,
        ),
        Scope::Role { role } => (
            "m.hidden = 0 AND m.folder_id IN (SELECT id FROM folders WHERE role = ?3)",
            role.clone().into(),
        ),
        Scope::Folder { folder_id } => ("m.hidden = 0 AND m.folder_id = ?3", (*folder_id).into()),
        Scope::Deleted => ("m.hidden = 1", rusqlite::types::Value::Null),
    };
    let sql = format!(
        "SELECT {SUMMARY_COLS} FROM messages m WHERE {filter} AND (?3 IS NULL OR 1=1)
         ORDER BY m.date DESC LIMIT ?1 OFFSET ?2"
    );
    let mut st = conn.prepare(&sql).map_err(e)?;
    let rows = st
        .query_map(params![limit, offset, arg], summary_from_row)
        .map_err(e)?;
    rows.collect::<Result<_, _>>().map_err(e)
}

/// Volltextsuche über alle Konten. Jedes Wort muss vorkommen,
/// am Wortende wird automatisch ergänzt ("rech" findet "Rechnung").
/// `role`: nur in Ordnern dieser Art suchen (z. B. alle Gesendet-Ordner), sonst überall.
pub fn search(conn: &Connection, query: &str, role: Option<&str>, limit: i64) -> DbResult<Vec<MessageSummary>> {
    let terms: Vec<String> = query
        .split_whitespace()
        .map(|t| t.replace('"', ""))
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{t}\"*"))
        .collect();
    if terms.is_empty() {
        return Ok(vec![]);
    }
    let fts = terms.join(" AND ");
    let sql = format!(
        "SELECT {SUMMARY_COLS} FROM messages_fts f JOIN messages m ON m.id = f.rowid
         WHERE messages_fts MATCH ?1 AND m.hidden = 0
           AND (?3 IS NULL OR m.folder_id IN (SELECT id FROM folders WHERE role = ?3))
         ORDER BY m.date DESC LIMIT ?2"
    );
    let mut st = conn.prepare(&sql).map_err(e)?;
    let rows = st.query_map(params![fts, limit, role], summary_from_row).map_err(e)?;
    rows.collect::<Result<_, _>>().map_err(e)
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MessageDetail {
    pub id: i64,
    pub account_id: i64,
    pub folder_id: i64,
    pub uid: u32,
    pub message_id: Option<String>,
    pub subject: String,
    pub from_name: String,
    pub from_addr: String,
    pub to_text: String,
    pub cc_text: String,
    pub bcc_text: String,
    pub hidden: i64,
    pub date: i64,
    pub seen: bool,
    pub flagged: bool,
    pub body_text: String,
    pub body_html: Option<String>,
    pub has_attachments: bool,
    pub body_loaded: bool,
    pub has_remote_images: bool,
    /// Bilder werden geladen, weil der Absender freigegeben ist
    pub remote_trusted: bool,
    pub attachments: Vec<crate::mail::AttachmentInfo>,
    /// Abmelde-Adressen des Newsletters (leer, wenn keine angegeben)
    pub list_unsubscribe: String,
    pub unsubscribe_post: bool,
    pub unsubscribed: bool,
}

pub fn get_message(conn: &Connection, id: i64) -> DbResult<MessageDetail> {
    conn.query_row(
        "SELECT id, account_id, folder_id, uid, message_id, subject, from_name, from_addr, to_text, cc_text,
                date, seen, flagged, body_text, body_html, has_attachments, body_loaded, bcc_text, hidden, attachments_json,
                list_unsubscribe, unsubscribe_post, unsubscribed
         FROM messages WHERE id = ?1",
        [id],
        |r| {
            Ok(MessageDetail {
                id: r.get(0)?,
                account_id: r.get(1)?,
                folder_id: r.get(2)?,
                uid: r.get(3)?,
                message_id: r.get(4)?,
                subject: r.get(5)?,
                from_name: r.get(6)?,
                from_addr: r.get(7)?,
                to_text: r.get(8)?,
                cc_text: r.get(9)?,
                bcc_text: r.get(17)?,
                hidden: r.get(18)?,
                date: r.get(10)?,
                seen: r.get::<_, i64>(11)? != 0,
                flagged: r.get::<_, i64>(12)? != 0,
                body_text: r.get(13)?,
                body_html: r.get(14)?,
                has_attachments: r.get::<_, i64>(15)? != 0,
                body_loaded: r.get::<_, i64>(16)? != 0,
                has_remote_images: false,
                remote_trusted: false,
                attachments: serde_json::from_str(&r.get::<_, String>(19)?).unwrap_or_default(),
                list_unsubscribe: r.get(20)?,
                unsubscribe_post: r.get::<_, i64>(21)? != 0,
                unsubscribed: r.get::<_, i64>(22)? != 0,
            })
        },
    )
    .map_err(|_| "Nachricht nicht gefunden".to_string())
}

// ---------- Identitäten (zusätzliche Absenderadressen eines Kontos) ----------

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub id: i64,
    pub account_id: i64,
    pub email: String,
    pub display_name: String,
    pub signature: String,
    pub sort: i64,
}

pub fn list_identities(conn: &Connection) -> DbResult<Vec<Identity>> {
    let mut st = conn
        .prepare("SELECT id, account_id, email, display_name, signature, sort FROM identities ORDER BY account_id, sort, id")
        .map_err(e)?;
    let rows = st
        .query_map([], |r| {
            Ok(Identity {
                id: r.get(0)?,
                account_id: r.get(1)?,
                email: r.get(2)?,
                display_name: r.get(3)?,
                signature: r.get(4)?,
                sort: r.get(5)?,
            })
        })
        .map_err(e)?;
    rows.collect::<Result<_, _>>().map_err(e)
}

pub fn get_identity(conn: &Connection, id: i64) -> DbResult<Identity> {
    list_identities(conn)?
        .into_iter()
        .find(|i| i.id == id)
        .ok_or_else(|| "Identität nicht gefunden".to_string())
}

/// Speichert die Identitäten eines Kontos (ersetzt die bisherigen).
pub fn replace_identities(conn: &Connection, account_id: i64, list: &[Identity]) -> DbResult<()> {
    let keep: Vec<String> = list.iter().filter(|i| i.id > 0).map(|i| i.id.to_string()).collect();
    let sql = if keep.is_empty() {
        "DELETE FROM identities WHERE account_id = ?1".to_string()
    } else {
        format!("DELETE FROM identities WHERE account_id = ?1 AND id NOT IN ({})", keep.join(","))
    };
    conn.execute(&sql, [account_id]).map_err(e)?;
    for (n, i) in list.iter().enumerate() {
        if i.email.trim().is_empty() {
            continue;
        }
        if i.id > 0 {
            conn.execute(
                "UPDATE identities SET email=?1, display_name=?2, signature=?3, sort=?4 WHERE id=?5 AND account_id=?6",
                params![i.email.trim(), i.display_name, i.signature, n as i64, i.id, account_id],
            )
            .map_err(e)?;
        } else {
            conn.execute(
                "INSERT INTO identities (account_id, email, display_name, signature, sort) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![account_id, i.email.trim(), i.display_name, i.signature, n as i64],
            )
            .map_err(e)?;
        }
    }
    Ok(())
}

pub fn set_identity_signature(conn: &Connection, id: i64, signature: &str) -> DbResult<()> {
    conn.execute("UPDATE identities SET signature = ?1 WHERE id = ?2", params![signature, id]).map_err(e)?;
    Ok(())
}

// ---------- Absender, deren Bilder immer geladen werden ----------

pub fn is_trusted_sender(conn: &Connection, email: &str) -> DbResult<bool> {
    if email.is_empty() {
        return Ok(false);
    }
    conn.prepare("SELECT 1 FROM trusted_senders WHERE email = ?1")
        .map_err(e)?
        .exists([email])
        .map_err(e)
}

pub fn set_trusted_sender(conn: &Connection, email: &str, trusted: bool, now: i64) -> DbResult<()> {
    if trusted {
        conn.execute(
            "INSERT OR IGNORE INTO trusted_senders (email, added) VALUES (?1, ?2)",
            params![email, now],
        )
    } else {
        conn.execute("DELETE FROM trusted_senders WHERE email = ?1", [email])
    }
    .map_err(e)?;
    Ok(())
}

// ---------- Kontakte ----------

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Contact {
    pub email: String,
    pub name: String,
    pub source: String,
}

pub fn remember_contact(conn: &Connection, email: &str, name: &str, used: bool, ts: i64) -> DbResult<()> {
    if email.is_empty() || !email.contains('@') {
        return Ok(());
    }
    conn.execute(
        "INSERT INTO contacts (email, name, source, times_used, last_used) VALUES (?1, ?2, 'seen', ?3, ?4)
         ON CONFLICT(email) DO UPDATE SET
            name = CASE WHEN contacts.name = '' THEN excluded.name ELSE contacts.name END,
            times_used = contacts.times_used + excluded.times_used,
            last_used = MAX(contacts.last_used, excluded.last_used)",
        params![email, name, used as i64, ts],
    )
    .map_err(e)?;
    Ok(())
}

pub fn save_contact(conn: &Connection, email: &str, name: &str, source: &str) -> DbResult<()> {
    conn.execute(
        "INSERT INTO contacts (email, name, source) VALUES (?1, ?2, ?3)
         ON CONFLICT(email) DO UPDATE SET name = excluded.name, source = excluded.source",
        params![email, name, source],
    )
    .map_err(e)?;
    Ok(())
}

pub fn search_contacts(conn: &Connection, q: &str, limit: i64) -> DbResult<Vec<Contact>> {
    let like = format!("%{}%", q.replace('%', "").replace('_', ""));
    let mut st = conn
        .prepare(
            "SELECT email, name, source FROM contacts WHERE email LIKE ?1 OR name LIKE ?1
             ORDER BY (source != 'seen') DESC, times_used DESC, last_used DESC LIMIT ?2",
        )
        .map_err(e)?;
    let rows = st
        .query_map(params![like, limit], |r| {
            Ok(Contact { email: r.get(0)?, name: r.get(1)?, source: r.get(2)? })
        })
        .map_err(e)?;
    rows.collect::<Result<_, _>>().map_err(e)
}

pub fn contact_source(conn: &Connection, email: &str) -> DbResult<Option<String>> {
    conn.query_row("SELECT source FROM contacts WHERE email = ?1", [email], |r| r.get(0))
        .optional()
        .map_err(e)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_db() -> (Connection, i64, i64, i64) {
        let conn = Connection::open_in_memory().unwrap();
        migrate(&conn).unwrap();
        let acc = |name: &str| Account {
            id: 0, name: name.into(), email: format!("{name}@x.at"), display_name: String::new(),
            color: "#000".into(), imap_host: "h".into(), imap_port: 993, imap_security: "ssl".into(),
            smtp_host: "h".into(), smtp_port: 465, smtp_security: "ssl".into(), username: "u".into(),
            signature: String::new(), sort: 0, last_error: None, auth_type: "password".into(), notify: true,
        };
        let a1 = save_account(&conn, &acc("a")).unwrap();
        let a2 = save_account(&conn, &acc("b")).unwrap();
        let f1 = upsert_folder(&conn, a1, "INBOX", "Posteingang", Some("/"), Some("inbox"), true).unwrap();
        let f2 = upsert_folder(&conn, a2, "INBOX", "Posteingang", Some("/"), Some("inbox"), true).unwrap();
        let msg = |uid: u32, subject: &str| NewMessage {
            uid, message_id: None, subject: subject.into(), from_name: String::new(), from_addr: String::new(),
            to_text: String::new(), cc_text: String::new(), bcc_text: String::new(), date: uid as i64, seen: false, flagged: false,
            preview: String::new(), body_text: format!("Text zu {subject}"), body_html: None,
            has_attachments: false, body_loaded: true, attachments_json: "[]".into(),
            list_unsubscribe: String::new(), unsubscribe_post: false,
        };
        insert_message(&conn, a1, f1, &msg(1, "Rechnung Konto A")).unwrap();
        insert_message(&conn, a2, f2, &msg(2, "Angebot Konto B")).unwrap();
        (conn, a1, f1, f2)
    }

    #[test]
    fn scope_from_frontend_json() {
        let s: Scope = serde_json::from_str(r#"{"kind":"folder","folderId":7}"#).unwrap();
        assert!(matches!(s, Scope::Folder { folder_id: 7 }));
        let s: Scope = serde_json::from_str(r#"{"kind":"role","role":"sent"}"#).unwrap();
        assert!(matches!(s, Scope::Role { .. }));
        let s: Scope = serde_json::from_str(r#"{"kind":"unified"}"#).unwrap();
        assert!(matches!(s, Scope::Unified));
    }

    #[test]
    fn each_account_shows_its_own_mails() {
        let (conn, _, f1, f2) = test_db();
        let all = list_messages(&conn, &Scope::Unified, 50, 0).unwrap();
        assert_eq!(all.len(), 2);
        let a = list_messages(&conn, &Scope::Folder { folder_id: f1 }, 50, 0).unwrap();
        assert_eq!(a.len(), 1);
        assert_eq!(a[0].subject, "Rechnung Konto A");
        let b = list_messages(&conn, &Scope::Folder { folder_id: f2 }, 50, 0).unwrap();
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].subject, "Angebot Konto B");
    }

    #[test]
    fn local_delete_hides_but_keeps_row() {
        let (conn, _, f1, _) = test_db();
        let id = list_messages(&conn, &Scope::Folder { folder_id: f1 }, 50, 0).unwrap()[0].id;
        hide_messages(&conn, &[id]).unwrap();
        assert!(list_messages(&conn, &Scope::Folder { folder_id: f1 }, 50, 0).unwrap().is_empty());
        assert_eq!(list_messages(&conn, &Scope::Deleted, 50, 0).unwrap().len(), 1);
        assert_eq!(search(&conn, "rechnung", None, 50).unwrap().len(), 0);
        restore_messages(&conn, &[id]).unwrap();
        assert_eq!(list_messages(&conn, &Scope::Folder { folder_id: f1 }, 50, 0).unwrap().len(), 1);
        hide_messages(&conn, &[id]).unwrap();
        hide_messages(&conn, &[id]).unwrap();
        assert!(list_messages(&conn, &Scope::Deleted, 50, 0).unwrap().is_empty());
        // Die Zeile bleibt, damit der Abgleich die Mail nicht neu lädt.
        assert_eq!(get_message(&conn, id).unwrap().hidden, 2);
    }

    #[test]
    fn new_mail_is_reported_once_for_notifications() {
        let (conn, a1, f1, _) = test_db();
        let m = NewMessage {
            uid: 99, message_id: None, subject: "Neu".into(), from_name: "X".into(), from_addr: "x@y.at".into(),
            to_text: String::new(), cc_text: String::new(), bcc_text: String::new(), date: 5, seen: false, flagged: false,
            preview: String::new(), body_text: String::new(), body_html: None, has_attachments: false, body_loaded: true,
            attachments_json: "[]".into(),
            list_unsubscribe: String::new(), unsubscribe_post: false,
        };
        let id = insert_message(&conn, a1, f1, &m).unwrap().expect("neu");
        assert!(insert_message(&conn, a1, f1, &m).unwrap().is_none());
        assert_eq!(notifiable(&conn, &[id]).unwrap().len(), 1);
        conn.execute("UPDATE accounts SET notify = 0 WHERE id = ?1", [a1]).unwrap();
        assert!(notifiable(&conn, &[id]).unwrap().is_empty());
        assert_eq!(unread_inbox_total(&conn).unwrap(), 3);
    }

    #[test]
    fn trusted_senders_ignore_case() {
        let (conn, ..) = test_db();
        assert!(!is_trusted_sender(&conn, "News@Firma.at").unwrap());
        set_trusted_sender(&conn, "news@firma.at", true, 1).unwrap();
        assert!(is_trusted_sender(&conn, "News@Firma.at").unwrap());
        assert!(!is_trusted_sender(&conn, "info@firma.at").unwrap());
        set_trusted_sender(&conn, "NEWS@firma.at", false, 1).unwrap();
        assert!(!is_trusted_sender(&conn, "news@firma.at").unwrap());
    }

    #[test]
    fn migration_is_repeatable() {
        let (conn, ..) = test_db();
        migrate(&conn).unwrap();
        migrate(&conn).unwrap();
    }

    #[test]
    fn search_finds_across_accounts() {
        let (conn, ..) = test_db();
        assert_eq!(search(&conn, "rech", None, 50).unwrap().len(), 1);
        assert_eq!(search(&conn, "konto", None, 50).unwrap().len(), 2);
        // Nur in Gesendet-Ordnern: dort liegt nichts
        assert_eq!(search(&conn, "konto", Some("sent"), 50).unwrap().len(), 0);
        assert_eq!(search(&conn, "konto", Some("inbox"), 50).unwrap().len(), 2);
    }
}
