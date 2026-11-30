import type { Account, Contact, Folder, MessageDetail, MessageSummary, Outgoing, Scope } from "./types";
import { mockApi } from "./mock";

/** true, wenn die Oberfläche in der echten App läuft (und nicht nur im Browser zur Vorschau). */
export const inApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

const realApi = {
  listAccounts: () => call<Account[]>("list_accounts"),
  saveAccount: (account: Account, password: string | null) => call<number>("save_account", { account, password }),
  updateSignature: (accountId: number, signature: string) => call<void>("update_signature", { accountId, signature }),
  deleteAccount: (accountId: number) => call<void>("delete_account", { accountId }),
  listFolders: () => call<Folder[]>("list_folders"),
  listMessages: (scope: Scope, limit: number, offset: number) =>
    call<MessageSummary[]>("list_messages", { scope, limit, offset }),
  search: (query: string) => call<MessageSummary[]>("search", { query }),
  getMessage: (id: number, allowRemote: boolean) => call<MessageDetail>("get_message", { id, allowRemote }),
  setSeen: (id: number, seen: boolean) => call<void>("set_seen", { id, seen }),
  moveMessages: (ids: number[], folderId: number) => call<void>("move_messages", { ids, folderId }),
  deleteMessages: (ids: number[]) => call<void>("delete_messages", { ids }),
  createFolder: (accountId: number, parentId: number | null, name: string) =>
    call<void>("create_folder", { accountId, parentId, name }),
  sendMail: (mail: Outgoing) => call<void>("send_mail", { mail }),
  searchContacts: (query: string) => call<Contact[]>("search_contacts", { query }),
  saveContact: (email: string, name: string) => call<void>("save_contact", { email, name }),
  contactSource: (email: string) => call<string | null>("contact_source", { email }),
  syncNow: () => call<boolean>("sync_now"),
  isSyncing: () => call<boolean>("is_syncing"),
  onEvent: async (name: "mail-changed" | "sync-done", cb: () => void) => {
    const { listen } = await import("@tauri-apps/api/event");
    return listen(name, () => cb());
  },
  openUrl: async (url: string) => {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  },
};

export type Api = typeof realApi;
export const api: Api = inApp ? realApi : mockApi;
