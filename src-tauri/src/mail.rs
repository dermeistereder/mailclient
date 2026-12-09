//! Zerlegt rohe Mails (RFC 5322) in die Felder, die wir speichern und anzeigen.

use crate::db::NewMessage;
use base64::Engine;
use mail_parser::{Address, MessageParser, MimeHeaders};

pub struct Addr {
    pub name: String,
    pub email: String,
}

fn addrs(a: Option<&Address>) -> Vec<Addr> {
    let mut out = Vec::new();
    if let Some(a) = a {
        for x in a.iter() {
            out.push(Addr {
                name: x.name().unwrap_or("").to_string(),
                email: x.address().unwrap_or("").to_string(),
            });
        }
    }
    out
}

pub fn format_addrs(list: &[Addr]) -> String {
    list.iter()
        .map(|a| {
            if a.name.is_empty() {
                a.email.clone()
            } else if a.name.contains(|c| ",;<>@\"()".contains(c)) {
                // Namen mit Komma usw. in Anführungszeichen, sonst zerfällt die Liste beim Antworten
                format!("\"{}\" <{}>", a.name.replace('"', "'"), a.email)
            } else {
                format!("{} <{}>", a.name, a.email)
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

pub fn make_preview(text: &str) -> String {
    let mut out = String::new();
    for line in text.lines() {
        let l = line.trim();
        // Zitierte Zeilen und Leerzeilen überspringen, damit die Vorschau den neuen Text zeigt.
        if l.is_empty() || l.starts_with('>') {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(l);
        if out.chars().count() > 220 {
            break;
        }
    }
    out.chars().take(220).collect()
}

/// Ein Anhang einer empfangenen Mail (ohne Inhalt; der wird bei Bedarf aus der Mail geholt).
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentInfo {
    /// Position unter den Anhängen der Mail
    pub idx: usize,
    pub name: String,
    pub mime: String,
    pub size: usize,
}

fn mime_of(part: &mail_parser::MessagePart) -> String {
    part.content_type()
        .map(|c| format!("{}/{}", c.ctype(), c.subtype().unwrap_or("octet-stream")).to_ascii_lowercase())
        .unwrap_or_else(|| "application/octet-stream".into())
}

fn extension_for(mime: &str) -> &'static str {
    match mime {
        "application/pdf" => ".pdf",
        "image/png" => ".png",
        "image/jpeg" => ".jpg",
        "image/gif" => ".gif",
        "message/rfc822" => ".eml",
        "text/calendar" => ".ics",
        "text/plain" => ".txt",
        _ => "",
    }
}

fn part_name(part: &mail_parser::MessagePart, idx: usize) -> String {
    let mime = mime_of(part);
    match part.attachment_name() {
        Some(n) if !n.trim().is_empty() => n.trim().to_string(),
        _ => format!("Anhang {}{}", idx + 1, extension_for(&mime)),
    }
}

/// Anhänge, die man sehen soll: ohne eingebettete Bilder, die im HTML-Text schon angezeigt werden.
fn visible_attachments(m: &mail_parser::Message) -> Vec<AttachmentInfo> {
    let html = m.body_html(0).map(|h| h.to_string()).unwrap_or_default();
    let mut out = Vec::new();
    for (idx, part) in m.attachments().enumerate() {
        if let Some(cid) = part.content_id() {
            let cid = cid.trim_matches(|c| c == '<' || c == '>');
            if !cid.is_empty() && html.contains(&format!("cid:{cid}")) {
                continue;
            }
        }
        out.push(AttachmentInfo { idx, name: part_name(part, idx), mime: mime_of(part), size: part.contents().len() });
    }
    out
}

/// Holt Name, Typ und Inhalt eines Anhangs aus der rohen Mail.
pub fn extract_attachment(raw: &[u8], idx: usize) -> Option<(String, String, Vec<u8>)> {
    let m = MessageParser::default().parse(raw)?;
    let part = m.attachment(idx)?;
    Some((part_name(part, idx), mime_of(part), part.contents().to_vec()))
}

pub fn list_attachments(raw: &[u8]) -> Vec<AttachmentInfo> {
    MessageParser::default().parse(raw).map(|m| visible_attachments(&m)).unwrap_or_default()
}

pub struct Parsed {
    pub msg: NewMessage,
    pub from: Vec<Addr>,
    pub to: Vec<Addr>,
    pub cc: Vec<Addr>,
}

/// `full` = false: Es liegt nur der Header vor (große Mail, Inhalt wird beim Öffnen nachgeladen).
pub fn parse(raw: &[u8], uid: u32, fallback_date: i64, seen: bool, flagged: bool, full: bool) -> Parsed {
    let parsed = MessageParser::default().parse(raw);
    let Some(m) = parsed else {
        return Parsed {
            msg: NewMessage {
                uid,
                message_id: None,
                subject: "(Nachricht konnte nicht gelesen werden)".into(),
                from_name: String::new(),
                from_addr: String::new(),
                to_text: String::new(),
                cc_text: String::new(),
                bcc_text: String::new(),
                date: fallback_date,
                seen,
                flagged,
                preview: String::new(),
                body_text: String::new(),
                body_html: None,
                has_attachments: false,
                body_loaded: full,
                attachments_json: "[]".into(),
                list_unsubscribe: String::new(),
                unsubscribe_post: false,
            },
            from: vec![],
            to: vec![],
            cc: vec![],
        };
    };
    let from = addrs(m.from());
    let to = addrs(m.to());
    let cc = addrs(m.cc());
    let body_text = if full {
        m.body_text(0).map(|s| s.to_string()).unwrap_or_default()
    } else {
        String::new()
    };
    let body_html = if full && m.html_body_count() > 0 {
        m.body_html(0).map(|s| inline_cid_images(&m, &s))
    } else {
        None
    };
    let bcc = addrs(m.bcc());
    let date = m.date().map(|d| d.to_timestamp()).unwrap_or(fallback_date);
    let first = from.first();
    Parsed {
        msg: NewMessage {
            uid,
            message_id: m.message_id().map(|s| s.to_string()),
            subject: m.subject().unwrap_or("").to_string(),
            from_name: first.map(|a| a.name.clone()).unwrap_or_default(),
            from_addr: first.map(|a| a.email.clone()).unwrap_or_default(),
            to_text: format_addrs(&to),
            cc_text: format_addrs(&cc),
            bcc_text: format_addrs(&bcc),
            date,
            seen,
            flagged,
            preview: make_preview(&body_text),
            body_text,
            body_html,
            has_attachments: if full { !visible_attachments(&m).is_empty() } else { m.attachment_count() > 0 || header_says_mixed(&m) },
            body_loaded: full,
            list_unsubscribe: m
                .header_raw("List-Unsubscribe")
                .map(|v| v.split_whitespace().collect::<Vec<_>>().join(" "))
                .unwrap_or_default(),
            unsubscribe_post: m
                .header_raw("List-Unsubscribe-Post")
                .map(|v| v.to_ascii_lowercase().contains("one-click"))
                .unwrap_or(false),
            attachments_json: if full {
                serde_json::to_string(&visible_attachments(&m)).unwrap_or_else(|_| "[]".into())
            } else {
                "[]".into()
            },
        },
        from,
        to,
        cc,
    }
}

/// Bei nur geladener Kopfzeile: multipart/mixed deutet auf Anhänge hin.
fn header_says_mixed(m: &mail_parser::Message) -> bool {
    m.content_type()
        .map(|c| c.ctype().eq_ignore_ascii_case("multipart") && c.subtype().map(|s| s.eq_ignore_ascii_case("mixed")).unwrap_or(false))
        .unwrap_or(false)
}

/// Eingebettete Bilder (z. B. Logos in Signaturen) werden als "cid:" referenziert.
/// Damit sie ohne Nachladen angezeigt werden, kommen sie direkt als data:-Adresse in das HTML.
fn inline_cid_images(m: &mail_parser::Message, html: &str) -> String {
    if !html.contains("cid:") {
        return html.to_string();
    }
    let mut out = html.to_string();
    for part in m.parts.iter() {
        let Some(cid) = part.content_id() else { continue };
        let Some(ct) = part.content_type() else { continue };
        if !ct.ctype().eq_ignore_ascii_case("image") {
            continue;
        }
        let data = part.contents();
        if data.len() > 2 * 1024 * 1024 {
            continue;
        }
        let cid = cid.trim_matches(|c| c == '<' || c == '>');
        let mime = format!("{}/{}", ct.ctype(), ct.subtype().unwrap_or("png"));
        let uri = format!("data:{};base64,{}", mime, base64::engine::general_purpose::STANDARD.encode(data));
        out = out.replace(&format!("cid:{cid}"), &uri);
    }
    out
}

/// HTML-Mails werden bereinigt: keine Skripte, keine Formulare, und externe Bilder
/// (oft Tracking-Pixel) werden blockiert, solange man sie nicht ausdrücklich lädt.
pub fn sanitize_html(html: &str, allow_remote: bool) -> (String, bool) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    let blocked = Arc::new(AtomicBool::new(false));
    let flag = blocked.clone();
    let mut b = ammonia::Builder::default();
    b.add_generic_attributes(["style", "align", "valign", "width", "height", "bgcolor", "border", "color", "class"])
        .add_tags(["center", "font"])
        .add_tag_attributes("font", ["face", "size", "color"])
        .add_tag_attributes("td", ["colspan", "rowspan", "nowrap"])
        .add_tag_attributes("table", ["cellpadding", "cellspacing"])
        .link_rel(Some("noopener noreferrer"))
        .url_schemes(["http", "https", "mailto", "tel", "data", "cid"].into_iter().collect())
        .attribute_filter(move |el, attr, val| {
            if el == "img" && attr == "src" {
                let lower = val.to_ascii_lowercase();
                if lower.starts_with("data:") {
                    return Some(val.into());
                }
                if !allow_remote && (lower.starts_with("http:") || lower.starts_with("https:")) {
                    flag.store(true, Ordering::Relaxed);
                    return None;
                }
            }
            if attr == "style" && !allow_remote && val.to_ascii_lowercase().contains("url(") {
                flag.store(true, Ordering::Relaxed);
                return None;
            }
            Some(val.into())
        });
    let clean = b.clean(html).to_string();
    let was_blocked = blocked.load(Ordering::Relaxed);
    (clean, was_blocked)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_basic_mail() {
        let raw = b"From: Martina Huber <m@beispiel.at>\r\nTo: office@firma.at\r\nSubject: =?utf-8?q?Angebot_Badsanierung?=\r\nDate: Mon, 30 Nov 2026 09:41:00 +0100\r\nMessage-ID: <abc@x>\r\n\r\nGuten Morgen,\r\n\r\nanbei die Ma\xc3\x9fe.\r\n> alt\r\n";
        let p = parse(raw, 7, 0, false, false, true);
        assert_eq!(p.msg.subject, "Angebot Badsanierung");
        assert_eq!(p.msg.from_name, "Martina Huber");
        assert_eq!(p.msg.from_addr, "m@beispiel.at");
        assert_eq!(p.msg.preview, "Guten Morgen, anbei die Maße.");
        assert!(p.msg.date > 0);
    }

    #[test]
    fn lists_and_extracts_attachments_but_not_inline_logos() {
        let raw = concat!(
            "From: a@b.at\r\nTo: c@d.at\r\nSubject: Anhang\r\nMIME-Version: 1.0\r\n",
            "Content-Type: multipart/mixed; boundary=\"X\"\r\n\r\n",
            "--X\r\nContent-Type: multipart/related; boundary=\"Y\"\r\n\r\n",
            "--Y\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hallo <img src=\"cid:logo@x\"></p>\r\n",
            "--Y\r\nContent-Type: image/png\r\nContent-ID: <logo@x>\r\nContent-Transfer-Encoding: base64\r\n\r\niVBORw0KGgo=\r\n",
            "--Y--\r\n",
            "--X\r\nContent-Type: application/pdf; name=\"Angebot 2026.pdf\"\r\nContent-Disposition: attachment; filename=\"Angebot 2026.pdf\"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0xLjQK\r\n",
            "--X--\r\n"
        )
        .as_bytes();
        let list = list_attachments(raw);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Angebot 2026.pdf");
        assert_eq!(list[0].mime, "application/pdf");
        let (name, _, bytes) = extract_attachment(raw, list[0].idx).unwrap();
        assert_eq!(name, "Angebot 2026.pdf");
        assert!(bytes.starts_with(b"%PDF"));
        let p = parse(raw, 1, 0, false, false, true);
        assert!(p.msg.has_attachments);
        assert!(p.msg.attachments_json.contains("Angebot 2026.pdf"));
    }

    #[test]
    fn reads_list_unsubscribe() {
        let raw = b"From: News <news@shop.example>\r\nTo: a@b.at\r\nSubject: Angebote\r\nList-Unsubscribe: <mailto:abmelden@shop.example?subject=unsubscribe>,\r\n <https://shop.example/u/123>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n\r\nHallo";
        let p = parse(raw, 1, 0, false, false, true);
        assert!(p.msg.list_unsubscribe.contains("mailto:abmelden@shop.example"));
        assert!(p.msg.list_unsubscribe.contains("https://shop.example/u/123"));
        assert!(p.msg.unsubscribe_post);
    }

    #[test]
    fn blocks_remote_images() {
        let (out, blocked) = sanitize_html("<p>Hi<img src=\"https://t.example/p.gif\"><script>x()</script></p>", false);
        assert!(blocked);
        assert!(!out.contains("t.example"));
        assert!(!out.contains("script"));
        let (out2, _) = sanitize_html("<img src=\"https://t.example/p.gif\">", true);
        assert!(out2.contains("t.example"));
        let (links, _) = sanitize_html("<a href=\"tel:+436501234\">Tel</a><a href=\"mailto:a@b.at\">M</a>", false);
        assert!(links.contains("tel:+436501234"));
        assert!(links.contains("mailto:a@b.at"));
    }
}
