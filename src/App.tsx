import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { Account, ComposeInit, Folder, MessageDetail, MessageSummary, Scope } from "./types";
import { Sidebar } from "./components/Sidebar";
import { MessageList } from "./components/MessageList";
import { Reader } from "./components/Reader";
import { Compose } from "./components/Compose";
import { AccountDialog } from "./components/AccountDialog";
import { Icon } from "./components/Icon";
import { ROLE_NAMES, quoteFor } from "./util";

const PAGE = 200;
const AUTO_SYNC_MS = 5 * 60 * 1000;

function sameScope(a: Scope, b: Scope) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export default function App() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [scope, setScope] = useState<Scope>({ kind: "unified" });
  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState<MessageSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<MessageDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [allowRemote, setAllowRemote] = useState(false);
  const [compose, setCompose] = useState<ComposeInit | null>(null);
  const [accountDialog, setAccountDialog] = useState<Account | "new" | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const listLimit = useRef(PAGE);

  const searching = query.trim().length > 0;

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 4000);
  }, []);

  const loadMeta = useCallback(async () => {
    const [a, f] = await Promise.all([api.listAccounts(), api.listFolders()]);
    setAccounts(a);
    setFolders(f);
  }, []);

  const loadList = useCallback(async () => {
    const q = query.trim();
    try {
      const list = q ? await api.search(q) : await api.listMessages(scope, listLimit.current, 0);
      setMessages(list);
      setHasMore(!q && list.length >= listLimit.current);
    } catch (e) {
      // Fehler nicht verschlucken: lieber eine leere Liste mit Meldung als die alte Liste.
      setMessages([]);
      setHasMore(false);
      flash(`Liste konnte nicht geladen werden: ${e}`);
    }
  }, [query, scope, flash]);

  const refresh = useCallback(async () => {
    await Promise.all([loadMeta(), loadList()]);
  }, [loadMeta, loadList]);

  const sync = useCallback(async () => {
    setSyncing(true);
    const started = await api.syncNow().catch((e) => {
      flash(String(e));
      return false;
    });
    if (!started) setSyncing(await api.isSyncing().catch(() => false));
  }, [flash]);

  // Erstes Laden und regelmäßiger Abgleich
  useEffect(() => {
    loadMeta();
    sync();
    const t = window.setInterval(sync, AUTO_SYNC_MS);
    return () => window.clearInterval(t);
  }, [loadMeta, sync]);

  // Live-Aktualisierung während des Abgleichs
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    let pending: number | null = null;
    const offs: Promise<() => void>[] = [
      api.onEvent("mail-changed", () => {
        if (pending) return;
        pending = window.setTimeout(() => {
          pending = null;
          refreshRef.current();
        }, 400);
      }),
      api.onEvent("sync-done", () => {
        setSyncing(false);
        refreshRef.current();
      }),
    ];
    return () => {
      offs.forEach((p) => p.then((off) => off()));
    };
  }, []);

  // Liste neu laden, wenn Ordner oder Suche wechseln (Suche leicht verzögert)
  useEffect(() => {
    const t = window.setTimeout(loadList, searching ? 180 : 0);
    return () => window.clearTimeout(t);
  }, [loadList, searching]);

  // Auswahl: wenn die gewählte Mail nicht mehr in der Liste ist, die erste nehmen
  useEffect(() => {
    if (messages.length === 0) {
      setSelectedId(null);
    } else if (selectedId === null || !messages.some((m) => m.id === selectedId)) {
      setSelectedId(messages[0].id);
    }
  }, [messages, selectedId]);

  // Mail öffnen
  useEffect(() => {
    if (selectedId === null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailError(null);
    api
      .getMessage(selectedId, allowRemote)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        setMessages((list) => list.map((m) => (m.id === d.id && !m.seen ? { ...m, seen: true } : m)));
      })
      .catch((e) => !cancelled && setDetailError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [selectedId, allowRemote]);

  useEffect(() => setAllowRemote(false), [selectedId]);

  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const pickScope = (s: Scope) => {
    setQuery("");
    listLimit.current = PAGE;
    if (!sameScope(s, scope)) {
      setScope(s);
      setSelectedId(null);
    }
  };

  const loadMore = async () => {
    listLimit.current += PAGE;
    await loadList();
  };

  const title = (() => {
    if (searching) return { main: "Suche", sub: `${messages.length} Treffer in allen Postfächern` };
    if (scope.kind === "unified") return { main: "Alle Eingänge", sub: `${accounts.length} Konten` };
    if (scope.kind === "role") return { main: ROLE_NAMES[scope.role], sub: "Alle Konten" };
    const f = folderById.get(scope.folderId);
    const a = f ? accountById.get(f.accountId) : undefined;
    return { main: f?.name ?? "", sub: a?.email ?? "" };
  })();

  const multiAccount = searching || scope.kind !== "folder";

  // ---------- Aktionen ----------

  const defaultAccountId = (): number | null => {
    if (detail) return detail.accountId;
    if (scope.kind === "folder") return folderById.get(scope.folderId)?.accountId ?? null;
    return accounts[0]?.id ?? null;
  };

  const newMail = () => {
    const id = defaultAccountId();
    if (id === null) {
      setAccountDialog("new");
      return;
    }
    setCompose({ accountId: id, to: "", cc: "", subject: "", quote: "", inReplyTo: null });
  };

  const reply = (all: boolean) => {
    if (!detail) return;
    const acc = accountById.get(detail.accountId);
    const own = (acc?.email ?? "").toLowerCase();
    const from = detail.fromName ? `${detail.fromName} <${detail.fromAddr}>` : detail.fromAddr;
    let cc = "";
    if (all) {
      cc = [detail.toText, detail.ccText]
        .join(", ")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s && !s.toLowerCase().includes(own) && !s.toLowerCase().includes(detail.fromAddr.toLowerCase()))
        .join(", ");
    }
    const subject = /^(re|aw):/i.test(detail.subject) ? detail.subject : `Re: ${detail.subject}`;
    setCompose({
      accountId: detail.accountId,
      to: from + ", ",
      cc: cc ? cc + ", " : "",
      subject,
      quote: quoteFor(detail.fromName, detail.fromAddr, detail.date, detail.bodyText),
      inReplyTo: detail.messageId,
    });
  };

  const forward = () => {
    if (!detail) return;
    const subject = /^(wg|fwd?):/i.test(detail.subject) ? detail.subject : `WG: ${detail.subject}`;
    const header = [
      "---------- Weitergeleitete Nachricht ----------",
      `Von: ${detail.fromName ? `${detail.fromName} <${detail.fromAddr}>` : detail.fromAddr}`,
      `Betreff: ${detail.subject}`,
      `An: ${detail.toText}`,
      "",
    ].join("\n");
    setCompose({ accountId: detail.accountId, to: "", cc: "", subject, quote: header + detail.bodyText, inReplyTo: null });
  };

  const removeFromList = (ids: number[]) => {
    const idx = messages.findIndex((m) => m.id === ids[0]);
    const rest = messages.filter((m) => !ids.includes(m.id));
    setMessages(rest);
    setSelectedId(rest[Math.min(idx, rest.length - 1)]?.id ?? null);
  };

  const del = async (ids: number[]) => {
    if (ids.length === 0) return;
    removeFromList(ids);
    try {
      await api.deleteMessages(ids);
    } catch (e) {
      flash(String(e));
    }
    refresh();
  };

  const move = async (ids: number[], folderId: number) => {
    removeFromList(ids);
    try {
      await api.moveMessages(ids, folderId);
      flash(`Verschoben nach „${folderById.get(folderId)?.name ?? ""}“`);
    } catch (e) {
      flash(String(e));
    }
    refresh();
  };

  const toggleSeen = async () => {
    if (!detail) return;
    const seen = !detail.seen;
    setDetail({ ...detail, seen });
    setMessages((l) => l.map((m) => (m.id === detail.id ? { ...m, seen } : m)));
    await api.setSeen(detail.id, seen).catch((e) => flash(String(e)));
    loadMeta();
  };

  const createFolder = async (accountId: number, parentId: number | null, name: string) => {
    try {
      await api.createFolder(accountId, parentId, name);
      await loadMeta();
      flash(`Ordner „${name}“ angelegt`);
    } catch (e) {
      flash(String(e));
    }
  };

  // Tastatur: Pfeile zum Blättern, Entf zum Löschen, Strg+N für neue Mail
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (compose || accountDialog || t.closest("input, textarea, select, [contenteditable]")) return;
      const idx = messages.findIndex((m) => m.id === selectedId);
      if (e.key === "ArrowDown" && idx < messages.length - 1) {
        setSelectedId(messages[idx + 1].id);
        e.preventDefault();
      } else if (e.key === "ArrowUp" && idx > 0) {
        setSelectedId(messages[idx - 1].id);
        e.preventDefault();
      } else if (e.key === "Delete" && selectedId !== null) {
        del([selectedId]);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        newMail();
        e.preventDefault();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r" && detail) {
        reply(e.shiftKey);
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const unreadInbox = (accountId: number) =>
    folders.filter((f) => f.accountId === accountId && f.role === "inbox").reduce((n, f) => n + f.unread, 0);

  const moveTargets = detail ? folders.filter((f) => f.accountId === detail.accountId && f.selectable && f.id !== detail.folderId) : [];

  return (
    <div className="app">
      <header className="toolbar">
        <div className="toolbar-title">
          <span className="title-main">{title.main}</span>
          <span className="title-sub">{title.sub}</span>
        </div>
        <div className="searchbox">
          <Icon name="search" size={15} />
          <label htmlFor="search" className="sr-only">In allen Postfächern suchen</label>
          <input
            id="search"
            type="search"
            placeholder="In allen Postfächern suchen"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery("")}
          />
        </div>
        <div className="toolbar-actions">
          <button className={"icon-btn" + (syncing ? " spinning" : "")} onClick={sync} aria-label="Abrufen" title="Abrufen">
            <Icon name="refresh" />
          </button>
          <button className="icon-btn" onClick={() => reply(false)} disabled={!detail} aria-label="Antworten" title="Antworten (Strg+R)">
            <Icon name="reply" />
          </button>
          <button className="icon-btn" onClick={() => reply(true)} disabled={!detail} aria-label="Allen antworten" title="Allen antworten (Strg+Umschalt+R)">
            <Icon name="replyAll" />
          </button>
          <button className="icon-btn" onClick={forward} disabled={!detail} aria-label="Weiterleiten" title="Weiterleiten">
            <Icon name="forward" />
          </button>
          <button className="icon-btn" onClick={() => detail && del([detail.id])} disabled={!detail} aria-label="Löschen" title="Löschen (Entf)">
            <Icon name="trash" />
          </button>
          <button className="primary-btn" onClick={newMail} title="Neue E-Mail (Strg+N)">
            <Icon name="compose" size={16} />
            Neue E-Mail
          </button>
        </div>
      </header>

      <div className="panes">
        <Sidebar
          accounts={accounts}
          folders={folders}
          scope={searching ? null : scope}
          unreadInbox={unreadInbox}
          onPick={pickScope}
          onAddAccount={() => setAccountDialog("new")}
          onEditAccount={(a) => setAccountDialog(a)}
          onCreateFolder={createFolder}
          onDropMessages={move}
        />
        <MessageList
          messages={messages}
          selectedId={selectedId}
          onSelect={setSelectedId}
          accountById={accountById}
          showAccount={multiAccount}
          searching={searching}
          hasMore={hasMore}
          onLoadMore={loadMore}
          emptyHint={accounts.length === 0 ? "Noch kein Konto eingerichtet." : searching ? "Keine Treffer." : "Keine Nachrichten."}
          onAddAccount={accounts.length === 0 ? () => setAccountDialog("new") : undefined}
        />
        <Reader
          detail={detail}
          error={detailError}
          account={detail ? accountById.get(detail.accountId) : undefined}
          folder={detail ? folderById.get(detail.folderId) : undefined}
          moveTargets={moveTargets}
          onMove={(fid) => detail && move([detail.id], fid)}
          onToggleSeen={toggleSeen}
          onLoadImages={() => setAllowRemote(true)}
          onReply={() => reply(false)}
          onForward={forward}
          onFlash={flash}
        />
      </div>

      {compose && (
        <Compose
          init={compose}
          accounts={accounts}
          onClose={() => setCompose(null)}
          onSent={() => {
            setCompose(null);
            flash("Nachricht gesendet");
            refresh();
          }}
          onSignatureSaved={loadMeta}
        />
      )}
      {accountDialog && (
        <AccountDialog
          account={accountDialog === "new" ? null : accountDialog}
          usedColors={accounts.map((a) => a.color)}
          onClose={() => setAccountDialog(null)}
          onSaved={async () => {
            setAccountDialog(null);
            await loadMeta();
            sync();
          }}
          onDeleted={async () => {
            setAccountDialog(null);
            setScope({ kind: "unified" });
            await refresh();
          }}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

