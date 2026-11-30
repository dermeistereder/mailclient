//! Windows-Benachrichtigungen bei neuen Mails. Ein Klick öffnet die Mail in MeisterMail.

use crate::db::{self, Db};
use tauri::{AppHandle, Emitter, Manager};

/// Höchstens so viele einzelne Hinweise auf einmal, darüber eine Sammelmeldung.
const MAX_SINGLE: usize = 3;

pub fn new_mail(app: &AppHandle, db: &Db, ids: &[i64]) {
    if ids.is_empty() {
        return;
    }
    let _ = app.emit("mail-changed", ());
    let Ok(conn) = db.conn() else { return };
    let Ok(list) = db::notifiable(&conn, ids) else { return };
    if list.is_empty() {
        return;
    }
    if list.len() <= MAX_SINGLE {
        for (m, account) in &list {
            let from = if m.from_name.is_empty() { m.from_addr.clone() } else { m.from_name.clone() };
            let subject = if m.subject.is_empty() { "(Kein Betreff)".to_string() } else { m.subject.clone() };
            show(app, &from, &subject, &format!("{account} · {}", m.preview.chars().take(90).collect::<String>()), Some(m.id));
        }
    } else {
        let senders: Vec<String> = list
            .iter()
            .take(4)
            .map(|(m, _)| if m.from_name.is_empty() { m.from_addr.clone() } else { m.from_name.clone() })
            .collect();
        show(app, &format!("{} neue Mails", list.len()), &senders.join(", "), "", None);
    }
}

/// Holt das Hauptfenster nach vorne und öffnet (optional) eine bestimmte Mail.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn focus(app: &AppHandle, message_id: Option<i64>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    if let Some(id) = message_id {
        let _ = app.emit("open-message", id);
    }
}

#[cfg(windows)]
fn show(app: &AppHandle, title: &str, line1: &str, line2: &str, message_id: Option<i64>) {
    use tauri_winrt_notification::{Sound, Toast};
    // Die App-Kennung muss zur Verknüpfung im Startmenü passen, die der Installer anlegt.
    let app_id = app.config().identifier.clone();
    let handle = app.clone();
    let mut toast = Toast::new(&app_id).title(title).text1(line1).sound(Some(Sound::Mail));
    if !line2.is_empty() {
        toast = toast.text2(line2);
    }
    let res = toast
        .on_activated(move |_| {
            focus(&handle, message_id);
            Ok(())
        })
        .show();
    if let Err(e) = res {
        eprintln!("Benachrichtigung fehlgeschlagen: {e}");
    }
}

#[cfg(not(windows))]
fn show(_app: &AppHandle, title: &str, line1: &str, line2: &str, message_id: Option<i64>) {
    // Außerhalb von Windows (nur Entwicklung/Tests): Ausgabe in der Konsole.
    println!("[Benachrichtigung] {title} | {line1} | {line2} | {message_id:?}");
}
