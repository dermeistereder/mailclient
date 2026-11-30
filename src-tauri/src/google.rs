//! Anmeldung bei Google (OAuth 2.0 für Desktop-Apps mit PKCE) und Google Kontakte.
//!
//! Die Client-ID und das Client-Secret stammen aus einer eigenen App-Registrierung in der
//! Google Cloud Console und werden beim Bauen über die Umgebungsvariablen GOOGLE_CLIENT_ID und
//! GOOGLE_CLIENT_SECRET eingebunden. Bei Desktop-Apps ist das "Secret" laut Google kein Geheimnis.
//! Fehlen sie, blendet die Oberfläche die Google-Anmeldung aus.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const SCOPES: &str = "openid email profile https://mail.google.com/ https://www.googleapis.com/auth/contacts";

pub fn client() -> Option<(&'static str, &'static str)> {
    match (option_env!("GOOGLE_CLIENT_ID"), option_env!("GOOGLE_CLIENT_SECRET")) {
        (Some(id), Some(secret)) if !id.is_empty() && !secret.is_empty() => Some((id, secret)),
        _ => None,
    }
}

pub fn available() -> bool {
    client().is_some()
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
}

#[derive(Deserialize)]
struct UserInfo {
    email: String,
    name: Option<String>,
}

pub struct SignIn {
    pub email: String,
    pub name: String,
    pub refresh_token: String,
}

fn random_string(len: usize) -> String {
    let mut buf = vec![0u8; len];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

fn http_err(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(code, resp) => {
            let body = resp.into_string().unwrap_or_default();
            format!("Google antwortet mit Fehler {code}: {body}")
        }
        other => format!("Keine Verbindung zu Google: {other}"),
    }
}

/// Öffnet die Google-Anmeldung im Browser und wartet auf die Rückmeldung.
pub fn sign_in(open_browser: impl Fn(&str) -> Result<(), String>) -> Result<SignIn, String> {
    let (client_id, client_secret) = client().ok_or("Die Google-Anmeldung ist in dieser Version nicht eingerichtet.")?;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let verifier = random_string(48);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = random_string(16);
    let url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        urlencoding::encode(client_id),
        urlencoding::encode(&redirect),
        urlencoding::encode(SCOPES),
        challenge,
        state
    );
    open_browser(&url)?;

    // Auf den Rücksprung vom Browser warten (höchstens 5 Minuten).
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(300);
    let (mut stream, _) = loop {
        match listener.accept() {
            Ok(conn) => break conn,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() > deadline {
                    return Err("Die Anmeldung bei Google wurde nicht abgeschlossen.".into());
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            Err(e) => return Err(e.to_string()),
        }
    };
    stream.set_nonblocking(false).map_err(|e| e.to_string())?;
    let mut line = String::new();
    BufReader::new(&stream).read_line(&mut line).map_err(|e| e.to_string())?;
    let path = line.split_whitespace().nth(1).unwrap_or("");
    let query: HashMap<String, String> = path
        .split_once('?')
        .map(|(_, q)| q)
        .unwrap_or("")
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (k.to_string(), urlencoding::decode(v).map(|c| c.into_owned()).unwrap_or_default()))
        .collect();
    let ok = query.get("state") == Some(&state) && query.contains_key("code");
    let page = if ok {
        "<h2>Fertig.</h2><p>Du kannst dieses Fenster schließen und zu MeisterMail zurückkehren.</p>"
    } else {
        "<h2>Die Anmeldung wurde abgebrochen.</h2><p>Du kannst dieses Fenster schließen.</p>"
    };
    let html = format!("<!doctype html><meta charset=utf-8><body style=\"font-family:Segoe UI,sans-serif;padding:40px\">{page}</body>");
    let _ = write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        html.len(),
        html
    );
    if !ok {
        return Err(match query.get("error").map(|s| s.as_str()) {
            Some("access_denied") => "Die Anmeldung wurde bei Google abgelehnt.".into(),
            Some(other) => format!("Google-Anmeldung fehlgeschlagen: {other}"),
            None => "Google-Anmeldung fehlgeschlagen.".into(),
        });
    }

    let tok: TokenResponse = ureq::post("https://oauth2.googleapis.com/token")
        .send_form(&[
            ("code", query["code"].as_str()),
            ("client_id", client_id),
            ("client_secret", client_secret),
            ("redirect_uri", redirect.as_str()),
            ("grant_type", "authorization_code"),
            ("code_verifier", verifier.as_str()),
        ])
        .map_err(http_err)?
        .into_json()
        .map_err(|e| e.to_string())?;
    let refresh_token = tok.refresh_token.ok_or("Google hat keinen dauerhaften Zugang erteilt.")?;
    let info: UserInfo = ureq::get("https://openidconnect.googleapis.com/v1/userinfo")
        .set("Authorization", &format!("Bearer {}", tok.access_token))
        .call()
        .map_err(http_err)?
        .into_json()
        .map_err(|e| e.to_string())?;
    Ok(SignIn { email: info.email, name: info.name.unwrap_or_default(), refresh_token })
}

