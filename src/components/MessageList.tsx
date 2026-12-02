import { useEffect, useRef } from "react";
import type { Account, MessageSummary } from "../types";
import { isOutgoingRole, recipientsLabel, senderLabel, shortDate } from "../util";
import { DRAG_TYPE } from "./Sidebar";
import { Icon } from "./Icon";

interface Props {
  messages: MessageSummary[];
  selectedId: number | null;
  /** Alle markierten Mails (bei Mehrfachauswahl mehr als eine) */
  selectedIds: number[];
  onSelect: (id: number, mods: { shift: boolean; ctrl: boolean }) => void;
  /** Doppelklick: in eigenem Fenster öffnen */
  onOpen: (id: number) => void;
  accountById: Map<number, Account>;
  showAccount: boolean;
  /** Ordnerart einer Mail, damit bei Gesendet/Entwürfen der Empfänger angezeigt wird */
  roleOf: (folderId: number) => string | null;
  searching: boolean;
  searchLabel: string;
  /** Gesetzt, wenn gerade nur in einem Bereich (z. B. Gesendet) gesucht wird */
  onSearchEverywhere?: () => void;
  hasMore: boolean;
  onLoadMore: () => void;
  emptyHint: string;
  onAddAccount?: () => void;
}

export function MessageList(p: Props) {
  const listRef = useRef<HTMLDivElement>(null);

  // Gewählte Mail sichtbar halten (z. B. beim Blättern mit den Pfeiltasten)
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-id="${p.selectedId}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [p.selectedId]);

  return (
    <section className="list-pane" aria-label="Nachrichten">
      {p.searching && (
        <div className="search-banner">
          {p.searchLabel}
          {p.onSearchEverywhere && (
            <button className="link-btn" onClick={p.onSearchEverywhere}>
              Überall suchen
            </button>
          )}
        </div>
      )}
      <div
        className="list"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (p.hasMore && el.scrollTop + el.clientHeight > el.scrollHeight - 300) p.onLoadMore();
        }}
      >
        {p.messages.map((m) => {
          const acc = p.accountById.get(m.accountId);
          const on = p.selectedIds.includes(m.id);
          return (
            <button
              key={m.id}
              data-id={m.id}
              className={"row" + (on ? " selected" : "") + (m.seen ? "" : " unread")}
              onClick={(e) => p.onSelect(m.id, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey })}
              onDoubleClick={() => p.onOpen(m.id)}
              title="Doppelklick öffnet die Mail in einem eigenen Fenster"
              onMouseDown={(e) => {
                // Umschalt+Klick soll keinen Text markieren
                if (e.shiftKey) e.preventDefault();
              }}
              draggable
              onDragStart={(e) => {
                // Mehrere markierte Mails gemeinsam ziehen (nur die aus demselben Konto)
                const ids = on
                  ? p.messages.filter((x) => p.selectedIds.includes(x.id) && x.accountId === m.accountId).map((x) => x.id)
                  : [m.id];
                e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ ids, accountId: m.accountId }));
                e.dataTransfer.effectAllowed = "move";
              }}
            >
              <span className="row-mark">{!m.seen && <span className="unread-dot" />}</span>
              <span className="row-body">
                <span className="row-top">
                  {isOutgoingRole(p.roleOf(m.folderId)) ? (
                    <span className="row-from">
                      <span className="row-to-label">An:</span> {recipientsLabel(m.toText)}
                    </span>
                  ) : (
                    <span className="row-from">{senderLabel(m.fromName, m.fromAddr)}</span>
                  )}
                  {m.hasAttachments && <Icon name="paperclip" size={13} className="row-clip" />}
                  <span className="row-date">{shortDate(m.date)}</span>
                </span>
                <span className="row-subject">{m.subject || "(Kein Betreff)"}</span>
                <span className="row-preview">{m.preview}</span>
                {p.showAccount && acc && (
                  <span className="row-account">
                    <span className="dot small" style={{ background: on ? "#fff" : acc.color }} />
                    {acc.name}
                  </span>
                )}
              </span>
            </button>
          );
        })}
        {p.messages.length === 0 && (
          <div className="empty">
            <p>{p.emptyHint}</p>
            {p.onAddAccount && (
              <button className="primary-btn" onClick={p.onAddAccount}>
                Erstes Konto einrichten
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
