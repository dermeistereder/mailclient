//! Erstellen und Versenden von Mails über SMTP.

use crate::db::Account;
use crate::imap_sync::Cred;
use base64::Engine;
use lettre::message::header::{ContentType, HeaderName, HeaderValue};
use lettre::message::{Attachment, Mailbox, Mailboxes, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::{Credentials, Mechanism};
use lettre::address::Envelope;
use lettre::{Message, SmtpTransport, Transport};
use serde::Deserialize;

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Outgoing {
    pub account_id: i64,
    /// Zusätzliche Absenderadresse; ohne Angabe die Hauptadresse des Kontos.
    pub identity_id: Option<i64>,
    pub to: String,
    pub cc: String,
    pub bcc: String,
    pub subject: String,
    /// Fertiger Text inklusive Signatur und Zitat (für Empfänger ohne HTML).
    pub text: String,
    /// Dieselbe Nachricht als HTML. Eingebettete Bilder als data:-Adressen.
    pub html: String,
    pub in_reply_to: Option<String>,
    /// Feste Message-ID, damit Entwürfe am Server wiedererkannt werden.
    pub message_id: Option<String>,
    /// Dateien auf dem Computer, die angehängt werden
    #[serde(default)]
    pub attachments: Vec<String>,
}

/// Obergrenze, die die meisten Anbieter (auch Gmail) akzeptieren, nach Kodierung ca. 25 MB.
pub const MAX_ATTACHMENT_BYTES: u64 = 25 * 1024 * 1024;

pub fn mime_for(name: &str) -> &'static str {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "pdf" => "application/pdf",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" => "image/heic",
        "txt" => "text/plain",
        "csv" => "text/csv",
        "html" | "htm" => "text/html",
        "zip" => "application/zip",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "odt" => "application/vnd.oasis.opendocument.text",
        "ods" => "application/vnd.oasis.opendocument.spreadsheet",
        "eml" => "message/rfc822",
        "ics" => "text/calendar",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "dwg" => "application/acad",
        "dxf" => "image/vnd.dxf",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

pub struct Sender {
    pub name: String,
    pub email: String,
}

fn parse_list(s: &str, field: &str) -> Result<Vec<Mailbox>, String> {
    let s = s.trim().trim_end_matches(',').trim();
    if s.is_empty() {
        return Ok(vec![]);
    }
    let list: Mailboxes = s
        .parse()
        .map_err(|_| format!("Ungültige Adresse im Feld {field}: {s}"))?;
    Ok(list.into_iter().collect())
}

/// Holt eingebettete Bilder (data:-Adressen) aus dem HTML und ersetzt sie durch cid:-Verweise.
/// Viele Mailprogramme (z. B. Gmail) zeigen data:-Bilder nicht an, eingebettete Anhänge schon.
pub fn extract_inline_images(html: &str) -> (String, Vec<(String, String, Vec<u8>)>) {
    let mut out = String::with_capacity(html.len());
    let mut images = Vec::new();
    let mut rest = html;
    while let Some(pos) = rest.find("data:image/") {
        out.push_str(&rest[..pos]);
        let tail = &rest[pos..];
        let end = tail.find(|c| c == '"' || c == '\'' || c == ')' || c == ' ').unwrap_or(tail.len());
        let uri = &tail[..end];
        let parsed = uri
            .strip_prefix("data:")
            .and_then(|u| u.split_once(";base64,"))
            .and_then(|(mime, data)| {
                base64::engine::general_purpose::STANDARD
                    .decode(data.trim())
                    .ok()
                    .map(|bytes| (mime.to_string(), bytes))
            });
        match parsed {
            Some((mime, bytes)) => {
                let cid = format!("bild{}.{}@mail", images.len() + 1, rand_suffix());
                out.push_str("cid:");
                out.push_str(&cid);
                images.push((cid, mime, bytes));
            }
            None => out.push_str(uri),
        }
        rest = &tail[end..];
    }
    out.push_str(rest);
    (out, images)
}

fn rand_suffix() -> String {
    use rand::Rng;
    format!("{:08x}", rand::thread_rng().gen::<u32>())
}

pub struct Built {
    pub raw: Vec<u8>,
    pub message: Message,
    pub recipients: Vec<Mailbox>,
}

/// `draft` = true: Bcc bleibt als Kopfzeile erhalten und Empfänger sind optional.
pub fn build(sender: &Sender, out: &Outgoing, draft: bool) -> Result<Built, String> {
    let from_name = if sender.name.trim().is_empty() { None } else { Some(sender.name.clone()) };
    let from_addr: lettre::Address = sender
        .email
        .parse()
        .map_err(|_| format!("Absenderadresse ungültig: {}", sender.email))?;
    let from = Mailbox::new(from_name, from_addr.clone());
    let to = parse_list(&out.to, "An")?;
    let cc = parse_list(&out.cc, "Cc")?;
    let bcc = parse_list(&out.bcc, "Bcc")?;
    if !draft && to.is_empty() && cc.is_empty() && bcc.is_empty() {
        return Err("Bitte mindestens einen Empfänger angeben.".into());
    }
    let mut b = Message::builder()
        .from(from)
        .subject(out.subject.clone())
        .message_id(out.message_id.clone());
    for m in &to {
        b = b.to(m.clone());
    }
    for m in &cc {
        b = b.cc(m.clone());
    }
    if !draft {
        for m in &bcc {
            b = b.bcc(m.clone());
        }
    }
    if draft {
        // Entwürfe werden nie verschickt, brauchen aber für den Aufbau einen Empfänger.
        let env = Envelope::new(Some(from_addr.clone()), vec![from_addr]).map_err(|e| e.to_string())?;
        b = b.envelope(env);
    }
    if let Some(id) = &out.in_reply_to {
        if !id.is_empty() {
            let id = if id.starts_with('<') { id.clone() } else { format!("<{id}>") };
            b = b.in_reply_to(id.clone()).references(id);
        }
    }
    let (html, images) = extract_inline_images(&out.html);
    let text = out.text.replace("\r\n", "\n");
    // Anhänge einlesen
    let mut files = Vec::new();
    let mut total: u64 = 0;
    for path in &out.attachments {
        let p = std::path::Path::new(path);
        let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "Anhang".into());
        let bytes = std::fs::read(p).map_err(|e| format!("Anhang „{name}“ konnte nicht gelesen werden: {e}"))?;
        total += bytes.len() as u64;
        files.push((name, bytes));
    }
    if total > MAX_ATTACHMENT_BYTES {
        return Err(format!(
            "Die Anhänge sind zusammen {:.1} MB groß. Die meisten Mail-Anbieter erlauben höchstens 25 MB.",
            total as f64 / 1024.0 / 1024.0
        ));
    }
    let body_part = if images.is_empty() {
        MultiPart::alternative()
            .singlepart(SinglePart::plain(text))
            .singlepart(SinglePart::html(html))
    } else {
        let mut related = MultiPart::related().singlepart(SinglePart::html(html));
        for (cid, mime, bytes) in images {
            let ct = ContentType::parse(&mime).unwrap_or(ContentType::parse("image/png").unwrap());
            related = related.singlepart(Attachment::new_inline(cid).body(bytes, ct));
        }
        MultiPart::alternative().singlepart(SinglePart::plain(text)).multipart(related)
    };
    let full = if files.is_empty() {
        body_part
    } else {
        let mut mixed = MultiPart::mixed().multipart(body_part);
        for (name, bytes) in files {
            let ct = ContentType::parse(mime_for(&name)).unwrap_or(ContentType::parse("application/octet-stream").unwrap());
            mixed = mixed.singlepart(Attachment::new(name).body(bytes, ct));
        }
        mixed
    };
    let mut message = b
        .multipart(full)
        .map_err(|e| format!("Mail konnte nicht erstellt werden: {e}"))?;
    if draft && !bcc.is_empty() {
        // Im Entwurf soll Bcc sichtbar bleiben, damit man ihn woanders weiterschreiben kann.
        let list = bcc.iter().map(|m| m.to_string()).collect::<Vec<_>>().join(", ");
        message
            .headers_mut()
            .insert_raw(HeaderValue::new(HeaderName::new_from_ascii_str("Bcc"), list));
    }
    let mut recipients = to;
    recipients.extend(cc);
    recipients.extend(bcc);
    let raw = message.formatted();
    Ok(Built { raw, message, recipients })
}