fn cache() -> &'static Mutex<HashMap<i64, (String, Instant)>> {
    static C: OnceLock<Mutex<HashMap<i64, (String, Instant)>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Liefert ein gültiges Zugriffstoken für ein Google-Konto (erneuert es bei Bedarf).
pub fn access_token(account_id: i64, refresh_token: &str) -> Result<String, String> {
    if let Some((tok, until)) = cache().lock().unwrap().get(&account_id) {
        if Instant::now() < *until {
            return Ok(tok.clone());
        }
    }
    let (client_id, client_secret) = client().ok_or("Die Google-Anmeldung ist in dieser Version nicht eingerichtet.")?;
    let resp = ureq::post("https://oauth2.googleapis.com/token").send_form(&[
        ("client_id", client_id),
        ("client_secret", client_secret),
        ("refresh_token", refresh_token),
        ("grant_type", "refresh_token"),
    ]);
    let tok: TokenResponse = match resp {
        Ok(r) => r.into_json().map_err(|e| e.to_string())?,
        Err(ureq::Error::Status(400, _)) => {
            return Err("Der Zugang zu Google ist abgelaufen. Bitte das Konto bearbeiten und neu mit Google anmelden.".into())
        }
        Err(e) => return Err(http_err(e)),
    };
    let until = Instant::now() + Duration::from_secs(tok.expires_in.saturating_sub(120));
    cache().lock().unwrap().insert(account_id, (tok.access_token.clone(), until));
    Ok(tok.access_token)
}

pub fn forget(account_id: i64) {
    cache().lock().unwrap().remove(&account_id);
}

// ---------- Google Kontakte ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Connections {
    #[serde(default)]
    connections: Vec<Person>,
    next_page_token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Person {
    #[serde(default)]
    names: Vec<Name>,
    #[serde(default)]
    email_addresses: Vec<Email>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Name {
    display_name: Option<String>,
}

#[derive(Deserialize)]
struct Email {
    value: Option<String>,
}

/// Alle Kontakte mit E-Mail-Adresse: (E-Mail, Name)
pub fn fetch_contacts(token: &str) -> Result<Vec<(String, String)>, String> {
    let mut out = Vec::new();
    let mut page: Option<String> = None;
    loop {
        let mut req = ureq::get("https://people.googleapis.com/v1/people/me/connections")
            .set("Authorization", &format!("Bearer {token}"))
            .query("personFields", "names,emailAddresses")
            .query("pageSize", "1000");
        if let Some(p) = &page {
            req = req.query("pageToken", p);
        }
        let c: Connections = req.call().map_err(http_err)?.into_json().map_err(|e| e.to_string())?;
        for p in c.connections {
            let name = p.names.first().and_then(|n| n.display_name.clone()).unwrap_or_default();
            for e in p.email_addresses {
                if let Some(v) = e.value {
                    out.push((v, name.clone()));
                }
            }
        }
        match c.next_page_token {
            Some(t) if !t.is_empty() => page = Some(t),
            _ => break,
        }
    }
    Ok(out)
}

pub fn create_contact(token: &str, email: &str, name: &str) -> Result<(), String> {
    let mut body = serde_json::json!({ "emailAddresses": [{ "value": email }] });
    if !name.trim().is_empty() {
        body["names"] = serde_json::json!([{ "unstructuredName": name }]);
    }
    ureq::post("https://people.googleapis.com/v1/people:createContact")
        .set("Authorization", &format!("Bearer {token}"))
        .send_json(body)
        .map_err(http_err)?;
    Ok(())
}
