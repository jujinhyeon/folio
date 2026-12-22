import { attachmentPaths, type FileContext, MAX_FILES } from './readerAttachments';
import type { PageDoc, SpaceRole } from '@shared/contracts';
import {
  clearOfflineReaderAccount, listOfflineDocumentIds, markDraftUploaded, markOfflineDocumentVerified, offlineOwner,
  pruneExpiredOfflineDocuments, removeOfflineDocument, replaceSavedDocument, sameBody, savedForAccount, type OfflineFile, type SavedDocument,
} from './savedDocuments';

const ACCOUNT_HEADER = 'x-folio-offline-account';
const MAX_BYTES = 10 * 1024 * 1024;

function boundFetch(path: string, account: string, signal?: AbortSignal, body?: string, method = body ? 'PUT' : 'GET') {
  return fetch(path, {
    method, body, cache: 'no-store', redirect: 'error', credentials: 'same-origin',
    headers: { [ACCOUNT_HEADER]: account, ...(body ? { 'content-type': 'application/json' } : {}) },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
}

/** A proxy can answer 403 or 404 while Folio restarts. Only Folio's own refusal names the account. */
function refused(response: Response, account: string): boolean {
  return (response.status === 403 || response.status === 404) && response.headers.get(ACCOUNT_HEADER) === account;
}

export async function collectFiles(
  account: string, markdown: string, signal?: AbortSignal, page?: FileContext, previous: OfflineFile[] = [],
) {
  const files: OfflineFile[] = [];
  const paths = attachmentPaths(markdown, page);
  let budget = MAX_BYTES;
  let stale = false;
  for (const path of paths.slice(0, MAX_FILES)) {
    if (signal?.aborted || !budget) break;
    try {
      const url = page && path.startsWith('/a/') ? path + '?page=' + encodeURIComponent(page.id) : path;
      // The path holds the hash of the bytes: a stored copy only needs its access checked.
      const stored = path.startsWith('/a/') ? previous.find((file) => file.path === path && file.data.size <= budget) : undefined;
      const response = await boundFetch(url, account, signal, undefined, stored ? 'HEAD' : 'GET');
      if (stored && response.ok && response.headers.get(ACCOUNT_HEADER) === account) {
        files.push(stored);
        budget -= stored.data.size;
        continue;
      }
      const size = Number(response.headers.get('content-length'));
      if (!response.ok || response.headers.get(ACCOUNT_HEADER) !== account || size > budget || !response.body) {
        await response.body?.cancel().catch(() => {});
        const denied = response.status === 403 || response.status === 404;
        if (response.status >= 500 || response.status === 429 || (denied && !refused(response, account))) throw new Error('Temporary attachment failure');
        continue;
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let bytes = 0;
      while (true) {
        const block = await reader.read();
        if (block.done) {
          const name = decodeURIComponent(path.split('/').pop()!);
          files.push({ path, name, data: new Blob(chunks, { type: 'application/octet-stream' }) });
          budget -= bytes;
          break;
        }
        bytes += block.value.length;
        if (bytes > budget) { await reader.cancel(); break; }
        chunks.push(block.value.slice());
      }
    } catch {
      const old = previous.find((file) => file.path === path);
      if (old && old.data.size <= budget) {
        files.push(old);
        budget -= old.data.size;
        stale = true;
      }
    }
  }
  return paths.length ? { files, incomplete: stale || files.length < paths.length } : {};
}

export function canWriteOffline(role?: SpaceRole | null): boolean {
  return role === 'editor' || role === 'admin';
}

async function checked(response: Response, account: string, id: string): Promise<boolean> {
  if (response.status === 401 || (response.status === 409 && response.headers.get(ACCOUNT_HEADER) !== account)) {
    await clearOfflineReaderAccount(account);
    return false;
  }
  if (refused(response, account)) {
    await removeOfflineDocument(account, id);
    return false;
  }
  if (!response.ok || response.headers.get(ACCOUNT_HEADER) !== account) throw new Error('Unconfirmed offline response');
  return true;
}

async function readCopy(url: string, account: string, id: string, signal?: AbortSignal) {
  const response = await boundFetch(url, account, signal);
  if (!await checked(response, account, id)) return;
  const page: PageDoc = await response.json();
  if (page.id !== id || page.kind !== 'doc' || typeof page.markdown !== 'string' ||
    typeof page.bodyRevision !== 'string' || !page.bodyRevision || typeof page.space !== 'string' || !page.space || typeof page.title !== 'string') throw new Error('Invalid offline document');
  return { ...page, markdown: page.markdown, bodyRevision: page.bodyRevision };
}

/** Call after the server confirmed the account's role: that alone restarts the copy's expiry clock. */
export async function refreshCopy(account: string, id: string, role: SpaceRole, signal?: AbortSignal) {
  await markOfflineDocumentVerified(account, id);
  let doc = await savedForAccount(account, id);
  if (!doc || signal?.aborted) return;
  const url = '/api/pages/' + encodeURIComponent(id);
  let editable = canWriteOffline(role);
  if (!editable && (doc.editable || (doc.draft !== undefined && !doc.conflict))) {
    if (!await replaceSavedDocument(account, doc, { ...doc, editable: false, conflict: doc.draft !== undefined })) return;
    doc = await savedForAccount(account, id);
    if (!doc) return;
  }
  let conflict = doc.draft !== undefined && !editable;
  let page: Awaited<ReturnType<typeof readCopy>>;
  if (doc.draft !== undefined && editable && doc.revision && !doc.conflict) {
    const markdown = doc.draft;
    let baseRevision = doc.revision;
    for (let attempt = 0; attempt < 2; attempt++) {
      const write = await boundFetch(url, account, signal, JSON.stringify({ markdown, baseRevision }));
      if (write.status === 409 && write.headers.get(ACCOUNT_HEADER) === account &&
          (await write.json()).code === 'revision_conflict') {
        page = await readCopy(url, account, id, signal);
        if (!page) return;
        if (attempt === 0 && sameBody(page.markdown, doc.markdown) &&
            !sameBody(page.markdown, markdown) && page.bodyRevision !== baseRevision) {
          const current = await savedForAccount(account, id);
          if (!current || current.version !== doc.version || current.draft !== markdown || !current.editable) return;
          baseRevision = page.bodyRevision;
          page = undefined;
          continue;
        }
        conflict = true;
      } else if (write.status === 403 && refused(write, account)) {
        editable = false;
        conflict = true;
        if (!await replaceSavedDocument(account, doc, { ...doc, editable, conflict })) return;
        doc = await savedForAccount(account, id);
        if (!doc) return;
      } else {
        if (!await checked(write, account, id)) return;
        await markDraftUploaded(account, doc);
      }
      break;
    }
  }
  page ??= await readCopy(url, account, id, signal);
  if (!page) return;
  const files = await collectFiles(account, page.markdown, signal, page, doc.files);
  if (signal?.aborted) return;
  const now = Date.now();
  const next: SavedDocument = {
    id, space: page.space, title: page.title, markdown: page.markdown, revision: page.bodyRevision,
    verifiedAt: now, savedAt: page.bodyRevision === doc.revision ? doc.savedAt : now, editable, ...files,
  };
  if (doc.draft !== undefined && !sameBody(doc.draft, page.markdown)) {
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
  periodicSync?: { getTags?: () => Promise<string[]>; register: (tag: string, options: { minInterval: number }) => Promise<void> };
};

export async function scheduleCopySync(periodic = false) {
  try {
    const registration = await navigator.serviceWorker.getRegistration('/') as SyncRegistration | undefined;
    if (!periodic) return await registration?.sync?.register('folio-drafts');
    const manager = registration?.periodicSync;
    if (!manager || (await manager.getTags?.())?.includes('folio-refresh')) return;
    await manager.register('folio-refresh', { minInterval: 24 * 60 * 60 * 1000 });
  } catch {
    // Foreground verification also runs after reconnecting.
  }
}
