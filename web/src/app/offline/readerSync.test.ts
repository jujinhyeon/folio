import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as store from './savedDocuments';
import { attachmentPaths } from './readerAttachments';
import { collectFiles, refreshCopy, scheduleCopySync, syncSavedCopies } from './readerSync';

vi.mock('./savedDocuments', async (actual) => ({
  ...await actual<typeof store>(), markDraftUploaded: vi.fn(), markOfflineDocumentVerified: vi.fn(),
  clearOfflineReaderAccount: vi.fn(), removeOfflineDocument: vi.fn(), replaceSavedDocument: vi.fn(),
  savedForAccount: vi.fn(), offlineOwner: vi.fn(), listOfflineDocumentIds: vi.fn(), pruneExpiredOfflineDocuments: vi.fn(),
}));

const account = 'a';
const headers = { 'x-folio-offline-account': account };
const doc = { id: 'one', space: 'team', title: 'Notes', markdown: 'before', draft: 'local', editable: true, revision: 'old', savedAt: 1 };
const server = { ...doc, kind: 'doc', bodyRevision: 'new', markdown: 'remote' };
const network = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', network);
  vi.mocked(store.savedForAccount).mockResolvedValue(doc);
  vi.mocked(store.replaceSavedDocument).mockResolvedValue(true);
});
afterEach(() => vi.unstubAllGlobals());

it('sends a draft against its original revision and clears it only after reading the same content', async () => {
  network.mockResolvedValueOnce(Response.json({}, { headers }))
    .mockResolvedValueOnce(Response.json({ ...server, markdown: 'local\n' }, { headers }));
  await refreshCopy(account, doc.id, 'editor');
  expect(network).toHaveBeenCalledWith('/api/pages/one', expect.objectContaining({
    method: 'PUT', body: JSON.stringify({ markdown: 'local', baseRevision: 'old' }),
    headers: { ...headers, 'content-type': 'application/json' },
  }));
  const next = vi.mocked(store.replaceSavedDocument).mock.calls[0][2];
  expect(next.draft).toBeUndefined();
  expect(next.revision).toBe('new');
});

it('retains a conflicting draft alongside the current server copy', async () => {
  network.mockResolvedValueOnce(Response.json({ code: 'revision_conflict' }, { status: 409, headers }))
    .mockResolvedValueOnce(Response.json(server, { headers }));
  await refreshCopy(account, doc.id, 'editor');
  expect(store.replaceSavedDocument).toHaveBeenLastCalledWith(account, doc,
    expect.objectContaining({ conflict: true, draft: 'local', markdown: 'remote' }));
  expect(store.clearOfflineReaderAccount).not.toHaveBeenCalled();
});

it.each([200, 403])('rechecks read access after a rejected edit with read status %i', async (status) => {
  network.mockResolvedValueOnce(new Response(null, { status: 403, headers })).mockResolvedValueOnce(Response.json(server, { headers, status }));
  await refreshCopy(account, doc.id, 'editor');
  expect(network).toHaveBeenCalledTimes(2);
  expect(store.replaceSavedDocument).toHaveBeenLastCalledWith(account, doc,
    expect.objectContaining({ conflict: true, editable: false, draft: 'local' }));
  expect(store.removeOfflineDocument).toHaveBeenCalledTimes(status === 403 ? 1 : 0);
});

it('never uploads a draft as a viewer', async () => {
  network.mockResolvedValueOnce(Response.json(server, { headers }));
  await refreshCopy(account, doc.id, 'viewer');
  expect(network).toHaveBeenCalledOnce();
  expect(network.mock.calls[0][1].method).toBe('GET');
  expect(store.replaceSavedDocument).toHaveBeenLastCalledWith(account, doc,
    expect.objectContaining({ editable: false, draft: 'local', conflict: true }));
});

it('checks later revocations even when a draft fails to upload', async () => {
  vi.mocked(store.offlineOwner).mockResolvedValue(account);
  vi.mocked(store.listOfflineDocumentIds).mockResolvedValue(['one', 'two']);
  network.mockResolvedValueOnce(Response.json({ role: 'editor', offlineWrite: true }, { headers }))
    .mockResolvedValueOnce(new Response(null, { status: 413 }))
    .mockResolvedValueOnce(Response.json({ role: null }, { headers }));
  await expect(syncSavedCopies()).rejects.toThrow();
  expect(store.removeOfflineDocument).toHaveBeenCalledWith(account, 'two');
});

