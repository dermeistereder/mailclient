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
}

export interface MessageDetail extends MessageSummary {
  uid: number;
  messageId: string | null;
  toText: string;
  ccText: string;
  bodyText: string;
  bodyHtml: string | null;
  bodyLoaded: boolean;
  hasRemoteImages: boolean;
}

export interface Contact {
  email: string;
  name: string;
  source: string;
}

export type Scope =
  | { kind: "unified" }
  | { kind: "role"; role: Role }
  | { kind: "folder"; folderId: number };

export interface Outgoing {
  accountId: number;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  inReplyTo: string | null;
}

export interface ComposeInit {
  accountId: number;
  to: string;
  cc: string;
  subject: string;
  quote: string;
  inReplyTo: string | null;
}
