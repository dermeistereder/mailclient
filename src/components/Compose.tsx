import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Account, ComposeInit, Contact } from "../types";
import { composeBody, initials } from "../util";
import { Icon } from "./Icon";

interface Props {
  init: ComposeInit;
  accounts: Account[];
  onClose: () => void;
  onSent: () => void;
  onSignatureSaved: () => void;
}

/** Empfängerfeld mit Vorschlägen aus den Kontakten. Mehrere Adressen werden mit Komma getrennt. */
function RecipientField(props: { id: string; label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; extra?: React.ReactNode }) {
  const [suggest, setSuggest] = useState<Contact[]>([]);
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const parts = props.value.split(",");
  const last = parts[parts.length - 1].trim();

  useEffect(() => {
    if (!focused || last.length < 1 || last.includes("<")) {
      setSuggest([]);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      api.searchContacts(last).then((r) => {
        if (!cancelled) {
          setSuggest(r);
          setActive(0);
        }
      });
    }, 80);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [last, focused]);

  const pick = (c: Contact) => {
    const keep = parts.slice(0, -1).map((x) => x.trim()).filter(Boolean);
    keep.push(c.name ? `${c.name} <${c.email}>` : c.email);
    props.onChange(keep.join(", ") + ", ");
    setSuggest([]);
  };

  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <input
        id={props.id}
        type="text"
        autoComplete="off"
        autoFocus={props.autoFocus}
        placeholder="Name oder Adresse eingeben"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => window.setTimeout(() => setFocused(false), 150)}
        onKeyDown={(e) => {
          if (suggest.length === 0) return;
          if (e.key === "ArrowDown") {
            setActive((a) => Math.min(a + 1, suggest.length - 1));
            e.preventDefault();
          } else if (e.key === "ArrowUp") {
            setActive((a) => Math.max(a - 1, 0));
            e.preventDefault();
          } else if (e.key === "Enter" || e.key === "Tab") {
            pick(suggest[active]);
            e.preventDefault();
          } else if (e.key === "Escape") {
            setSuggest([]);
            e.stopPropagation();
          }
        }}
      />
      {props.extra}
      {suggest.length > 0 && (
        <div className="suggest" role="listbox" aria-label="Vorschläge aus den Kontakten">
          {suggest.map((c, i) => (
            <button
              key={c.email}
              type="button"
              role="option"
              aria-selected={i === active}
              className={"suggest-row" + (i === active ? " active" : "")}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(c);
              }}
            >
              <span className="avatar small">{initials(c.name, c.email)}</span>
              <span className="suggest-text">
                <span className="suggest-name">{c.name || c.email}</span>
                <span className="suggest-mail">{c.email}</span>
              </span>
              {c.source !== "seen" && <span className="suggest-tag">Kontakt</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Compose({ init, accounts, onClose, onSent, onSignatureSaved }: Props) {
  const accountOf = (id: number) => accounts.find((a) => a.id === id);
  const [accountId, setAccountId] = useState(init.accountId);
  const [to, setTo] = useState(init.to);
  const [cc, setCc] = useState(init.cc);
  const [bcc, setBcc] = useState("");
  const [showCc, setShowCc] = useState(init.cc.length > 0);
  const [subject, setSubject] = useState(init.subject);
  const [body, setBody] = useState("");
  const [quote, setQuote] = useState(init.quote);
  const [signature, setSignature] = useState(accountOf(init.accountId)?.signature ?? "");
  const [sigEdited, setSigEdited] = useState(false);
  const [sigNote, setSigNote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    // Bei Antworten gleich in den Text springen, sonst ins Empfängerfeld.
    if (init.to) bodyRef.current?.focus();
  }, [init.to]);

  /** Absender wechseln: nur die Signatur wird getauscht, Text und Empfänger bleiben. */
  const changeAccount = (id: number) => {
    const acc = accountOf(id);
    if (!acc) return;
    setAccountId(id);
    if (sigEdited && !window.confirm("Du hast die Signatur in dieser Mail geändert. Durch die Signatur des neuen Kontos ersetzen?")) {
      setSigNote(`Absender geändert auf ${acc.name}. Deine geänderte Signatur wurde beibehalten.`);
      return;
    }
    setSignature(acc.signature);
    setSigEdited(false);
    setSigNote(`Absender geändert auf ${acc.name}. Signatur wurde angepasst, dein Text bleibt erhalten.`);
  };

  const dirty = body.trim() || subject !== init.subject || to !== init.to;
  const close = () => {
    if (dirty && !window.confirm("Diese Nachricht verwerfen?")) return;
    onClose();
  };

  const send = async () => {
    setError(null);
    setSending(true);
    try {
      await api.sendMail({
        accountId,
        to,
        cc: showCc ? cc : "",
        bcc: showCc ? bcc : "",
        subject,
        body: composeBody(body, signature, quote),
        inReplyTo: init.inReplyTo,
      });
      onSent();
    } catch (e) {
      setError(String(e));
      setSending(false);
    }
  };

  const saveSignature = async () => {
    await api.updateSignature(accountId, signature);
    setSigEdited(false);
    setSigNote(`Signatur für ${accountOf(accountId)?.name} gespeichert.`);
    onSignatureSaved();
  };

  return (
    <div
      className="overlay"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          if (!sending) send();
        } else if (e.key === "Escape") {
          close();
        }
      }}
    >
      <div className="dialog compose" role="dialog" aria-label="Neue E-Mail">
        <div className="dialog-head">
          <span className="dialog-title">{subject || "Neue E-Mail"}</span>
          <button className="ghost-btn plain" onClick={close}>Verwerfen</button>
          <button className="primary-btn small" onClick={send} disabled={sending} title="Senden (Strg+Enter)">
            {sending ? "Wird gesendet …" : "Senden"}
          </button>
        </div>
        {error && <div className="error-bar">{error}</div>}
        <div className="field">
          <label htmlFor="c-from">Von</label>
          <select id="c-from" value={accountId} onChange={(e) => changeAccount(Number(e.target.value))}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.email}
              </option>
            ))}
          </select>
        </div>
        <RecipientField
          id="c-to"
          label="An"
          value={to}
          onChange={setTo}
          autoFocus={!init.to}
          extra={!showCc && <button type="button" className="link-btn" onClick={() => setShowCc(true)}>Cc/Bcc</button>}
        />
        {showCc && (
          <>
            <RecipientField id="c-cc" label="Cc" value={cc} onChange={setCc} />
            <RecipientField id="c-bcc" label="Bcc" value={bcc} onChange={setBcc} />
          </>
        )}
        <div className="field">
          <label htmlFor="c-subject">Betreff</label>
          <input id="c-subject" type="text" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
        {sigNote && <div className="info-bar">{sigNote}</div>}
        <div className="compose-scroll">
          <label htmlFor="c-body" className="sr-only">Nachricht</label>
          <textarea id="c-body" ref={bodyRef} className="compose-body" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Nachricht schreiben …" />
          <div className="sig-block">
            <div className="sig-head">
              <label htmlFor="c-sig">Signatur</label>
              {sigEdited && (
                <button type="button" className="link-btn" onClick={saveSignature}>
                  Als Standard für {accountOf(accountId)?.name} speichern
                </button>
              )}
            </div>
            <textarea
              id="c-sig"
              className="sig-text"
              value={signature}
              rows={Math.max(2, signature.split("\n").length)}
              placeholder="Keine Signatur"
              onChange={(e) => {
                setSignature(e.target.value);
                setSigEdited(true);
              }}
            />
          </div>
          {quote && (
            <div className="quote-block">
              <div className="sig-head">
                <span>Ursprüngliche Nachricht</span>
                <button type="button" className="link-btn" onClick={() => setQuote("")}>
                  <Icon name="close" size={12} /> Entfernen
                </button>
              </div>
              <pre className="quote-text">{quote}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
