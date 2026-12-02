// Gemeinsame Logik für Antworten und Weiterleiten (Hauptfenster und eigene Mail-Fenster).
import type { Account, ComposeInit, Identity, MessageDetail, Sender } from "./types";
import { formatAddress, quoteFor, splitRecipients } from "./util";

/** Alle wählbaren Absender: Hauptadresse jedes Kontos plus seine weiteren Adressen */
export function buildSenders(accounts: Account[], identities: Identity[]): Sender[] {
  return accounts.flatMap((a) => [
    { key: `a${a.id}`, accountId: a.id, identityId: null, email: a.email, displayName: a.displayName, signature: a.signature, label: `${a.name} · ${a.email}` },
    ...identities
      .filter((i) => i.accountId === a.id)
      .map((i) => ({ key: `i${i.id}`, accountId: a.id, identityId: i.id, email: i.email, displayName: i.displayName, signature: i.signature, label: `${a.name} · ${i.email}` })),
  ]);
}

/** Passende Absenderadresse: die, an die die Mail ging, sonst die Hauptadresse des Kontos. */
export function senderKeyFor(senders: Sender[], accountId: number, addressed = ""): string {
  const own = senders.filter((s) => s.accountId === accountId);
  const hit = own.find((s) => addressed.toLowerCase().includes(s.email.toLowerCase()));
  return (hit ?? own[0] ?? senders[0])?.key ?? "";
}

export function replyInit(d: MessageDetail, all: boolean, senders: Sender[], accounts: Account[], folderRole: string | null | undefined): ComposeInit {
  const acc = accounts.find((a) => a.id === d.accountId);
  const own = (acc?.email ?? "").toLowerCase();
  // Bei eigenen (gesendeten) Mails geht die Antwort an die ursprünglichen Empfänger
  const from = folderRole === "sent" || folderRole === "drafts" ? d.toText.replace(/[\s,]+$/, "") : formatAddress(d.fromName, d.fromAddr);
  let cc = "";
  if (all) {
    const list = splitRecipients([d.toText, d.ccText].join(", "));
    cc = [...list.done, list.last]
      .map((s) => s.trim())
      .filter((s) => s && !s.toLowerCase().includes(own) && !s.toLowerCase().includes(d.fromAddr.toLowerCase()))
      .join(", ");
  }
  const subject = /^(re|aw):/i.test(d.subject) ? d.subject : `Re: ${d.subject}`;
  return {
    senderKey: senderKeyFor(senders, d.accountId, `${d.toText} ${d.ccText}`),
    to: from + ", ",
    cc: cc ? cc + ", " : "",
    subject,
    quote: quoteFor(d.fromName, d.fromAddr, d.date, d.bodyText),
    inReplyTo: d.messageId,
  };
}

export function forwardInit(d: MessageDetail, senders: Sender[]): ComposeInit {
  const subject = /^(wg|fwd?):/i.test(d.subject) ? d.subject : `WG: ${d.subject}`;
  const header = [
    "---------- Weitergeleitete Nachricht ----------",
    `Von: ${d.fromName ? `${d.fromName} <${d.fromAddr}>` : d.fromAddr}`,
    `Betreff: ${d.subject}`,
    `An: ${d.toText}`,
    "",
  ].join("\n");
  return {
    senderKey: senderKeyFor(senders, d.accountId, `${d.toText} ${d.ccText}`),
    to: "",
    cc: "",
    subject,
    quote: header + d.bodyText,
    inReplyTo: null,
    // Weiterleiten nimmt die Anhänge der Originalmail mit
    attachmentsFrom: d.attachments.length ? d.id : undefined,
  };
}
