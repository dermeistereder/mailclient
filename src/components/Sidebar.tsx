import { useState } from "react";
import type { Account, Folder, Role, Scope } from "../types";
import { Icon } from "./Icon";
import { ROLE_NAMES } from "../util";

const ROLE_ORDER: Role[] = ["sent", "drafts", "archive", "junk", "trash"];
const ROLE_ICON: Record<string, string> = { inbox: "inbox", sent: "sent", drafts: "drafts", archive: "archive", junk: "junk", trash: "trash" };
export const DRAG_TYPE = "application/x-mail-ids";

interface Props {
  accounts: Account[];
  folders: Folder[];
  scope: Scope | null;
  deletedCount: number;
  unreadInbox: (accountId: number) => number;
  onPick: (s: Scope) => void;
  onAddAccount: () => void;
  onEditAccount: (a: Account) => void;
  onCreateFolder: (accountId: number, parentId: number | null, name: string) => void;
  onDropMessages: (ids: number[], folderId: number) => void;
}

/** Tiefe eines Ordners für die Einrückung. "INBOX.Projekte" zählt wie "Projekte". */
function depthOf(f: Folder): number {
  if (!f.delimiter) return 0;
  let p = f.path;
  const inboxPrefix = "INBOX" + f.delimiter;
  if (p.toUpperCase().startsWith(inboxPrefix.toUpperCase())) p = p.slice(inboxPrefix.length);
  return p.split(f.delimiter).length - 1;
}

