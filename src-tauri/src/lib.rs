mod attachments;
mod db;
mod google;
mod imap_sync;
mod live;
mod mail;
mod notify;
mod secrets;
mod smtp;
mod unsubscribe;
mod utf7;

use db::{Account, Contact, Db, Folder, Identity, MessageDetail, MessageSummary, Scope};
use imap_sync::Cred;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

struct AppState {
    db: Db,
    syncing: Arc<AtomicBool>,
    live: live::Live,
}

type R<T> = Result<T, String>;

/// IMAP, SMTP und Google blockieren: alles Netzwerkseitige läuft in einem eigenen Thread.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

// ---------- Konten ----------

#[tauri::command]
fn list_accounts(state: State<AppState>) -> R<Vec<Account>> {
    db::list_accounts(&state.db.conn()?)
}

#[tauri::command]
async fn save_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account: Account,
    password: Option<String>,
    identities: Vec<Identity>,
) -> R<i64> {
    let db = state.db.clone();
    let live = state.live.clone();
    blocking(move || {
        let pw = password.filter(|p| !p.is_empty());
        // Zugangsdaten prüfen, bevor gespeichert wird.
        let cred = if account.auth_type == "oauth" {
            imap_sync::credentials(&account)?
        } else {
            match &pw {
                Some(p) => Cred::Password(p.clone()),
                None if account.id > 0 => Cred::Password(secrets::get_password(account.id)?),
                None => return Err("Bitte das Passwort eingeben.".into()),
            }
        };
        imap_sync::test_login(&account, &cred)?;
        smtp::test_login(&account, &cred)?;
        let conn = db.conn()?;
        let id = db::save_account(&conn, &account)?;
        db::replace_identities(&conn, id, &identities)?;
        if let Some(p) = pw {
            if account.auth_type != "oauth" {
                secrets::set_password(id, &p)?;
            }
        }
        live.ensure_running(&app, &db);
        Ok(id)
    })
    .await
}

#[tauri::command]
fn google_available() -> bool {
    google::available()
}

/// Öffnet die Google-Anmeldung im Browser. Ist das Konto neu, wird es angelegt.
/// `account_id`: bestehendes Konto neu verbinden.
#[tauri::command]
async fn google_sign_in(app: AppHandle, state: State<'_, AppState>, account_id: Option<i64>) -> R<i64> {
    let db = state.db.clone();
    let live = state.live.clone();
    blocking(move || {
        let s = google::sign_in(|url| app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string()))?;
        let conn = db.conn()?;
        let existing = db::list_accounts(&conn)?
            .into_iter()
            .find(|a| Some(a.id) == account_id || a.email.eq_ignore_ascii_case(&s.email));
        let mut acc = existing.unwrap_or(Account {
            id: 0,
            name: s.email.split('@').next().unwrap_or(&s.email).to_string(),
            email: s.email.clone(),
            display_name: s.name.clone(),
            color: "#1F5FCC".into(),
            imap_host: String::new(),
            imap_port: 993,
            imap_security: "ssl".into(),
            smtp_host: String::new(),
            smtp_port: 465,
            smtp_security: "ssl".into(),
            username: s.email.clone(),
            signature: String::new(),
            sort: 0,
            last_error: None,
            auth_type: "oauth".into(),
            notify: true,
        });
        acc.email = s.email.clone();
        acc.username = s.email.clone();
        acc.imap_host = "imap.gmail.com".into();
        acc.imap_port = 993;
        acc.imap_security = "ssl".into();
        acc.smtp_host = "smtp.gmail.com".into();
        acc.smtp_port = 465;
        acc.smtp_security = "ssl".into();
        acc.auth_type = "oauth".into();
        if acc.id == 0 {
            // Freie Farbe wählen
            let used: Vec<String> = db::list_accounts(&conn)?.into_iter().map(|a| a.color).collect();
            let palette = ["#1F5FCC", "#D9822B", "#2E8B57", "#8E44AD", "#B03A2E", "#138D90", "#6B7280", "#B8860B"];
            acc.color = palette.iter().find(|c| !used.contains(&c.to_string())).unwrap_or(&palette[0]).to_string();
        }
        let id = db::save_account(&conn, &acc)?;
        secrets::set_password(id, &s.refresh_token)?;
        google::forget(id);
        live.ensure_running(&app, &db);
        Ok(id)
    })
    .await
}

#[tauri::command]
fn update_signature(state: State<AppState>, account_id: i64, identity_id: Option<i64>, signature: String) -> R<()> {
    let conn = state.db.conn()?;
    match identity_id {
        Some(iid) => db::set_identity_signature(&conn, iid, &signature),
        None => {
            let mut a = db::get_account(&conn, account_id)?;
            a.signature = signature;
            db::save_account(&conn, &a)?;
            Ok(())
        }
    }
}

