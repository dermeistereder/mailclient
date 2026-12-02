const WEEKDAYS = ["So.", "Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa."];

/** Kurzes Datum für die Liste: Uhrzeit heute, "Gestern", Wochentag, sonst Datum. */
export function shortDate(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = d.getTime();
  if (t >= startToday) return d.toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" });
  if (t >= startToday - 86400000) return "Gestern";
  if (t >= startToday - 6 * 86400000) return WEEKDAYS[d.getDay()];
  return d.toLocaleDateString("de-AT", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

export function longDate(ts: number): string {
  if (!ts) return "";
  return new Date(ts * 1000).toLocaleString("de-AT", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function initials(name: string, email: string): string {
  const src = (name || email.split("@")[0] || "?").replace(/[^\p{L}\p{N} ]/gu, " ").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function senderLabel(name: string, email: string): string {
  return name.trim() || email || "(Unbekannt)";
}

export const ROLE_NAMES: Record<string, string> = {
  inbox: "Posteingang",
  sent: "Gesendet",
  drafts: "Entwürfe",
  archive: "Archiv",
  junk: "Spam",
  trash: "Papierkorb",
};

export const ACCOUNT_COLORS = ["#1F5FCC", "#D9822B", "#2E8B57", "#8E44AD", "#B03A2E", "#138D90", "#6B7280", "#B8860B"];

/** Baut die Textfassung, die zusätzlich zum HTML verschickt wird. */
export function composeBody(bodyHtml: string, signatureHtmlStr: string, quote: string): string {
  let out = htmlToText(bodyHtml).replace(/\s+$/, "");
  const sig = signatureHtmlStr.trim() ? htmlToText(signatureHtmlStr) : "";
  if (sig) out += "\n\n-- \n" + sig;
  if (quote.trim()) out += "\n\n" + quote;
  return out;
}

export function quoteFor(fromName: string, fromAddr: string, date: number, body: string): string {
  const who = fromName ? `${fromName} <${fromAddr}>` : fromAddr;
  const header = `Am ${longDate(date)} schrieb ${who}:`;
  return header + "\n" + body.split("\n").map((l) => "> " + l).join("\n");
}

// ---------- HTML und Signaturen ----------

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function textToHtml(s: string): string {
  return escapeHtml(s).replace(/\r?\n/g, "<br>");
}

export function looksLikeHtml(s: string): boolean {
  return /<\/?[a-z][\s\S]*>/i.test(s);
}

/** Signaturen aus Version 0.1 waren reiner Text. */
export function signatureHtml(sig: string): string {
  if (!sig.trim()) return "";
  return looksLikeHtml(sig) ? sig : textToHtml(sig);
}

/** HTML in lesbaren Text umwandeln (für die Textfassung der Mail). */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<\/(p|div|h[1-6]|li|tr|ul|ol)>/gi, "</$1>\n")
      .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) =>
        label.replace(/<[^>]+>/g, "").trim() === href ? href : `${label} (${href})`,
      ),
    "text/html",
  );
  return (doc.body.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

/** Baut die HTML-Fassung der Mail. Die Klassen erlauben es, einen Entwurf später wieder zu zerlegen. */
export function composeHtml(bodyHtml: string, signature: string, quote: string): string {
  let html = `<div class="mail-body">${bodyHtml}</div>`;
  if (signature.trim()) html += `<br><div class="mail-signature">${signature}</div>`;
  if (quote.trim()) {
    html += `<br><blockquote class="mail-quote" style="margin:0 0 0 4px;padding-left:12px;border-left:2px solid #ccc;color:#555">${textToHtml(quote)}</blockquote>`;
  }
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.5">${html}</div>`;
}

function textOf(el: Element | null): string {
  if (!el) return "";
  const doc = new DOMParser().parseFromString(el.innerHTML.replace(/<br\s*\/?>/gi, "\n"), "text/html");
  return doc.body.textContent ?? "";
}

/** Zerlegt einen gespeicherten Entwurf wieder in Text, Signatur und Zitat. */
export function parseDraft(html: string | null, fallbackText: string): { body: string; signature: string; quote: string } {
  if (html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const body = doc.querySelector(".mail-body");
    if (body) {
      return {
        body: body.innerHTML,
        signature: doc.querySelector(".mail-signature")?.innerHTML ?? "",
        quote: textOf(doc.querySelector(".mail-quote")),
      };
    }
  }
  return { body: textToHtml(fallbackText), signature: "", quote: "" };
}

export function newMessageId(email: string): string {
  const domain = email.split("@")[1] || "mail.local";
  const rnd = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  return `<${rnd}@${domain}>`;
}

// ---------- Adressen ----------

/** "Name <adresse>", Namen mit Komma usw. in Anführungszeichen (sonst zerfällt die Empfängerliste). */
export function formatAddress(name: string, email: string): string {
  const n = name.trim();
  if (!n) return email;
  if (/[,;<>@"()]/.test(n)) return `"${n.replace(/"/g, "'")}" <${email}>`;
  return `${n} <${email}>`;
}

/** Zerlegt das Empfängerfeld in fertige Einträge und den gerade getippten Rest.
 *  Kommas in Anführungszeichen oder <...> trennen nicht. */
export function splitRecipients(value: string): { done: string[]; last: string } {
  const parts: string[] = [];
  let cur = "";
  let quoted = false;
  let angle = 0;
  for (const c of value) {
    if (c === '"') quoted = !quoted;
    else if (c === "<" && !quoted) angle++;
    else if (c === ">" && !quoted) angle = Math.max(0, angle - 1);
    if ((c === "," || c === ";") && !quoted && angle === 0) {
      parts.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  return { done: parts.filter(Boolean), last: cur.trim() };
}

/** Empfänger kurz für die Liste: "Martin Holy, Andrea Morawetz +3" */
export function recipientsLabel(toText: string, max = 2): string {
  const { done, last } = splitRecipients(toText);
  const all = [...done, last].filter(Boolean).map((r) => {
    const m = r.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
    if (m) return m[1].trim() || m[2].trim();
    return r.trim();
  });
  if (all.length === 0) return "(Kein Empfänger)";
  const shown = all.slice(0, max).join(", ");
  return all.length > max ? `${shown} +${all.length - max}` : shown;
}

/** Ordner, in denen der Empfänger statt des Absenders wichtig ist */
export function isOutgoingRole(role: string | null | undefined): boolean {
  return role === "sent" || role === "drafts";
}

// ---------- Links im Text erkennen ----------

/** Webadressen (auch "www." ohne https), E-Mail-Adressen und internationale Telefonnummern */
const LINK_RE =
  /((?:https?:\/\/|www\.)[^\s<>"'()[\]{}]+[^\s<>"'()[\]{}.,;:!?]|[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}|\+\d{1,3}(?:[ /-]?\(?\d{1,5}\)?){2,6})/gi;

const LINK_TEST = new RegExp(LINK_RE.source, "i");

export interface TextPart {
  text: string;
  href?: string;
}

/** Zerlegt Text in normale Teile und Links. */
export function findLinks(text: string): TextPart[] {
  const out: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK_RE)) {
    const s = m[0];
    const i = m.index ?? 0;
    let href: string;
    if (/^https?:\/\//i.test(s)) href = s;
    else if (/^www\./i.test(s)) href = `https://${s}`;
    else if (s.includes("@")) href = `mailto:${s}`;
    else {
      const digits = s.replace(/[^\d+]/g, "");
      if (digits.length < 8) continue; // zu kurz für eine Telefonnummer
      href = `tel:${digits}`;
    }
    if (i > last) out.push({ text: text.slice(last, i) });
    out.push({ text: s, href });
    last = i + s.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Macht in einem HTML-Dokument Adressen anklickbar, die nur als Text dastehen. */
export function linkifyDocument(doc: Document) {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = n.parentElement;
      if (!p || p.closest("a, script, style, textarea, button")) return NodeFilter.FILTER_REJECT;
      return LINK_TEST.test(n.nodeValue ?? "") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const parts = findLinks(node.nodeValue ?? "");
    if (!parts.some((p) => p.href)) continue;
    const frag = doc.createDocumentFragment();
    for (const p of parts) {
      if (p.href) {
        const a = doc.createElement("a");
        a.href = p.href;
        a.textContent = p.text;
        frag.appendChild(a);
      } else frag.appendChild(doc.createTextNode(p.text));
    }
    node.parentNode?.replaceChild(frag, node);
  }
}
