import { useEffect, useState } from "react";
import { api } from "../api";
import type { Account, Identity } from "../types";
import { ACCOUNT_COLORS, signatureHtml } from "../util";
import { SignatureEditor } from "./SignatureEditor";
import { Icon } from "./Icon";

interface Props {
  account: Account | null;
  identities: Identity[];
  googleAvailable: boolean;
  onGoogleSignIn: (accountId: number | null) => Promise<void>;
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

export function AccountDialog({ account, identities: initialIdentities, googleAvailable, onGoogleSignIn, usedColors, onClose, onSaved, onDeleted }: Props) {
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
      authType: "password",
      notify: true,
    },
  );
  const [identities, setIdentities] = useState<Identity[]>(initialIdentities);
  const [openIdentity, setOpenIdentity] = useState<number | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const isOauth = a.authType === "oauth";
  useEffect(() => {
    setA((x) => ({ ...x, signature: signatureHtml(x.signature) }));
  }, []);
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
    const bad = identities.find((i) => i.email.trim() && !i.email.includes("@"));
    if (bad) return setError(`Ungültige Absenderadresse: ${bad.email}`);
    setBusy(true);
    try {
      await api.saveAccount({ ...a, name: a.name.trim() || a.email, username: a.username || a.email }, password || null, identities.filter((i) => i.email.trim()));
      onSaved();
    } catch (e) {
      setError(String(e));
      setShowServer(true);
      setBusy(false);
    }
  };

  const google = async () => {
    setError(null);
    setGoogleBusy(true);
    try {
      await onGoogleSignIn(account?.id ?? null);
    } catch (e) {
      setError(String(e));
    }
    setGoogleBusy(false);
  };

  const setIdentity = (idx: number, patch: Partial<Identity>) =>
    setIdentities((list) => list.map((x, i) => (i === idx ? { ...x, ...patch } : x)));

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
          {isNew && googleAvailable && (
            <div className="google-box">
              <button type="button" className="google-btn" onClick={google} disabled={googleBusy}>
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.2a5.3 5.3 0 0 1-2.3 3.5v2.9h3.7c2.2-2 3.4-5 3.4-8.5z"/><path fill="#34A853" d="M12 23.5c3.1 0 5.7-1 7.6-2.8l-3.7-2.9c-1 .7-2.4 1.1-3.9 1.1-3 0-5.5-2-6.4-4.7H1.8v3A11.5 11.5 0 0 0 12 23.5z"/><path fill="#FBBC05" d="M5.6 14.2a6.9 6.9 0 0 1 0-4.4v-3H1.8a11.5 11.5 0 0 0 0 10.4z"/><path fill="#EA4335" d="M12 5c1.7 0 3.2.6 4.4 1.7l3.3-3.3A11.5 11.5 0 0 0 1.8 6.8l3.8 3C6.5 7 9 5 12 5z"/></svg>
                {googleBusy ? "Warte auf die Anmeldung im Browser …" : "Mit Google anmelden"}
              </button>
              <p>Für Gmail und Google Workspace. Es öffnet sich dein Browser, danach kommst du automatisch hierher zurück. Kein App-Passwort nötig, und deine Google Kontakte werden mit abgeglichen.</p>
              <div className="or"><span>oder mit Passwort</span></div>
            </div>
          )}
          <div className="form-grid">
            <label htmlFor="a-email">E-Mail-Adresse</label>
            <input id="a-email" type="email" autoFocus={isNew && !googleAvailable} value={a.email} readOnly={isOauth} onChange={(e) => onEmail(e.target.value)} />

            {isOauth ? (
              <>
                <span className="label">Anmeldung</span>
                <div className="oauth-row">
                  <span className="contact-ok"><Icon name="check" size={13} /> Mit Google verbunden</span>
                  {googleAvailable && (
                    <button type="button" className="link-btn" onClick={google} disabled={googleBusy}>
                      {googleBusy ? "Warte auf den Browser …" : "Neu verbinden"}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <label htmlFor="a-pass">Passwort</label>
                <input
                  id="a-pass"
                  type="password"
                  value={password}
                  placeholder={isNew ? "" : "Unverändert lassen"}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </>
            )}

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

            <span className="label">Benachrichtigungen</span>
            <label className="check">
              <input type="checkbox" checked={a.notify} onChange={(e) => set("notify", e.target.checked)} />
              Bei neuen Mails eine Windows-Benachrichtigung zeigen
            </label>

            <label htmlFor="a-sig" className="top">Signatur</label>
            <SignatureEditor id="a-sig" value={a.signature} onChange={(html) => set("signature", html)} placeholder="Mit freundlichen Grüßen …" />
          </div>

          <div className="identities">
            <div className="identities-head">
              <span className="label">Weitere Absenderadressen</span>
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setIdentities((l) => [...l, { id: 0, accountId: a.id, email: "", displayName: a.displayName, signature: a.signature, sort: l.length }]);
                  setOpenIdentity(identities.length);
                }}
              >
                <Icon name="plus" size={13} /> Adresse hinzufügen
              </button>
            </div>
            <p className="muted small">Zum Beispiel office@ neben deiner persönlichen Adresse. Gesendet wird über dieses Konto, jede Adresse hat ihren eigenen Absendernamen und ihre eigene Signatur.</p>
            {identities.map((i, idx) => (
              <div key={idx} className="identity">
                <div className="identity-row">
                  <button type="button" className="chev" aria-expanded={openIdentity === idx} aria-label="Details" onClick={() => setOpenIdentity(openIdentity === idx ? null : idx)}>
                    <Icon name="chevron" size={12} className={openIdentity === idx ? "rot" : ""} />
                  </button>
                  <label className="sr-only" htmlFor={`id-mail-${idx}`}>Absenderadresse</label>
                  <input id={`id-mail-${idx}`} type="email" placeholder="office@deine-firma.at" value={i.email} onChange={(e) => setIdentity(idx, { email: e.target.value })} />
                  <button type="button" className="icon-btn" aria-label="Adresse entfernen" title="Adresse entfernen" onClick={() => setIdentities((l) => l.filter((_, j) => j !== idx))}>
                    <Icon name="trash" size={16} />
                  </button>
                </div>
                {openIdentity === idx && (
                  <div className="form-grid identity-detail">
                    <label htmlFor={`id-name-${idx}`}>Absendername</label>
                    <input id={`id-name-${idx}`} type="text" value={i.displayName} onChange={(e) => setIdentity(idx, { displayName: e.target.value })} />
                    <label htmlFor={`id-sig-${idx}`} className="top">Signatur</label>
                    <SignatureEditor id={`id-sig-${idx}`} value={signatureHtml(i.signature)} onChange={(html) => setIdentity(idx, { signature: html })} />
                  </div>
                )}
              </div>
            ))}
          </div>

          {hint && isNew && !isOauth && (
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

          {!isOauth && (
          <button type="button" className="link-btn" onClick={() => setShowServer((s) => !s)} aria-expanded={showServer}>
            {showServer ? "Servereinstellungen ausblenden" : "Servereinstellungen anzeigen"}
          </button>
          )}

          {showServer && !isOauth && (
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