#[tauri::command]
fn delete_account(state: State<AppState>, account_id: i64) -> R<()> {
    db::delete_account(&state.db.conn()?, account_id)?;
    secrets::delete_password(account_id);
    google::forget(account_id);
    Ok(())
}

#[tauri::command]
fn list_identities(state: State<AppState>) -> R<Vec<Identity>> {
    db::list_identities(&state.db.conn()?)
}

// ---------- Ordner und Mails ----------

#[tauri::command]
fn list_folders(state: State<AppState>) -> R<Vec<Folder>> {
    db::list_folders(&state.db.conn()?)
}

#[tauri::command]
fn list_messages(state: State<AppState>, scope: Scope, limit: i64, offset: i64) -> R<Vec<MessageSummary>> {
    db::list_messages(&state.db.conn()?, &scope, limit, offset)
}

#[tauri::command]
fn search(state: State<AppState>, query: String, role: Option<String>) -> R<Vec<MessageSummary>> {
    db::search(&state.db.conn()?, &query, role.as_deref(), 500)
}

/// Bilder dieses Absenders immer laden (oder nicht mehr).
#[tauri::command]
fn trust_sender(state: State<AppState>, email: String, trusted: bool) -> R<()> {
    db::set_trusted_sender(&state.db.conn()?, email.trim(), trusted, chrono::Utc::now().timestamp())
}

#[tauri::command]
fn deleted_count(state: State<AppState>) -> R<i64> {
    db::deleted_count(&state.db.conn()?)
}

#[tauri::command]
async fn get_message(app: AppHandle, state: State<'_, AppState>, id: i64, allow_remote: bool) -> R<MessageDetail> {
    let db = state.db.clone();
    let cache = attachments::cache_dir(&app);
    blocking(move || {
        let conn = db.conn()?;
        let mut m = db::get_message(&conn, id)?;
        if !m.body_loaded {
            drop(conn);
            imap_sync::load_body(&db, id)?;
            m = db::get_message(&db.conn()?, id)?;
        } else if db::needs_attachment_list(&conn, id)? {
            drop(conn);
            // Mails aus älteren Versionen kennen ihre Anhänge noch nicht.
            if attachments::refresh_list(&db, &cache, id).is_ok() {
                m = db::get_message(&db.conn()?, id)?;
            }
        }
        if let Some(html) = m.body_html.clone() {
            let html = &html;
            let trusted = !allow_remote && db::is_trusted_sender(&db.conn()?, &m.from_addr)?;
            let (clean, blocked) = mail::sanitize_html(html, allow_remote || trusted);
            m.body_html = Some(clean);
            m.has_remote_images = blocked;
            if trusted {
                // Nur anzeigen, wenn die Mail tatsächlich externe Bilder hat
                m.remote_trusted = mail::sanitize_html(html, false).1;
            }
        }
        if !m.seen {
            // Als gelesen markieren im Hintergrund: Das Anzeigen soll nie auf die Datenbank
            // (z. B. während eines Abgleichs) oder den Server warten müssen.
            let db2 = db.clone();
            let flagged = m.flagged;
            std::thread::spawn(move || {
                if let Ok(c) = db2.conn() {
                    let _ = db::set_flags(&c, id, true, flagged);
                }
                let _ = imap_sync::set_seen(&db2, id, true);
            });
        }
        Ok(m)
    })
    .await
}

#[tauri::command]
async fn set_seen(state: State<'_, AppState>, id: i64, seen: bool) -> R<()> {
    let db = state.db.clone();
    blocking(move || {
        let m = db::get_message(&db.conn()?, id)?;
        db::set_flags(&db.conn()?, id, seen, m.flagged)?;
        imap_sync::set_seen(&db, id, seen)
    })
    .await
}

#[tauri::command]
async fn move_messages(state: State<'_, AppState>, ids: Vec<i64>, folder_id: i64) -> R<()> {
    let db = state.db.clone();
    blocking(move || imap_sync::move_messages(&db, &ids, folder_id)).await
}

/// Löschen nur in der App. Am Server bleibt die Mail unverändert.
#[tauri::command]
fn delete_messages(state: State<AppState>, ids: Vec<i64>) -> R<()> {
    db::hide_messages(&state.db.conn()?, &ids)
}

