import { useState } from "react";
import { api } from "../api";
import type { Account } from "../types";
import { ACCOUNT_COLORS } from "../util";

interface Props {
  account: Account | null;
  usedColors: string[];
  onClose: () => void;
  onSaved: () => void;
  onDeleted: () => void;
}

type Server = Pick<Account, "imapHost" | "imapPort" | "imapSecurity" | "smtpHost" | "smtpPort" | "smtpSecurity">;

/** Bekannte Anbieter. Für alle anderen wird imap./smtp. + Domain vorgeschlagen. */
interface Link {
  label: string;
  url: string;
}

const PRESETS: { domains: string[]; server: Server; hint?: string; links?: Link[] }[] = [
  {
    domains: ["gmail.com", "googlemail.com"],
    server: { imapHost: "imap.gmail.com", imapPort: 993, imapSecurity: "ssl", smtpHost: "smtp.gmail.com", smtpPort: 465, smtpSecurity: "ssl" },
    hint: "Für Gmail brauchst du ein App-Passwort, dein normales Google-Passwort funktioniert hier nicht. Dafür muss die Bestätigung in zwei Schritten aktiv sein. Erstelle dann ein App-Passwort (16 Buchstaben) und füge es oben bei „Passwort“ ein. Pro Gmail-Konto brauchst du ein eigenes.",
    links: [
      { label: "1. Bestätigung in zwei Schritten prüfen", url: "https://myaccount.google.com/signinoptions/twosv" },
      { label: "2. App-Passwort erstellen", url: "https://myaccount.google.com/apppasswords" },
    ],
  },
  {
    domains: ["gmx.at", "gmx.net", "gmx.de", "gmx.ch"],
    server: { imapHost: "imap.gmx.net", imapPort: 993, imapSecurity: "ssl", smtpHost: "mail.gmx.net", smtpPort: 587, smtpSecurity: "starttls" },
    hint: "Bei GMX muss der Zugriff per IMAP in den Einstellungen des Webmails erlaubt sein.",
  },
  {
    domains: ["web.de"],
    server: { imapHost: "imap.web.de", imapPort: 993, imapSecurity: "ssl", smtpHost: "smtp.web.de", smtpPort: 587, smtpSecurity: "starttls" },
  },
  {
    domains: ["icloud.com", "me.com", "mac.com"],
    server: { imapHost: "imap.mail.me.com", imapPort: 993, imapSecurity: "ssl", smtpHost: "smtp.mail.me.com", smtpPort: 587, smtpSecurity: "starttls" },
    hint: "Für iCloud brauchst du ein app-spezifisches Passwort von appleid.apple.com.",
  },
];

function presetFor(email: string): { server: Server; hint?: string; links?: Link[] } {
  const domain = email.split("@")[1]?.toLowerCase().trim() ?? "";
  const p = PRESETS.find((x) => x.domains.includes(domain));
  if (p) return p;
  return {
    server: {
      imapHost: domain ? `imap.${domain}` : "",
      imapPort: 993,
      imapSecurity: "ssl",
      smtpHost: domain ? `smtp.${domain}` : "",
      smtpPort: 465,
      smtpSecurity: "ssl",
    },
    hint: "Die Serveradressen findest du bei deinem Webhoster, meist unter „E-Mail-Programm einrichten“. Bitte unten prüfen.",
  };
}

