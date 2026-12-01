import { useEffect, useRef, useState } from "react";
import { EMOJI_GROUPS, recentEmojis, searchEmojis } from "../emojis";

interface Props {
  onPick: (emoji: string) => void;
  onClose: () => void;
}

/** Kleines Fenster mit Emojis: zuletzt verwendet, Gruppen und Suche auf Deutsch. */
export function EmojiPicker({ onPick, onClose }: Props) {
  const [q, setQ] = useState("");
  const recent = recentEmojis();
  const [group, setGroup] = useState(recent.length ? -1 : 0);
  const ref = useRef<HTMLDivElement>(null);

  // Klick außerhalb oder Esc schließt
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const list = q.trim() ? searchEmojis(q) : group === -1 ? recent : EMOJI_GROUPS[group].items.map((i) => i[0]);
  const title = q.trim() ? `Suche nach „${q.trim()}“` : group === -1 ? "Zuletzt verwendet" : EMOJI_GROUPS[group].name;

  return (
    <div className="emoji-pop" ref={ref} role="dialog" aria-label="Emoji einfügen">
      <label className="sr-only" htmlFor="emoji-search">Emoji suchen</label>
      <input id="emoji-search" className="emoji-search" autoFocus placeholder="Suchen, z. B. herz, daumen, lachen" value={q} onChange={(e) => setQ(e.target.value)} />
      {!q.trim() && (
        <div className="emoji-tabs" role="tablist">
          {recent.length > 0 && (
            <button type="button" role="tab" aria-selected={group === -1} className={group === -1 ? "on" : ""} title="Zuletzt verwendet" onClick={() => setGroup(-1)}>
              🕘
            </button>
          )}
          {EMOJI_GROUPS.map((g, i) => (
            <button key={g.name} type="button" role="tab" aria-selected={group === i} className={group === i ? "on" : ""} title={g.name} onClick={() => setGroup(i)}>
              {g.icon}
            </button>
          ))}
        </div>
      )}
      <div className="emoji-title">{title}</div>
      <div className="emoji-grid">
        {list.map((e) => (
          <button key={e} type="button" className="emoji-btn" onClick={() => onPick(e)} aria-label={e}>
            {e}
          </button>
        ))}
        {list.length === 0 && <div className="muted small emoji-empty">Nichts gefunden</div>}
      </div>
    </div>
  );
}
