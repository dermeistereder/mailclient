import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, checkForUpdate, type UpdateInfo } from "./api";
import type { Account, ComposeInit, Folder, Identity, MessageDetail, MessageSummary, Scope, Sender } from "./types";
import { Sidebar } from "./components/Sidebar";
import { MessageList } from "./components/MessageList";
import { Reader } from "./components/Reader";
import { Compose } from "./components/Compose";
import { AccountDialog } from "./components/AccountDialog";
import { Icon } from "./components/Icon";
import { ROLE_NAMES, formatAddress, parseDraft, quoteFor, splitRecipients } from "./util";
import { Splitter, useStoredWidth } from "./components/Splitter";
import { MultiPanel } from "./components/MultiPanel";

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
  /** Mehrfachauswahl (Umschalt/Strg+Klick); leer = nur selectedId */
  const [multi, setMulti] = useState<number[]>([]);
  const anchor = useRef<number | null>(null);
  const [detail, setDetail] = useState<MessageDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [allowRemote, setAllowRemote] = useState(false);
  const [reloadDetail, setReloadDetail] = useState(0);
  /** Suche auf alle Ordner ausweiten, obwohl man z. B. in Gesendet ist */
  const [searchEverywhere, setSearchEverywhere] = useState(false);
  const [compose, setCompose] = useState<ComposeInit | null>(null);
  const [accountDialog, setAccountDialog] = useState<Account | "new" | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [identities, setIdentities] = useState<Identity[]>([]);
  const [deletedCount, setDeletedCount] = useState(0);
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<number | null | "start">(null);
  const [sidebarWidth, setSidebarWidth] = useStoredWidth("sidebarWidth", 250, 180, 420);
  const [listWidth, setListWidth] = useStoredWidth("listWidth", 370, 260, 900);
  const listLimit = useRef(PAGE);
  /** Mail, die gleich ausgewählt werden soll, sobald die Liste ihres Ordners geladen ist */
  const pendingSelect = useRef<number | null>(null);

  const searching = query.trim().length > 0;

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 4000);
  }, []);

  const loadMeta = useCallback(async () => {
    const [a, f, i, d] = await Promise.all([api.listAccounts(), api.listFolders(), api.listIdentities(), api.deletedCount()]);
    setAccounts(a);
    setFolders(f);
    setIdentities(i);
    setDeletedCount(d);
  }, []);

  /** In Gesendet, Entwürfe, Spam und Papierkorb sucht die Suche nur in dieser Ordnerart (über alle Konten). */
  const searchRole: string | null = useMemo(() => {
    if (searchEverywhere) return null;
    const scoped = ["sent", "drafts", "junk", "trash"];
    if (scope.kind === "role" && scoped.includes(scope.role)) return scope.role;
    if (scope.kind === "folder") {
      const role = folders.find((f) => f.id === scope.folderId)?.role ?? null;
      if (role && scoped.includes(role)) return role;
    }
    return null;
  }, [scope, folders, searchEverywhere]);

  const loadList = useCallback(async () => {
    const q = query.trim();
    try {
      const list = q ? await api.search(q, searchRole) : await api.listMessages(scope, listLimit.current, 0);
      setMessages(list);
      setHasMore(!q && list.length >= listLimit.current);
    } catch (e) {
      // Fehler nicht verschlucken: lieber eine leere Liste mit Meldung als die alte Liste.
      setMessages([]);
      setHasMore(false);
      flash(`Liste konnte nicht geladen werden: ${e}`);
    }
  }, [query, scope, searchRole, flash]);

  // Beim Leeren der Suche oder Ordnerwechsel wieder im aktuellen Bereich suchen
  useEffect(() => {
    if (!query.trim()) setSearchEverywhere(false);
  }, [query]);
  useEffect(() => setSearchEverywhere(false), [scope]);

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

  // Beim Start: nach Updates fragen und prüfen, ob die Google-Anmeldung eingerichtet ist
  useEffect(() => {
    api.googleAvailable().then(setGoogleAvailable).catch(() => {});
    checkForUpdate().then(setUpdate).catch(() => {});
  }, []);

  // Erstes Laden und regelmäßiger Abgleich
  useEffect(() => {
    loadMeta();
    sync();
    const t = window.setInterval(sync, AUTO_SYNC_MS);
    return () => window.clearInterval(t);
  }, [loadMeta, sync]);

  // Zahl der ungelesenen Mails am Symbol in der Taskleiste
  const totalUnread = useMemo(() => folders.filter((f) => f.role === "inbox").reduce((n, f) => n + f.unread, 0), [folders]);
  useEffect(() => {
    api.setUnreadBadge(totalUnread).catch(() => {});
  }, [totalUnread]);

  // Klick auf eine Windows-Benachrichtigung: die Mail in ihrem Ordner öffnen
  useEffect(() => {
    const off = api.onOpenMessage(async (id) => {
      try {
        const m = await api.getMessage(id, false);
        setQuery("");
        listLimit.current = PAGE;
        pendingSelect.current = id;
        window.setTimeout(() => {
          if (pendingSelect.current === id) pendingSelect.current = null;
        }, 3000);
        setScope({ kind: "folder", folderId: m.folderId });
        setSelectedId(id);
      } catch {
        /* Mail inzwischen weg */
      }
    });
    return () => {
      off.then((f) => f());
    };
  }, []);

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
    if (pendingSelect.current !== null) {
      const id = pendingSelect.current;
      if (messages.some((m) => m.id === id)) {
        pendingSelect.current = null;
        if (selectedId !== id) setSelectedId(id);
      }
      return;
    }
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
    // Nicht die vorige Mail stehen lassen: kurz "Wird geladen" zeigen, falls es dauert
    setDetail((d) => (d && d.id === selectedId ? d : null));
    const slow = window.setTimeout(() => !cancelled && setDetailLoading(true), 250);
    api
      .getMessage(selectedId, allowRemote)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        setMessages((list) => list.map((m) => (m.id === d.id && !m.seen ? { ...m, seen: true } : m)));
      })
      .catch((e) => !cancelled && setDetailError(String(e)))
      .finally(() => {
        window.clearTimeout(slow);
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(slow);
      setDetailLoading(false);
    };
  }, [selectedId, allowRemote, reloadDetail]);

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

  const searchWhere = searchRole
    ? `${messages.length} Treffer in ${searchRole === "trash" ? "Papierkorb am Server" : ROLE_NAMES[searchRole]} (alle Konten)`
    : `${messages.length} Treffer in allen Postfächern`;

  const title = (() => {
    if (searching) return { main: "Suche", sub: searchWhere };
    if (scope.kind === "unified") return { main: "Alle Eingänge", sub: `${accounts.length} Konten` };
    if (scope.kind === "role") return { main: ROLE_NAMES[scope.role], sub: "Alle Konten" };
    if (scope.kind === "deleted") return { main: "In der App gelöscht", sub: "Am Server weiterhin vorhanden" };
    const f = folderById.get(scope.folderId);
    const a = f ? accountById.get(f.accountId) : undefined;
    return { main: f?.name ?? "", sub: a?.email ?? "" };
  })();

  const multiAccount = searching || scope.kind !== "folder";

  // ---------- Aktionen ----------

  // Alle wählbaren Absender: Hauptadresse jedes Kontos plus seine weiteren Adressen
  const senders: Sender[] = useMemo(
    () =>
      accounts.flatMap((a) => [
        { key: `a${a.id}`, accountId: a.id, identityId: null, email: a.email, displayName: a.displayName, signature: a.signature, label: `${a.name} · ${a.email}` },
        ...identities
          .filter((i) => i.accountId === a.id)
          .map((i) => ({ key: `i${i.id}`, accountId: a.id, identityId: i.id, email: i.email, displayName: i.displayName, signature: i.signature, label: `${a.name} · ${i.email}` })),
      ]),
    [accounts, identities],
  );

  /** Passende Absenderadresse: die, an die die Mail ging, sonst die Hauptadresse des Kontos. */
  const senderKeyFor = (accountId: number, addressed = ""): string => {
    const own = senders.filter((s) => s.accountId === accountId);
    const hit = own.find((s) => addressed.toLowerCase().includes(s.email.toLowerCase()));
    return (hit ?? own[0] ?? senders[0])?.key ?? "";
  };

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
    setCompose({ senderKey: senderKeyFor(id), to: "", cc: "", subject: "", quote: "", inReplyTo: null });
  };

  const mailTo = useCallback(
    (to: string) => {
      const id = detail?.accountId ?? accounts[0]?.id;
      if (id === undefined) return;
      setCompose({ senderKey: senderKeyFor(id, detail ? `${detail.toText} ${detail.ccText}` : ""), to: to + ", ", cc: "", subject: "", quote: "", inReplyTo: null });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [detail, accounts, senders],
  );

  const continueDraft = () => {
    if (!detail) return;
    const list = (s: string) => {
      const clean = s.replace(/[\s,]+$/, "");
      return clean ? clean + ", " : "";
    };
    const parts = parseDraft(detail.bodyHtml, detail.bodyText);
    setCompose({
      senderKey: senderKeyFor(detail.accountId, detail.fromAddr),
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

  const reply = (all: boolean) => {
    if (!detail) return;
    const acc = accountById.get(detail.accountId);
    const own = (acc?.email ?? "").toLowerCase();
    // Bei eigenen (gesendeten) Mails geht die Antwort an die ursprünglichen Empfänger
    const outgoingRole = folderById.get(detail.folderId)?.role;
    const from =
      outgoingRole === "sent" || outgoingRole === "drafts"
        ? detail.toText.replace(/[\s,]+$/, "")
        : formatAddress(detail.fromName, detail.fromAddr);
    let cc = "";
    if (all) {
      const all = splitRecipients([detail.toText, detail.ccText].join(", "));
      cc = [...all.done, all.last]
        .map((s) => s.trim())
        .filter((s) => s && !s.toLowerCase().includes(own) && !s.toLowerCase().includes(detail.fromAddr.toLowerCase()))
        .join(", ");
    }
    const subject = /^(re|aw):/i.test(detail.subject) ? detail.subject : `Re: ${detail.subject}`;
    setCompose({
      senderKey: senderKeyFor(detail.accountId, `${detail.toText} ${detail.ccText}`),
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
    setCompose({
      senderKey: senderKeyFor(detail.accountId, `${detail.toText} ${detail.ccText}`),
      to: "",
      cc: "",
      subject,
      quote: header + detail.bodyText,
      inReplyTo: null,
      // Weiterleiten nimmt die Anhänge der Originalmail mit
      attachmentsFrom: detail.attachments.length ? detail.id : undefined,
    });
  };

  const selectedIds: number[] = multi.length > 1 ? multi : selectedId !== null ? [selectedId] : [];

  /** Klick in der Liste: normal = eine Mail, Strg = dazu/weg, Umschalt = Bereich */
  const select = (id: number, mods: { shift: boolean; ctrl: boolean }) => {
    if (mods.shift && anchor.current !== null) {
      const a = messages.findIndex((m) => m.id === anchor.current);
      const b = messages.findIndex((m) => m.id === id);
      if (a >= 0 && b >= 0) {
        const [from, to] = a < b ? [a, b] : [b, a];
        setMulti(messages.slice(from, to + 1).map((m) => m.id));
        setSelectedId(id);
        return;
      }
    }
    if (mods.ctrl) {
      const current = selectedIds;
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      anchor.current = id;
      setMulti(next.length > 1 ? next : []);
      setSelectedId(next.includes(id) ? id : next[next.length - 1] ?? null);
      return;
    }
    anchor.current = id;
    setMulti([]);
    setSelectedId(id);
  };

  // Mehrfachauswahl bereinigen, wenn Mails aus der Liste verschwinden
  useEffect(() => {
    setMulti((cur) => {
      const next = cur.filter((id) => messages.some((m) => m.id === id));
      return next.length === cur.length ? cur : next.length > 1 ? next : [];
    });
  }, [messages]);

  const removeFromList = (ids: number[]) => {
    const idx = messages.findIndex((m) => ids.includes(m.id));
    const rest = messages.filter((m) => !ids.includes(m.id));
    setMessages(rest);
    setMulti([]);
    setSelectedId(rest[Math.min(Math.max(idx, 0), rest.length - 1)]?.id ?? null);
  };

  /** Löschen nur in der App, am Server bleibt alles. */
  const del = async (ids: number[]) => {
    if (ids.length === 0) return;
    const permanent = scope.kind === "deleted" && !searching;
    removeFromList(ids);
    try {
      await api.deleteMessages(ids);
      flash(permanent ? "Aus der App entfernt. Am Server ist die Mail weiterhin vorhanden." : "In der App gelöscht. Am Server bleibt die Mail erhalten.");
    } catch (e) {
      flash(String(e));
    }
    refresh();
  };

  const restore = async (ids: number[]) => {
    removeFromList(ids);
    await api.restoreMessages(ids).catch((e) => flash(String(e)));
    flash("Wiederhergestellt");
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

  /** Spam bzw. Kein Spam: am Server verschieben */
  const markSpam = async (ids: number[], spam: boolean) => {
    if (ids.length === 0) return;
    removeFromList(ids);
    try {
      await api.moveToRole(ids, spam ? "junk" : "inbox");
      const n = ids.length === 1 ? "Die Mail" : `${ids.length} Mails`;
      flash(spam ? `${n} in den Spam-Ordner verschoben` : `${n} in den Posteingang verschoben`);
    } catch (e) {
      flash(String(e));
    }
    refresh();
  };

  const setSeenFor = async (ids: number[], seen: boolean) => {
    setMessages((l) => l.map((m) => (ids.includes(m.id) ? { ...m, seen } : m)));
    if (detail && ids.includes(detail.id)) setDetail({ ...detail, seen });
    await api.setSeenMany(ids, seen).catch((e) => flash(String(e)));
    loadMeta();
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
        const next = messages[idx + 1].id;
        if (e.shiftKey) select(next, { shift: true, ctrl: false });
        else select(next, { shift: false, ctrl: false });
        e.preventDefault();
      } else if (e.key === "ArrowUp" && idx > 0) {
        const prev = messages[idx - 1].id;
        if (e.shiftKey) select(prev, { shift: true, ctrl: false });
        else select(prev, { shift: false, ctrl: false });
        e.preventDefault();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && messages.length > 0) {
        setMulti(messages.map((m) => m.id));
        e.preventDefault();
      } else if (e.key === "Escape" && multi.length > 1) {
        setMulti([]);
      } else if (e.key === "Delete" && selectedIds.length > 0) {
        del(selectedIds);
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

  const roleOf = (id: number) => {
    const m = messages.find((x) => x.id === id);
    return m ? folderById.get(m.folderId)?.role ?? null : null;
  };
  /** Spam markieren ergibt nur im Posteingang und in eigenen Ordnern Sinn */
  const spamable = (role: string | null) => role === null || role === "inbox" || role === "archive";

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
            placeholder={searchRole ? `In ${searchRole === "trash" ? "Papierkorb am Server" : ROLE_NAMES[searchRole]} suchen (alle Konten)` : "In allen Postfächern suchen"}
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
          <button className="icon-btn" onClick={() => del(selectedIds)} disabled={selectedIds.length === 0} aria-label="In der App löschen" title="In der App löschen, am Server bleibt die Mail (Entf)">
            <Icon name="trash" />
          </button>
          <button className="primary-btn" onClick={newMail} title="Neue E-Mail (Strg+N)">
            <Icon name="compose" size={16} />
            Neue E-Mail
          </button>
        </div>
      </header>

      {update && (
        <div className="update-bar" role="status">
          <span>Eine neue Version ({update.version}) ist verfügbar.</span>
          {updateProgress === null ? (
            <button
              className="primary-btn small"
              onClick={() => {
                setUpdateProgress("start");
                update.install((p) => setUpdateProgress(p)).catch((e) => {
                  setUpdateProgress(null);
                  flash(`Update fehlgeschlagen: ${e}`);
                });
              }}
            >
              Jetzt aktualisieren
            </button>
          ) : (
            <span className="muted">
              Wird installiert{typeof updateProgress === "number" ? ` … ${updateProgress} %` : " …"} Die App startet danach neu.
            </span>
          )}
          <button className="link-btn" onClick={() => setUpdate(null)}>Später</button>
        </div>
      )}

      <div className="panes" style={{ ["--sidebar-w" as string]: `${sidebarWidth}px`, ["--list-w" as string]: `${listWidth}px` }}>
        <Sidebar
          accounts={accounts}
          folders={folders}
          scope={searching && !searchRole ? null : scope}
          deletedCount={deletedCount}
          unreadInbox={unreadInbox}
          onPick={pickScope}
          onAddAccount={() => setAccountDialog("new")}
          onEditAccount={(a) => setAccountDialog(a)}
          onCreateFolder={createFolder}
          onDropMessages={move}
        />
        <Splitter label="Breite der Seitenleiste" width={sidebarWidth} onChange={(w) => setSidebarWidth(w < 0 ? 250 : w)} />
        <MessageList
          roleOf={(fid) => folderById.get(fid)?.role ?? null}
          messages={messages}
          selectedId={selectedId}
          selectedIds={selectedIds}
          onSelect={select}
          accountById={accountById}
          showAccount={multiAccount}
          searching={searching}
          searchLabel={searchWhere}
          onSearchEverywhere={searchRole ? () => setSearchEverywhere(true) : undefined}
          hasMore={hasMore}
          onLoadMore={loadMore}
          emptyHint={accounts.length === 0 ? "Noch kein Konto eingerichtet." : searching ? "Keine Treffer." : "Keine Nachrichten."}
          onAddAccount={accounts.length === 0 ? () => setAccountDialog("new") : undefined}
        />
        <Splitter label="Breite der Mail-Liste" width={listWidth} onChange={(w) => setListWidth(w < 0 ? 370 : w)} />
        {selectedIds.length > 1 ? (
          <MultiPanel
            count={selectedIds.length}
            allSpam={selectedIds.every((id) => roleOf(id) === "junk")}
            canSpam={selectedIds.every((id) => spamable(roleOf(id)))}
            anyUnread={messages.some((m) => selectedIds.includes(m.id) && !m.seen)}
            deletedView={scope.kind === "deleted" && !searching}
            onDelete={() => del(selectedIds)}
            onSeen={(seen) => setSeenFor(selectedIds, seen)}
            onSpam={(spam) => markSpam(selectedIds, spam)}
            onRestore={() => restore(selectedIds)}
            onClear={() => setMulti([])}
          />
        ) : (
        <Reader
          detail={detail}
          error={detailError}
          loading={detailLoading}
          onRetry={() => setReloadDetail((n) => n + 1)}
          account={detail ? accountById.get(detail.accountId) : undefined}
          folder={detail ? folderById.get(detail.folderId) : undefined}
          moveTargets={moveTargets}
          onMove={(fid) => detail && move([detail.id], fid)}
          onToggleSeen={toggleSeen}
          onLoadImages={async () => {
            if (detail?.fromAddr) await api.trustSender(detail.fromAddr, true).catch(() => {});
            setAllowRemote(true);
          }}
          onUntrustImages={async () => {
            if (!detail) return;
            await api.trustSender(detail.fromAddr, false).catch(() => {});
            setAllowRemote(false);
            setReloadDetail((n) => n + 1);
            flash(`Bilder von ${detail.fromAddr} werden wieder blockiert`);
          }}
          onReply={() => reply(false)}
          onForward={forward}
          onFlash={flash}
          onRestore={() => detail && restore([detail.id])}
          onContinueDraft={continueDraft}
          onMailto={mailTo}
          onSpam={(spam) => detail && markSpam([detail.id], spam)}
          canSpam={detail ? spamable(folderById.get(detail.folderId)?.role ?? null) : false}
        />
        )}
      </div>

      {compose && (
        <Compose
          init={compose}
          senders={senders}
          onDraftsChanged={refresh}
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
          key={accountDialog === "new" ? "new" : accountDialog.id}
          account={accountDialog === "new" ? null : accountDialog}
          identities={accountDialog === "new" ? [] : identities.filter((i) => i.accountId === accountDialog.id)}
          googleAvailable={googleAvailable}
          onGoogleSignIn={async (accountId) => {
            const id = await api.googleSignIn(accountId);
            await loadMeta();
            const list = await api.listAccounts();
            setAccounts(list);
            // Nach der Anmeldung gleich die Einstellungen (Name, Farbe, Signatur) zeigen
            setAccountDialog(list.find((a) => a.id === id) ?? null);
            flash("Mit Google verbunden");
            sync();
          }}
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

