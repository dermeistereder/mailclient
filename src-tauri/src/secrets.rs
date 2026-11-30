//! Passwörter liegen nicht in der Datenbank, sondern in der Windows-Anmeldeinformationsverwaltung
//! (bzw. dem Schlüsselbund des jeweiligen Systems).

const SERVICE: &str = "at.meistereder.mail";

fn entry(account_id: i64) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, &format!("account-{account_id}")).map_err(|e| e.to_string())
}

pub fn set_password(account_id: i64, password: &str) -> Result<(), String> {
    entry(account_id)?
        .set_password(password)
        .map_err(|e| format!("Passwort konnte nicht gespeichert werden: {e}"))
}

pub fn get_password(account_id: i64) -> Result<String, String> {
    entry(account_id)?
        .get_password()
        .map_err(|e| format!("Kein gespeichertes Passwort gefunden: {e}"))
}

pub fn delete_password(account_id: i64) {
    if let Ok(e) = entry(account_id) {
        let _ = e.delete_credential();
    }
}
