import type { PageDoc, SpaceRole } from '@shared/contracts';
import {
  clearOfflineReaderAccount, listOfflineDocumentIds, offlineOwner, pruneExpiredOfflineDocuments,
  removeOfflineDocument, replaceSavedDocument, savedForAccount, type OfflineFile, type SavedDocument,
} from './savedDocuments';

const ACCOUNT_HEADER = 'x-folio-offline-account';
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 12;

function boundFetch(path: string, account: string, signal?: AbortSignal, body?: string) {
  return fetch(path, {
    method: body ? 'PUT' : 'GET', body, cache: 'no-store', redirect: 'error', credentials: 'same-origin',
    headers: { [ACCOUNT_HEADER]: account, ...(body ? { 'content-type': 'application/json' } : {}) },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
}

export function attachmentPaths(markdown: string): string[] {
  const paths = new Set<string>();
  for (const match of markdown.matchAll(/\]\(<?(\/(?:a\/[a-f0-9]{64}|files\/[^/\s]+)\/[^\s<>?#)]+)>?\)/g)) {
    try {
      const path = new URL(match[1], 'https://example.com').pathname;
      if (path !== match[1] || /[\\]|%2f|%5c/i.test(path)) continue;
      decodeURIComponent(path);
      paths.add(path);
      if (paths.size > MAX_FILES) break;
    } catch { continue; }
  }
  return [...paths];
}

export async function collectFiles(account: string, markdown: string, signal?: AbortSignal) {
  const files: OfflineFile[] = [];
  const paths = attachmentPaths(markdown);
  let budget = MAX_BYTES;
  for (const path of paths.slice(0, MAX_FILES)) {
    if (signal?.aborted || !budget) break;
    try {
      const response = await boundFetch(path, account, signal);
      const size = Number(response.headers.get('content-length'));
      if (!response.ok || response.headers.get(ACCOUNT_HEADER) !== account || size > budget || !response.body) {
        await response.body?.cancel();
        continue;
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let complete = false;
      while (true) {
        const block = await reader.read();
        if (block.done) { complete = true; break; }
        if (block.value.length > budget) { await reader.cancel(); break; }
        budget -= block.value.length;
        chunks.push(block.value.slice());
      }
      if (!complete) continue;
      const name = decodeURIComponent(path.split('/').pop()!);
      files.push({ path, name, data: new Blob(chunks, { type: 'application/octet-stream' }) });
    } catch { continue; }
  }
  return paths.length ? { files, incomplete: files.length < paths.length } : {};
}

export function canWriteOffline(role?: SpaceRole | null): boolean {
  return role === 'editor' || role === 'admin';
}

async function checked(response: Response, account: string, id: string): Promise<boolean> {
  if (response.status === 401 || (response.status === 409 && response.headers.get(ACCOUNT_HEADER) !== account)) {
    await clearOfflineReaderAccount(account);
    return false;
  }
  if (response.status === 403 || response.status === 404) {
    await removeOfflineDocument(account, id);
    return false;
  }
  if (!response.ok || response.headers.get(ACCOUNT_HEADER) !== account) throw new Error('Unconfirmed offline response');
  return true;
}

export async function refreshCopy(account: string, id: string, role: SpaceRole, signal?: AbortSignal) {
  let doc = await savedForAccount(account, id);
  if (!doc || signal?.aborted) return;
  const url = '/api/pages/' + encodeURIComponent(id);
  let editable = canWriteOffline(role);
  if (!editable && doc.editable) {
    if (!await replaceSavedDocument(account, doc, { ...doc, editable: false })) return;
    doc = await savedForAccount(account, id);
    if (!doc) return;
  }
  let conflict = doc.draft !== undefined && !editable;
  if (doc.draft !== undefined && editable && doc.revision && !doc.conflict) {
    const write = await boundFetch(url, account, signal, JSON.stringify({ markdown: doc.draft, baseRevision: doc.revision }));
    if (write.status === 409 && (await write.clone().json()).code === 'revision_conflict') conflict = true;
    else if (write.status === 403) {
      editable = false;
      conflict = true;
      if (!await replaceSavedDocument(account, doc, { ...doc, editable, conflict })) return;
      doc = await savedForAccount(account, id);
      if (!doc) return;
    } else if (!await checked(write, account, id)) return;
  }
  const response = await boundFetch(url, account, signal);
  if (!await checked(response, account, id)) return;
  const page: PageDoc = await response.json();
  if (page.id !== id || page.kind !== 'doc' || typeof page.markdown !== 'string' || !page.bodyRevision) {
    await removeOfflineDocument(account, id);
    return;
  }
  const files = await collectFiles(account, page.markdown, signal);
  if (signal?.aborted) return;
  const now = Date.now();
  const next: SavedDocument = {
    id, space: page.space, title: page.title, markdown: page.markdown, revision: page.bodyRevision,
    verifiedAt: now, savedAt: page.bodyRevision === doc.revision ? doc.savedAt : now, editable, ...files,
  };
  if (doc.draft !== undefined && doc.draft.replace(/\n$/, '') !== page.markdown.replace(/\n$/, '')) {
    next.draft = doc.draft;
    next.conflict = conflict || doc.conflict || doc.revision !== page.bodyRevision;
  }
  await replaceSavedDocument(account, doc, next);
}

export async function syncSavedCopies() {
  await pruneExpiredOfflineDocuments();
  const account = await offlineOwner();
  if (!account) return;
  let failure: unknown;
  for (const id of await listOfflineDocumentIds(account)) {
    try {
      const response = await boundFetch('/api/pages/' + encodeURIComponent(id) + '/my-role', account);
      if (!await checked(response, account, id)) continue;
      const { role, offlineWrite } = await response.json();
      if (role === null) await removeOfflineDocument(account, id);
      else await refreshCopy(account, id, offlineWrite ? role : 'viewer');
    } catch (error) {
      failure = error;
    }
  }
  if (failure) throw failure;
}

type SyncRegistration = ServiceWorkerRegistration & {
  sync?: { register: (tag: string) => Promise<void> };
  periodicSync?: { register: (tag: string, options: { minInterval: number }) => Promise<void> };
};

export async function scheduleCopySync(periodic = false) {
  try {
    const registration = await navigator.serviceWorker.getRegistration('/') as SyncRegistration | undefined;
    if (periodic) await registration?.periodicSync?.register('folio-refresh', { minInterval: 24 * 60 * 60 * 1000 });
    else await registration?.sync?.register('folio-drafts');
  } catch {
    // Foreground verification also runs after reconnecting.
  }
}
