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

/** Baut den Text, der tatsächlich verschickt wird. */
export function composeBody(text: string, signature: string, quote: string): string {
  let out = text.replace(/\s+$/, "");
  if (signature.trim()) out += "\n\n-- \n" + signature.trim();
  if (quote.trim()) out += "\n\n" + quote;
  return out;
}

export function quoteFor(fromName: string, fromAddr: string, date: number, body: string): string {
  const who = fromName ? `${fromName} <${fromAddr}>` : fromAddr;
  const header = `Am ${longDate(date)} schrieb ${who}:`;
  return header + "\n" + body.split("\n").map((l) => "> " + l).join("\n");
}
