// Beispieldaten, damit die Oberfläche auch im Browser (ohne echte Konten) angesehen werden kann.
import type { Api } from "./api";
import type { Account, AttachmentInfo, Contact, Folder, Identity, MessageDetail, Outgoing, Scope } from "./types";

const now = Math.floor(Date.now() / 1000);
const H = 3600;

const accounts: Account[] = [
  ["Büro", "office@deine-firma.at", "#1F5FCC"],
  ["Privat", "vorname.nachname@gmail.com", "#D9822B"],
  ["Shop", "shop@deine-firma.at", "#2E8B57"],
  ["Buchhaltung", "rechnung@deine-firma.at", "#8E44AD"],
  ["Verein", "obmann@dein-verein.at", "#B03A2E"],
  ["Info", "info@deine-firma.at", "#138D90"],
  ["Altes Konto", "name@gmx.at", "#6B7280"],
].map(([name, email, color], i) => ({
  id: i + 1,
  name,
  email,
  displayName: "Dein Name",
  color,
  imapHost: "imap.example.at",
  imapPort: 993,
  imapSecurity: "ssl",
  smtpHost: "smtp.example.at",
  smtpPort: 465,
  smtpSecurity: "ssl",
  username: email,
  signature: i === 1 ? "Liebe Grüße\nDein Name" : "Mit freundlichen Grüßen\n\nDein Name\nDeine Firma · Musterstraße 1 · 1010 Wien\nTel. +43 1 234 56 78",
  sort: i,
  lastError: null,
  authType: i === 1 ? "oauth" : "password",
  notify: i !== 6,
}));
accounts[0].signature =
  '<p style="margin:0">Mit freundlichen Grüßen</p><p style="margin:8px 0 0"><b>Dein Name</b><br>Deine Firma · Musterstraße 1 · 1010 Wien<br><a href="https://example.at">www.example.at</a></p>';

let identities: Identity[] = [
  { id: 1, accountId: 1, email: "office@deine-firma.at", displayName: "Deine Firma", signature: "<p>Mit freundlichen Grüßen<br><b>Das Team von Deine Firma</b></p>", sort: 0 },
];
accounts[0].email = "vorname@deine-firma.at";

let folderId = 1;
const folders: Folder[] = [];
for (const a of accounts) {
  const add = (path: string, name: string, role: Folder["role"]) =>
    folders.push({ id: folderId++, accountId: a.id, path, name, role, selectable: true, delimiter: "/", unread: 0 });
  add("INBOX", "Posteingang", "inbox");
  add("Sent", "Gesendet", "sent");
  add("Trash", "Papierkorb", "trash");
  add("Drafts", "Entwürfe", "drafts");
  add("Junk", "Spam", "junk");
  if (a.id === 1) {
    add("Projekte", "Projekte", null);
    add("Projekte/Badsanierung Huber", "Badsanierung Huber", null);
    add("Lieferanten", "Lieferanten", null);
  }
  if (a.id === 4) add("Rechnungen 2026", "Rechnungen 2026", null);
}
const inbox = (accId: number) => folders.find((f) => f.accountId === accId && f.role === "inbox")!.id;