fn transport(acc: &Account, cred: &Cred) -> Result<SmtpTransport, String> {
    let host = acc.smtp_host.as_str();
    let builder = if acc.smtp_security == "starttls" {
        SmtpTransport::starttls_relay(host)
    } else {
        SmtpTransport::relay(host)
    }
    .map_err(|e| format!("SMTP-Server {host} nicht erreichbar: {e}"))?;
    let mut builder = builder
        .port(acc.smtp_port)
        .credentials(Credentials::new(acc.username.clone(), cred.secret().to_string()));
    if matches!(cred, Cred::Token(_)) {
        builder = builder.authentication(vec![Mechanism::Xoauth2]);
    }
    Ok(builder.build())
}

pub fn send(acc: &Account, cred: &Cred, msg: &Message) -> Result<(), String> {
    transport(acc, cred)?
        .send(msg)
        .map_err(|e| format!("Senden fehlgeschlagen: {e}"))?;
    Ok(())
}

pub fn test_login(acc: &Account, cred: &Cred) -> Result<(), String> {
    match transport(acc, cred)?.test_connection() {
        Ok(true) => Ok(()),
        Ok(false) => Err(format!("SMTP-Server {} antwortet nicht.", acc.smtp_host)),
        Err(e) => Err(format!("SMTP-Anmeldung bei {} fehlgeschlagen: {e}", acc.smtp_host)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn out(bcc: &str, html: &str) -> Outgoing {
        Outgoing {
            account_id: 1,
            identity_id: None,
            to: "Martina Huber <m@beispiel.at>, ".into(),
            cc: "".into(),
            bcc: bcc.into(),
            subject: "Termin".into(),
            text: "Hallo\n\n-- \nGrüße".into(),
            html: html.into(),
            in_reply_to: None,
            message_id: Some("<entwurf-1@beispiel.at>".into()),
            attachments: vec![],
        }
    }

    fn sender() -> Sender {
        Sender { name: "Stephan".into(), email: "office@beispiel.at".into() }
    }

    #[test]
    fn inline_images_become_cid_parts() {
        let html = r#"<p>Hallo</p><img src="data:image/png;base64,iVBORw0KGgo="><img src='data:image/gif;base64,R0lGODlh'>"#;
        let (out, imgs) = extract_inline_images(html);
        assert_eq!(imgs.len(), 2);
        assert!(!out.contains("data:image"));
        assert!(out.contains(&format!("cid:{}", imgs[0].0)));
        assert_eq!(imgs[0].1, "image/png");
    }

    #[test]
    fn builds_html_mail_with_text_alternative_and_identity() {
        let b = build(&sender(), &out("", "<p>Hallo</p><img src=\"data:image/png;base64,iVBORw0KGgo=\">"), false).unwrap();
        let raw = String::from_utf8_lossy(&b.raw);
        assert!(raw.contains("multipart/alternative"));
        assert!(raw.contains("multipart/related"));
        assert!(raw.contains("Content-ID"));
        assert!(raw.contains("From: Stephan <office@beispiel.at>"));
        assert!(raw.contains("<entwurf-1@beispiel.at>"));
    }

    #[test]
    fn bcc_is_hidden_when_sending_but_kept_in_drafts() {
        let sent = build(&sender(), &out("geheim@beispiel.at", "<p>x</p>"), false).unwrap();
        assert!(!String::from_utf8_lossy(&sent.raw).contains("geheim@beispiel.at"));
        assert_eq!(sent.recipients.len(), 2);
        let draft = build(&sender(), &out("geheim@beispiel.at", "<p>x</p>"), true).unwrap();
        assert!(String::from_utf8_lossy(&draft.raw).contains("Bcc: geheim@beispiel.at"));
    }

    #[test]
    fn attachments_are_added_and_can_be_read_back() {
        let dir = std::env::temp_dir().join(format!("mm-test-{}", rand_suffix()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("Angebot Müller.pdf");
        std::fs::write(&file, b"%PDF-1.4 test").unwrap();
        let mut o = out("", "<p>Anbei das Angebot</p>");
        o.attachments = vec![file.to_string_lossy().to_string()];
        let b = build(&sender(), &o, false).unwrap();
        let raw = String::from_utf8_lossy(&b.raw);
        assert!(raw.contains("multipart/mixed"));
        let list = crate::mail::list_attachments(&b.raw);
        assert_eq!(list.len(), 1, "{raw}");
        assert_eq!(list[0].name, "Angebot Müller.pdf");
        assert_eq!(list[0].mime, "application/pdf");
        let (_, _, bytes) = crate::mail::extract_attachment(&b.raw, list[0].idx).unwrap();
        assert_eq!(bytes, b"%PDF-1.4 test");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn draft_without_recipients_is_allowed() {
        let mut o = out("", "<p>x</p>");
        o.to = String::new();
        assert!(build(&sender(), &o, true).is_ok());
        assert!(build(&sender(), &o, false).is_err());
    }
}
