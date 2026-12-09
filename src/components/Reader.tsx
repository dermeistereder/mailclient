import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Account, Folder, MessageDetail } from "../types";
import { findLinks, initials, isOutgoingRole, linkifyDocument, longDate, recipientsLabel, ROLE_NAMES, senderLabel } from "../util";
import { Icon } from "./Icon";
import { AttachmentList } from "./Attachments";

interface Props {
  detail: MessageDetail | null;
  error: string | null;
  loading: boolean;
  onRetry: () => void;
  account?: Account;
  folder?: Folder;
  moveTargets: Folder[];
  onMove: (folderId: number) => void;
  onToggleSeen: () => void;
  onLoadImages: () => void;
  onUntrustImages: () => void;
  onReply: () => void;
  onReplyAll: () => void;
  onDelete: () => void;
  onForward: () => void;
  onFlash: (msg: string) => void;
  onRestore: () => void;
  onContinueDraft: () => void;
  onMailto: (to: string) => void;
  onSpam: (spam: boolean) => void;
  canSpam: boolean;
}

const FRAME_CSS = `
  html,body{margin:0;padding:0;background:#fff;color:#1d1d1f;font:14px/1.55 "Segoe UI Variable Text","Segoe UI",Inter,system-ui,sans-serif;overflow-wrap:anywhere}
  html{overflow-x:auto;overflow-y:hidden}
  img{max-width:100%;height:auto}
  a{color:#1F5FCC;text-decoration:underline;cursor:pointer}
  blockquote{margin:0 0 0 4px;padding-left:12px;border-left:2px solid #d0d0d6;color:#4a4a4f}
  pre{white-space:pre-wrap}
`;

function linkify(text: string) {
  return findLinks(text).map((part, i) =>
    part.href ? (
      <a key={i} href={part.href} data-ext="1">
        {part.text}
      </a>
    ) : (
      part.text
    ),
  );
}

/** mailto-Links öffnen ein neues Mailfenster in MeisterMail, alles andere den Browser bzw. das Telefon-Programm. */
function openLink(href: string, onMailto: (to: string) => void) {
  if (/^mailto:/i.test(href)) {
    onMailto(decodeURIComponent(href.slice(7).split("?")[0]));
  } else if (/^www\./i.test(href)) {
    api.openUrl(`https://${href}`).catch(() => {});
  } else if (/^(https?:|tel:)/i.test(href)) {
    api.openUrl(href).catch(() => {});
  }
}

function HtmlBody({ html, onMailto }: { html: string; onMailto: (to: string) => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(200);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let ro: ResizeObserver | null = null;
    const onLoad = () => {
      const doc = frame.contentDocument as (Document & { __bound?: boolean }) | null;
      if (!doc || doc.__bound) return;
      doc.__bound = true;
      // Adressen, die nur als Text in der Mail stehen, anklickbar machen
      try {
        linkifyDocument(doc);
      } catch {
        /* Darstellung nie daran scheitern lassen */
      }
      const body = doc.body as HTMLElement & { style: CSSStyleDeclaration & { zoom?: string } };
      /** Breite Mails (z. B. Newsletter mit fester Breite) so verkleinern, dass sie in die Spalte passen. */
      const fit = () => {
        const available = frame.clientWidth;
        if (!available) return;
        body.style.zoom = "1";
        const natural = Math.max(doc.documentElement.scrollWidth, body.scrollWidth);
        const scale = natural > available + 2 ? Math.max(0.35, available / natural) : 1;
        body.style.zoom = scale === 1 ? "" : String(scale);
        setHeight(Math.max(60, Math.ceil(doc.documentElement.scrollHeight)));
      };
      let pending = 0;
      const schedule = () => {
        cancelAnimationFrame(pending);
        pending = requestAnimationFrame(fit);
      };
      fit();
      // Neu anpassen, wenn sich die Spaltenbreite ändert oder Bilder nachladen
      ro = new ResizeObserver(schedule);
      ro.observe(frame);
      doc.querySelectorAll("img").forEach((img) => img.addEventListener("load", schedule));
      doc.addEventListener("click", (e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (!a) return;
        e.preventDefault();
        openLink(a.getAttribute("href") || "", onMailto);
      });
    };
    frame.addEventListener("load", onLoad);
    // Ist der Inhalt schon geladen, bevor wir lauschen, sofort einrichten.
    if (frame.contentDocument?.readyState === "complete" && frame.contentDocument.body?.childNodes.length) onLoad();
    return () => {
      frame.removeEventListener("load", onLoad);
      ro?.disconnect();
    };
  }, [html, onMailto]);

  return (
    <iframe
      ref={ref}
      title="Inhalt der Nachricht"
      className="html-frame"
      sandbox="allow-same-origin"
      style={{ height }}
      srcDoc={`<!doctype html><html><head><meta charset="utf-8"><style>${FRAME_CSS}</style></head><body>${html}</body></html>`}
    />
  );
}