export function AccountDialog({ account, usedColors, onClose, onSaved, onDeleted }: Props) {
  const isNew = account === null;
  const freeColor = ACCOUNT_COLORS.find((c) => !usedColors.includes(c)) ?? ACCOUNT_COLORS[0];
  const [a, setA] = useState<Account>(
    account ?? {
      id: 0,
      name: "",
      email: "",
      displayName: "",
      color: freeColor,
      imapHost: "",
      imapPort: 993,
      imapSecurity: "ssl",
      smtpHost: "",
      smtpPort: 465,
      smtpSecurity: "ssl",
      username: "",
      signature: "",
      sort: 0,
      lastError: null,
    },
  );
  const [password, setPassword] = useState("");
  const [serverTouched, setServerTouched] = useState(!isNew);
  const [showServer, setShowServer] = useState(!isNew);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { hint, links } = presetFor(a.email);

  const set = <K extends keyof Account>(k: K, v: Account[K]) => setA((x) => ({ ...x, [k]: v }));
  const setServer = <K extends keyof Server>(k: K, v: Account[K]) => {
    setServerTouched(true);
    set(k, v);
  };

  const onEmail = (email: string) => {
    setA((x) => {
      const next = { ...x, email };
      if (!serverTouched) Object.assign(next, presetFor(email).server);
      if (!x.username || x.username === x.email) next.username = email;
      if (!x.name || x.name === x.email.split("@")[0]) next.name = email.split("@")[0];
      return next;
    });
  };

  const save = async () => {
    setError(null);
    if (!a.email.includes("@")) return setError("Bitte eine gültige E-Mail-Adresse eingeben.");
    if (!a.imapHost || !a.smtpHost) return setError("Bitte die Serveradressen ausfüllen.");
    if (isNew && !password) return setError("Bitte das Passwort eingeben.");
    setBusy(true);
    try {
      await api.saveAccount({ ...a, name: a.name.trim() || a.email, username: a.username || a.email }, password || null);
      onSaved();
    } catch (e) {
      setError(String(e));
      setShowServer(true);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!account) return;
    if (!window.confirm(`Konto „${account.name}“ entfernen? Die Mails bleiben am Server, werden aber aus diesem Programm gelöscht.`)) return;
    await api.deleteAccount(account.id);
    onDeleted();
  };

  return (
    <div className="overlay" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <form
        className="dialog account-dialog"
        role="dialog"
        aria-label={isNew ? "Konto hinzufügen" : "Konto bearbeiten"}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="dialog-head">
          <span className="dialog-title">{isNew ? "Konto hinzufügen" : `${account.name} bearbeiten`}</span>
          <button type="button" className="ghost-btn plain" onClick={onClose}>Abbrechen</button>
          <button type="submit" className="primary-btn small" disabled={busy}>
            {busy ? "Verbindung wird geprüft …" : "Speichern"}
          </button>
        </div>
        {error && <div className="error-bar">{error}</div>}
        <div className="form-body">
          <div className="form-grid">
            <label htmlFor="a-email">E-Mail-Adresse</label>
            <input id="a-email" type="email" autoFocus={isNew} value={a.email} onChange={(e) => onEmail(e.target.value)} />

            <label htmlFor="a-pass">Passwort</label>
            <input
              id="a-pass"
              type="password"
              value={password}
              placeholder={isNew ? "" : "Unverändert lassen"}
              onChange={(e) => setPassword(e.target.value)}
            />

            <label htmlFor="a-name">Name in der Seitenleiste</label>
            <input id="a-name" type="text" value={a.name} placeholder="z. B. Büro" onChange={(e) => set("name", e.target.value)} />

            <label htmlFor="a-display">Absendername</label>
            <input id="a-display" type="text" value={a.displayName} placeholder="So sehen dich Empfänger" onChange={(e) => set("displayName", e.target.value)} />

            <span className="label">Farbe</span>
            <div className="swatches" role="radiogroup" aria-label="Farbe">
              {ACCOUNT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={a.color === c}
                  aria-label={`Farbe ${c}`}
                  className={"swatch" + (a.color === c ? " on" : "")}
                  style={{ background: c }}
                  onClick={() => set("color", c)}
                />
              ))}
            </div>

            <label htmlFor="a-sig">Signatur</label>
            <textarea id="a-sig" rows={5} value={a.signature} placeholder={"Mit freundlichen Grüßen\n\nDein Name"} onChange={(e) => set("signature", e.target.value)} />
          </div>

          {hint && isNew && (
            <div className="hint">
              <p>{hint}</p>
              {links && (
                <div className="hint-links">
                  {links.map((l) => (
                    <a
                      key={l.url}
                      href={l.url}
                      onClick={(e) => {
                        e.preventDefault();
                        api.openUrl(l.url);
                      }}
                    >
                      {l.label}
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          <button type="button" className="link-btn" onClick={() => setShowServer((s) => !s)} aria-expanded={showServer}>
            {showServer ? "Servereinstellungen ausblenden" : "Servereinstellungen anzeigen"}
          </button>

          {showServer && (
            <div className="form-grid server">
              <label htmlFor="a-user">Benutzername</label>
              <input id="a-user" type="text" value={a.username} onChange={(e) => set("username", e.target.value)} />

              <label htmlFor="a-imap">Eingang (IMAP)</label>
              <div className="server-row">
                <input id="a-imap" type="text" value={a.imapHost} onChange={(e) => setServer("imapHost", e.target.value)} />
                <label className="sr-only" htmlFor="a-imap-port">IMAP-Port</label>
                <input id="a-imap-port" type="number" value={a.imapPort} onChange={(e) => setServer("imapPort", Number(e.target.value))} />
                <label className="sr-only" htmlFor="a-imap-sec">IMAP-Verschlüsselung</label>
                <select id="a-imap-sec" value={a.imapSecurity} onChange={(e) => setServer("imapSecurity", e.target.value as Account["imapSecurity"])}>
                  <option value="ssl">SSL/TLS</option>
                  <option value="starttls">STARTTLS</option>
                </select>
              </div>

              <label htmlFor="a-smtp">Ausgang (SMTP)</label>
              <div className="server-row">
                <input id="a-smtp" type="text" value={a.smtpHost} onChange={(e) => setServer("smtpHost", e.target.value)} />
                <label className="sr-only" htmlFor="a-smtp-port">SMTP-Port</label>
                <input id="a-smtp-port" type="number" value={a.smtpPort} onChange={(e) => setServer("smtpPort", Number(e.target.value))} />
                <label className="sr-only" htmlFor="a-smtp-sec">SMTP-Verschlüsselung</label>
                <select id="a-smtp-sec" value={a.smtpSecurity} onChange={(e) => setServer("smtpSecurity", e.target.value as Account["smtpSecurity"])}>
                  <option value="ssl">SSL/TLS</option>
                  <option value="starttls">STARTTLS</option>
                </select>
              </div>
            </div>
          )}

          {!isNew && (
            <button type="button" className="danger-link" onClick={remove}>
              Konto entfernen
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
