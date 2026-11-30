import { Icon } from "./Icon";

interface Props {
  count: number;
  allSpam: boolean;
  canSpam: boolean;
  anyUnread: boolean;
  deletedView: boolean;
  onDelete: () => void;
  onSeen: (seen: boolean) => void;
  onSpam: (spam: boolean) => void;
  onRestore: () => void;
  onClear: () => void;
}

/** Rechte Spalte, wenn mehrere Mails markiert sind. */
export function MultiPanel(p: Props) {
  return (
    <article className="reader">
      <div className="multi">
        <div className="multi-stack" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <h2>{p.count} Mails ausgewählt</h2>
        <div className="multi-actions">
          {p.deletedView ? (
            <button className="ghost-btn" onClick={p.onRestore}>
              <Icon name="restore" size={15} /> Wiederherstellen
            </button>
          ) : (
            <button className="ghost-btn" onClick={p.onDelete}>
              <Icon name="trash" size={15} /> In der App löschen
            </button>
          )}
          <button className="ghost-btn" onClick={() => p.onSeen(p.anyUnread)}>
            <Icon name="unread" size={15} /> {p.anyUnread ? "Als gelesen markieren" : "Als ungelesen markieren"}
          </button>
          {p.allSpam ? (
            <button className="ghost-btn" onClick={() => p.onSpam(false)}>
              <Icon name="inbox" size={15} /> Kein Spam
            </button>
          ) : (
            p.canSpam && (
              <button className="ghost-btn" onClick={() => p.onSpam(true)}>
                <Icon name="junk" size={15} /> Spam
              </button>
            )
          )}
        </div>
        <p className="muted small">
          Zum Verschieben in einen Ordner die markierten Mails links auf den Ordner ziehen.
          <br />
          Strg+Klick nimmt einzelne Mails dazu oder heraus, Umschalt+Klick markiert einen Bereich, Strg+A alle.
        </p>
        <button className="link-btn" onClick={p.onClear}>Auswahl aufheben</button>
      </div>
    </article>
  );
}
