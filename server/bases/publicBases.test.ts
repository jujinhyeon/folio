/**
 * Bases on a public site, real PG + real files: an anonymous visitor gets a `.base` page's view and a ```base block's
 * view over the public pages only. A restricted page is never a row, a link to it stays text, it is never a backlink;
 * cells are the view's columns only; a block the page does not hold is refused; a call returns 200 rows at most.
 * A block inside an MDX component or on a canvas text card is found as the reading view sends it.
 * A card cover opens through the base that shows it, and only while the listed page is public.
 */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import * as fastifyCookieModule from '@fastify/cookie';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { User } from '../../shared/contracts.js';
import type { BaseCell, BaseQueryResponse } from '../../shared/bases/types.js';
import * as authStore from '../auth/store.js';
import { deleteTestSpace, setUpTestSchema } from '../db/testSchema.js';
import { HttpError } from '../errors.js';
import { registerFileRoutes } from '../fileAccess.js';
import * as pageAccess from '../pageAccess.js';
import { createShareLink } from '../shares.js';
import { registerPublicSiteRoutes } from '../publicSiteRoutes.js';
import * as storage from '../storage.js';

const POSTS_VIEW = `filters:
  and:
    - file.inFolder("posts")
views:
  - type: list
    name: Latest
    order: [file.name, description, file.links, file.backlinks]
    sort:
      - property: order
        direction: DESC
  - type: table
    name: All
    order: [file.name]
`;

const HOME = `# Home\n\nAll the posts:\n\n\`\`\`base\n${POSTS_VIEW}\`\`\`\n`;
/** What the reading view sends: the fence's body, without the line break before the closing fence. */
const BLOCK = POSTS_VIEW.replace(/\n$/, '');
const indented = (text: string) => text.replace(/^(?=.)/gm, '  ');
const ASIDE = `import Aside from './Aside';\n\n# Notes\n\n<Aside title="Posts">\n${indented(`\`\`\`base\n${BLOCK}\n\`\`\``)}\n</Aside>\n`;
const CANVAS = JSON.stringify({ nodes: [{ id: 'card', type: 'text', text: `\`\`\`base\n${POSTS_VIEW}\`\`\``, x: 0, y: 0, width: 400, height: 300 }], edges: [] });