/// "Spam" bzw. "Kein Spam": am Server in den Spam-Ordner bzw. Posteingang des jeweiligen Kontos.
#[tauri::command]
async fn move_to_role(state: State<'_, AppState>, ids: Vec<i64>, role: String) -> R<()> {
    if role != "junk" && role != "inbox" {
        return Err("Unbekanntes Ziel".into());
    }
    let db = state.db.clone();
    blocking(move || imap_sync::move_to_role(&db, &ids, &role)).await
}

#[tauri::command]
async fn set_seen_many(state: State<'_, AppState>, ids: Vec<i64>, seen: bool) -> R<()> {
    let db = state.db.clone();
    blocking(move || {
        for id in &ids {
            let m = db::get_message(&db.conn()?, *id)?;
            db::set_flags(&db.conn()?, *id, seen, m.flagged)?;
        }
        // Am Server im Hintergrund nachziehen
        let db2 = db.clone();
        std::thread::spawn(move || {
            for id in ids {
                let _ = imap_sync::set_seen(&db2, id, seen);
            }
        });
        Ok(())
    })
    .await
}

// ---------- Anhänge ----------

#[tauri::command]
async fn open_attachment(app: AppHandle, state: State<'_, AppState>, message_id: i64, idx: usize) -> R<()> {
    let db = state.db.clone();
    let cache = attachments::cache_dir(&app);
    let f = blocking(move || attachments::materialize(&db, &cache, message_id, idx)).await?;
    app.opener().open_path(f.path, None::<&str>).map_err(|e| format!("Datei konnte nicht geöffnet werden: {e}"))
}

#[tauri::command]
async fn save_attachment(app: AppHandle, state: State<'_, AppState>, message_id: i64, idx: usize, dest: String) -> R<()> {
    let db = state.db.clone();
    let cache = attachments::cache_dir(&app);
    blocking(move || attachments::save_to(&db, &cache, message_id, idx, std::path::Path::new(&dest))).await
}

#[tauri::command]
async fn save_all_attachments(app: AppHandle, state: State<'_, AppState>, message_id: i64, dir: String) -> R<usize> {
    let db = state.db.clone();
    let cache = attachments::cache_dir(&app);
    blocking(move || attachments::save_all(&db, &cache, message_id, std::path::Path::new(&dir))).await
}

#[tauri::command]
async fn attachment_preview(app: AppHandle, state: State<'_, AppState>, message_id: i64, idx: usize) -> R<Option<String>> {
    let db = state.db.clone();
    let cache = attachments::cache_dir(&app);
    blocking(move || attachments::preview(&db, &cache, message_id, idx)).await
}

/// Anhänge einer Mail als Dateien bereitstellen (Weiterleiten, Entwurf fortsetzen).
#[tauri::command]
async fn attachments_as_files(app: AppHandle, state: State<'_, AppState>, message_id: i64) -> R<Vec<attachments::LocalFile>> {
    let db = state.db.clone();
    let cache = attachments::cache_dir(&app);
    blocking(move || attachments::materialize_all(&db, &cache, message_id)).await
}

/// Öffnet eine Datei auf dem Computer (z. B. einen Anhang vor dem Senden) im passenden Programm.
#[tauri::command]
fn open_local_file(app: AppHandle, path: String) -> R<()> {
    let p = std::path::Path::new(&path);
    if !p.is_file() {
        return Err(format!("Die Datei gibt es nicht mehr: {path}"));
    }
    app.opener().open_path(path, None::<&str>).map_err(|e| format!("Datei konnte nicht geöffnet werden: {e}"))
}

#[tauri::command]
fn file_info(paths: Vec<String>) -> Vec<attachments::LocalFile> {
    attachments::file_info(&paths)
}

