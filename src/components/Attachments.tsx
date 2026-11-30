import { useEffect, useState } from "react";
import { api } from "../api";
import type { AttachmentInfo } from "../types";
import { Icon } from "./Icon";

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

/** Kurzes Kürzel für das Symbol einer Datei */
export function fileBadge(name: string): string {
  const ext = name.includes(".") ? name.split(".").pop()!.toUpperCase() : "";
  return ext.slice(0, 4) || "DATEI";
}

function Tile({ messageId, a, onFlash }: { messageId: number; a: AttachmentInfo; onFlash: (m: string) => void }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPreview(null);
    if (a.mime.startsWith("image/") && a.size < 8 * 1024 * 1024) {
      api.attachmentPreview(messageId, a.idx).then(setPreview).catch(() => {});
    }
  }, [messageId, a.idx, a.mime, a.size]);

  const open = async () => {
    setBusy(true);
    await api.openAttachment(messageId, a.idx).catch((e) => onFlash(String(e)));
    setBusy(false);
  };
  const save = async () => {
    try {
      if (await api.saveAttachment(messageId, a.idx, a.name)) onFlash(`„${a.name}“ gespeichert`);
    } catch (e) {
      onFlash(String(e));
    }
  };

  return (
    <div className={"att-tile" + (busy ? " busy" : "")}>
      <button className="att-main" onDoubleClick={open} onKeyDown={(e) => e.key === "Enter" && open()} title="Doppelklick öffnet die Datei">
        {preview ? <img src={preview} alt="" className="att-thumb" /> : <span className="att-icon">{fileBadge(a.name)}</span>}
        <span className="att-text">
          <span className="att-name">{a.name}</span>
          <span className="att-size">{formatSize(a.size)}</span>
        </span>
      </button>
      <div className="att-actions">
        <button className="mini-btn" onClick={open} aria-label={`${a.name} öffnen`} title="Öffnen">
          Öffnen
        </button>
        <button className="mini-btn" onClick={save} aria-label={`${a.name} speichern`} title="Speichern unter …">
          Speichern
        </button>
      </div>
    </div>
  );
}

export function AttachmentList({ messageId, list, onFlash }: { messageId: number; list: AttachmentInfo[]; onFlash: (m: string) => void }) {
  if (list.length === 0) return null;
  const total = list.reduce((n, a) => n + a.size, 0);
  const saveAll = async () => {
    try {
      const n = await api.saveAllAttachments(messageId);
      if (n !== null) onFlash(n === 1 ? "1 Anhang gespeichert" : `${n} Anhänge gespeichert`);
    } catch (e) {
      onFlash(String(e));
    }
  };
  return (
    <section className="attachments" aria-label="Anhänge">
      <div className="att-head">
        <Icon name="paperclip" size={14} />
        <span>
          {list.length === 1 ? "1 Anhang" : `${list.length} Anhänge`} · {formatSize(total)}
        </span>
        {list.length > 1 && (
          <button className="link-btn" onClick={saveAll}>
            Alle speichern
          </button>
        )}
      </div>
      <div className="att-grid">
        {list.map((a) => (
          <Tile key={a.idx} messageId={messageId} a={a} onFlash={onFlash} />
        ))}
      </div>
    </section>
  );
}
