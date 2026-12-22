export interface OfflineFile {
  path: string;
  name: string;
  data: Blob;
}

export interface SavedDocument {
  id: string;
  space: string;
  title: string;
  markdown: string;
  savedAt: number;
  revision?: string;
  editable?: boolean;
  version?: string;
  draft?: string;
  conflict?: boolean;
  files?: OfflineFile[];
  incomplete?: boolean;
  /**
   * Last time the server confirmed online that this account still has access. Copies saved before
   * this field existed have none: their `savedAt` stands in for it.
   */
  verifiedAt?: number;
}

export type SavedDocumentSummary = Pick<SavedDocument, 'id' | 'space' | 'title'>;

const DATABASE = 'folio-offline-reader';
const SESSION_TTL_KEY = 'sessionTtlMs';
/**
 * Used when no lifetime was stored with the copies. Same as the server's default session
 * lifetime (server/auth/sessionTtl.ts, FOLIO_SESSION_TTL_DAYS).
 */
export const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CHANNEL = 'folio-saved-documents-changed';
const listeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;

function notifyReaders(): void {
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent): void {
  if (event.key === CHANNEL && event.newValue !== null) notifyReaders();
}

/** The message carries no account or document data. Readers reopen the store after a commit. */
export function subscribeOfflineDocuments(listener: () => void): () => void {
  listeners.add(listener);
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = notifyReaders;
  } else if (typeof BroadcastChannel === 'undefined') {
    window.addEventListener('storage', onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      channel?.close();
      channel = undefined;
      window.removeEventListener('storage', onStorage);
    }
  };
}

function changed(): void {
  if (typeof BroadcastChannel !== 'undefined') {
    const sender = channel ?? new BroadcastChannel(CHANNEL);
    sender.postMessage(null);
    if (!channel) sender.close();
  } else if (typeof localStorage !== 'undefined') {
    // Older browsers deliver storage events to the other windows on the origin.
    try {
      localStorage.setItem(CHANNEL, 'changed');
      localStorage.removeItem(CHANNEL);
    } catch { /* Storage may be disabled. */ }
  }
  notifyReaders();
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion < 1) {
        request.result.createObjectStore('account');
        request.result.createObjectStore('documents', { keyPath: 'id' });
      }
      // IndexedDB populates the index for existing snapshots during the upgrade.
      request.transaction!.objectStore('documents').createIndex('library', ['id', 'space', 'title']);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Check the owner and access the documents in the same IndexedDB transaction.
// This serializes changes with other tabs, including a save racing with sign-out.
async function withAccount<T>(
  mode: IDBTransactionMode,
  apply: (owner: string | null, account: IDBObjectStore, docs: IDBObjectStore) => IDBRequest<T> | T,
): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(['account', 'documents'], mode);
      const account = tx.objectStore('account');
      const docs = tx.objectStore('documents');
      const owner = account.get('current');
      let result: IDBRequest<T> | T;
      tx.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
      tx.onabort = () => reject(tx.error ?? new Error('Offline document transaction aborted'));
      owner.onsuccess = () => {
        try {
          result = apply(owner.result ?? null, account, docs);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
    });
  } finally {
    db.close();
  }
}

async function changeAccount(next: string | null, expected?: string): Promise<void> {
  const modified = await withAccount('readwrite', (owner, account, docs) => {
    if (owner === next || (expected !== undefined && owner !== expected)) return false;
    docs.clear();
    if (next === null) account.delete('current');
    else account.put(next, 'current');
    return true;
  });
  if (modified) changed();
}

export function setOfflineReaderAccount(accountId: string | null): Promise<void> {
  return changeAccount(accountId);
}

export function clearOfflineDocuments(): Promise<void> {
  return changeAccount(null);
}

/** A delayed response about a previous session must not clear a new account's copies. */
export function clearOfflineReaderAccount(accountId: string): Promise<void> {
  return changeAccount(null, accountId);
}

/**
 * `sessionTtlMs` is the server's session lifetime. The offline reader cannot ask the server, so it
 * is kept next to the copies and pruneExpiredOfflineDocuments reads it back.
 */
export async function saveOfflineDocument(accountId: string, doc: SavedDocument, sessionTtlMs?: number): Promise<void> {
  await withAccount('readwrite', (owner, account, docs) => {
    if (owner !== accountId || !owner) throw new Error('The offline reader account has changed');
    if (sessionTtlMs) account.put(sessionTtlMs, SESSION_TTL_KEY);
    const current = docs.get(doc.id);
    current.onsuccess = () => {
      if (current.result?.draft !== undefined) docs.transaction.abort();
      else docs.put(doc);
    };
  });
  changed();
}

/** The server just confirmed this account's access to the document: restart its expiry clock. */
export async function markOfflineDocumentVerified(accountId: string, id: string, now = Date.now()): Promise<void> {
  await withAccount('readwrite', (owner, _account, docs) => {
    if (!owner || owner !== accountId) return;
    const request = docs.get(id);
    request.onsuccess = () => {
      if (request.result) docs.put({ ...request.result, verifiedAt: now });
    };
  });
}

/**
 * Deletes the copies the server has not confirmed within the session lifetime: the session may
 * have ended or the access been withdrawn while the device stayed offline, and nothing else
 * would ever remove them. Returns how many were deleted.
 */