export function Sidebar(props: Props) {
  const { accounts, folders, scope } = props;
  // Konten sind anfangs zugeklappt, damit die Seitenleiste auch bei vielen Konten übersichtlich bleibt.
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [newFolderFor, setNewFolderFor] = useState<{ accountId: number; parentId: number | null } | null>(null);
  const [newName, setNewName] = useState("");
  const [dropTarget, setDropTarget] = useState<number | null>(null);
  // Welche Bereiche unter "Alle Konten" pro Konto aufgeklappt sind (bleibt gespeichert)
  const [roleOpen, setRoleOpen] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem("roleOpen") || "{}");
    } catch {
      return {};
    }
  });
  const toggleRole = (r: string) =>
    setRoleOpen((cur) => {
      const next = { ...cur, [r]: !cur[r] };
      try {
        localStorage.setItem("roleOpen", JSON.stringify(next));
      } catch {
        /* egal */
      }
      return next;
    });

  const isActive = (s: Scope) => scope !== null && JSON.stringify(s) === JSON.stringify(scope);
  const totalUnread = accounts.reduce((n, a) => n + props.unreadInbox(a.id), 0);
  const rolesPresent = ROLE_ORDER.filter((r) => folders.some((f) => f.role === r));

  const dropHandlers = (f: Folder) => ({
    onDragOver: (e: React.DragEvent) => {
      const data = e.dataTransfer.types.includes(DRAG_TYPE);
      if (!data || !f.selectable) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setDropTarget(f.id);
    },
    onDragLeave: () => setDropTarget((t) => (t === f.id ? null : t)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDropTarget(null);
      try {
        const { ids, accountId } = JSON.parse(e.dataTransfer.getData(DRAG_TYPE));
        if (accountId === f.accountId) props.onDropMessages(ids, f.id);
      } catch {
        /* ungültige Daten ignorieren */
      }
    },
  });

  const submitFolder = () => {
    if (newFolderFor && newName.trim()) {
      props.onCreateFolder(newFolderFor.accountId, newFolderFor.parentId, newName.trim());
    }
    setNewFolderFor(null);
    setNewName("");
  };

  return (
    <nav className="sidebar" aria-label="Postfächer">
      <button
        className={"side-item strong" + (isActive({ kind: "unified" }) ? " active" : "")}
        onClick={() => props.onPick({ kind: "unified" })}
      >
        <Icon name="inbox" size={16} />
        <span className="side-label">Alle Eingänge</span>
        {totalUnread > 0 && <span className="count">{totalUnread}</span>}
      </button>

      <div className="side-heading">Konten</div>
      {accounts.map((a) => {
        const accFolders = folders.filter((f) => f.accountId === a.id);
        const inbox = accFolders.find((f) => f.role === "inbox");
        const roleFolders = ROLE_ORDER.map((r) => accFolders.find((f) => f.role === r)).filter(Boolean) as Folder[];
        const userFolders = accFolders.filter((f) => !f.role);
        const open = expanded[a.id] === true || newFolderFor?.accountId === a.id;
        const unread = props.unreadInbox(a.id);
        return (
          <div key={a.id} className="account-group">
            <div
              className={"side-item account" + (inbox && isActive({ kind: "folder", folderId: inbox.id }) ? " active" : "") + (inbox && dropTarget === inbox.id ? " drop" : "")}
              {...(inbox ? dropHandlers(inbox) : {})}
            >
              <button
                className="chev"
                aria-label={open ? `${a.name} zuklappen` : `${a.name} aufklappen`}
                aria-expanded={open}
                onClick={() => setExpanded((c) => ({ ...c, [a.id]: !open }))}
              >
                <Icon name="chevron" size={12} className={open ? "rot" : ""} />
              </button>
              <button className="side-main" onClick={() => inbox && props.onPick({ kind: "folder", folderId: inbox.id })} title={a.email}>
                <span className="dot" style={{ background: a.color }} />
                <span className="side-label">{a.name}</span>
                {a.lastError && <span className="warn" title={a.lastError}>!</span>}
                {unread > 0 && <span className="count">{unread}</span>}
              </button>
              <button className="mini" aria-label={`Neuer Ordner in ${a.name}`} title="Neuer Ordner" onClick={() => setNewFolderFor({ accountId: a.id, parentId: null })}>
                <Icon name="plus" size={13} />
              </button>
              <button className="mini" aria-label={`${a.name} bearbeiten`} title="Konto bearbeiten" onClick={() => props.onEditAccount(a)}>
                <Icon name="gear" size={13} />
              </button>
            </div>
            {open && (
              <div className="folder-list">
                {[...roleFolders, ...userFolders].map((f) => (
                  <div key={f.id} className={"side-item folder" + (isActive({ kind: "folder", folderId: f.id }) ? " active" : "") + (dropTarget === f.id ? " drop" : "")} {...dropHandlers(f)}>
                    <button
                      className="side-main"
                      style={{ paddingLeft: 28 + depthOf(f) * 14 }}
                      disabled={!f.selectable}
                      onClick={() => props.onPick({ kind: "folder", folderId: f.id })}
                    >
                      <Icon name={f.role ? ROLE_ICON[f.role] : "folder"} size={15} />
                      <span className="side-label">{f.role ? ROLE_NAMES[f.role] : f.name}</span>
                      {f.unread > 0 && f.role !== "trash" && f.role !== "junk" && <span className="count">{f.unread}</span>}
                    </button>
                    {!f.role && (
                      <button className="mini" aria-label={`Unterordner in ${f.name}`} title="Unterordner anlegen" onClick={() => setNewFolderFor({ accountId: a.id, parentId: f.id })}>
                        <Icon name="plus" size={13} />
                      </button>
                    )}
                  </div>
                ))}
                {newFolderFor?.accountId === a.id && (
                  <form
                    className="new-folder"
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitFolder();
                    }}
                  >
                    <label htmlFor={`nf-${a.id}`} className="sr-only">Name des neuen Ordners</label>
                    <input
                      id={`nf-${a.id}`}
                      autoFocus
                      placeholder={newFolderFor.parentId ? "Name des Unterordners" : "Name des neuen Ordners"}
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      onBlur={submitFolder}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setNewName("");
                          setNewFolderFor(null);
                        }
                      }}
                    />
                  </form>
                )}
              </div>
            )}
          </div>
        );
      })}
      <button className="side-item add" onClick={props.onAddAccount}>
        <Icon name="plus" size={15} />
        <span className="side-label">Konto hinzufügen</span>
      </button>

      {rolesPresent.length > 0 && <div className="side-heading">Alle Konten</div>}
      {rolesPresent.map((r) => {
        // Gesendet, Entwürfe, Spam … lassen sich pro Konto aufklappen
        const perAccount = accounts
          .map((a) => ({ a, f: folders.find((f) => f.accountId === a.id && f.role === r) }))
          .filter((x): x is { a: Account; f: Folder } => !!x.f);
        const open = roleOpen[r] === true;
        const label = r === "trash" ? "Papierkorb am Server" : ROLE_NAMES[r];
        return (
          <div key={r}>
            <div className={"side-item account" + (isActive({ kind: "role", role: r }) ? " active" : "")}>
              <button
                className="chev"
                aria-label={open ? `${label} zuklappen` : `${label} pro Konto anzeigen`}
                aria-expanded={open}
                onClick={() => toggleRole(r)}
                disabled={perAccount.length < 2}
              >
                {perAccount.length > 1 && <Icon name="chevron" size={12} className={open ? "rot" : ""} />}
              </button>
              <button className="side-main" onClick={() => props.onPick({ kind: "role", role: r })}>
                <Icon name={ROLE_ICON[r]} size={16} />
                <span className="side-label">{label}</span>
              </button>
            </div>
            {open &&
              perAccount.map(({ a, f }) => (
                <div
                  key={f.id}
                  className={"side-item folder" + (isActive({ kind: "folder", folderId: f.id }) ? " active" : "") + (dropTarget === f.id ? " drop" : "")}
                  {...dropHandlers(f)}
                >
                  <button className="side-main" onClick={() => props.onPick({ kind: "folder", folderId: f.id })} title={a.email}>
                    <span className="dot" style={{ background: a.color }} />
                    <span className="side-label">{a.name}</span>
                    {r === "drafts" || r === "junk" ? null : f.unread > 0 && <span className="count">{f.unread}</span>}
                  </button>
                </div>
              ))}
          </div>
        );
      })}
      <button
        className={"side-item" + (isActive({ kind: "deleted" }) ? " active" : "")}
        onClick={() => props.onPick({ kind: "deleted" })}
        title="Mails, die du in der App gelöscht hast. Am Server sind sie weiterhin vorhanden."
      >
        <Icon name="deleted" size={16} />
        <span className="side-label">In der App gelöscht</span>
        {props.deletedCount > 0 && <span className="count muted">{props.deletedCount}</span>}
      </button>
    </nav>
  );
}
