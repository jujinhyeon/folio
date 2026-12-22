/**
 * Which page an attachment opens on, real PG + real files: every way of writing a page binds the attachments its
 * author can read, never one they cannot, and the grants survive a Git delete that is undone, never a purge.
 */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import Fastify from 'fastify';
import * as fastifyCookieModule from '@fastify/cookie';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { User } from '../shared/contracts.js';
import { registerAssetRoute } from './assetRoute.js';
import { putAsset } from './assets.js';
import * as session from './auth/session.js';
import * as authStore from './auth/store.js';
import { query } from './db/pool.js';
import { allowDelete, deleteTestSpace, setUpTestSchema } from './db/testSchema.js';
import { buildFolioMcpServer } from './mcp.js';
import * as pageAccess from './pageAccess.js';
import * as proposals from './proposals.js';
import * as storage from './storage.js';
import { purgeTrashItem } from './trash/service.js';

describe('attachments of a page (real PG + real files)', () => {
  const app = Fastify();
  let teardown: () => Promise<void>;
  let editor: User;
  let viewer: User;
  let outsider: User;
  let space: string;
  let closed: string;
  const cookies = new Map<string, string>();
  let count = 0;

  beforeAll(async () => {
    teardown = await setUpTestSchema();
    const person = async (name: string) => {
      const user = await authStore.createUser({ email: `${name}@example.com`, name, passwordHash: 'x', isAdmin: false });
      cookies.set(user.id, (await authStore.createSession(user.id)).token);
      return user;
    };
    [editor, viewer, outsider] = [await person('editor'), await person('viewer'), await person('outsider')];
    space = (await storage.createSpace('Attachment pages', null)).slug;
    closed = (await storage.createSpace('Closed attachments', null)).slug;
    await authStore.setMembership(space, editor.id, 'admin');
    await authStore.setMembership(space, viewer.id, 'viewer');
    await authStore.setMembership(closed, outsider.id, 'editor');
    await app.register(fastifyCookieModule.default);
    app.addHook('onRequest', async (request) => {
      const auth = await session.resolveAuth(request);
      if (auth) request.authUser = auth.user;
    });
    registerAssetRoute(app);
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await app.close();
    for (const slug of [space, closed]) await deleteTestSpace(slug);
    await teardown();
  });

  const page = (title: string, inSpace = space) => storage.createPage({ space: inSpace, parentPath: '', title: `${title} ${++count}`, kind: 'doc' });
  /** A page that shows a new attachment of its own. */
  async function source(inSpace = space) {
    const meta = await page('Source', inSpace);
    const asset = await putAsset(Buffer.from(`picture ${count}`), { mime: 'image/png', filename: 'p.png' }, null, meta.id);
    await storage.writeDocBody(meta.id, `# Source\n\n![p](${asset.url})\n`);
    return { meta, asset, file: path.join(storage.getSpaceDir(inSpace), meta.path) };
  }
  const status = async (url: string, pageId: string, user: User) =>
    (await app.inject({ url: `${url}?page=${pageId}`, cookies: { [session.SESSION_COOKIE_NAME]: cookies.get(user.id)! } })).statusCode;
  const grants = (pageId: string) => query('SELECT sha256 FROM asset_page_grants WHERE page_id = $1', [pageId]);
  async function mcp(name: string, args: Record<string, unknown>) {
    const server = buildFolioMcpServer({ user: editor, scopes: ['read', 'write'], tokenId: 'token' });
    const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1' });
    await Promise.all([client.connect(clientEnd), server.connect(serverEnd)]);
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as Array<{ text: string }>)[0].text;
    expect(result.isError, text).not.toBe(true);
    return JSON.parse(text) as { id: string; columns: Array<{ id: string; type: string }> };
  }

  it('opens a reused attachment on a page that MCP creates or updates', async () => {
    const { asset } = await source();
    const markdown = `# Reuse\n\n![p](${asset.url})\n`;
    const created = await mcp('create_page', { space, parentPath: '', title: 'Reuse', markdown });
    expect(await status(asset.url, created.id, viewer)).toBe(200);
    const target = await page('Target');
    await mcp('update_page', { id: target.id, markdown });
    expect(await status(asset.url, target.id, viewer)).toBe(200);
  });

  it('binds nothing for an attachment the author cannot read', async () => {
    const { asset } = await source(closed);
    const target = await page('Forged');
    await mcp('update_page', { id: target.id, markdown: `# Forged\n\n![p](${asset.url})\n` });
    expect(await status(asset.url, target.id, editor)).toBe(404);
    expect(await grants(target.id)).toEqual([]);
  });

  it('opens a file link that MCP writes into a table cell', async () => {
    const { asset } = await source();
    const secret = await source(closed);
    const table = await mcp('create_page', { space, parentPath: '', title: 'Files', kind: 'table', columns: [{ name: 'File', type: 'link' }] });
    const column = (await mcp('folio_table_schema', { id: table.id })).columns.find((c) => c.type === 'link')!.id;
    await mcp('folio_table_insert', { id: table.id, rows: [{ [column]: asset.url }, { [column]: secret.asset.url }] });
    expect(await status(asset.url, table.id, viewer)).toBe(200);
    expect(await status(secret.asset.url, table.id, editor)).toBe(404);
  });

  it('gives an accepted proposal the attachments its author can read, not those only the reviewer can', async () => {
    const { asset } = await source();
    const secret = await source(closed);
    await authStore.setMembership(closed, editor.id, 'viewer');
    await authStore.setMembership(space, viewer.id, 'editor');
    try {
      expect(await status(secret.asset.url, secret.meta.id, editor)).toBe(200);
      const target = await page('Proposed');
      const token = await authStore.createApiToken(viewer.id, 'agent', ['read', 'write']);
      const sent = await proposals.submitProposal({
        space, pageId: target.id, markdown: `# New\n\n![p](${asset.url})\n![q](${secret.asset.url})\n`, author: viewer, tokenId: token.id, source: 'mcp',
      });
      await proposals.decideProposal(editor, sent.proposalId, { decision: 'accept' });
      expect(await status(asset.url, target.id, viewer)).toBe(200);
      expect(await grants(target.id)).toEqual([{ sha256: asset.sha256 }]);
    } finally {
      await authStore.setMembership(space, viewer.id, 'viewer');
      await query('DELETE FROM space_members WHERE space_slug = $1 AND user_id = $2', [closed, editor.id]);
    }
  });

  it('opens the attachments again when a commit removes a page file and the next one brings it back', async () => {
    const { meta, asset, file } = await source();
    const text = await fs.readFile(file, 'utf8');
    await fs.rm(file);
    await storage.scanSpace(space);
    expect(await grants(meta.id)).toEqual([]);
    await fs.writeFile(file, text);
    await storage.scanSpace(space);
    expect(await status(asset.url, meta.id, viewer)).toBe(200);
  });

  it('gives the attachments of a removed page to no other space, no new page and no page that lost its restriction', async () => {
    const moved = await source();
    const text = await fs.readFile(moved.file, 'utf8');
    await fs.rm(moved.file);
    await storage.scanSpace(space);
    await fs.writeFile(path.join(storage.getSpaceDir(closed), 'moved.md'), text);
    await storage.scanSpace(closed);
    expect((await storage.getEntry(moved.meta.id))?.space).toBe(closed);
    expect(await grants(moved.meta.id)).toEqual([]);

    const reused = await source();
    await fs.rm(reused.file);
    await storage.scanSpace(space);
    await storage.createPage({ id: reused.meta.id, space, parentPath: '', title: 'New page', kind: 'doc' });
    expect(await grants(reused.meta.id)).toEqual([]);

    const restricted = await source();
    await pageAccess.setAccess(editor, (await storage.getEntry(restricted.meta.id))!, 'restricted', []);
    const kept = await fs.readFile(restricted.file, 'utf8');
    await fs.rm(restricted.file);
    await storage.scanSpace(space);
    await fs.writeFile(restricted.file, kept);
    await storage.scanSpace(space);
    expect(await status(restricted.asset.url, restricted.meta.id, viewer)).toBe(404);
  });

  it('keeps no grant of a page deleted for good', async () => {
    const { meta, file } = await source();
    const text = await fs.readFile(file, 'utf8');
    const trashId = await storage.deletePage(meta.id, editor.id, allowDelete);
    await purgeTrashItem(editor, trashId, false);
    await fs.writeFile(file, text);
    await storage.scanSpace(space);
    expect((await storage.getEntry(meta.id))?.id).toBe(meta.id);
    expect(await grants(meta.id)).toEqual([]);
  });
});
