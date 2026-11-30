//! Versand über SMTP.

use crate::db::Account;
use lettre::message::header::ContentType;
use lettre::message::{Mailbox, Mailboxes};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{Message, SmtpTransport, Transport};
use serde::Deserialize;

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Outgoing {
    pub account_id: i64,
    pub to: String,
    pub cc: String,
    pub bcc: String,
    pub subject: String,
    /// Fertiger Text inklusive Signatur und Zitat.
    pub body: String,
    pub in_reply_to: Option<String>,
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

pub struct Built {
    pub raw: Vec<u8>,
    pub message: Message,
    pub recipients: Vec<Mailbox>,
}

pub fn build(acc: &Account, out: &Outgoing) -> Result<Built, String> {
    let from_name = if acc.display_name.trim().is_empty() { None } else { Some(acc.display_name.clone()) };
    let from = Mailbox::new(
        from_name,
        acc.email.parse().map_err(|_| format!("Absenderadresse ungültig: {}", acc.email))?,
    );
    let to = parse_list(&out.to, "An")?;
    let cc = parse_list(&out.cc, "Cc")?;
    let bcc = parse_list(&out.bcc, "Bcc")?;
    if to.is_empty() && cc.is_empty() && bcc.is_empty() {
        return Err("Bitte mindestens einen Empfänger angeben.".into());
    }
    let mut b = Message::builder().from(from).subject(out.subject.clone());
    for m in &to {
        b = b.to(m.clone());
    }
    for m in &cc {
        b = b.cc(m.clone());
    }
    for m in &bcc {
        b = b.bcc(m.clone());
    }
    if let Some(id) = &out.in_reply_to {
        if !id.is_empty() {
            let id = if id.starts_with('<') { id.clone() } else { format!("<{id}>") };
            b = b.in_reply_to(id.clone()).references(id);
        }
    }
    let message = b
        .header(ContentType::TEXT_PLAIN)
        .body(out.body.replace("\r\n", "\n").replace('\n', "\r\n"))
        .map_err(|e| format!("Mail konnte nicht erstellt werden: {e}"))?;
    let mut recipients = to;
    recipients.extend(cc);
    recipients.extend(bcc);
    // Für die Ablage in "Gesendet" ohne Bcc-Kopfzeile.
    let raw = message.formatted();
    Ok(Built { raw, message, recipients })
}

pub fn send(acc: &Account, password: &str, msg: &Message) -> Result<(), String> {
    let host = acc.smtp_host.as_str();
    let builder = if acc.smtp_security == "starttls" {
        SmtpTransport::starttls_relay(host)
    } else {
        SmtpTransport::relay(host)
    }
    .map_err(|e| format!("SMTP-Server {host} nicht erreichbar: {e}"))?;
    let mailer = builder
        .port(acc.smtp_port)
        .credentials(Credentials::new(acc.username.clone(), password.to_string()))
        .build();
    mailer.send(msg).map_err(|e| format!("Senden fehlgeschlagen: {e}"))?;
    Ok(())
}

pub fn test_login(acc: &Account, password: &str) -> Result<(), String> {
    let host = acc.smtp_host.as_str();
    let builder = if acc.smtp_security == "starttls" {
        SmtpTransport::starttls_relay(host)
    } else {
        SmtpTransport::relay(host)
    }
    .map_err(|e| format!("SMTP-Server {host} nicht erreichbar: {e}"))?;
    let mailer = builder
        .port(acc.smtp_port)
        .credentials(Credentials::new(acc.username.clone(), password.to_string()))
        .build();
    match mailer.test_connection() {
        Ok(true) => Ok(()),
        Ok(false) => Err(format!("SMTP-Server {host} antwortet nicht.")),
        Err(e) => Err(format!("SMTP-Anmeldung bei {host} fehlgeschlagen: {e}")),
    }
}
