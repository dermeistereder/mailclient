//! Anhänge empfangener Mails: öffnen, speichern, Vorschau, und zum Weiterleiten bereitstellen.
//! Die komplette Mail wird beim ersten Zugriff vom Server geholt und zwischengespeichert.

use crate::db::{self, Db};
use crate::{imap_sync, mail};
use base64::Engine;
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFile {
    pub path: String,
    pub name: String,
    pub size: u64,
}

/// Zeichen, die Windows in Dateinamen nicht erlaubt, ersetzen.
pub fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    if trimmed.is_empty() { "Anhang".into() } else { trimmed }
}

fn raw_message(db: &Db, cache: &Path, message_id: i64) -> Result<Vec<u8>, String> {
    let file = cache.join("raw").join(format!("{message_id}.eml"));
    if let Ok(bytes) = std::fs::read(&file) {
        return Ok(bytes);
    }
    let raw = imap_sync::fetch_raw(db, message_id)?;
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(&file, &raw);
    Ok(raw)
}

/// Liste der Anhänge neu bestimmen (für Mails aus älteren Versionen).
pub fn refresh_list(db: &Db, cache: &Path, message_id: i64) -> Result<(), String> {
    let raw = raw_message(db, cache, message_id)?;
    let m = db::get_message(&db.conn()?, message_id)?;
    let p = mail::parse(&raw, m.uid, m.date, m.seen, m.flagged, true);
    db::update_body(&db.conn()?, message_id, &p.msg)
}

/// Legt einen Anhang als Datei im Zwischenspeicher ab und liefert den Pfad.
pub fn materialize(db: &Db, cache: &Path, message_id: i64, idx: usize) -> Result<LocalFile, String> {
    let raw = raw_message(db, cache, message_id)?;
    let (name, _, bytes) = mail::extract_attachment(&raw, idx).ok_or("Anhang nicht gefunden")?;
    let dir = cache.join("attachments").join(message_id.to_string()).join(idx.to_string());
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(safe_name(&name));
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(LocalFile { path: path.to_string_lossy().to_string(), name, size: bytes.len() as u64 })
}

/// Alle sichtbaren Anhänge einer Mail als Dateien (zum Weiterleiten oder Entwurf fortsetzen).
pub fn materialize_all(db: &Db, cache: &Path, message_id: i64) -> Result<Vec<LocalFile>, String> {
    let raw = raw_message(db, cache, message_id)?;
    mail::list_attachments(&raw)
        .into_iter()
        .map(|a| materialize(db, cache, message_id, a.idx))
        .collect()
}

/// Speichert einen Anhang an einem gewählten Ort.
pub fn save_to(db: &Db, cache: &Path, message_id: i64, idx: usize, dest: &Path) -> Result<(), String> {
    let f = materialize(db, cache, message_id, idx)?;
    std::fs::copy(&f.path, dest).map_err(|e| format!("Speichern fehlgeschlagen: {e}"))?;
    Ok(())
}

/// Speichert alle Anhänge in einen Ordner. Gleichnamige Dateien bekommen eine Nummer.
pub fn save_all(db: &Db, cache: &Path, message_id: i64, dir: &Path) -> Result<usize, String> {
    let files = materialize_all(db, cache, message_id)?;
    for f in &files {
        let mut target = dir.join(safe_name(&f.name));
        let mut n = 2;
        while target.exists() {
            let stem = Path::new(&f.name).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let ext = Path::new(&f.name).extension().map(|s| format!(".{}", s.to_string_lossy())).unwrap_or_default();
            target = dir.join(safe_name(&format!("{stem} ({n}){ext}")));
            n += 1;
        }
        std::fs::copy(&f.path, &target).map_err(|e| format!("Speichern fehlgeschlagen: {e}"))?;
    }
    Ok(files.len())
}

/// Kleine Vorschau für Bild-Anhänge als data:-Adresse.
pub fn preview(db: &Db, cache: &Path, message_id: i64, idx: usize) -> Result<Option<String>, String> {
    let raw = raw_message(db, cache, message_id)?;
    let Some((_, mime, bytes)) = mail::extract_attachment(&raw, idx) else { return Ok(None) };
    if !mime.starts_with("image/") || bytes.len() > 8 * 1024 * 1024 || mime.contains("svg") {
        return Ok(None);
    }
    Ok(Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))))
}

pub fn file_info(paths: &[String]) -> Vec<LocalFile> {
    paths
        .iter()
        .filter_map(|p| {
            let meta = std::fs::metadata(p).ok()?;
            if !meta.is_file() {
                return None;
            }
            Some(LocalFile {
                path: p.clone(),
                name: Path::new(p).file_name()?.to_string_lossy().to_string(),
                size: meta.len(),
            })
        })
        .collect()
}

pub fn cache_dir(app: &tauri::AppHandle) -> PathBuf {
    use tauri::Manager;
    app.path().app_cache_dir().unwrap_or_else(|_| std::env::temp_dir().join("meistermail"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_safe_names() {
        assert_eq!(safe_name("Rechnung: 03/2026?.pdf"), "Rechnung_ 03_2026_.pdf");
        assert_eq!(safe_name("  "), "Anhang");
    }
}
