import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { Account, ComposeInit, Folder, Identity, MessageDetail } from "./types";
import { Reader } from "./components/Reader";
import { Compose } from "./components/Compose";
import { Icon } from "./components/Icon";
import { buildSenders, forwardInit, replyInit } from "./mailActions";
import { parseDraft } from "./util";

/** Eigenes Fenster für eine einzelne Mail (Doppelklick in der Liste). */
export default function MessageWindow({ id }: { id: number }) {
  const [detail, setDetail] = useState<MessageDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [allowRemote, setAllowRemote] = useState(false);
  const [reload, setReload] = useState(0);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [identities, setIdentities] = useState<Identity[]>([]);
  const [compose, setCompose] = useState<ComposeInit | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 4000);
  }, []);

  useEffect(() => {
    Promise.all([api.listAccounts(), api.listFolders(), api.listIdentities()])
      .then(([a, f, i]) => {
        setAccounts(a);
        setFolders(f);
        setIdentities(i);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getMessage(id, allowRemote)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        document.title = d.subject || "Nachricht";
      })
      .catch((e) => !cancelled && setError(String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [id, allowRemote, reload]);

  const senders = useMemo(() => buildSenders(accounts, identities), [accounts, identities]);
  const folder = detail ? folders.find((f) => f.id === detail.folderId) : undefined;
  const account = detail ? accounts.find((a) => a.id === detail.accountId) : undefined;
  const role = folder?.role ?? null;
  const canSpam = role === null || role === "inbox" || role === "archive";

  const close = () => api.closeThisWindow().catch(() => window.close());

  // Esc schließt das Fenster (außer beim Verfassen)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !compose) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const reply = (all: boolean) => detail && setCompose(replyInit(detail, all, senders, accounts, role));
  const forward = () => detail && setCompose(forwardInit(detail, senders));

  const del = async () => {
    if (!detail) return;
    await api.deleteMessages([detail.id]).catch((e) => flash(String(e)));
    close();
  };

  const spam = async (isSpam: boolean) => {
    if (!detail) return;
    try {
      await api.moveToRole([detail.id], isSpam ? "junk" : "inbox");
      close();
    } catch (e) {
      flash(String(e));
    }
  };

  const continueDraft = () => {
    if (!detail) return;
    const parts = parseDraft(detail.bodyHtml, detail.bodyText);
    const list = (s: string) => {
      const clean = s.replace(/[\s,]+$/, "");
      return clean ? clean + ", " : "";
    };
    setCompose({
      senderKey: senders.find((s) => s.accountId === detail.accountId && s.email.toLowerCase() === detail.fromAddr.toLowerCase())?.key ?? senders.find((s) => s.accountId === detail.accountId)?.key ?? "",
      to: list(detail.toText),
      cc: list(detail.ccText),
      bcc: list(detail.bccText),
      subject: detail.subject,
      body: parts.body,
      signature: parts.signature,
      quote: parts.quote,
      inReplyTo: null,
      draftId: detail.messageId ?? undefined,
      draftAccountId: detail.accountId,
      attachmentsFrom: detail.attachments.length ? detail.id : undefined,
    });
  };

  return (
    <div className="app message-window">
      <header className="toolbar">
        <div className="toolbar-title">
          <span className="title-main">{detail?.subject || "Nachricht"}</span>
          <span className="title-sub">{account ? `${account.name} · ${folder?.name ?? ""}` : ""}</span>
        </div>
        <div className="toolbar-actions">
          <button className="icon-btn" onClick={() => reply(false)} disabled={!detail} aria-label="Antworten" title="Antworten">
            <Icon name="reply" />
          </button>
          <button className="icon-btn" onClick={() => reply(true)} disabled={!detail} aria-label="Allen antworten" title="Allen antworten">
            <Icon name="replyAll" />
          </button>
          <button className="icon-btn" onClick={forward} disabled={!detail} aria-label="Weiterleiten" title="Weiterleiten">
            <Icon name="forward" />
          </button>
          <button className="icon-btn" onClick={del} disabled={!detail} aria-label="In der App löschen" title="In der App löschen, am Server bleibt die Mail">
            <Icon name="trash" />
          </button>
          <button className="ghost-btn plain" onClick={close} title="Fenster schließen (Esc)">
            Schließen
          </button>
        </div>
      </header>
      <div className="panes">
        <Reader
          detail={detail}
          error={error}
          loading={loading}
          onRetry={() => setReload((n) => n + 1)}
          account={account}
          folder={folder}
          moveTargets={detail ? folders.filter((f) => f.accountId === detail.accountId && f.selectable && f.id !== detail.folderId) : []}
          onMove={async (fid) => {
            if (!detail) return;
            await api.moveMessages([detail.id], fid).catch((e) => flash(String(e)));
            close();
          }}
          onToggleSeen={async () => {
            if (!detail) return;
            await api.setSeen(detail.id, !detail.seen).catch((e) => flash(String(e)));
            setDetail({ ...detail, seen: !detail.seen });
          }}
          onLoadImages={async () => {
            if (detail?.fromAddr) await api.trustSender(detail.fromAddr, true).catch(() => {});
            setAllowRemote(true);
          }}
          onUntrustImages={async () => {
            if (!detail) return;
            await api.trustSender(detail.fromAddr, false).catch(() => {});
            setAllowRemote(false);
            setReload((n) => n + 1);
          }}
          onReply={() => reply(false)}
          onForward={forward}
          onReplyAll={() => reply(true)}
          onDelete={del}
          onFlash={flash}
          onRestore={async () => {
            if (!detail) return;
            await api.restoreMessages([detail.id]).catch((e) => flash(String(e)));
            setReload((n) => n + 1);
          }}
          onContinueDraft={continueDraft}
          onMailto={(to) =>
            detail &&
            setCompose({ senderKey: replyInit(detail, false, senders, accounts, role).senderKey, to: to + ", ", cc: "", subject: "", quote: "", inReplyTo: null })
          }
          onSpam={spam}
          canSpam={canSpam}
        />
      </div>
      {compose && (
        <Compose
          init={compose}
          senders={senders}
          onDraftsChanged={() => {}}
          onClose={() => setCompose(null)}
          onSent={() => {
            setCompose(null);
            flash("Nachricht gesendet");
          }}
          onSignatureSaved={() => api.listAccounts().then(setAccounts)}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