describe('bases on a public site (real PG)', () => {
  let teardownSchema: () => Promise<void>;
  let app: FastifyInstance;
  let pub: string;
  let priv: string;
  let owner: User;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    teardownSchema = await setUpTestSchema();
    const stamp = Date.now();
    owner = await authStore.createUser({ email: `public-bases-${stamp}@example.com`, name: 'Owner', passwordHash: 'x', isAdmin: false });
    pub = (await storage.createSpace(`Public Bases ${stamp}`, owner.id)).slug;
    priv = (await storage.createSpace(`Private Bases ${stamp}`, owner.id)).slug;
    for (const space of [pub, priv]) await authStore.setMembership(space, owner.id, 'admin');
    const put = async (space: string, rel: string, text: string) => {
      const file = path.join(storage.getSpaceDir(space), rel);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
    };
    await put(pub, 'posts/alpha.md', '---\norder: 2\ndescription: Alpha summary\nsecret_note: do-not-leak\n---\n# Alpha\n');
    await put(pub, 'posts/beta.md', '---\norder: 1\ndescription: Beta summary\n---\n# Beta\n\nSee [[draft]] and [[alpha]].\n');
    await put(pub, 'posts/draft.md', '---\norder: 3\ndescription: Draft summary\n---\n# Draft\n\nAbout [[alpha]].\n');
    await put(pub, 'home.md', HOME);
    await put(pub, 'Posts.base', POSTS_VIEW);
    await put(pub, 'Hidden.base', POSTS_VIEW);
    await put(pub, 'notes.mdx', ASIDE);
    await put(pub, 'Board.canvas', CANVAS);
    await put(priv, 'home.md', HOME);
    await put(priv, 'posts/one.md', '# One\n');
    for (const space of [pub, priv]) await storage.scanSpace(space);
    for (const [key, space, rel] of [
      ['alpha', pub, 'posts/alpha.md'],
      ['beta', pub, 'posts/beta.md'],
      ['draft', pub, 'posts/draft.md'],
      ['home', pub, 'home.md'],
      ['posts', pub, 'Posts.base'],
      ['hiddenBase', pub, 'Hidden.base'],
      ['notes', pub, 'notes.mdx'],
      ['board', pub, 'Board.canvas'],
      ['privHome', priv, 'home.md'],
    ] as const) {
      const id = await storage.getEntryIdByExactPath(space, rel);
      if (!id) throw new Error(`no page ${rel}`);
      ids[key] = id;
    }
    await pageAccess.setAccess(owner, (await storage.getEntry(ids.draft))!, 'restricted', []);
    await pageAccess.setAccess(owner, (await storage.getEntry(ids.hiddenBase))!, 'restricted', []);
    await authStore.setSpaceVisibility(pub, 'public');

    app = Fastify();
    app.decorateRequest('authUser', null);
    app.setErrorHandler((err, _request, reply) => {
      if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
      return reply.status(500).send({ error: err instanceof Error ? err.message : 'internal error' });
    });
    await app.register(fastifyCookieModule.default);
    registerPublicSiteRoutes(app);
    await registerFileRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    for (const space of [pub, priv]) await deleteTestSpace(space).catch(() => {});
    await teardownSchema();
  });

  const block = async (space: string, pageId: string, body: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url: `/api/public/spaces/${space}/pages/${pageId}/base-block`, payload: body });
    return { status: res.statusCode, body: res.json() as BaseQueryResponse };
  };
  const linkTargets = (cell: BaseCell | undefined) => (cell?.t === 'list' ? cell.v : []).map((c) => (c?.t === 'link' ? { v: c.v, path: c.path, pageId: c.pageId } : c));

  it('runs a block the page holds over the public pages only, with the view columns only', async () => {
    const { status, body } = await block(pub, ids.home, { source: BLOCK });
    expect(status).toBe(200);
    expect(body.rows.map((r) => r.path)).toEqual(['posts/alpha.md', 'posts/beta.md']);
    expect(body.total).toBe(2);
    const alpha = body.rows[0];
    expect(alpha.canEdit).toBe(false);
    expect(Object.keys(alpha.cells).sort()).toEqual(['description', 'file.backlinks', 'file.links', 'file.name']);
    expect(alpha.cells['file.name']).toEqual({ t: 'link', v: 'Alpha', path: 'posts/alpha.md', pageId: ids.alpha });
    expect(JSON.stringify(body)).not.toContain('do-not-leak');
    expect(JSON.stringify(body)).not.toContain('Draft summary');
  });

  it('keeps a link to a restricted page as text and never counts it as a backlink', async () => {
    const { body } = await block(pub, ids.home, { source: BLOCK });
    const beta = body.rows.find((r) => r.path === 'posts/beta.md')!;
    const links = linkTargets(beta.cells['file.links']);
    expect(links).toEqual([
      { v: 'draft', path: undefined, pageId: undefined },
      { v: 'posts/alpha', path: 'posts/alpha.md', pageId: ids.alpha },
    ]);
    const alpha = body.rows.find((r) => r.path === 'posts/alpha.md')!;
    expect(linkTargets(alpha.cells['file.backlinks']).map((l) => l && 'pageId' in l && l.pageId)).toEqual([ids.beta]);
  });

  it('refuses a block the page does not hold, and a page or space that is not public', async () => {
    const other = BLOCK.replace('file.inFolder("posts")', 'file.hasTag("x")');
    expect((await block(pub, ids.home, { source: other })).status).toBe(404);
    expect((await block(pub, ids.draft, { source: BLOCK })).status).toBe(404);
    expect((await block(priv, ids.privHome, { source: BLOCK })).status).toBe(404);
  });

  it('finds a block inside an MDX component and on a canvas text card as the reading view sends it', async () => {
    for (const pageId of [ids.notes, ids.board]) {
      const { status, body } = await block(pub, pageId, { source: BLOCK });
      expect(status).toBe(200);
      expect(body.rows.map((r) => r.path)).toEqual(['posts/alpha.md', 'posts/beta.md']);
    }
  });

  it('answers 200 rows a call at most and picks the view asked for', async () => {
    const { body } = await block(pub, ids.home, { source: BLOCK, view: 'All', limit: 1000 });
    expect(body.view).toBe('All');
    expect(body.layout).toBe('table');
    expect(body.limit).toBe(200);
  });

  it('runs a public .base page, and 404s a restricted one or a page that is not a base', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/public/spaces/${pub}/pages/${ids.posts}/base?view=Latest` });
    expect(res.statusCode).toBe(200);
    expect((res.json() as BaseQueryResponse).rows.map((r) => r.path)).toEqual(['posts/alpha.md', 'posts/beta.md']);
    expect((await app.inject({ method: 'GET', url: `/api/public/spaces/${pub}/pages/${ids.hiddenBase}/base` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/public/spaces/${pub}/pages/${ids.home}/base` })).statusCode).toBe(404);
  });

  it('opens the pictures that a public base shows as card covers, and no other picture named by a property', async () => {
    const put = async (rel: string, text: string) => {
      const file = path.join(storage.getSpaceDir(pub), rel);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
    };
    for (const name of ['wiki', 'plain', 'closed', 'unlisted', 'hidden']) await put(`pics/${name}.png`, name);
    await put('cards/wiki.md', '---\npicture: "[[wiki.png]]"\n---\n# Wiki\n');
    await put('cards/plain.md', '---\npicture: pics/plain.png\n---\n# Plain\n');
    await put('cards/closed.md', '---\npicture: pics/closed.png\n---\n# Closed\n');
    await put('cards/hidden.md', '---\npicture: pics/hidden.png\nhide: true\n---\n# Hidden by the filter\n');
    await put('elsewhere.md', '---\npicture: pics/unlisted.png\n---\n# Elsewhere\n');
    const cards = 'filters:\n  and:\n    - file.inFolder("cards")\n    - hide != true\nviews:\n  - type: cards\n    name: Gallery\n    image: note.picture\n    order: [file.name]\n';
    await put('Gallery.base', cards);
    await put('gallery.md', `# Gallery\n\n\`\`\`base\n${cards}\`\`\`\n`);
    await storage.scanSpace(pub);
    const id = async (rel: string) => (await storage.getEntryIdByExactPath(pub, rel))!;
    const base = await id('Gallery.base');
    const covers = (rows: BaseQueryResponse['rows']) => Object.fromEntries(rows.map((row) => [path.basename(row.path, '.md'), row.cover!]));
    const open = async (url: string) => (await app.inject(url)).statusCode;

    const shown = covers(((await app.inject(`/api/public/spaces/${pub}/pages/${base}/base`)).json() as BaseQueryResponse).rows);
    expect(Object.keys(shown).sort()).toEqual(['closed', 'plain', 'wiki']);
    for (const url of Object.values(shown)) expect(await open(url)).toBe(200);
    const inline = covers((await block(pub, await id('gallery.md'), { source: cards.replace(/\n$/, '') })).body.rows);
    expect(await open(inline.wiki)).toBe(200);

    await pageAccess.setAccess(owner, (await storage.getEntry(await id('cards/closed.md')))!, 'restricted', []);
    expect(await open(shown.closed)).toBe(404);
    const file = (name: string) => `/files/${pub}/pics/${name}.png`;
    for (const name of ['hidden', 'unlisted']) expect(await open(`${file(name)}?base=${base}`)).toBe(403);
    expect(await open(file('plain'))).toBe(403);
    await pageAccess.setAccess(owner, (await storage.getEntry(base))!, 'restricted', []);
    expect(await open(shown.plain)).toBe(404);
  });

  it('opens no file through a cover that a formula, a guest or the path of a restricted page names', async () => {
    const put = async (rel: string, text: string) => {
      const file = path.join(storage.getSpaceDir(pub), rel);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
    };
    const gallery = (image: string) => `filters:\n  and:\n    - file.inFolder("shelf")\nformulas:\n  pick: '"private/plan.png"'\nviews:\n  - type: cards\n    name: Shelf\n    image: ${image}\n`;
    const page = (name: string, image: string, more = '') => put(`${name}.md`, `# ${name}\n\n\`\`\`base\n${gallery(image)}${more}\`\`\`\n`);
    await put('private/plan.png', 'plan');
    await put('private/shelf.png', 'shelf');
    await put('private/book.pdf', 'book');
    await put('shelf/one.md', '---\npicture: private/shelf.png\nbook: private/book.pdf\n---\n# One\n');
    await page('by-formula', 'formula.pick');
    await page('by-same-name', 'formula.pick', '  - type: cards\n    name: Shelf\n    image: note.picture\n');
    await page('by-property', 'note.picture');
    await page('by-page', 'note.book');
    await storage.scanSpace(pub);
    const id = async (rel: string) => (await storage.getEntryIdByExactPath(pub, rel))!;
    const open = async (file: string, base: string) => (await app.inject(`/files/${pub}/${file}?base=${await id(base)}`)).statusCode;

    expect(await open('private/plan.png', 'by-formula.md')).toBe(403);
    expect(await open('private/plan.png', 'by-same-name.md')).toBe(403);
    expect(await open('private/shelf.png', 'by-property.md')).toBe(200);
    expect(await open('private/book.pdf', 'by-page.md')).toBe(200);
    await pageAccess.setAccess(owner, (await storage.getEntry(await id('private/book.pdf')))!, 'restricted', []);
    expect(await open('private/book.pdf', 'by-page.md')).toBe(403);

    // An edit link lets a guest rewrite the page that holds the base.
    await createShareLink(await id('by-property.md'), owner.id, 'edit', 'https://wiki.example.com');
    expect(await open('private/shelf.png', 'by-property.md')).toBe(403);
  });
});