export function Reader(p: Props) {
  const d = p.detail;
  const [contact, setContact] = useState<string | null | undefined>(undefined);
  const [unsubState, setUnsubState] = useState<"idle" | "busy" | "done">("idle");
  useEffect(() => setUnsubState("idle"), [d?.id]);

  useEffect(() => {
    setContact(undefined);
    if (d?.fromAddr) api.contactSource(d.fromAddr).then(setContact).catch(() => setContact(null));
  }, [d?.id, d?.fromAddr]);

  if (p.error) {
    return (
      <article className="reader">
        <div className="reader-empty column">
          <p>Die Nachricht konnte nicht geladen werden.</p>
          <p className="muted small">{p.error}</p>
          <button className="ghost-btn" onClick={p.onRetry}>
            <Icon name="refresh" size={15} /> Erneut versuchen
          </button>
        </div>
      </article>
    );
  }
  if (!d && p.loading) {
    return (
      <article className="reader">
        <div className="reader-empty column" role="status">
          <span className="loader" aria-hidden="true" />
          <p>Wird geladen …</p>
          <p className="muted small">Große Mails und Anhänge werden dabei vom Server geholt.</p>
        </div>
      </article>
    );
  }
  if (!d) {
    return (
      <article className="reader">
        <div className="reader-empty">Keine Nachricht ausgewählt</div>
      </article>
    );
  }

  const saved = contact === "saved" || contact === "google";
  const isDraft = p.folder?.role === "drafts";

  // "Allen antworten" nur, wenn die Mail an mehrere ging
  const own = (p.account?.email ?? "").toLowerCase();
  const others = [d.toText, d.ccText]
    .join(", ")
    .split(/[,;]/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes("@") && !s.includes(own));
  const manyRecipients = others.length > 0 && !isOutgoingRole(p.folder?.role);

  // Newsletter abmelden: Angabe im Kopf der Mail, sonst ein Abmelde-Link im Text (nie im Spam-Ordner)
  const unsub: { kind: "header" } | { kind: "link"; url: string } | null = (() => {
    if (p.folder?.role === "junk" || isOutgoingRole(p.folder?.role)) return null;
    if (/<(https?:|mailto:)/i.test(d.listUnsubscribe ?? "")) return { kind: "header" };
    if (!d.bodyHtml) return null;
    const doc = new DOMParser().parseFromString(d.bodyHtml, "text/html");
    const link = Array.from(doc.querySelectorAll("a[href]")).find(
      (a) => /abmeld|abbestell|austragen|unsubscribe|opt[- ]?out|newsletter.*(kündig|beenden)/i.test(a.textContent ?? "") && /^https?:/i.test(a.getAttribute("href") ?? ""),
    );
    return link ? { kind: "link", url: link.getAttribute("href")! } : null;
  })();

  const doUnsubscribe = async () => {
    if (!unsub) return;
    const who = senderLabel(d.fromName, d.fromAddr);
    if (!window.confirm(`Vom Newsletter von „${who}“ abmelden?`)) return;
    setUnsubState("busy");
    try {
      if (unsub.kind === "link") {
        await api.openUrl(unsub.url);
        await api.markUnsubscribed(d.id);
        p.onFlash("Die Abmeldeseite wurde im Browser geöffnet. Bitte dort die Abmeldung bestätigen.");
      } else {
        const r = await api.unsubscribe(d.id);
        if (r.method === "browser" && r.url) {
          await api.openUrl(r.url);
          p.onFlash("Die Abmeldeseite wurde im Browser geöffnet. Bitte dort die Abmeldung bestätigen.");
        } else if (r.method === "mail") {
          p.onFlash(`Abmelde-Mail an ${r.to} gesendet.`);
        } else {
          p.onFlash(`Von „${who}“ abgemeldet.`);
        }
      }
      setUnsubState("done");
    } catch (e) {
      setUnsubState("idle");
      p.onFlash(String(e));
    }
  };
  const outgoing = isOutgoingRole(p.folder?.role);
  const addContact = async () => {
    try {
      const where = await api.saveContact(d.fromAddr, d.fromName);
      setContact(where);
      p.onFlash(`${senderLabel(d.fromName, d.fromAddr)} ${where === "google" ? "zu Google Kontakte" : "zu den Kontakten"} hinzugefügt`);
    } catch (e) {
      p.onFlash(String(e));
    }
  };

  return (
    <article className="reader">
      <div className="reader-inner">
        <div className="reader-head">
          <div className="avatar">{outgoing ? initials(recipientsLabel(d.toText, 1), "") : initials(d.fromName, d.fromAddr)}</div>
          <div className="head-text">
            <div className="head-line">
              <span className="head-from">
                {outgoing ? (
                  <>
                    <span className="row-to-label">An:</span> {recipientsLabel(d.toText, 3)}
                  </>
                ) : (
                  senderLabel(d.fromName, d.fromAddr)
                )}
              </span>
              <span className="head-date">{longDate(d.date)}</span>
            </div>
            <h1 className="head-subject">{d.subject || "(Kein Betreff)"}</h1>
            {outgoing ? (
              <div className="head-meta">Von: {d.fromName ? `${d.fromName} <${d.fromAddr}>` : d.fromAddr}</div>
            ) : (
            <div className="head-meta">
              {d.fromAddr}
              {saved ? (
                <span className="contact-ok">
                  <Icon name="check" size={13} /> {contact === "google" ? "In Google Kontakte" : "In Kontakten"}
                </span>
              ) : (
                contact !== undefined && (
                  <button className="chip-btn" onClick={addContact}>
                    <Icon name="person" size={13} /> Zu Kontakten hinzufügen
                  </button>
                )
              )}
            </div>
            )}
            <div className="head-meta">
              {p.account && <span className="dot small" style={{ background: p.account.color }} />}
              An: {d.toText || p.account?.email}
            </div>
            {d.ccText && <div className="head-meta">Cc: {d.ccText}</div>}
            <div className="head-meta">
              {p.account?.name}
              {p.folder && ` · ${p.folder.role ? ROLE_NAMES[p.folder.role] : p.folder.name}`}
            </div>
          </div>
        </div>

        {unsub && !d.unsubscribed && unsubState !== "done" && (
          <div className="notice info">
            <span>
              Newsletter von <b>{senderLabel(d.fromName, d.fromAddr)}</b>
            </span>
            <button className="primary-btn small" onClick={doUnsubscribe} disabled={unsubState === "busy"}>
              {unsubState === "busy" ? "Wird abgemeldet …" : "Abmelden"}
            </button>
          </div>
        )}
        {(d.unsubscribed || unsubState === "done") && unsub && (
          <div className="notice">
            Von diesem Newsletter abgemeldet. Es kann ein paar Tage dauern, bis keine Mails mehr kommen.
            <button className="link-btn" onClick={p.onDelete}>
              <Icon name="trash" size={14} /> Diese Mail löschen
            </button>
          </div>
        )}
        {d.hidden === 1 && (
          <div className="notice">
            Diese Mail hast du in der App gelöscht. Am Server ist sie unverändert vorhanden.
            <button className="link-btn" onClick={p.onRestore}>
              <Icon name="restore" size={14} /> Wiederherstellen
            </button>
          </div>
        )}
        {isDraft && (
          <div className="notice info">
            Das ist ein Entwurf.
            <button className="primary-btn small" onClick={p.onContinueDraft}>
              <Icon name="compose" size={14} /> Weiterschreiben
            </button>
          </div>
        )}

        <div className="reader-tools">
          <button className="ghost-btn" onClick={p.onReply}>
            <Icon name="reply" size={15} /> Antworten
          </button>
          {manyRecipients && (
            <button className="ghost-btn" onClick={p.onReplyAll} title="Allen antworten (Strg+Umschalt+R)">
              <Icon name="replyAll" size={15} /> Allen antworten
            </button>
          )}
          <button className="ghost-btn" onClick={p.onForward}>
            <Icon name="forward" size={15} /> Weiterleiten
          </button>
          {p.folder?.role === "junk" ? (
            <button className="ghost-btn" onClick={() => p.onSpam(false)} title="In den Posteingang verschieben">
              <Icon name="inbox" size={15} /> Kein Spam
            </button>
          ) : (
            p.canSpam && (
              <button className="ghost-btn" onClick={() => p.onSpam(true)} title="In den Spam-Ordner verschieben">
                <Icon name="junk" size={15} /> Spam
              </button>
            )
          )}
          <button className="ghost-btn" onClick={p.onToggleSeen}>
            <Icon name="unread" size={15} /> {d.seen ? "Als ungelesen markieren" : "Als gelesen markieren"}
          </button>
          {p.moveTargets.length > 0 && (
            <label className="move-select">
              <Icon name="move" size={15} />
              <span className="sr-only">Verschieben nach</span>
              <select
                value=""
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (v) p.onMove(v);
                }}
              >
                <option value="">Verschieben nach …</option>
                {p.moveTargets.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.role ? ROLE_NAMES[f.role] : f.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {d.remoteTrusted && (
          <div className="notice info">
            Bilder von {d.fromAddr} werden immer geladen.
            <button className="link-btn" onClick={p.onUntrustImages}>Nicht mehr automatisch laden</button>
          </div>
        )}
        {d.hasRemoteImages && (
          <div className="notice">
            Externe Bilder wurden zum Schutz vor Tracking blockiert.
            <button className="link-btn" onClick={p.onLoadImages}>Bilder laden</button>
            <span className="muted">Danach werden Bilder von {d.fromAddr} immer geladen.</span>
          </div>
        )}

        {d.bodyHtml ? (
          <HtmlBody html={d.bodyHtml} onMailto={p.onMailto} />
        ) : (
          <div
            className="text-body"
            onClick={(e) => {
              const a = (e.target as HTMLElement).closest("a[data-ext]");
              if (a) {
                e.preventDefault();
                openLink(a.getAttribute("href")!, p.onMailto);
              }
            }}
          >
            {linkify(d.bodyText)}
          </div>
        )}
        <AttachmentList messageId={d.id} list={d.attachments ?? []} onFlash={p.onFlash} />
      </div>
    </article>
  );
}
