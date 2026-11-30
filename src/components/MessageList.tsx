import { useEffect, useRef } from "react";
import type { Account, MessageSummary } from "../types";
import { senderLabel, shortDate } from "../util";
import { DRAG_TYPE } from "./Sidebar";
import { Icon } from "./Icon";

interface Props {
  messages: MessageSummary[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  accountById: Map<number, Account>;
  showAccount: boolean;
  searching: boolean;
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
      {p.searching && <div className="search-banner">{p.messages.length} Treffer in allen Postfächern</div>}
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
          const on = m.id === p.selectedId;
          return (
            <button
              key={m.id}
              data-id={m.id}
              className={"row" + (on ? " selected" : "") + (m.seen ? "" : " unread")}
              onClick={() => p.onSelect(m.id)}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ ids: [m.id], accountId: m.accountId }));
                e.dataTransfer.effectAllowed = "move";
              }}
            >
              <span className="row-mark">{!m.seen && <span className="unread-dot" />}</span>
              <span className="row-body">
                <span className="row-top">
                  <span className="row-from">{senderLabel(m.fromName, m.fromAddr)}</span>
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