export async function pruneExpiredOfflineDocuments(now = Date.now(), onDeadline?: (deadline: number) => void): Promise<number> {
  const result = { removed: 0, deadline: Infinity };
  await withAccount('readwrite', (owner, account, docs) => {
    if (!owner) return result;
    const ttl = account.get(SESSION_TTL_KEY);
    ttl.onsuccess = () => {
      const lifetime = typeof ttl.result === 'number' && ttl.result > 0 ? ttl.result : DEFAULT_SESSION_TTL_MS;
      const cursorRequest = docs.openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        const doc = cursor.value as SavedDocument;
        const stamp = Number.isFinite(doc.verifiedAt) ? doc.verifiedAt! : Number.isFinite(doc.savedAt) ? doc.savedAt : 0;
        if (now - stamp >= lifetime) {
          cursor.delete();
          result.removed++;
        } else result.deadline = Math.min(result.deadline, stamp + lifetime);
        cursor.continue();
      };
    };
    return result;
  });
  onDeadline?.(result.deadline);
  if (result.removed) changed();
  return result.removed;
}

export async function removeOfflineDocument(accountId: string, id: string, protectDraft = false): Promise<void> {
  const removed = await withAccount('readwrite', (owner, _account, docs) => {
    if (!owner || owner !== accountId) return false;
    const read = docs.get(id);
    read.onsuccess = () => {
      if (protectDraft && read.result?.draft !== undefined) docs.transaction.abort();
      else docs.delete(id);
    };
    return true;
  });
  if (removed) changed();
}

/** The key cursor supplies the entire library listing without cloning any Markdown bodies. */
export function listOfflineDocuments(accountId?: string): Promise<SavedDocumentSummary[]> {
  return withAccount<SavedDocumentSummary[]>('readonly', (owner, _account, docs) => {
    const entries: SavedDocumentSummary[] = [];
    if (!owner || (accountId !== undefined && owner !== accountId)) return entries;
    const request = docs.index('library').openKeyCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const [id, space, title] = cursor.key as [string, string, string];
      entries.push({ id, space, title });
      cursor.continue();
    };
    // withAccount resolves once the transaction (including all cursor reads) completes.
    return entries;
  });
}

export async function getOfflineDocument(space: string, id: string): Promise<SavedDocument | undefined> {
  const doc = await withAccount<SavedDocument | undefined>('readonly', (owner, _account, docs) =>
    owner ? docs.get(id) : undefined);
  return doc?.space === space ? doc : undefined;
}

export async function hasOfflineDocument(accountId: string, id: string): Promise<boolean> {
  const key = await withAccount<IDBValidKey | undefined>('readonly', (owner, _account, docs) =>
    owner && owner === accountId ? docs.getKey(id) : undefined);
  return key !== undefined;
}

export async function listOfflineDocumentIds(accountId: string): Promise<string[]> {
  const keys = await withAccount<IDBValidKey[]>('readonly', (owner, _account, docs) =>
    owner && owner === accountId ? docs.getAllKeys() : []);
  return keys.map(String);
}

export function offlineOwner(): Promise<string | null> {
  return withAccount('readonly', (owner) => owner);
}

export function savedForAccount(accountId: string, id: string): Promise<SavedDocument | undefined> {
  return withAccount('readonly', (owner, _, docs) => owner === accountId ? docs.get(id) : undefined);
}

export async function replaceSavedDocument(accountId: string, previous: SavedDocument, next: SavedDocument): Promise<boolean> {
  const result = { updated: false };
  await withAccount('readwrite', (owner, _, docs) => {
    if (owner !== accountId || previous.id !== next.id) return;
    const read = docs.get(previous.id);
    read.onsuccess = () => {
      const current: SavedDocument | undefined = read.result;
      if (!current || current.version !== previous.version || current.savedAt !== previous.savedAt) return;
      const unchanged = current.revision === next.revision && current.draft === next.draft &&
        current.editable === next.editable && current.conflict === next.conflict && current.space === next.space;
      docs.put({ ...next, version: unchanged && current.version ? current.version : crypto.randomUUID() });
      result.updated = true;
    };
  });
  if (result.updated) changed();
  return result.updated;
}

function fileBody(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n');
  return normalized.endsWith('\n') ? normalized : normalized + '\n';
}

/** Line endings and the final newline are not content: the server and the editor both normalize them. */
export function sameBody(a: string, b: string): boolean {
  return fileBody(a) === fileBody(b);
}

/** The server accepted `previous.draft`: it is now the base of any draft written since, not a competing change. */
export async function markDraftUploaded(accountId: string, previous: SavedDocument): Promise<void> {
  await withAccount('readwrite', (owner, _, docs) => {
    if (owner !== accountId) return;
    const read = docs.get(previous.id);
    read.onsuccess = () => {
      const current: SavedDocument | undefined = read.result;
      if (current?.draft === undefined || current.conflict || current.revision !== previous.revision) return;
      docs.put({ ...current, markdown: previous.draft! });
    };
  });
}

export async function writeOfflineDraft(doc: SavedDocument, markdown: string): Promise<boolean> {
  if (!doc.editable || !doc.revision || !doc.version || doc.conflict) return false;
  await pruneExpiredOfflineDocuments();
  const account = await offlineOwner();
  if (!account) return false;
  if (new Blob([JSON.stringify({ markdown, baseRevision: doc.revision })]).size > 10 * 1024 * 1024) return false;
  const current = await savedForAccount(account, doc.id);
  if (!current?.editable || !current.revision || current.conflict) return false;
  // A sync during editing changes the version. Refuse only if the text the editor opened with changed too.
  if (current.version !== doc.version && !sameBody(current.draft ?? current.markdown, doc.draft ?? doc.markdown)) return false;
  return replaceSavedDocument(account, current, { ...current, draft: markdown, conflict: false });
}
