//! Newsletter abmelden über die Angaben im Kopf der Mail (List-Unsubscribe).
//! Bevorzugt die Ein-Klick-Abmeldung (RFC 8058), sonst eine Abmelde-Mail, sonst die Webseite.

use std::time::Duration;

#[derive(Debug, PartialEq)]
pub enum Plan {
    /// Abmeldung direkt im Hintergrund per HTTP-POST
    OneClick(String),
    /// Abmelde-Mail an diese Adresse (mit optionalem Betreff und Text)
    Mail { to: String, subject: String, body: String },
    /// Abmeldeseite im Browser öffnen
    Browser(String),
}

/// Liest die Adressen aus "<mailto:...>, <https://...>".
pub fn targets(header: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = header;
    while let Some(start) = rest.find('<') {
        let Some(end) = rest[start..].find('>') else { break };
        let t = rest[start + 1..start + end].trim();
        if !t.is_empty() {
            out.push(t.to_string());
        }
        rest = &rest[start + end + 1..];
    }
    out
}

fn decode(s: &str) -> String {
    urlencoding::decode(&s.replace('+', " ")).map(|c| c.into_owned()).unwrap_or_else(|_| s.to_string())
}

pub fn plan(header: &str, one_click: bool) -> Option<Plan> {
    let list = targets(header);
    let https = list.iter().find(|t| t.to_ascii_lowercase().starts_with("https://"));
    if one_click {
        if let Some(u) = https {
            return Some(Plan::OneClick(u.clone()));
        }
    }
    if let Some(m) = list.iter().find(|t| t.to_ascii_lowercase().starts_with("mailto:")) {
        let rest = &m[7..];
        let (addr, query) = rest.split_once('?').unwrap_or((rest, ""));
        let mut subject = "unsubscribe".to_string();
        let mut body = "unsubscribe".to_string();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                match k.to_ascii_lowercase().as_str() {
                    "subject" => subject = decode(v),
                    "body" => body = decode(v),
                    _ => {}
                }
            }
        }
        let to = decode(addr);
        if to.contains('@') {
            return Some(Plan::Mail { to, subject, body });
        }
    }
    list.iter()
        .find(|t| {
            let l = t.to_ascii_lowercase();
            l.starts_with("https://") || l.starts_with("http://")
        })
        .map(|u| Plan::Browser(u.clone()))
}

pub fn one_click(url: &str) -> Result<(), String> {
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(20)).build();
    agent
        .post(url)
        .send_form(&[("List-Unsubscribe", "One-Click")])
        .map_err(|e| format!("Die Abmeldung wurde vom Absender nicht angenommen: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_best_way() {
        let h = "<mailto:abmelden@shop.example?subject=Abmelden%20bitte>, <https://shop.example/u/123>";
        assert_eq!(plan(h, true), Some(Plan::OneClick("https://shop.example/u/123".into())));
        assert_eq!(
            plan(h, false),
            Some(Plan::Mail { to: "abmelden@shop.example".into(), subject: "Abmelden bitte".into(), body: "unsubscribe".into() })
        );
        assert_eq!(plan("<https://x.example/abmelden>", false), Some(Plan::Browser("https://x.example/abmelden".into())));
        assert_eq!(plan("", false), None);
    }
}
