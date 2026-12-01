import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { Icon } from "./Icon";
import { EmojiPicker } from "./EmojiPicker";
import { rememberEmoji } from "../emojis";

/** Erlaubt nur einfache Formatierung: fremde Schriften, Farben und Größen fallen weg. */
export function cleanBodyHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ["b", "strong", "i", "em", "u", "br", "p", "div", "ul", "ol", "li", "a", "blockquote", "span"],
    ALLOWED_ATTR: ["href"],
  });
}

export interface RichEditorHandle {
  focus: () => void;
}

interface Props {
  id: string;
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
}

/** Textfeld für die Mail mit Fett, Kursiv, Unterstrichen, Listen und Links. */
export const RichEditor = forwardRef<RichEditorHandle, Props>(function RichEditor({ id, value, onChange, placeholder }, ref) {
  const el = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const [active, setActive] = useState<Record<string, boolean>>({});
  const [emojiOpen, setEmojiOpen] = useState(false);
  const savedRange = useRef<Range | null>(null);

  /** Cursorposition merken, bevor die Emoji-Suche den Fokus bekommt */
  const saveSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && el.current?.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      savedRange.current = sel.getRangeAt(0).cloneRange();
    }
  };

  const insertEmoji = (emoji: string) => {
    const editor = el.current;
    if (!editor) return;
    editor.focus();
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      if (savedRange.current) sel.addRange(savedRange.current);
      else {
        // Kein Cursor im Text: ans Ende setzen
        const r = document.createRange();
        r.selectNodeContents(editor);
        r.collapse(false);
        sel.addRange(r);
      }
    }
    document.execCommand("insertText", false, emoji);
    saveSelection();
    rememberEmoji(emoji);
    emit();
  };

  useImperativeHandle(ref, () => ({ focus: () => el.current?.focus() }));

  // Wert von außen übernehmen (z. B. fortgesetzter Entwurf), ohne beim Tippen den Cursor zu verlieren
  useEffect(() => {
    if (!el.current || value === last.current) return;
    el.current.innerHTML = cleanBodyHtml(value);
    last.current = el.current.innerHTML;
  }, [value]);

  const emit = () => {
    const html = el.current?.innerHTML ?? "";
    const normalized = html === "<br>" ? "" : html;
    if (normalized === last.current) return;
    last.current = normalized;
    onChange(normalized);
  };

  const refreshActive = () => {
    setActive({
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      underline: document.queryCommandState("underline"),
      ul: document.queryCommandState("insertUnorderedList"),
      ol: document.queryCommandState("insertOrderedList"),
    });
  };

  const exec = (cmd: string, arg?: string) => {
    el.current?.focus();
    document.execCommand(cmd, false, arg);
    emit();
    refreshActive();
  };

  const addLink = () => {
    const sel = window.getSelection()?.toString() ?? "";
    const guess = /^(https?:\/\/|www\.)/i.test(sel.trim()) ? sel.trim() : "https://";
    const url = window.prompt("Adresse des Links:", guess);
    if (!url || url === "https://") return;
    const href = /^www\./i.test(url) ? `https://${url}` : url;
    if (sel) exec("createLink", href);
    else exec("insertHTML", `<a href="${href.replace(/"/g, "&quot;")}">${href.replace(/</g, "&lt;")}</a>`);
  };

  const btn = (name: string, label: string, title: string, onClick: () => void, content: React.ReactNode) => (
    <button
      type="button"
      className={"tb" + (active[name] ? " on" : "")}
      aria-label={label}
      aria-pressed={!!active[name]}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {content}
    </button>
  );

  return (
    <div className="rich">
      <div className="rich-toolbar" role="toolbar" aria-label="Text formatieren">
        {btn("bold", "Fett", "Fett (Strg+B)", () => exec("bold"), <b>F</b>)}
        {btn("italic", "Kursiv", "Kursiv (Strg+I)", () => exec("italic"), <i>K</i>)}
        {btn("underline", "Unterstrichen", "Unterstrichen (Strg+U)", () => exec("underline"), <u>U</u>)}
        <span className="tb-sep" />
        {btn("ul", "Aufzählung", "Aufzählung", () => exec("insertUnorderedList"), <Icon name="listBullet" size={16} />)}
        {btn("ol", "Nummerierte Liste", "Nummerierte Liste", () => exec("insertOrderedList"), <Icon name="listNumber" size={16} />)}
        <span className="tb-sep" />
        {btn("link", "Link einfügen", "Link einfügen (Strg+K)", addLink, <Icon name="link" size={15} />)}
        {btn("clear", "Formatierung entfernen", "Formatierung entfernen", () => exec("removeFormat"), <Icon name="eraser" size={15} />)}
        <span className="tb-sep" />
        <span className="emoji-anchor">
          {btn(
            "emoji",
            "Emoji einfügen",
            "Emoji einfügen (oder Windows-Taste + Punkt)",
            () => {
              saveSelection();
              setEmojiOpen((o) => !o);
            },
            <span className="emoji-icon">😊</span>,
          )}
          {emojiOpen && <EmojiPicker onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />}
        </span>
      </div>
      <div
        id={id}
        ref={el}
        className="rich-area"
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label="Nachricht"
        data-placeholder={placeholder ?? ""}
        onInput={emit}
        onBlur={emit}
        onKeyUp={refreshActive}
        onMouseUp={refreshActive}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
            e.preventDefault();
            addLink();
          }
        }}
        onPaste={(e) => {
          // Eingefügtes aus Word oder Webseiten auf einfache Formatierung reduzieren
          const html = e.clipboardData.getData("text/html");
          if (html) {
            e.preventDefault();
            document.execCommand("insertHTML", false, cleanBodyHtml(html));
            emit();
          }
        }}
      />
    </div>
  );
});