type M = [number, string, string, number, boolean, string, string];
const raw: M[] = [
  [1, "Martina Huber", "martina.huber@beispiel.at", 0.4, false, "Angebot Badsanierung", "Guten Morgen,\n\nwie besprochen schicke ich Ihnen die Maße für das Bad im ersten Stock. Die Fliesen würden wir gerne bis zur Decke ziehen.\n\nWäre ein Termin nächste Woche Dienstag oder Mittwoch möglich?\n\nUnsere Pläne liegen auf www.huber-bau.at/plaene, Fragen gerne an planung@huber-bau.at oder telefonisch unter +43 664 123 45 67.\n\nViele Grüße\nMartina Huber"],
  [2, "Thomas Leitner", "thomas.leitner@gmail.com", 1, false, "Samstag Grillen?", "Hey,\n\nwir wollten am Samstag ab 17 Uhr grillen. Bist du dabei? Bring gern wen mit.\n\nLG Thomas"],
  [4, "Steuerberatung Gruber", "office@kanzlei-gruber.at", 2, false, "Unterlagen Umsatzsteuer November", "Sehr geehrte Damen und Herren,\n\nbitte übermitteln Sie uns die Belege für November bis zum 10. des Folgemonats, damit wir die UVA fristgerecht abgeben können.\n\nMit freundlichen Grüßen\nKanzlei Gruber"],
  [3, "Bestellsystem", "noreply@shop.example", 20, true, "Neue Bestellung #1048", "Neue Bestellung #1048\n\n2 Artikel, Versand nach Linz.\nZahlung eingegangen.\n\nBitte innerhalb von 2 Werktagen versenden."],
  [6, "Johann Berger", "j.berger@beispiel.at", 22, false, "Frage zu Öffnungszeiten", "Hallo,\n\nhaben Sie zwischen den Feiertagen geöffnet? Ich würde gerne am 29.12. vorbeikommen.\n\nDanke und schöne Grüße\nJohann Berger"],
  [5, "Sabine Moser", "sabine.moser@beispiel.at", 26, true, "Protokoll Jahreshauptversammlung", "Hallo zusammen,\n\nanbei das Protokoll zur Durchsicht. Bitte gebt mir bis Freitag Rückmeldung, dann verschicke ich es an alle Mitglieder.\n\nLG Sabine"],
  [1, "Großhandel Mayr", "bestellung@mayr-beispiel.at", 70, true, "Lieferung verschoben", "Sehr geehrter Kunde,\n\ndie bestellten Armaturen kommen leider erst am 9. Dezember. Wir bitten um Verständnis.\n\nIhr Team vom Großhandel Mayr"],
  [2, "Mama", "mama@beispiel.at", 75, true, "Fotos vom Geburtstag", "Hallo,\n\nhier sind die Fotos von Sonntag. Das mit der Torte ist lustig geworden.\n\nBussi"],
  [4, "Netzanbieter", "rechnung@netz.example", 100, true, "Ihre Rechnung Dezember", "Ihre Rechnung für Dezember steht im Kundenportal bereit.\n\nDer Betrag wird am 5. des Monats abgebucht."],
  [7, "Online-Forum", "noreply@forum.example", 130, true, "Wochenübersicht", "3 neue Antworten in Themen, denen Sie folgen."],
  [1, "Peter Wallner", "p.wallner@beispiel.at", 140, true, "Re: Angebot Dachrinne", "Grüß Gott,\n\npasst so, bitte um Auftragsbestätigung. Wann könnten Sie starten?\n\nMfG Peter Wallner"],
  [3, "Lisa Koller", "lisa.koller@beispiel.at", 160, true, "Rücksendung", "Hallo,\n\ndie Größe passt leider nicht. Wie kann ich das Produkt zurückschicken?\n\nDanke, Lisa"],
];

let messages: MessageDetail[] = raw.map(([acc, fromName, fromAddr, hoursAgo, seen, subject, body], i) => ({
  id: i + 1,
  accountId: acc,
  folderId: inbox(acc),
  uid: i + 1,
  messageId: `<mock-${i}@beispiel>`,
  subject,
  fromName,
  fromAddr,
  toText: accounts[acc - 1].email,
  ccText: "",
  bccText: "",
  hidden: 0,
  date: now - Math.round(hoursAgo * H),
  seen,
  flagged: false,
  preview: body.replace(/\s+/g, " ").slice(0, 200),
  hasAttachments: false,
  bodyText: body,
  bodyHtml: null,
  bodyLoaded: true,
  hasRemoteImages: false,
  remoteTrusted: false,
  attachments: [] as AttachmentInfo[],
  listUnsubscribe: "",
  unsubscribePost: false,
  unsubscribed: false,
}));
// Beispiel mit Anhängen
messages[0].attachments = [
  { idx: 0, name: "Grundriss Bad 1. Stock.pdf", mime: "application/pdf", size: 482113 },
  { idx: 1, name: "Foto Bestand.jpg", mime: "image/jpeg", size: 1843200 },
];
messages[0].hasAttachments = true;
// Beispiel im Spam-Ordner
messages.push({
  ...messages[1],
  id: 500,
  folderId: folders.find((f) => f.accountId === 1 && f.role === "junk")!.id,
  accountId: 1,
  fromName: "Gewinnspiel",
  fromAddr: "gewinn@spam.example",
  subject: "Sie haben gewonnen!",
  preview: "Klicken Sie hier, um Ihren Preis abzuholen.",
  bodyText: "Klicken Sie hier, um Ihren Preis abzuholen.",
  seen: false,
});