it('stores only bounded, account-confirmed local attachments', async () => {
  const path = '/a/' + 'a'.repeat(64) + '/chart.png';
  const body = '[a](' + path + ') [b](/files/team/file) [c](/files/team/other) [d](https://example.com/file) [e](/files/team/../../api/auth)';
  expect(attachmentPaths(body)).toEqual([path, '/files/team/file', '/files/team/other']);
  network.mockResolvedValueOnce(new Response('abc', { headers }))
    .mockResolvedValueOnce(new Response('x', { headers: { ...headers, 'content-length': '10485760' } }))
    .mockResolvedValueOnce(new Response('private'));
  const result = await collectFiles(account, body);
  expect(result.incomplete).toBe(true);
  expect(result.files?.map((file) => file.name)).toEqual(['chart.png']);
});

it('requests a one-shot draft upload and a separate periodic refresh where supported', async () => {
  const sync = { register: vi.fn() };
  const periodicSync = { register: vi.fn() };
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ sync, periodicSync }) } });
  await scheduleCopySync();
  await scheduleCopySync(true);
  expect(sync.register).toHaveBeenCalledWith('folio-drafts');
  expect(periodicSync.register).toHaveBeenCalledWith('folio-refresh', { minInterval: 86400000 });
});

it('does not erase other drafts if a page moved during a write', async () => {
  network.mockResolvedValueOnce(Response.json({ error: 'moved' }, { status: 409, headers }));
  await expect(refreshCopy(account, doc.id, 'editor')).rejects.toThrow();
  expect(store.clearOfflineReaderAccount).not.toHaveBeenCalled();
  expect(store.removeOfflineDocument).not.toHaveBeenCalled();
});

it('retries once if the live editor only changed the file line endings', async () => {
  network.mockResolvedValueOnce(Response.json({ code: 'revision_conflict' }, { status: 409, headers }))
    .mockResolvedValueOnce(Response.json({ ...server, markdown: 'before\r\n' }, { headers }))
    .mockResolvedValueOnce(Response.json({}, { headers }))
    .mockResolvedValueOnce(Response.json({ ...server, markdown: 'local\n', bodyRevision: 'saved' }, { headers }));
  await refreshCopy(account, doc.id, 'editor');
  expect(network.mock.calls[2][1].body).toBe(JSON.stringify({ markdown: 'local', baseRevision: 'new' }));
  const next = vi.mocked(store.replaceSavedDocument).mock.calls[0][2];
  expect(next.revision).toBe('saved');
  expect(next.draft).toBeUndefined();
});

it('preserves the draft if another writer wins the retry', async () => {
  for (const markdown of ['before\n', 'concurrent']) {
    network.mockResolvedValueOnce(Response.json({ code: 'revision_conflict' }, { status: 409, headers }))
      .mockResolvedValueOnce(Response.json({ ...server, markdown }, { headers }));
  }
  await refreshCopy(account, doc.id, 'editor');
  expect(network).toHaveBeenCalledTimes(4);
  expect(store.replaceSavedDocument).toHaveBeenCalledWith(account, doc,
    expect.objectContaining({ conflict: true, draft: 'local', markdown: 'concurrent' }));
});

it('keeps the saved copy and draft on an incomplete success response', async () => {
  network.mockResolvedValueOnce(Response.json({}, { headers }))
    .mockResolvedValueOnce(Response.json({ ...server, bodyRevision: null }, { headers }));
  await expect(refreshCopy(account, doc.id, 'editor')).rejects.toThrow('Invalid offline document');
  expect(store.removeOfflineDocument).not.toHaveBeenCalled();
  expect(store.replaceSavedDocument).not.toHaveBeenCalled();
});

it('resolves Markdown attachment links and ignores code, page links and other spaces', () => {
  const path = '/a/' + 'a'.repeat(64) + '/Report%20(1).pdf';
  const body = [
    '[report](' + path + ' "Title")', '![diagram][ref]', '[guide](guide.md)',
    '[external](https://other.example.com/files/team/other.png)', '[other](/files/other/file)',
    '`[inline](/files/team/example)`', '', '[ref]: <../assets/plan 1.png>',
  ].join('\n');
  expect(attachmentPaths(body, { id: 'one', space: 'team', path: 'guide/index.md' }))
    .toEqual([path, '/files/team/assets/plan%201.png']);
});

it('keeps a saved file during an outage but drops a denied attachment', async () => {
  const old = { name: 'file', path: '/files/team/file', data: new Blob(['sample']) };
  network.mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 403, headers }));
  const read = () => collectFiles(account, '[link](/files/team/file)', undefined, { ...server, path: 'index.md' }, [old]);
  expect(await read()).toEqual({ files: [old], incomplete: true });
  expect(await read()).toEqual({ files: [], incomplete: true });
});

it('blocks upload and marks a draft for recovery before a failed read-only refresh', async () => {
  network.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(refreshCopy(account, doc.id, 'viewer')).rejects.toThrow();
  expect(store.replaceSavedDocument).toHaveBeenCalledWith(account, doc,
    expect.objectContaining({ editable: false, draft: 'local', conflict: true }));
  expect(network.mock.calls.map(([, options]) => options.method)).toEqual(['GET']);
});
