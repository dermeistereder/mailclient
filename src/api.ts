import type { Account, Contact, Folder, Identity, MessageDetail, MessageSummary, Outgoing, Scope } from "./types";
import { mockApi } from "./mock";

/** true, wenn die Oberfläche in der echten App läuft (und nicht nur im Browser zur Vorschau). */
export const inApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

const realApi = {
  listAccounts: () => call<Account[]>("list_accounts"),
  saveAccount: (account: Account, password: string | null, identities: Identity[]) =>
    call<number>("save_account", { account, password, identities }),
  googleAvailable: () => call<boolean>("google_available"),
  googleSignIn: (accountId: number | null) => call<number>("google_sign_in", { accountId }),
  updateSignature: (accountId: number, identityId: number | null, signature: string) =>
    call<void>("update_signature", { accountId, identityId, signature }),
  deleteAccount: (accountId: number) => call<void>("delete_account", { accountId }),
  listIdentities: () => call<Identity[]>("list_identities"),
  listFolders: () => call<Folder[]>("list_folders"),
  listMessages: (scope: Scope, limit: number, offset: number) =>
    call<MessageSummary[]>("list_messages", { scope, limit, offset }),
  search: (query: string) => call<MessageSummary[]>("search", { query }),
  deletedCount: () => call<number>("deleted_count"),
  getMessage: (id: number, allowRemote: boolean) => call<MessageDetail>("get_message", { id, allowRemote }),
  setSeen: (id: number, seen: boolean) => call<void>("set_seen", { id, seen }),
  moveMessages: (ids: number[], folderId: number) => call<void>("move_messages", { ids, folderId }),
  deleteMessages: (ids: number[]) => call<void>("delete_messages", { ids }),
  restoreMessages: (ids: number[]) => call<void>("restore_messages", { ids }),
  createFolder: (accountId: number, parentId: number | null, name: string) =>
    call<void>("create_folder", { accountId, parentId, name }),
  sendMail: (mail: Outgoing, discardDraftFrom: number[]) => call<void>("send_mail", { mail, discardDraftFrom }),
  saveDraft: (mail: Outgoing) => call<void>("save_draft", { mail }),
  discardDraft: (accountId: number, messageId: string) => call<void>("discard_draft", { accountId, messageId }),
  searchContacts: (query: string) => call<Contact[]>("search_contacts", { query }),
  saveContact: (email: string, name: string) => call<string>("save_contact", { email, name }),
  contactSource: (email: string) => call<string | null>("contact_source", { email }),
  syncNow: () => call<boolean>("sync_now"),
  isSyncing: () => call<boolean>("is_syncing"),
  onEvent: async (name: "mail-changed" | "sync-done", cb: () => void) => {
    const { listen } = await import("@tauri-apps/api/event");
    return listen(name, () => cb());
  },
  /** Klick auf eine Windows-Benachrichtigung: diese Mail öffnen */
  onOpenMessage: async (cb: (id: number) => void) => {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<number>("open-message", (e) => cb(e.payload));
  },
  /** Zahl der ungelesenen Mails als rotes Abzeichen am Symbol in der Taskleiste */
  setUnreadBadge: async (count: number) => {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    if (count <= 0) {
      await win.setOverlayIcon(undefined);
      return;
    }
    const { Image } = await import("@tauri-apps/api/image");
    const size = 32;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#D93025";
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.fill();
    const label = count > 99 ? "99+" : String(count);
    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `bold ${label.length >= 3 ? 13 : label.length === 2 ? 17 : 20}px Segoe UI, Arial, sans-serif`;
    ctx.fillText(label, size / 2, size / 2 + 1);
    const rgba = ctx.getImageData(0, 0, size, size).data;
    await win.setOverlayIcon(await Image.new(new Uint8Array(rgba), size, size));
  },
  openUrl: async (url: string) => {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  },
};

export interface UpdateInfo {
  version: string;
  install: (onProgress: (pct: number | null) => void) => Promise<void>;
}

/** Fragt bei GitHub nach einer neueren Version. */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!inApp) return null;
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return null;
  return {
    version: update.version,
    install: async (onProgress) => {
      let total = 0;
      let done = 0;
      await update.downloadAndInstall((ev) => {
        if (ev.event === "Started") total = ev.data.contentLength ?? 0;
        if (ev.event === "Progress") {
          done += ev.data.chunkLength;
          onProgress(total ? Math.round((done / total) * 100) : null);
        }
      });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    },
  };
}

export type Api = typeof realApi;
export const api: Api = inApp ? realApi : mockApi;
