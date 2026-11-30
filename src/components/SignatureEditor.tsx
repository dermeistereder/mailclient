import { useEffect, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { Icon } from "./Icon";

interface Props {
  id: string;
  value: string;
  onChange: (html: string) => void;
  /** Kompakte Darstellung im Verfassen-Fenster */
  compact?: boolean;
  placeholder?: string;
}

export function cleanHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ["style", "script", "iframe", "form", "input", "button"],
    ADD_DATA_URI_TAGS: ["img"],
  });
}

/** Bilder werden verkleinert, damit die Signatur nicht jede Mail aufbläht. */
function loadImage(file: File, maxWidth = 480): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Bild konnte nicht gelesen werden"));
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
        const keepPng = file.type === "image/png" || file.type === "image/gif" || file.type === "image/svg+xml";
        resolve(keepPng ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.88));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export function SignatureEditor({ id, value, onChange, compact, placeholder }: Props) {
  const [mode, setMode] = useState<"editor" | "html">("editor");
  const editorRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastEmitted = useRef<string | null>(null);

  // Wert von außen (z. B. anderes Konto gewählt) in den Editor übernehmen
  useEffect(() => {
    if (mode !== "editor" || !editorRef.current) return;
    if (value !== lastEmitted.current) {
      editorRef.current.innerHTML = cleanHtml(value);
      // Was der Editor daraus macht, gilt als unverändert (kein falsches "geändert").
      lastEmitted.current = editorRef.current.innerHTML;
    }
  }, [value, mode]);

  const emit = () => {
    const html = editorRef.current?.innerHTML ?? "";
    const normalized = html === "<br>" ? "" : html;
    if (normalized === lastEmitted.current) return;
    lastEmitted.current = normalized;
    onChange(normalized);
  };

  const exec = (cmd: string, arg?: string) => {
    editorRef.current?.focus();
    document.execCommand(cmd, false, arg);
    emit();
  };

  const addLink = () => {
    const url = window.prompt("Adresse des Links (z. B. https://www.beispiel.at):", "https://");
    if (url && url !== "https://") exec("createLink", url);
  };

  const addImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      const src = await loadImage(file);
      exec("insertHTML", `<img src="${src}" alt="" style="max-width:100%">`);
    } catch (e) {
      window.alert(String(e));
    }
  };

  return (
    <div className={"sig-editor" + (compact ? " compact" : "")}>
      <div className="sig-toolbar" role="toolbar" aria-label="Signatur formatieren">
        {mode === "editor" && (
          <>
            <button type="button" className="tb" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("bold")} aria-label="Fett" title="Fett">
              <b>F</b>
            </button>
            <button type="button" className="tb" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("italic")} aria-label="Kursiv" title="Kursiv">
              <i>K</i>
            </button>
            <button type="button" className="tb" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("underline")} aria-label="Unterstrichen" title="Unterstrichen">
              <u>U</u>
            </button>
            <button type="button" className="tb" onMouseDown={(e) => e.preventDefault()} onClick={addLink} aria-label="Link einfügen" title="Link einfügen">
              <Icon name="link" size={15} />
            </button>
            <button type="button" className="tb" onClick={() => fileRef.current?.click()} aria-label="Bild einfügen" title="Bild einfügen (z. B. Logo)">
              <Icon name="image" size={15} />
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/gif"
              hidden
              onChange={(e) => {
                addImage(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <button type="button" className="tb" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("removeFormat")} aria-label="Formatierung entfernen" title="Formatierung entfernen">
              <Icon name="eraser" size={15} />
            </button>
          </>
        )}
        <span className="tb-spacer" />
        <div className="seg" role="radiogroup" aria-label="Ansicht">
          <button type="button" role="radio" aria-checked={mode === "editor"} className={mode === "editor" ? "on" : ""} onClick={() => setMode("editor")}>
            Editor
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === "html"}
            className={mode === "html" ? "on" : ""}
            onClick={() => {
              lastEmitted.current = null;
              setMode("html");
            }}
          >
            HTML
          </button>
        </div>
      </div>
      {mode === "editor" ? (
        <div
          id={id}
          ref={editorRef}
          className="sig-area"
          contentEditable
          role="textbox"
          aria-multiline="true"
          aria-label="Signatur"
          data-placeholder={placeholder ?? "Keine Signatur"}
          onInput={emit}
          onBlur={emit}
          onPaste={(e) => {
            // Eingefügtes HTML bereinigen (keine Skripte, keine fremden Stile)
            const html = e.clipboardData.getData("text/html");
            if (html) {
              e.preventDefault();
              document.execCommand("insertHTML", false, cleanHtml(html));
              emit();
            }
          }}
        />
      ) : (
        <textarea
          id={id}
          className="sig-html"
          spellCheck={false}
          value={value}
          placeholder="<p>Mit freundlichen Grüßen</p>"
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => onChange(cleanHtml(e.target.value))}
          aria-label="Signatur als HTML-Code"
        />
      )}
    </div>
  );
}