/// Newsletter abmelden. Liefert, was passiert ist: "oneclick", "mail" oder eine Adresse zum Öffnen im Browser.
#[tauri::command]
async fn unsubscribe(state: State<'_, AppState>, id: i64) -> R<serde_json::Value> {
    let db = state.db.clone();
    blocking(move || {
        let m = db::get_message(&db.conn()?, id)?;
        let plan = unsubscribe::plan(&m.list_unsubscribe, m.unsubscribe_post)
            .ok_or("Diese Mail enthält keine Abmelde-Angabe.")?;
        let result = match plan {
            unsubscribe::Plan::OneClick(url) => {
                unsubscribe::one_click(&url)?;
                serde_json::json!({ "method": "oneclick" })
            }
            unsubscribe::Plan::Mail { to, subject, body } => {
                // Von der Adresse abmelden, an die der Newsletter ging
                let conn = db.conn()?;
                let acc = db::get_account(&conn, m.account_id)?;
                let identity = db::list_identities(&conn)?
                    .into_iter()
                    .find(|i| i.account_id == acc.id && m.to_text.to_lowercase().contains(&i.email.to_lowercase()));
                drop(conn);
                let mail = smtp::Outgoing {
                    account_id: acc.id,
                    identity_id: identity.map(|i| i.id),
                    to: to.clone(),
                    cc: String::new(),
                    bcc: String::new(),
                    subject,
                    text: body.clone(),
                    html: format!("<p>{}</p>", body.replace('<', "&lt;")),
                    in_reply_to: None,
                    message_id: None,
                    attachments: vec![],
                };
                let (acc, sender) = sender_for(&db, &mail)?;
                let cred = imap_sync::credentials(&acc)?;
                let built = smtp::build(&sender, &mail, false)?;
                smtp::send(&acc, &cred, &built.message)?;
                serde_json::json!({ "method": "mail", "to": to })
            }
            unsubscribe::Plan::Browser(url) => serde_json::json!({ "method": "browser", "url": url }),
        };
        db::mark_unsubscribed(&db.conn()?, id)?;
        Ok(result)
    })
    .await
}

/// Abmeldung über einen Link im Text (ältere Mails ohne Abmelde-Angabe): nur merken.
#[tauri::command]
fn mark_unsubscribed(state: State<AppState>, id: i64) -> R<()> {
    db::mark_unsubscribed(&state.db.conn()?, id)
}

#[tauri::command]
fn restore_messages(state: State<AppState>, ids: Vec<i64>) -> R<()> {
    db::restore_messages(&state.db.conn()?, &ids)
}

#[tauri::command]
async fn create_folder(state: State<'_, AppState>, account_id: i64, parent_id: Option<i64>, name: String) -> R<()> {
    let db = state.db.clone();
    blocking(move || imap_sync::create_folder(&db, account_id, parent_id, &name)).await
}

// ---------- Senden und Entwürfe ----------

fn sender_for(db: &Db, mail: &smtp::Outgoing) -> R<(Account, smtp::Sender)> {
    let conn = db.conn()?;
    let acc = db::get_account(&conn, mail.account_id)?;
    let sender = match mail.identity_id {
        Some(iid) => {
            let i = db::get_identity(&conn, iid)?;
            if i.account_id != acc.id {
                return Err("Diese Absenderadresse gehört zu einem anderen Konto.".into());
            }
            smtp::Sender { name: i.display_name, email: i.email }
        }
        None => smtp::Sender { name: acc.display_name.clone(), email: acc.email.clone() },
    };
    Ok((acc, sender))
}

#[tauri::command]
async fn send_mail(state: State<'_, AppState>, mail: smtp::Outgoing, discard_draft_from: Vec<i64>) -> R<()> {
    let db = state.db.clone();
    blocking(move || {
        let (acc, sender) = sender_for(&db, &mail)?;
        let cred = imap_sync::credentials(&acc)?;
        let built = smtp::build(&sender, &mail, false)?;
        smtp::send(&acc, &cred, &built.message)?;
        let now = chrono::Utc::now().timestamp();
        let conn = db.conn()?;
        for r in &built.recipients {
            let name = r.name.clone().unwrap_or_default();
            db::remember_contact(&conn, &r.email.to_string(), &name, true, now)?;
        }
        drop(conn);
        // Ablage in "Gesendet" und Aufräumen der Entwürfe dürfen das Senden nicht als fehlgeschlagen melden.
        let _ = imap_sync::append_sent(&db, acc.id, &built.raw);
        if let Some(id) = &mail.message_id {
            for account_id in discard_draft_from {
                let _ = imap_sync::discard_draft(&db, account_id, id);
            }
        }
        Ok(())
    })
    .await
}

/// Speichert den Entwurf im Entwürfe-Ordner am Server (ersetzt die vorherige Fassung).
#[tauri::command]
async fn save_draft(state: State<'_, AppState>, mail: smtp::Outgoing) -> R<()> {
    let db = state.db.clone();
    blocking(move || {
        let id = mail.message_id.clone().ok_or("Entwurf ohne Kennung")?;
        let (_, sender) = sender_for(&db, &mail)?;
        let built = smtp::build(&sender, &mail, true)?;
        imap_sync::save_draft(&db, mail.account_id, &built.raw, &id)
    })
    .await
}

#[tauri::command]
async fn discard_draft(state: State<'_, AppState>, account_id: i64, message_id: String) -> R<()> {
    let db = state.db.clone();
    blocking(move || imap_sync::discard_draft(&db, account_id, &message_id)).await
}

// ---------- Kontakte ----------