const contacts: Contact[] = [
  ...raw.map(([, name, email]) => ({ name, email, source: "seen" })),
  { name: "Anna Steiner", email: "anna.steiner@beispiel.at", source: "saved" },
];

const trustedSenders = new Set<string>();
// Newsletter mit Abmelde-Angabe
messages[9].listUnsubscribe = "<https://forum.example/abmelden?u=1>";
messages[9].unsubscribePost = true;
// Mehrere Empfänger, damit "Allen antworten" erscheint
messages[5].ccText = "Kassier <kassa@dein-verein.at>, Schriftführerin <schrift@dein-verein.at>";
// Newsletter mit externem Bild
messages[3].bodyHtml =
  '<p>Neue Bestellung #1048</p><img src="https://example.com/banner.png" alt="Banner" width="300" height="80"><p>2 Artikel, Versand nach Linz.</p>';

messages[6].bodyHtml = '<p>Sehr geehrter Kunde,</p><p>die Armaturen kommen am 9. Dezember. Details: https://mayr-beispiel.at/lieferung?nr=4711 oder www.mayr-beispiel.at</p><p>Ihr Team vom Großhandel Mayr · <a href="https://mayr-beispiel.at">Webseite</a></p>';
messages[9].bodyHtml =
  '<table width="900" style="width:900px;border-collapse:collapse;background:#f3f5f8"><tr><td style="padding:24px;font:20px Arial;background:#1f5fcc;color:#fff">Wochenübersicht · Forum</td></tr><tr><td style="padding:24px;font:15px Arial">3 neue Antworten in Themen, denen Sie folgen. Diese Mail ist absichtlich 900 Pixel breit gebaut, wie viele Newsletter.</td></tr></table>';
const unreadFor = (fid: number) => messages.filter((m) => m.folderId === fid && !m.seen && !m.hidden).length;
const listeners: Record<string, (() => void)[]> = {};
const emit = (n: string) => (listeners[n] || []).forEach((cb) => cb());
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function inScope(m: MessageDetail, s: Scope) {
  if (s.kind === "deleted") return m.hidden === 1;
  if (m.hidden) return false;
  const f = folders.find((x) => x.id === m.folderId)!;
  if (s.kind === "unified") return f.role === "inbox";
  if (s.kind === "role") return f.role === s.role;
  return m.folderId === s.folderId;
}

