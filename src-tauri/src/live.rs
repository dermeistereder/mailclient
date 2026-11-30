//! Hält pro Konto eine Verbindung zum Posteingang offen (IMAP IDLE).
//! Der Server meldet neue Mails sofort, MeisterMail holt sie innerhalb von Sekunden ab.

use crate::db::{self, Db};
use crate::{imap_sync, notify};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::AppHandle;

#[derive(Clone, Default)]
pub struct Live {
    running: Arc<Mutex<HashSet<i64>>>,
}

impl Live {
    /// Startet für jedes Konto, das noch keine offene Verbindung hat, eine.
    pub fn ensure_running(&self, app: &AppHandle, db: &Db) {
        let Ok(accounts) = db.conn().and_then(|c| db::list_accounts(&c)) else { return };
        for acc in accounts {
            let mut running = self.running.lock().unwrap();
            if running.contains(&acc.id) {
                continue;
            }
            running.insert(acc.id);
            drop(running);
            let (app, db, me) = (app.clone(), db.clone(), self.clone());
            std::thread::spawn(move || {
                me.watch(&app, &db, acc.id);
                me.running.lock().unwrap().remove(&acc.id);
            });
        }
    }

    fn watch(&self, app: &AppHandle, db: &Db, account_id: i64) {
        let mut wait = Duration::from_secs(30);
        loop {
            // Konto inzwischen entfernt: aufhören
            let exists = db.conn().and_then(|c| db::get_account(&c, account_id)).is_ok();
            if !exists {
                return;
            }
            let session = imap_sync::open(db, account_id);
            let Ok((_, mut s)) = session else {
                // Keine Verbindung (offline, falsches Passwort): später erneut versuchen.
                std::thread::sleep(wait);
                wait = (wait * 2).min(Duration::from_secs(600));
                continue;
            };
            loop {
                match imap_sync::idle_once(db, account_id, &mut s) {
                    Ok(ids) => {
                        wait = Duration::from_secs(30);
                        notify::new_mail(app, db, &ids);
                        let _ = app_emit_changed(app);
                    }
                    Err(_) => break,
                }
                if db.conn().and_then(|c| db::get_account(&c, account_id)).is_err() {
                    let _ = s.logout();
                    return;
                }
            }
            let _ = s.logout();
            std::thread::sleep(wait);
            wait = (wait * 2).min(Duration::from_secs(600));
        }
    }
}

fn app_emit_changed(app: &AppHandle) -> tauri::Result<()> {
    use tauri::Emitter;
    app.emit("mail-changed", ())
}
