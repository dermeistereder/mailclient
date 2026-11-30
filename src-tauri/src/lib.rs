mod db;
mod imap_sync;
mod mail;
mod secrets;
mod smtp;
mod utf7;

use db::{Account, Contact, Db, Folder, MessageDetail, MessageSummary, Scope};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

struct AppState {
    db: Db,
    syncing: Arc<AtomicBool>,
}

type R<T> = Result<T, String>;

/// IMAP und SMTP blockieren: alles Netzwerkseitige läuft in einem eigenen Thread.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn list_accounts(state: State<AppState>) -> R<Vec<Account>> {
    db::list_accounts(&state.db.conn()?)
}

#[tauri::command]
async fn save_account(state: State<'_, AppState>, account: Account, password: Option<String>) -> R<i64> {
    let db = state.db.clone();
    blocking(move || {
        let pw = match password.as_deref() {
            Some(p) if !p.is_empty() => Some(p.to_string()),
            _ => None,
        };
        // Zugangsdaten prüfen, bevor gespeichert wird.
        let check_pw = match &pw {
            Some(p) => p.clone(),
            None if account.id > 0 => secrets::get_password(account.id)?,
            None => return Err("Bitte das Passwort eingeben.".into()),
        };
        imap_sync::test_login(&account, &check_pw)?;
        smtp::test_login(&account, &check_pw)?;
        let conn = db.conn()?;
        let id = db::save_account(&conn, &account)?;
        if let Some(p) = pw {
            secrets::set_password(id, &p)?;
        }
        Ok(id)
    })
    .await
}

#[tauri::command]
fn update_signature(state: State<AppState>, account_id: i64, signature: String) -> R<()> {
    let conn = state.db.conn()?;
    let mut a = db::get_account(&conn, account_id)?;
    a.signature = signature;
    db::save_account(&conn, &a)?;
    Ok(())
}

#[tauri::command]
fn delete_account(state: State<AppState>, account_id: i64) -> R<()> {
    db::delete_account(&state.db.conn()?, account_id)?;
    secrets::delete_password(account_id);
    Ok(())
}

#[tauri::command]
fn list_folders(state: State<AppState>) -> R<Vec<Folder>> {
    db::list_folders(&state.db.conn()?)
}

#[tauri::command]
fn list_messages(state: State<AppState>, scope: Scope, limit: i64, offset: i64) -> R<Vec<MessageSummary>> {
    db::list_messages(&state.db.conn()?, &scope, limit, offset)
}

#[tauri::command]
fn search(state: State<AppState>, query: String) -> R<Vec<MessageSummary>> {
    db::search(&state.db.conn()?, &query, 500)
}

#[tauri::command]
async fn get_message(state: State<'_, AppState>, id: i64, allow_remote: bool) -> R<MessageDetail> {
    let db = state.db.clone();
    blocking(move || {
        let conn = db.conn()?;
        let mut m = db::get_message(&conn, id)?;
        if !m.body_loaded {
            drop(conn);
            imap_sync::load_body(&db, id)?;
            m = db::get_message(&db.conn()?, id)?;
        }
        if let Some(html) = &m.body_html {
            let (clean, blocked) = mail::sanitize_html(html, allow_remote);
            m.body_html = Some(clean);
            m.has_remote_images = blocked;
        }
        if !m.seen {
            db::set_flags(&db.conn()?, id, true, m.flagged)?;
            let db2 = db.clone();
            std::thread::spawn(move || {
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

#[tauri::command]
async fn delete_messages(state: State<'_, AppState>, ids: Vec<i64>) -> R<()> {
    let db = state.db.clone();
    blocking(move || imap_sync::delete_messages(&db, &ids)).await
}

#[tauri::command]
async fn create_folder(state: State<'_, AppState>, account_id: i64, parent_id: Option<i64>, name: String) -> R<()> {
    let db = state.db.clone();
    blocking(move || imap_sync::create_folder(&db, account_id, parent_id, &name)).await
}

#[tauri::command]
async fn send_mail(state: State<'_, AppState>, mail: smtp::Outgoing) -> R<()> {
    let db = state.db.clone();
    blocking(move || {
        let conn = db.conn()?;
        let acc = db::get_account(&conn, mail.account_id)?;
        drop(conn);
        let pw = secrets::get_password(acc.id)?;
        let built = smtp::build(&acc, &mail)?;
        smtp::send(&acc, &pw, &built.message)?;
        let now = chrono::Utc::now().timestamp();
        let conn = db.conn()?;
        for r in &built.recipients {
            let name = r.name.clone().unwrap_or_default();
            db::remember_contact(&conn, &r.email.to_string(), &name, true, now)?;
        }
        drop(conn);
        // Ablage in "Gesendet" darf das Senden nicht als fehlgeschlagen melden.
        let _ = imap_sync::append_sent(&db, acc.id, &built.raw);
        Ok(())
    })
    .await
}

#[tauri::command]
fn search_contacts(state: State<AppState>, query: String) -> R<Vec<Contact>> {
    db::search_contacts(&state.db.conn()?, query.trim(), 8)
}

#[tauri::command]
fn save_contact(state: State<AppState>, email: String, name: String) -> R<()> {
    db::save_contact(&state.db.conn()?, &email, &name, "saved")
}

#[tauri::command]
fn contact_source(state: State<AppState>, email: String) -> R<Option<String>> {
    db::contact_source(&state.db.conn()?, &email)
}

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
                    let notify = || {
                        let _ = app.emit("mail-changed", ());
                    };
                    let res = imap_sync::sync_account(&db, a.id, &notify);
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
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = Db::open(&dir.join("mail.sqlite3")).map_err(|e| e.to_string())?;
            app.manage(AppState { db, syncing: Arc::new(AtomicBool::new(false)) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_accounts,
            save_account,
            update_signature,
            delete_account,
            list_folders,
            list_messages,
            search,
            get_message,
            set_seen,
            move_messages,
            delete_messages,
            create_folder,
            send_mail,
            search_contacts,
            save_contact,
            contact_source,
            is_syncing,
            sync_now,
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten der Anwendung");
}
