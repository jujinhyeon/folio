import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { refreshCopy, syncSavedCopies } from './readerSync';
import { pruneExpiredOfflineDocuments, savedForAccount, saveOfflineDocument, setOfflineReaderAccount, writeOfflineDraft } from './savedDocuments';

// The real sync against the real store: readerSync.test.ts replaces the store, savedDocuments.test.ts has no server.
const DAY = 86_400_000;
const headers = { 'x-folio-offline-account': 'a' };
const attachment = '/a/' + 'a'.repeat(64) + '/plan.pdf';

let body: string;
let calls: string[];
let intercept: ((url: string, init: RequestInit) => Promise<Response | void> | Response | void) | undefined;
const revision = (text: string) => 'rev:' + text;
const saved = async () => (await savedForAccount('a', 'one'))!;

/** Just enough IndexedDB for savedDocuments.ts: one transaction at a time, requests in order, rollback on abort. */
function installDatabase() {
  let stores: Record<string, Map<string, any>> = { account: new Map(), documents: new Map() };
  class FakeRequest { result: any; onsuccess?: () => void; }
  function transaction() {
    const before = Object.fromEntries(Object.entries(stores).map(([name, rows]) => [name, new Map(rows)]));
    let pending = 0;
    let ended = false;
    const tx: any = { abort() { ended = true; stores = before; queueMicrotask(() => tx.onabort?.()); } };
    function run(request: FakeRequest, read: () => unknown) {
      pending++;
      queueMicrotask(() => {
        if (ended) return;
        request.result = read();
        request.onsuccess?.();
        pending--;
        queueMicrotask(() => { if (!pending && !ended) { ended = true; tx.oncomplete?.(); } });
      });
      return request;
    }
    tx.objectStore = (name: string) => {
      const request = (read: (rows: Map<string, any>) => unknown) => run(new FakeRequest(), () => read(stores[name]));
      return {
        transaction: tx,
        get: (key: string) => request((rows) => structuredClone(rows.get(key))),
        getAllKeys: () => request((rows) => [...rows.keys()]),
        put: (value: any, key = value.id) => request((rows) => { rows.set(key, structuredClone(value)); }),
        delete: (key: string) => request((rows) => { rows.delete(key); }),
        clear: () => request((rows) => { rows.clear(); }),
        openCursor() {
          const keys = [...stores[name].keys()];
          const cursor = new FakeRequest();
          const next = () => run(cursor, () => {
            const key = keys.shift();
            return key === undefined ? null : { value: structuredClone(stores[name].get(key)), delete: () => stores[name].delete(key), continue: next };
          });
          return next();
        },
      };
    };
    return tx;
  }
  vi.stubGlobal('IDBRequest', FakeRequest);
  vi.stubGlobal('indexedDB', { open() {
    const request: any = { result: { transaction, close() {} } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } });
}

beforeEach(async () => {
  installDatabase();
  vi.stubGlobal('BroadcastChannel', undefined);
  body = 'base\n';
  calls = [];
  intercept = undefined;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push(init.method + ' ' + url);
    const answer = await intercept?.(url, init);
    if (answer) return answer;
    if (url.endsWith('/my-role')) return Response.json({ role: 'editor', offlineWrite: true }, { headers });
    if (url.startsWith('/a/')) return new Response(init.method === 'HEAD' ? null : 'file', { headers });
    if (init.method === 'PUT') {
      const input = JSON.parse(String(init.body));
      if (input.baseRevision !== revision(body)) return Response.json({ code: 'revision_conflict' }, { status: 409, headers });
      body = input.markdown + '\n';
      return Response.json({}, { headers });
    }
    return Response.json({ id: 'one', kind: 'doc', space: 'team', title: 'Notes', markdown: body, bodyRevision: revision(body) }, { headers });
  });
  await setOfflineReaderAccount('a');
  await saveOfflineDocument('a', {
    id: 'one', space: 'team', title: 'Notes', markdown: body, savedAt: Date.now(), verifiedAt: Date.now(), revision: revision(body), version: 'v1', editable: true,
  }, 30 * DAY);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('uploads a draft written while the previous one was uploading', async () => {
  await writeOfflineDraft(await saved(), 'first');
  intercept = async (url, init) => {
    if (init.method !== 'GET' || url !== '/api/pages/one') return;
    intercept = undefined;
    expect(await writeOfflineDraft(await saved(), 'first and second')).toBe(true);
  };
  await refreshCopy('a', 'one', 'editor');
  await refreshCopy('a', 'one', 'editor');
  expect(body).toBe('first and second\n');
  expect(await saved()).toMatchObject({ markdown: 'first and second\n', editable: true });
  expect((await saved()).draft).toBeUndefined();
});

it('still reports a conflict when someone else changed the document after the upload', async () => {
  await writeOfflineDraft(await saved(), 'first');
  intercept = async (url, init) => {
    if (init.method !== 'GET' || url !== '/api/pages/one') return;
    intercept = undefined;
    await writeOfflineDraft(await saved(), 'first and second');
  };
  await refreshCopy('a', 'one', 'editor');
  body = 'from a colleague\n';
  await refreshCopy('a', 'one', 'editor');
  expect(body).toBe('from a colleague\n');
  expect(await saved()).toMatchObject({ conflict: true, draft: 'first and second' });
});

it('saves an edit opened on a draft that was uploaded meanwhile, but not over a changed text', async () => {
  await writeOfflineDraft(await saved(), 'first');
  const opened = await saved();
  await refreshCopy('a', 'one', 'editor');
  expect(await writeOfflineDraft(opened, 'first and second')).toBe(true);
  expect(await writeOfflineDraft(opened, 'from a stale window')).toBe(false);
  expect((await saved()).draft).toBe('first and second');
});

it.each([403, 404])('keeps the draft on a proxy %i and removes the copy when Folio refuses', async (status) => {
  await writeOfflineDraft(await saved(), 'unsent');
  intercept = () => new Response('page not found', { status });
  await expect(syncSavedCopies()).rejects.toThrow();
  expect((await saved()).draft).toBe('unsent');
  intercept = () => Response.json({ error: 'refused' }, { status, headers });
  await syncSavedCopies();
  expect(await savedForAccount('a', 'one')).toBeUndefined();
});

it('restarts the expiry clock on confirmed access even when the draft cannot be uploaded', async () => {
  await writeOfflineDraft(await saved(), 'too large for the proxy');
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + 29 * DAY);
  intercept = (_url, init) => init.method === 'PUT' ? new Response(null, { status: 413 }) : undefined;
  await expect(syncSavedCopies()).rejects.toThrow();
  await pruneExpiredOfflineDocuments(now + 31 * DAY);
  expect((await saved()).draft).toBe('too large for the proxy');
});

it('checks access to a stored content-addressed attachment without downloading it again', async () => {
  body = '[plan](' + attachment + ')\n';
  await refreshCopy('a', 'one', 'editor');
  await refreshCopy('a', 'one', 'editor');
  expect(calls.filter((call) => call.includes(attachment))).toEqual(['GET ' + attachment + '?page=one', 'HEAD ' + attachment + '?page=one']);
  expect((await saved()).files).toHaveLength(1);
  intercept = (url) => url.startsWith('/a/') ? new Response(null, { status: 404, headers }) : undefined;
  await refreshCopy('a', 'one', 'editor');
  expect((await saved()).files).toEqual([]);
});
