export interface Account {
  id: number;
  name: string;
  email: string;
  displayName: string;
  color: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: "ssl" | "starttls";
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: "ssl" | "starttls";
  username: string;
  signature: string;
  sort: number;
  lastError: string | null;
  authType: "password" | "oauth";
  /** Windows-Benachrichtigung bei neuen Mails */
  notify: boolean;
}

/** Zusätzliche Absenderadresse eines Kontos, z. B. office@ neben stephan@ */
export interface Identity {
  id: number;
  accountId: number;
  email: string;
  displayName: string;
  signature: string;
  sort: number;
}

/** Eine wählbare Absenderadresse: die Hauptadresse eines Kontos oder eine Identität. */
export interface Sender {
  key: string;
  accountId: number;
  identityId: number | null;
  email: string;
  displayName: string;
  signature: string;
  label: string;
}

export type Role = "inbox" | "sent" | "drafts" | "trash" | "junk" | "archive";

export interface Folder {
  id: number;
  accountId: number;
  path: string;
  name: string;
  role: Role | null;
  selectable: boolean;
  delimiter: string | null;
  unread: number;
}

export interface MessageSummary {
  id: number;
  accountId: number;
  folderId: number;
  subject: string;
  fromName: string;
  fromAddr: string;
  date: number;
  seen: boolean;
  flagged: boolean;
  preview: string;
  hasAttachments: boolean;
  toText: string;
}

export interface AttachmentInfo {
  idx: number;
  name: string;
  mime: string;
  size: number;
}

/** Datei auf dem Computer (Anhang beim Verfassen) */
export interface LocalFile {
  path: string;
  name: string;
  size: number;
}

export interface MessageDetail extends MessageSummary {
  uid: number;
  messageId: string | null;
  toText: string;
  ccText: string;
  bccText: string;
  hidden: number;
  bodyText: string;
  bodyHtml: string | null;
  bodyLoaded: boolean;
  hasRemoteImages: boolean;
  /** Bilder werden geladen, weil der Absender freigegeben ist */
  remoteTrusted: boolean;
  attachments: AttachmentInfo[];
  /** Abmelde-Angabe des Newsletters (leer, wenn keine) */
  listUnsubscribe: string;
  unsubscribePost: boolean;
  unsubscribed: boolean;
}

export interface Contact {
  email: string;
  name: string;
  source: string;
}

export type Scope =
  | { kind: "unified" }
  | { kind: "role"; role: Role }
  | { kind: "folder"; folderId: number }
  | { kind: "deleted" };

export interface Outgoing {
  accountId: number;
  identityId: number | null;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
  html: string;
  inReplyTo: string | null;
  messageId: string | null;
  attachments: string[];
}

export interface ComposeInit {
  senderKey: string;
  to: string;
  cc: string;
  bcc?: string;
  subject: string;
  body?: string;
  /** HTML der Signatur, wenn ein Entwurf fortgesetzt wird */
  signature?: string;
  quote: string;
  inReplyTo: string | null;
  /** Message-ID eines am Server gespeicherten Entwurfs, der fortgesetzt wird */
  draftId?: string;
  draftAccountId?: number;
  /** Anhänge der Originalmail (Weiterleiten) oder des fortgesetzten Entwurfs */
  attachmentsFrom?: number;
}