#[tauri::command]
fn search_contacts(state: State<AppState>, query: String) -> R<Vec<Contact>> {
    db::search_contacts(&state.db.conn()?, query.trim(), 8)
}

/// Speichert einen Kontakt. Ist ein Google-Konto verbunden, auch in Google Kontakte.
#[tauri::command]
async fn save_contact(state: State<'_, AppState>, email: String, name: String) -> R<String> {
    let db = state.db.clone();
    blocking(move || {
        let conn = db.conn()?;
        let google_acc = db::list_accounts(&conn)?.into_iter().find(|a| a.auth_type == "oauth");
        drop(conn);
        let mut source = "saved";
        if let Some(acc) = google_acc {
            let refresh = secrets::get_password(acc.id)?;
            let token = google::access_token(acc.id, &refresh)?;
            google::create_contact(&token, &email, &name)?;
            source = "google";
        }
        db::save_contact(&db.conn()?, &email, &name, source)?;
        Ok(source.to_string())
    })
    .await
}

#[tauri::command]
fn contact_source(state: State<AppState>, email: String) -> R<Option<String>> {
    db::contact_source(&state.db.conn()?, &email)
}

fn sync_google_contacts(db: &Db, acc: &Account) -> R<()> {
    let refresh = secrets::get_password(acc.id)?;
    let token = google::access_token(acc.id, &refresh)?;
    let list = google::fetch_contacts(&token)?;
    let conn = db.conn()?;
    conn.execute_batch("BEGIN").map_err(|e| e.to_string())?;
    for (email, name) in list {
        db::save_contact(&conn, &email, &name, "google")?;
    }
    conn.execute_batch("COMMIT").map_err(|e| e.to_string())
}

// ---------- Abgleich ----------

#[tauri::command]
fn is_syncing(state: State<AppState>) -> bool {
    state.syncing.load(Ordering::SeqCst)
}

/// Startet den Abgleich aller Konten im Hintergrund. Die Oberfläche bekommt
/// "mail-changed" während des Abgleichs und "sync-done" am Ende.
#[tauri::command]
fn sync_now(app: AppHandle, state: State<AppState>) -> R<bool> {
    if state.syncing.swap(true, Ordering::SeqCst) {
        return Ok(false);
    }
    let db = state.db.clone();
    let flag = state.syncing.clone();
    std::thread::spawn(move || {
        let accounts = db.conn().and_then(|c| db::list_accounts(&c)).unwrap_or_default();
        // Konten parallel abgleichen, jedes in einem eigenen Thread.
        let handles: Vec<_> = accounts
            .into_iter()
            .map(|a| {
                let db = db.clone();
                let app = app.clone();
                std::thread::spawn(move || {
                    let progress = || {
                        let _ = app.emit("mail-changed", ());
                    };
                    let (new_ids, mut res) = imap_sync::sync_account(&db, a.id, &progress);
                    notify::new_mail(&app, &db, &new_ids);
                    if a.auth_type == "oauth" {
                        if let Err(e) = sync_google_contacts(&db, &a) {
                            res = Err(match res {
                                Ok(()) => format!("Google Kontakte: {e}"),
                                Err(prev) => format!("{prev}; Google Kontakte: {e}"),
                            });
                        }
                    }
                    if let Ok(c) = db.conn() {
                        let _ = db::set_account_error(&c, a.id, res.as_ref().err().map(|s| s.as_str()));
                    }
                })
            })
            .collect();
        for h in handles {
            let _ = h.join();
        }
        flag.store(false, Ordering::SeqCst);
        let _ = app.emit("mail-changed", ());
        let _ = app.emit("sync-done", ());
    });
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = Db::open(&dir.join("mail.sqlite3")).map_err(|e| e.to_string())?;
            let live = live::Live::default();
            live.ensure_running(app.handle(), &db);
            app.manage(AppState { db, syncing: Arc::new(AtomicBool::new(false)), live });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_accounts,
            save_account,
            google_available,
            google_sign_in,
            update_signature,
            delete_account,
            list_identities,
            list_folders,
            list_messages,
            search,
            trust_sender,
            deleted_count,
            get_message,
            set_seen,
            move_messages,
            delete_messages,
            restore_messages,
            unsubscribe,
            mark_unsubscribed,
            move_to_role,
            set_seen_many,
            open_attachment,
            save_attachment,
            save_all_attachments,
            attachment_preview,
            attachments_as_files,
            file_info,
            open_local_file,
            create_folder,
            send_mail,
            save_draft,
            discard_draft,
            search_contacts,
            save_contact,
            contact_source,
            is_syncing,
            sync_now,
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten der Anwendung");
}