export const mockApi: Api = {
  listAccounts: async () => accounts.map((a) => ({ ...a })),
  saveAccount: async (a, _pw, ids) => {
    await wait(600);
    let id = a.id;
    if (a.id > 0) Object.assign(accounts.find((x) => x.id === a.id)!, a);
    else {
      id = accounts.length + 1;
      accounts.push({ ...a, id });
    }
    let next = Math.max(0, ...identities.map((i) => i.id)) + 1;
    identities = identities.filter((i) => i.accountId !== id).concat(ids.filter((i) => i.email.trim()).map((i) => ({ ...i, accountId: id, id: i.id > 0 ? i.id : next++ })));
    return id;
  },
  googleAvailable: async () => true,
  googleSignIn: async () => {
    await wait(800);
    return 2;
  },
  updateSignature: async (accountId, identityId, sig) => {
    if (identityId) identities.find((i) => i.id === identityId)!.signature = sig;
    else accounts.find((a) => a.id === accountId)!.signature = sig;
  },
  listIdentities: async () => identities.map((i) => ({ ...i })),
  deleteAccount: async (id) => {
    accounts.splice(accounts.findIndex((a) => a.id === id), 1);
  },
  listFolders: async () => folders.map((f) => ({ ...f, unread: unreadFor(f.id) })),
  listMessages: async (scope, limit, offset) =>
    messages
      .filter((m) => inScope(m, scope))
      .sort((a, b) => b.date - a.date)
      .slice(offset, offset + limit),
  search: async (q, role) => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return messages
      .filter((m) => !m.hidden && (!role || folders.find((f) => f.id === m.folderId)?.role === role))
      .filter((m) => {
        const hay = `${m.subject} ${m.fromName} ${m.fromAddr} ${m.bodyText}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .sort((a, b) => b.date - a.date);
  },
  getMessage: async (id, allowRemote) => {
    const m = messages.find((x) => x.id === id)!;
    if (m.subject === "Wochenübersicht") await wait(1500);
    m.seen = true;
    const hasRemote = !!m.bodyHtml && /<img[^>]+src="https?:/i.test(m.bodyHtml);
    const trusted = trustedSenders.has(m.fromAddr.toLowerCase());
    return {
      ...m,
      bodyHtml: hasRemote && !allowRemote && !trusted ? m.bodyHtml!.replace(/<img[^>]*>/g, "") : m.bodyHtml,
      hasRemoteImages: hasRemote && !allowRemote && !trusted,
      remoteTrusted: hasRemote && !allowRemote && trusted,
    };
  },
  trustSender: async (email, trusted) => {
    if (trusted) trustedSenders.add(email.toLowerCase());
    else trustedSenders.delete(email.toLowerCase());
  },
  setSeen: async (id, seen) => {
    messages.find((x) => x.id === id)!.seen = seen;
  },
  moveMessages: async (ids, folderId) => {
    for (const id of ids) messages.find((x) => x.id === id)!.folderId = folderId;
  },
  deleteMessages: async (ids) => {
    for (const id of ids) {
      const m = messages.find((x) => x.id === id)!;
      m.hidden = m.hidden === 0 ? 1 : 2;
    }
  },
  moveToRole: async (ids, role) => {
    await wait(300);
    for (const id of ids) {
      const m = messages.find((x) => x.id === id)!;
      m.folderId = folders.find((f) => f.accountId === m.accountId && f.role === role)!.id;
    }
  },
  setSeenMany: async (ids, seen) => {
    for (const id of ids) messages.find((x) => x.id === id)!.seen = seen;
  },
  openAttachment: async (_m, idx) => {
    window.alert(`(Vorschau) Anhang ${idx + 1} würde jetzt mit dem passenden Programm geöffnet.`);
  },
  saveAttachment: async () => true,
  saveAllAttachments: async (id) => messages.find((x) => x.id === id)!.attachments.length,
  attachmentPreview: async (_m, idx) =>
    idx === 1
      ? "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="#cfd8dc"/><path d="M0 120 L60 50 L100 90 L130 60 L160 100 V120Z" fill="#90a4ae"/></svg>')
      : null,
  openMessageWindow: async (id) => {
    window.open(`${location.pathname}?message=${id}`, "_blank", "width=960,height=780");
  },
  closeThisWindow: async () => window.close(),
  openLocalFile: async (path) => {
    window.alert(`(Vorschau) ${path} würde jetzt geöffnet.`);
  },
  attachmentsAsFiles: async (id) =>
    messages.find((x) => x.id === id)!.attachments.map((a) => ({ path: `C:/Temp/${a.name}`, name: a.name, size: a.size })),
  pickFiles: async () => [{ path: "C:/Users/Stephan/Documents/Angebot 2026-118.pdf", name: "Angebot 2026-118.pdf", size: 238400 }],
  onFileDrop: async () => () => {},
  unsubscribe: async (id) => {
    await wait(700);
    const m = messages.find((x) => x.id === id)!;
    messages.filter((x) => x.fromAddr === m.fromAddr).forEach((x) => (x.unsubscribed = true));
    return { method: "oneclick" as const };
  },
  markUnsubscribed: async (id) => {
    const m = messages.find((x) => x.id === id)!;
    messages.filter((x) => x.fromAddr === m.fromAddr).forEach((x) => (x.unsubscribed = true));
  },
  restoreMessages: async (ids) => {
    for (const id of ids) messages.find((x) => x.id === id)!.hidden = 0;
  },
  deletedCount: async () => messages.filter((m) => m.hidden === 1).length,
  createFolder: async (accountId, parentId, name) => {
    const parent = folders.find((f) => f.id === parentId);
    const path = parent ? `${parent.path}/${name}` : name;
    folders.push({ id: folderId++, accountId, path, name, role: null, selectable: true, delimiter: "/", unread: 0 });
  },
  saveDraft: async (m: Outgoing) => {
    await wait(300);
    const drafts = folders.find((f) => f.accountId === m.accountId && f.role === "drafts")!;
    messages = messages.filter((x) => !(x.messageId === m.messageId && x.folderId === drafts.id));
    messages.push({
      ...messages[0],
      id: Math.max(...messages.map((x) => x.id)) + 1,
      folderId: drafts.id,
      accountId: m.accountId,
      messageId: m.messageId,
      subject: m.subject,
      fromName: "Dein Name",
      fromAddr: m.identityId ? identities.find((i) => i.id === m.identityId)!.email : accounts[m.accountId - 1].email,
      toText: m.to,
      ccText: m.cc,
      bccText: m.bcc,
      bodyText: m.text,
      bodyHtml: m.html,
      preview: m.text.slice(0, 200),
      date: Math.floor(Date.now() / 1000),
      seen: true,
      hidden: 0,
      attachments: m.attachments.map((path, idx) => ({ idx, name: path.split("/").pop()!, mime: "application/pdf", size: 238400 })),
      hasAttachments: m.attachments.length > 0,
    });
  },
  discardDraft: async (_acc, id) => {
    messages = messages.filter((x) => !(x.messageId === id && folders.find((f) => f.id === x.folderId)?.role === "drafts"));
  },
  sendMail: async (m: Outgoing, discard) => {
    await wait(700);
    for (const a of discard) await mockApi.discardDraft(a, m.messageId!);
    const sent = folders.find((f) => f.accountId === m.accountId && f.role === "sent")!;
    messages.push({
      ...messages[0],
      id: messages.length + 100,
      folderId: sent.id,
      accountId: m.accountId,
      subject: m.subject,
      fromName: "Dein Name",
      fromAddr: accounts[m.accountId - 1].email,
      toText: m.to,
      bodyText: m.text,
      bodyHtml: m.html,
      preview: m.text.slice(0, 200),
      date: Math.floor(Date.now() / 1000),
      seen: true,
      attachments: m.attachments.map((path, idx) => ({ idx, name: path.split("/").pop()!, mime: "application/pdf", size: 238400 })),
      hasAttachments: m.attachments.length > 0,
    });
  },
  searchContacts: async (q) => {
    const t = q.toLowerCase();
    return contacts.filter((c) => `${c.name} ${c.email}`.toLowerCase().includes(t)).slice(0, 8);
  },
  saveContact: async (email, name) => {
    const c = contacts.find((x) => x.email === email);
    if (c) c.source = "google";
    else contacts.push({ email, name, source: "google" });
    return "google";
  },
  contactSource: async (email) => contacts.find((c) => c.email === email)?.source ?? null,
  syncNow: async () => {
    setTimeout(() => emit("sync-done"), 900);
    return true;
  },
  isSyncing: async () => false,
  onOpenMessage: async () => () => {},
  setUnreadBadge: async (n) => {
    document.title = n > 0 ? `MeisterMail (${n})` : "MeisterMail";
  },
  onEvent: async (name, cb) => {
    (listeners[name] ||= []).push(cb);
    return () => {
      listeners[name] = listeners[name].filter((x) => x !== cb);
    };
  },
  openUrl: async (url) => {
    window.open(url, "_blank", "noopener");
  },
};
