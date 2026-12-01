import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { ComposeInit, Contact, LocalFile, Outgoing, Sender } from "../types";
import { composeBody, composeHtml, formatAddress, htmlToText, initials, newMessageId, signatureHtml, splitRecipients } from "../util";
import { RichEditor, type RichEditorHandle } from "./RichEditor";
import { Icon } from "./Icon";
import { SignatureEditor } from "./SignatureEditor";
import { fileBadge, formatSize } from "./Attachments";

const MAX_TOTAL = 25 * 1024 * 1024;

interface Props {
  init: ComposeInit;
  senders: Sender[];
  onClose: () => void;
  onSent: () => void;
  onSignatureSaved: () => void;
  onDraftsChanged: () => void;
}

const AUTOSAVE_MS = 4000;

/** Empfängerfeld mit Vorschlägen aus den Kontakten. Mehrere Adressen werden mit Komma getrennt. */
function RecipientField(props: { id: string; label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; extra?: React.ReactNode }) {
  const [suggest, setSuggest] = useState<Contact[]>([]);
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const { done, last } = splitRecipients(props.value);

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
    props.onChange([...done, formatAddress(c.name, c.email)].join(", ") + ", ");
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
              {c.source === "google" && <span className="suggest-tag">Google Kontakte</span>}
              {c.source === "saved" && <span className="suggest-tag">Kontakt</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Compose({ init, senders, onClose, onSent, onSignatureSaved, onDraftsChanged }: Props) {
  const senderOf = (key: string) => senders.find((s) => s.key === key) ?? senders[0];
  const [senderKey, setSenderKey] = useState(senderOf(init.senderKey)?.key ?? "");
  const sender = senderOf(senderKey);
  const [to, setTo] = useState(init.to);
  const [cc, setCc] = useState(init.cc);
  const [bcc, setBcc] = useState(init.bcc ?? "");
  const [showCc, setShowCc] = useState(init.cc.length > 0 || !!init.bcc);
  const [subject, setSubject] = useState(init.subject);
  const [body, setBody] = useState(init.body ?? "");
  const [quote, setQuote] = useState(init.quote);
  const [signature, setSignature] = useState(init.signature ?? signatureHtml(sender?.signature ?? ""));
  const [sigEdited, setSigEdited] = useState(init.signature !== undefined && init.signature !== signatureHtml(sender?.signature ?? ""));
  const [sigNote, setSigNote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftState, setDraftState] = useState<string | null>(init.draftId ? "Entwurf vom Server geöffnet" : null);
  const bodyRef = useRef<RichEditorHandle>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Größe des Fensters (wird gemerkt) und Maximieren
  const [size, setSize] = useState<{ w: number; h: number }>(() => {
    try {
      const s = JSON.parse(localStorage.getItem("composeSize") || "null");
      if (s && s.w > 300 && s.h > 300) return s;
    } catch {
      /* Standardgröße */
    }
    return { w: 680, h: 720 };
  });
  const [maximized, setMaximized] = useState(() => {
    try {
      return localStorage.getItem("composeMax") === "1";
    } catch {
      return false;
    }
  });
  const toggleMax = () =>
    setMaximized((m) => {
      try {
        localStorage.setItem("composeMax", m ? "0" : "1");
      } catch {
        /* egal */
      }
      return !m;
    });
  /** Ziehen am Rand oder an der Ecke. Das Fenster ist zentriert, daher zählt die Bewegung doppelt. */
  const startResize = (dir: "x" | "y" | "xy") => (e: React.PointerEvent) => {
    if (maximized) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY, w: size.w, h: size.h };
    let latest = size;
    const target = e.currentTarget as HTMLElement;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      /* nicht unterstützt */
    }
    const move = (ev: PointerEvent) => {
      const w = dir === "y" ? start.w : Math.min(window.innerWidth - 32, Math.max(480, start.w + (ev.clientX - start.x) * 2));
      const h = dir === "x" ? start.h : Math.min(window.innerHeight - 32, Math.max(420, start.h + (ev.clientY - start.y) * 2));
      latest = { w, h };
      setSize(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", up);
      document.body.classList.remove("resizing");
      try {
        target.releasePointerCapture(e.pointerId);
      } catch {
        /* schon freigegeben */
      }
      try {
        localStorage.setItem("composeSize", JSON.stringify(latest));
      } catch {
        /* egal */
      }
    };
    document.body.classList.add("resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("blur", up);
  };
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [dropping, setDropping] = useState(false);
  const totalSize = files.reduce((n, f) => n + f.size, 0);

  const addFiles = (list: LocalFile[]) => {
    if (list.length === 0) return;
    setFiles((cur) => [...cur, ...list.filter((f) => !cur.some((c) => c.path === f.path))]);
    setChangeCount((n) => n + 1);
  };

  // Anhänge der Originalmail (Weiterleiten) bzw. des fortgesetzten Entwurfs übernehmen
  useEffect(() => {
    if (init.attachmentsFrom === undefined) return;
    api.attachmentsAsFiles(init.attachmentsFrom).then((list) => setFiles((cur) => [...cur, ...list])).catch(() => {});
  }, [init.attachmentsFrom]);

  // Dateien aus dem Explorer ins Fenster ziehen
  useEffect(() => {
    const off = api.onFileDrop(addFiles, setDropping);
    return () => {
      off.then((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Entwurf: feste Kennung, und in welchen Konten bereits eine Fassung am Server liegt
  const draftId = useRef(init.draftId ?? newMessageId(sender?.email ?? ""));
  const draftAccounts = useRef<Set<number>>(new Set(init.draftAccountId ? [init.draftAccountId] : []));
  const [changeCount, setChangeCount] = useState(0);
  const savedCount = useRef(0);
  const saving = useRef<Promise<void> | null>(null);
  const touch = () => setChangeCount((n) => n + 1);

  useEffect(() => {
    // Bei Antworten gleich in den Text springen, sonst ins Empfängerfeld.
    if (init.to) bodyRef.current?.focus();
  }, [init.to]);

  const outgoing = useCallback((): Outgoing => ({
    accountId: sender.accountId,
    identityId: sender.identityId,
    to,
    cc: showCc ? cc : "",
    bcc: showCc ? bcc : "",
    subject,
    text: composeBody(body, signature, quote),
    html: composeHtml(body, signature, quote),
    inReplyTo: init.inReplyTo,
    messageId: draftId.current,
    attachments: files.map((f) => f.path),
  }), [sender, to, cc, bcc, showCc, subject, body, signature, quote, init.inReplyTo, files]);

  const hasContent = htmlToText(body).trim() !== "" || subject.trim() !== "" || (to.trim() !== "" && to !== init.to);

  /** Entwurf am Server speichern. Wechselt das Konto, wird die alte Fassung dort entfernt. */
  const saveDraft = useCallback(async () => {
    if (!sender || !hasContent) return;
    const mail = outgoing();
    const count = changeCount;
    setDraftState("Entwurf wird gespeichert …");
    const run = (async () => {
      try {
        await api.saveDraft(mail);
        for (const acc of [...draftAccounts.current]) {
          if (acc !== mail.accountId) {
            await api.discardDraft(acc, draftId.current).catch(() => {});
            draftAccounts.current.delete(acc);
          }
        }
        draftAccounts.current.add(mail.accountId);
        savedCount.current = count;
        const time = new Date().toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" });
        setDraftState(`Entwurf am Server gespeichert (${time})`);
        onDraftsChanged();
      } catch (e) {
        setDraftState(`Entwurf nicht gespeichert: ${e}`);
      }
    })();
    saving.current = run;
    await run;
    saving.current = null;
  }, [sender, hasContent, outgoing, changeCount, onDraftsChanged]);

  // Automatisch speichern, wenn eine Weile nichts getippt wurde
  useEffect(() => {
    if (changeCount === 0 || changeCount === savedCount.current || sending) return;
    const t = window.setTimeout(() => {
      if (!saving.current) saveDraft();
    }, AUTOSAVE_MS);
    return () => window.clearTimeout(t);
  }, [changeCount, saveDraft, sending]);

  /** Absender wechseln: nur die Signatur wird getauscht, Text und Empfänger bleiben. */
  const changeSender = (key: string) => {
    const next = senderOf(key);
    if (!next) return;
    setSenderKey(key);
    touch();
    if (sigEdited && !window.confirm("Du hast die Signatur in dieser Mail geändert. Durch die Signatur der neuen Absenderadresse ersetzen?")) {
      setSigNote(`Absender geändert auf ${next.email}. Deine geänderte Signatur wurde beibehalten.`);
      return;
    }
    setSignature(signatureHtml(next.signature));
    setSigEdited(false);
    setSigNote(`Absender geändert auf ${next.email}. Signatur wurde angepasst, dein Text bleibt erhalten.`);
  };

  /** Schließen behält den Entwurf am Server. */
  const close = async () => {
    if (hasContent && changeCount !== savedCount.current) {
      await saving.current;
      await saveDraft();
    }
    onClose();
  };

  /** Verwerfen löscht auch den Entwurf am Server. */
  const discard = async () => {
    if ((hasContent || files.length > 0) && !window.confirm("Diese Nachricht verwerfen? Ein gespeicherter Entwurf wird auch am Server entfernt.")) return;
    await saving.current;
    for (const acc of draftAccounts.current) await api.discardDraft(acc, draftId.current).catch(() => {});
    if (draftAccounts.current.size) onDraftsChanged();
    onClose();
  };

  const send = async () => {
    setError(null);
    setSending(true);
    try {
      await saving.current;
      await api.sendMail(outgoing(), [...draftAccounts.current]);
      onSent();
    } catch (e) {
      setError(String(e));
      setSending(false);
    }
  };

  const saveSignature = async () => {
    await api.updateSignature(sender.accountId, sender.identityId, signature);
    setSigEdited(false);
    setSigNote(`Signatur für ${sender.email} gespeichert.`);
    onSignatureSaved();
  };

  if (!sender) return null;

  return (
    <div
      className="overlay"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          if (!sending) send();
        } else if (e.key === "s" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          saveDraft();
        } else if (e.key === "Escape") {
          close();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={"dialog compose" + (maximized ? " max" : "")}
        role="dialog"
        aria-label="Neue E-Mail"
        style={maximized ? undefined : { width: `min(${size.w}px, calc(100vw - 32px))`, height: `min(${size.h}px, calc(100vh - 32px))`, maxWidth: "none" }}
      >
        {!maximized && (
          <>
            <div className="rs rs-x" onPointerDown={startResize("x")} aria-hidden="true" />
            <div className="rs rs-y" onPointerDown={startResize("y")} aria-hidden="true" />
            <div className="rs rs-xy" onPointerDown={startResize("xy")} title="Ziehen, um die Größe zu ändern" aria-hidden="true" />
          </>
        )}
        {dropping && <div className="drop-hint">Dateien hier loslassen, um sie anzuhängen</div>}
        <div className="dialog-head" onDoubleClick={(e) => (e.target as HTMLElement).closest("button") || toggleMax()}>
          <span className="dialog-title">{subject || "Neue E-Mail"}</span>
          <button
            className="ghost-btn plain"
            onClick={async () => addFiles(await api.pickFiles().catch(() => []))}
            title="Dateien anhängen (oder einfach ins Fenster ziehen)"
          >
            <Icon name="paperclip" size={15} /> Anhang
          </button>
          <button className="icon-btn" onClick={toggleMax} aria-label={maximized ? "Verkleinern" : "Maximieren"} title={maximized ? "Verkleinern" : "Maximieren (oder Doppelklick auf die Titelzeile)"}>
            <Icon name={maximized ? "restoreSize" : "maximize"} />
          </button>
          <button className="icon-btn" onClick={discard} aria-label="Verwerfen" title="Verwerfen (löscht auch den Entwurf)">
            <Icon name="trash" />
          </button>
          <button className="ghost-btn plain" onClick={close} title="Schließen und als Entwurf behalten (Esc)">
            Schließen
          </button>
          <button className="primary-btn small" onClick={send} disabled={sending} title="Senden (Strg+Enter)">
            {sending ? "Wird gesendet …" : "Senden"}
          </button>
        </div>
        {error && <div className="error-bar">{error}</div>}
        <div className="field">
          <label htmlFor="c-from">Von</label>
          <select id="c-from" value={senderKey} onChange={(e) => changeSender(e.target.value)}>
            {senders.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <RecipientField
          id="c-to"
          label="An"
          value={to}
          onChange={(v) => {
            setTo(v);
            touch();
          }}
          autoFocus={!init.to}
          extra={!showCc && <button type="button" className="link-btn" onClick={() => setShowCc(true)}>Cc/Bcc</button>}
        />
        {showCc && (
          <>
            <RecipientField id="c-cc" label="Cc" value={cc} onChange={(v) => { setCc(v); touch(); }} />
            <RecipientField id="c-bcc" label="Bcc" value={bcc} onChange={(v) => { setBcc(v); touch(); }} />
          </>
        )}
        <div className="field">
          <label htmlFor="c-subject">Betreff</label>
          <input id="c-subject" type="text" value={subject} onChange={(e) => { setSubject(e.target.value); touch(); }} />
        </div>
        {files.length > 0 && (
          <div className="compose-atts" aria-label="Anhänge">
            {files.map((f) => (
              <span
                key={f.path}
                className="compose-att"
                title={`${f.path}\nDoppelklick öffnet die Datei`}
                tabIndex={0}
                onDoubleClick={() => api.openLocalFile(f.path).catch((e) => setError(String(e)))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") api.openLocalFile(f.path).catch((err) => setError(String(err)));
                }}
              >
                <span className="att-icon">{fileBadge(f.name)}</span>
                <span className="name">{f.name}</span>
                <span className="size">{formatSize(f.size)}</span>
                <button
                  type="button"
                  aria-label={`${f.name} entfernen`}
                  onClick={() => {
                    setFiles((cur) => cur.filter((x) => x.path !== f.path));
                    touch();
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        {totalSize > MAX_TOTAL && (
          <div className="att-warn">
            Die Anhänge sind zusammen {formatSize(totalSize)} groß. Die meisten Mail-Anbieter erlauben höchstens 25 MB. Bitte einzelne Dateien entfernen oder einen Link schicken, etwa über OneDrive oder Google Drive.
          </div>
        )}
        {sigNote && <div className="info-bar">{sigNote}</div>}
        <div className="compose-scroll">
          <RichEditor
            id="c-body"
            ref={bodyRef}
            value={body}
            onChange={(html) => {
              setBody(html);
              touch();
            }}
            placeholder="Nachricht schreiben …"
          />
          <div className="sig-block">
            <div className="sig-head">
              <label htmlFor="c-sig">Signatur</label>
              {sigEdited && (
                <button type="button" className="link-btn" onClick={saveSignature}>
                  Als Standard für {sender.email} speichern
                </button>
              )}
            </div>
            <SignatureEditor
              id="c-sig"
              compact
              value={signature}
              onChange={(html) => {
                if (html === signature) return;
                setSignature(html);
                setSigEdited(true);
                touch();
              }}
            />
          </div>
          {quote && (
            <div className="quote-block">
              <div className="sig-head">
                <span>Ursprüngliche Nachricht</span>
                <button type="button" className="link-btn" onClick={() => { setQuote(""); touch(); }}>
                  <Icon name="close" size={12} /> Entfernen
                </button>
              </div>
              <pre className="quote-text">{quote}</pre>
            </div>
          )}
        </div>
        <div className="compose-foot">{draftState ?? "Entwürfe werden automatisch am Server gespeichert."}</div>
      </div>
    </div>
  );
}
