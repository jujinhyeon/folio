import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  configureBlogPublishing,
  findPostBySlug,
  indexBlogFields,
  parseBlogFields,
  postIssue,
  postMetadata,
  publicPostSlugs,
  recordDuePublications,
} from './blogPublishing.js';
import { visiblePagesSql } from './accessSql.js';
import { findPublicMovedPage, isPublicPage, publicReadablePageIds } from './publicSites.js';
import { query, queryOne } from './db/pool.js';
import {
  createPage,
  createSpace,
  deletePage,
  deleteSpace,
  getEntry,
  getSpaceDir,
  movePage,
  patchEntryContent,
  rewriteDocFrontmatter,
  scanSpace,
  setSpaceRootPathCache,
  writeDocBody,
} from './storage.js';
import { createUser, setMembership } from './auth/store.js';
import { restoreTrashItem } from './trash/service.js';
import { readPageProperties, updatePageProperties } from './properties.js';
import { allowDelete, deleteTestSpace, setUpTestSchema } from './db/testSchema.js';

const space = 'journal';
const date = '2020-02-29T09:00:00+09:00';
const baseBlock = '\n```base\nviews:\n  - type: list\n```\n';
function fields(yaml: string, body = 'body') {
  return parseBlogFields('---\n' + yaml + '\n---\n' + body);
}

it('requires a real calendar date with a timezone and a YAML boolean for published', () => {
  expect(fields('date: ' + date).date).toBe('2020-02-29T00:00:00.000Z');
  for (const invalid of ['2020-02-29', '2020-02-29T09:00:00', '2021-02-29T09:00:00Z', 'null', 'now']) {
    expect(fields('date: ' + invalid).issue).toBe('date');
  }
  expect(fields('published: "false"').issue).toBe('published');
  expect(fields('defaults: &defaults {published: false, date: ' + date + '}\n<<: *defaults')).toMatchObject({
    published: false,
    date: '2020-02-29T00:00:00.000Z',
  });
  expect(fields('slug: ../hidden').issue).toBe('slug');
});

it('marks a document that holds a base block as a listing, with or without front matter', () => {
  expect(parseBlogFields('# Topic\n' + baseBlock).listing).toBe(true);
  expect(fields('date: ' + date, '# Topic\n' + baseBlock)).toMatchObject({ listing: true, date: '2020-02-29T00:00:00.000Z' });
  expect(fields('toc: false').listing).toBe(false);
  expect(parseBlogFields('# Topic\n\n```js\nconst base = 1;\n```\n').listing).toBe(false);
});

describe('blog publication policy', () => {
  let clean: () => Promise<void>;
  beforeAll(async () => {
    clean = await setUpTestSchema();
    await query("INSERT INTO spaces(slug,name,visibility) VALUES ($1,$1,'public')", [space]);
    await configureBlogPublishing(space, ['import']);
  });
  afterAll(async () => {
    await clean?.();
  });

  async function page(id: string, path: string, yaml: string, body?: string) {
    await query(
      `INSERT INTO pages_index(id,space_slug,path,kind,title,blog_fields)
      VALUES ($1,$2,$3,'doc',$1,$4) ON CONFLICT (id) DO UPDATE SET blog_fields=EXCLUDED.blog_fields, path=EXCLUDED.path`,
      [id, space, path, fields(yaml, body)],
    );
  }
  async function history(id: string) {
    return queryOne<{ first_published_at: Date | null; ready_at: Date | null }>(
      'SELECT first_published_at,ready_at FROM blog_posts WHERE space_slug=$1 AND page_id=$2',
      [space, id],
    );
  }
  it('tracks a first release independently of backdated metadata, and preserves slugs on moves and republication', async () => {
    await page('one', 'topic/first.md', 'date: ' + date + '\npublished: false');
    expect(await publicPostSlugs(space)).not.toHaveProperty('one');
    await page('one', 'topic/renamed.md', 'date: ' + date);
    const first = (await history('one'))?.first_published_at;
    expect(first).toBeInstanceOf(Date);
    expect(first!.getTime()).toBeGreaterThan(Date.parse(date));
    expect((await publicPostSlugs(space)).one).toBe('renamed');
    await page('one', 'new/location.md', 'date: ' + date + '\nslug: final');
    expect(await findPostBySlug(space, 'renamed')).toEqual({ id: 'one', slug: 'final' });
    await page('one', 'new/location.md', 'date: ' + date + '\npublished: false');
    expect(await publicPostSlugs(space)).not.toHaveProperty('one');
    await page('one', 'new/location.md', 'date: ' + date);
    expect((await publicPostSlugs(space)).one).toBe('final');
    expect((await history('one'))?.first_published_at).toEqual(first);
    await page('conflict', 'other.md', 'date: ' + date + '\nslug: renamed');
    expect(await postIssue(space, 'conflict')).toBe('slug-conflict');
    expect(await publicPostSlugs(space)).not.toHaveProperty('conflict');
  });
  it('publishes the article that waits for a slug once the other page gives it up', async () => {
    await page('holder', 'holder.md', 'date: 2999-01-01T00:00:00Z\nslug: news');
    await page('waiting', 'waiting.md', 'date: ' + date + '\nslug: news');
    expect(await postIssue(space, 'waiting')).toBe('slug-conflict');
    await page('holder', 'holder.md', 'date: 2999-01-01T00:00:00Z\nslug: other');
    expect((await publicPostSlugs(space)).waiting).toBe('news');
    await page('holder', 'holder.md', 'date: 2999-01-01T00:00:00Z\nslug: plan');
    await page('early', 'early.md', 'date: ' + date + '\nslug: plan');
    await query("DELETE FROM pages_index WHERE id='holder'");
    expect((await publicPostSlugs(space)).early).toBe('plan');
  });
  it('recalculates only what a move or a removal can change, once per transaction', async () => {
    const site = 'recalculation';
    await query("INSERT INTO spaces(slug,name,visibility) VALUES ($1,$1,'public')", [site]);
    await configureBlogPublishing(site, []);
    for (const id of ['r1', 'r2', 'r3', 'r4', 'r5']) {
      await query("INSERT INTO pages_index(id,space_slug,path,kind,title,blog_fields) VALUES ($1,$2,$3,'doc',$1,$4)", [id, site, 'old/' + id + '.md', fields('date: ' + date)]);
    }
    await query('CREATE TABLE recalculated (page_id text)');
    await query(`CREATE FUNCTION note_recalculation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO recalculated VALUES (NEW.page_id); RETURN NULL; END $$`);
    await query('CREATE TRIGGER note_recalculation AFTER UPDATE ON blog_posts FOR EACH ROW EXECUTE FUNCTION note_recalculation()');
    const recalculated = async (sql: string) => {
      await query('DELETE FROM recalculated');
      await query(sql, [site]);
      return (await query<{ page_id: string }>('SELECT page_id FROM recalculated ORDER BY page_id')).map((row) => row.page_id);
    };
    try {
      expect(await recalculated("UPDATE pages_index SET path='new/r1.md' WHERE id='r1' AND space_slug=$1")).toEqual(['r1']);
      expect(await recalculated("DELETE FROM pages_index WHERE id IN ('r1','r2','r3') AND space_slug=$1")).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
      const owner = await queryOne<{ id: string }>("INSERT INTO users(email,name,password_hash,username) VALUES ('mover@example.com','Mover','x','mover') RETURNING id");
      await query("INSERT INTO pages_index(id,space_slug,path,kind,title,blog_fields) VALUES ('section',$1,'private.md','doc','Section',$2)", [site, fields('')]);
      await query("INSERT INTO page_access(page_id,owner_id) VALUES ('section',$1)", [owner!.id]);
      await query("UPDATE pages_index SET path='old.md' WHERE id='section'");
      expect(await publicPostSlugs(site)).toEqual({});
      await query("UPDATE pages_index SET path='private.md' WHERE id='section'");
      expect(await publicPostSlugs(site)).toEqual({ r4: 'r4', r5: 'r5' });
    } finally {
      await query('DROP TRIGGER note_recalculation ON blog_posts');
      await query('DELETE FROM spaces WHERE slug=$1', [site]);
    }
  });
  it('keeps imported history unknown and exempts only a missing date', async () => {
    await page('import', 'old.md', 'toc: false');
    expect((await publicPostSlugs(space)).import).toBe('old');
    expect(await postMetadata(space, 'import')).toEqual({ date: null, toc: false });
    expect((await history('import'))?.first_published_at).toBeNull();
    await page('import', 'old.md', 'date: null');
    expect(await publicPostSlugs(space)).not.toHaveProperty('import');
    await page('new', 'new.md', 'toc: true');
    expect(await postIssue(space, 'new')).toBe('date');
  });
  it('serves a page that lists others with a base without a date, and makes it a post once it has one', async () => {
    await page('topic', 'topic.md', 'toc: true', '# Topic\n' + baseBlock);
    expect((await publicReadablePageIds(space)).has('topic')).toBe(true);
    expect(await publicPostSlugs(space)).not.toHaveProperty('topic');
    expect(await postIssue(space, 'topic')).toBeUndefined();
    await page('topic', 'topic.md', 'date: ' + date, '# Topic\n' + baseBlock);
    expect((await publicPostSlugs(space)).topic).toBe('topic');
    expect(await postMetadata(space, 'topic')).toEqual({ date: '2020-02-29T00:00:00.000Z', toc: true });
    await page('plain', 'plain.md', 'toc: true');
    expect((await publicReadablePageIds(space)).has('plain')).toBe(false);
  });
  it('withdraws a listing page with published: false, and hides one whose date is invalid', async () => {
    await page('withdrawn', 'withdrawn.md', 'published: false', '# Withdrawn\n' + baseBlock);
    expect((await publicReadablePageIds(space)).has('withdrawn')).toBe(false);
    expect(await postIssue(space, 'withdrawn')).toBeUndefined();
    await page('typo', 'typo.md', 'date: 2020-02-30T09:00:00+09:00', '# Typo\n' + baseBlock);
    expect((await publicReadablePageIds(space)).has('typo')).toBe(false);
    expect(await postIssue(space, 'typo')).toBe('date');
  });
  it('publishes at the due time without a request, and starts the clock only when access permits it', async () => {
    const when = new Date(Date.now() + 350);
    await page('scheduled', 'scheduled.md', 'date: ' + when.toISOString());
    expect((await history('scheduled'))?.first_published_at).toBeNull();
    await query('SELECT pg_sleep_until($1)', [when]);
    await recordDuePublications();
    expect((await history('scheduled'))?.first_published_at).toEqual(when);
    await query("UPDATE spaces SET visibility='private' WHERE slug=$1", [space]);
    await page('private', 'private.md', 'date: ' + date);
    expect((await history('private'))?.first_published_at).toBeNull();
    await query("UPDATE spaces SET visibility='public' WHERE slug=$1", [space]);
    expect((await history('private'))?.first_published_at).toBeInstanceOf(Date);
  });
  it('installs policy before the space exists and drops publication history when the space is removed', async () => {
    const fresh = 'new-site';
    await configureBlogPublishing(fresh, []);
    await query("INSERT INTO spaces(slug,name,visibility) VALUES ($1,$1,'public')", [fresh]);
    async function insertPage(id: string, raw: string) {
      await query("INSERT INTO pages_index(id,space_slug,path,kind,title,blog_fields) VALUES ($1,$2,'topic.md','doc',$1,$3)", [
        id,
        fresh,
        fields(raw),
      ]);
    }
    await insertPage('draft-in-new-space', '');
    expect(await publicReadablePageIds(fresh)).toEqual(new Set());
    await query("UPDATE pages_index SET blog_fields=$1 WHERE id='draft-in-new-space'", [fields('date: ' + date)]);
    expect(await publicPostSlugs(fresh)).toEqual({ 'draft-in-new-space': 'topic' });
    await query('DELETE FROM spaces WHERE slug=$1', [fresh]);
    await query("INSERT INTO spaces(slug,name,visibility) VALUES ($1,$1,'public')", [fresh]);
    await insertPage('new-owner', 'date: ' + date);
    expect(await publicPostSlugs(fresh)).toEqual({ 'new-owner': 'topic' });
  });
  it('applies inherited access to individual pages, collection reads and the first publication record', async () => {
    const owner = await queryOne<{ id: string }>(
      "INSERT INTO users(email,name,password_hash,username) VALUES ('author@example.com','Author','x','author') RETURNING id",
    );
    await page('parent', 'section.md', '');
    await query("INSERT INTO page_access(page_id,owner_id) VALUES ('parent',$1)", [owner!.id]);
    await page('child', 'section/child.md', 'date: ' + date);
    const entry = { id: 'child', space, relPath: 'section/child.md' };
    expect(await isPublicPage(entry)).toBe(false);
    expect((await publicReadablePageIds(space)).has(entry.id)).toBe(false);
    const params: unknown[] = [];
    const sql = visiblePagesSql('p', { kind: 'public', space }, params);
    expect(await query(`SELECT p.id FROM pages_index p WHERE p.id='child' AND ${sql}`, params)).toEqual([]);
    expect((await history('child'))?.first_published_at).toBeNull();
    await query("DELETE FROM page_access WHERE page_id='parent'");
    expect(await isPublicPage(entry)).toBe(true);
    const first = (await history('child'))?.first_published_at;
    expect(first).toBeInstanceOf(Date);
    await page('child', 'section/child.md', 'date: ' + date + '\npublished: false');
    expect(await isPublicPage(entry)).toBe(false);
    expect(await query(`SELECT p.id FROM pages_index p WHERE p.id='child' AND ${sql}`, params)).toEqual([]);
    expect(await findPostBySlug(space, 'child')).toBeUndefined();
  });
  it('gives a concurrent slug claim to one page and keeps a draft filename editable until the release', async () => {
    await Promise.all(['left', 'right'].map((id) => page(id, id + '.md', 'date: ' + date + '\nslug: shared')));
    const slugs = await publicPostSlugs(space);
    const visible = ['left', 'right'].filter((id) => slugs[id] === 'shared');
    expect(visible).toHaveLength(1);
    expect(await postIssue(space, visible[0] === 'left' ? 'right' : 'left')).toBe('slug-conflict');
    await page('pending', 'initial-name.md', 'date: 2099-01-01T00:00:00Z');
    await page('pending', 'next-name.md', 'date: ' + date);
    expect((await publicPostSlugs(space)).pending).toBe('next-name');
    expect(await findPostBySlug(space, 'initial-name')).toBeUndefined();
  });
  it('lists a page once its body holds a base block, and re-reads pages indexed before listings existed', async () => {
    const native = await createSpace('Publication Listing Test', null, { starterTemplates: false });
    vi.stubEnv('FOLIO_BLOG_SPACE', native.slug);
    try {
      await configureBlogPublishing(native.slug, []);
      await query("UPDATE spaces SET visibility='public' WHERE slug=$1", [native.slug]);
      const topic = await createPage({ space: native.slug, parentPath: '', title: 'Topic', kind: 'doc' });
      const entry = (await getEntry(topic.id))!;
      expect(await isPublicPage(entry)).toBe(false);
      await writeDocBody(topic.id, '# Topic\n' + baseBlock);
      expect(await isPublicPage(entry)).toBe(true);
      await scanSpace(native.slug);
      const olderRelease = () => query("UPDATE pages_index SET blog_fields = blog_fields - 'listing' WHERE id=$1", [topic.id]);
      await olderRelease();
      expect(await isPublicPage(entry)).toBe(false);
      await indexBlogFields(native.slug);
      expect(await isPublicPage(entry)).toBe(true);
      await olderRelease();
      await scanSpace(native.slug);
      expect(await isPublicPage(entry)).toBe(true);

      const live = await createPage({ space: native.slug, parentPath: '', title: 'Live', kind: 'doc' });
      const liveEntry = (await getEntry(live.id))!;
      await patchEntryContent(liveEntry, '# Live\n' + baseBlock);
      expect(await isPublicPage(liveEntry)).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      await deleteTestSpace(native.slug);
    }
  });
  it('reads a base block inside MDX markup of an .mdx page as a listing on every path that indexes the page', async () => {
    const site = (await createSpace('Publication MDX Listing Test', null, { starterTemplates: false })).slug;
    vi.stubEnv('FOLIO_BLOG_SPACE', site);
    try {
      await query("UPDATE spaces SET light_footprint=true, visibility='public' WHERE slug=$1", [site]);
      await setSpaceRootPathCache(site, '', true);
      await configureBlogPublishing(site, []);
      const nested = '\n<Note>\n' + baseBlock.trim().split('\n').map((line) => '    ' + line).join('\n') + '\n</Note>\n';
      expect(parseBlogFields('# Topic\n' + nested).listing).toBe(false);
      expect(parseBlogFields('# Topic\n' + nested, true).listing).toBe(true);

      await fs.writeFile(path.join(getSpaceDir(site), 'topic.mdx'), '# Topic\n' + nested);
      await scanSpace(site);
      const id = 'doc-' + createHash('sha1').update(site + '\0topic.mdx').digest('hex').slice(0, 24);
      const entry = (await getEntry(id))!;
      expect(await isPublicPage(entry)).toBe(true);

      await patchEntryContent(entry, '# Edited topic\n' + nested);
      expect(await isPublicPage(entry)).toBe(true);

      await rewriteDocFrontmatter(id, (raw) => '---\nowner: someone\n---\n' + raw, { preserveContentTime: () => true });
      expect(await isPublicPage(entry)).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      await deleteTestSpace(site);
    }
  });
  it('indexes property edits from the repository before the next public read', async () => {
    const native = await createSpace('Publication Property Test', null, { starterTemplates: false });
    vi.stubEnv('FOLIO_BLOG_SPACE', native.slug);
    try {
      await configureBlogPublishing(native.slug, []);
      await query("UPDATE spaces SET visibility='public' WHERE slug=$1", [native.slug]);
      const post = await createPage({ space: native.slug, parentPath: '', title: 'First article', kind: 'doc' });
      const entry = (await getEntry(post.id))!;
      expect(await isPublicPage(entry)).toBe(false);
      await updatePageProperties(post.id, { properties: { date, toc: false, slug: 'intro' } }, true);
      expect(await publicPostSlugs(native.slug)).toEqual({ [post.id]: 'intro' });
      expect(await postMetadata(native.slug, post.id)).toEqual({ date: '2020-02-29T00:00:00.000Z', toc: false });
      await updatePageProperties(post.id, { properties: { date, published: false } }, true);
      await writeDocBody(post.id, '# Next edit\n');
      expect(await isPublicPage(entry)).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      await deleteTestSpace(native.slug);
    }
  });
  it('preserves the filename after removing its final extension and reserves Markdown export routes', async () => {
    for (const [id, name] of [
      ['with-case', 'API_Notes'],
      ['with-dash', 'api-notes'],
      ['unicode', '한글 제목 #1? (100%)'],
      ['with-dot', 'manual.v2'],
      ['encoded', 'literal%2Fname'],
      ['with-space', 'a b'],
    ]) {
      await page(id, 'docs/' + name + '.md', 'date: ' + date);
      expect(await findPostBySlug(space, name)).toEqual({ id, slug: name });
    }
    for (const [id, name] of [
      ['dot', '.'],
      ['two-dots', '..'],
      ['format', 'article.md'],
      ['backslash', 'a\\b'],
    ]) {
      await page(id, 'docs/' + name + '.md', 'date: ' + date);
      expect(await postIssue(space, id)).toBe('slug');
      expect(await publicPostSlugs(space)).not.toHaveProperty(id);
    }
    await page('same-name', 'other/API_Notes.md', 'date: ' + date);
    expect(await postIssue(space, 'same-name')).toBe('slug-conflict');
  });
  it('binds initial light documents, preserves moves and trash restores, and retires IDs of files removed by a scan', async () => {
    const owner = await createUser({ name: 'Author', email: 'journal-editor@example.com', passwordHash: 'x', isAdmin: false });
    const site = (await createSpace('Light blog identity test', owner.id, { starterTemplates: false })).slug;
    await setMembership(site, owner.id, 'admin');
    vi.stubEnv('FOLIO_BLOG_SPACE', site);
    try {
      await query("UPDATE spaces SET light_footprint=true, visibility='public' WHERE slug=$1", [site]);
      await setSpaceRootPathCache(site, '', true);
      const root = getSpaceDir(site);
      const pathId = (filename: string) =>
        'doc-' +
        createHash('sha1')
          .update(site + '\0' + filename)
          .digest('hex')
          .slice(0, 24);
      const old = pathId('article.md');
      const nav = pathId('section.md');
      await configureBlogPublishing(site, [old]);
      await fs.writeFile(path.join(root, 'section.md'), '# Section\n' + baseBlock);
      await fs.writeFile(path.join(root, 'article.md'), '# Imported article\n');
      await scanSpace(site);
      expect((await publicPostSlugs(site))[old]).toBe('article');
      expect((await publicReadablePageIds(site)).has(nav)).toBe(true);

      await fs.rename(path.join(root, 'article.md'), path.join(root, 'renamed.md'));
      await scanSpace(site);
      expect((await getEntry(old))?.relPath).toBe('renamed.md');
      await fs.rename(path.join(root, 'renamed.md'), path.join(root, 'article.md'));
      await scanSpace(site);
      await movePage(old, 'archive');
      expect((await getEntry(old))?.relPath).toBe('archive/article.md');
      await deletePage(old, owner.id, allowDelete);
      const trash = await queryOne<{ id: string }>('SELECT id FROM trash_items WHERE space_slug=$1 AND page_id=$2', [site, old]);
      await restoreTrashItem(owner, trash!.id, false);
      expect((await publicPostSlugs(site))[old]).toBe('article');
      await movePage(old, '');
      await fs.unlink(path.join(root, 'article.md'));
      await fs.unlink(path.join(root, 'section.md'));
      await scanSpace(site);
      expect(await getEntry(old)).toBeUndefined();
      await fs.writeFile(path.join(root, 'article.md'), '# An unrelated draft\n');
      await fs.writeFile(path.join(root, 'section.md'), '# Another unrelated draft\n');
      await scanSpace(site);
      const rows = await query<{ id: string; path: string }>(
        "SELECT id,path FROM pages_index WHERE space_slug=$1 AND path IN ('article.md','section.md')",
        [site],
      );
      expect(rows).toHaveLength(2);
      const article = rows.find((row) => row.path === 'article.md')!.id;
      expect(article).not.toBe(old);
      expect(rows.map((row) => row.id)).not.toContain(nav);
      for (const row of rows) expect(await postIssue(site, row.id)).toBe('date');
      await updatePageProperties(article, { properties: { date, slug: 'replacement' } }, true);
      expect(await findPostBySlug(site, 'replacement')).toEqual({ id: article, slug: 'replacement' });
      expect(await findPostBySlug(site, 'article')).toBeUndefined();
      expect(await findPublicMovedPage({ slug: site }, old)).toBeUndefined();
      expect(await getEntry(nav)).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
      await deleteTestSpace(site);
    }
  });
  it('gives an article its light identity back after a revert or an edited rename, and never takes the slug of a live or trashed page', async () => {
    const owner = await createUser({ name: 'Editor', email: 'light-editor@example.com', passwordHash: 'x', isAdmin: false });
    const site = (await createSpace('Returning blog articles', owner.id, { starterTemplates: false })).slug;
    vi.stubEnv('FOLIO_BLOG_SPACE', site);
    try {
      await query("UPDATE spaces SET light_footprint=true, visibility='public' WHERE slug=$1", [site]);
      await setSpaceRootPathCache(site, '', true);
      await configureBlogPublishing(site, []);
      const file = (name: string) => path.join(getSpaceDir(site), name);
      const idAt = async (name: string) => (await queryOne<{ id: string }>('SELECT id FROM pages_index WHERE space_slug=$1 AND path=$2', [site, name]))!.id;
      const published = async (id: string) => (await queryOne<{ at: Date }>('SELECT first_published_at AS at FROM blog_posts WHERE space_slug=$1 AND page_id=$2', [site, id]))!.at;

      const plain = '---\ndate: ' + date + '\n---\n# Hello\n';
      await fs.writeFile(file('hello.md'), plain);
      await scanSpace(site);
      const hello = (await findPostBySlug(site, 'hello'))!;
      const first = await published(hello.id);
      await fs.unlink(file('hello.md'));
      await scanSpace(site);
      expect(await findPostBySlug(site, 'hello')).toBeUndefined();
      await fs.writeFile(file('hello.md'), plain);
      await scanSpace(site);
      expect(await findPostBySlug(site, 'hello')).toEqual(hello);
      expect(await published(hello.id)).toEqual(first);

      const fixed = '---\ndate: ' + date + '\nslug: fixed\n---\n# Fixed\n';
      await fs.writeFile(file('one.md'), fixed);
      await scanSpace(site);
      const one = (await findPostBySlug(site, 'fixed'))!;
      await fs.unlink(file('one.md'));
      await fs.writeFile(file('two.md'), fixed + 'More.\n');
      await scanSpace(site);
      expect(await idAt('two.md')).toBe(one.id);
      await fs.unlink(file('two.md'));
      await scanSpace(site);
      await fs.writeFile(file('three.md'), fixed + 'Later.\n');
      await scanSpace(site);
      expect(await findPostBySlug(site, 'fixed')).toEqual(one);

      await fs.writeFile(file('rival.md'), fixed + 'Rival.\n');
      await scanSpace(site);
      expect(await postIssue(site, await idAt('rival.md'))).toBe('slug-conflict');
      expect(await findPostBySlug(site, 'fixed')).toEqual(one);
      await deletePage(one.id, owner.id, allowDelete);
      await fs.writeFile(file('later.md'), fixed + 'Later.\n');
      await scanSpace(site);
      expect(await idAt('later.md')).not.toBe(one.id);
      expect(await postIssue(site, await idAt('later.md'))).toBe('slug-conflict');
    } finally {
      vi.unstubAllEnvs();
      await deleteTestSpace(site);
    }
  });
  it('keeps the addresses and first publication of a blog space through the trash', async () => {
    const owner = await createUser({ name: 'Admin', email: 'blog-admin@example.com', passwordHash: 'x', isAdmin: true });
    const site = (await createSpace('Trashed blog', owner.id, { starterTemplates: false })).slug;
    await setMembership(site, owner.id, 'admin');
    vi.stubEnv('FOLIO_BLOG_SPACE', site);
    try {
      await configureBlogPublishing(site, []);
      await query("UPDATE spaces SET visibility='public' WHERE slug=$1", [site]);
      const post = await createPage({ space: site, parentPath: '', title: 'First article', kind: 'doc' });
      await updatePageProperties(post.id, { properties: { date } }, true);
      await updatePageProperties(post.id, { properties: { date, slug: 'second' } }, true);
      await query("INSERT INTO blog_retired_pages(space_slug,page_id,path,source_hash) VALUES ($1,'gone','gone.md','hash')", [site]);
      const state = async () => ({
        posts: await query('SELECT page_id, slug, issue, first_published_at, legacy FROM blog_posts WHERE space_slug=$1 ORDER BY page_id', [site]),
        slugs: await query('SELECT slug, page_id FROM blog_post_slugs WHERE space_slug=$1 ORDER BY slug', [site]),
        retired: await query('SELECT page_id, path, source_hash FROM blog_retired_pages WHERE space_slug=$1', [site]),
      });
      const before = await state();
      expect(before.slugs).toHaveLength(2);
      await deleteSpace(site, owner.id);
      expect(await state()).toEqual({ posts: [], slugs: [], retired: [] });
      const trash = await queryOne<{ id: string }>("SELECT id FROM trash_items WHERE kind='space' AND space_slug=$1", [site]);
      await restoreTrashItem(owner, trash!.id, false);
      expect(await state()).toEqual(before);
      expect(await findPostBySlug(site, 'first-article')).toEqual({ id: post.id, slug: 'second' });
    } finally {
      vi.unstubAllEnvs();
      await deleteTestSpace(site);
    }
  });
  it('shows the publication date with its UTC offset, and stays published when an edit keeps one', async () => {
    const site = (await createSpace('Publication date', null, { starterTemplates: false })).slug;
    vi.stubEnv('FOLIO_BLOG_SPACE', site);
    try {
      await configureBlogPublishing(site, []);
      await query("UPDATE spaces SET visibility='public' WHERE slug=$1", [site]);
      const post = await createPage({ space: site, parentPath: '', title: 'Dated', kind: 'doc' });
      const entry = (await getEntry(post.id))!;
      const raw = await fs.readFile(entry.absPath, 'utf8');
      await fs.writeFile(entry.absPath, raw.replace(/\n---\n/, '\ndate: ' + date + '\ndue: 2020-02-29\n---\n'));
      await scanSpace(site);
      const shown = await readPageProperties(entry, true);
      expect(shown).toMatchObject({ properties: { date, due: '2020-02-29' }, types: { date: 'datetime', due: 'date' }, offsetDates: ['date'] });
      const { response } = await updatePageProperties(post.id, { properties: { ...shown.properties, date: '2020-03-01T09:00:00+09:00' }, etag: shown.etag! }, true);
      expect(response.properties.date).toBe('2020-03-01T09:00:00+09:00');
      expect(await fs.readFile(entry.absPath, 'utf8')).toContain('\ndate: 2020-03-01T09:00:00+09:00\ndue: 2020-02-29\n');
      expect(await postIssue(site, post.id)).toBeUndefined();
      expect((await publicPostSlugs(site))[post.id]).toBe('dated');
    } finally {
      vi.unstubAllEnvs();
      await deleteTestSpace(site);
    }
  });
  it('requires matching source bytes to carry a light post identity across an external rename in a single scan', async () => {
    const site = (await createSpace('External blog rename test', null, { starterTemplates: false })).slug;
    vi.stubEnv('FOLIO_BLOG_SPACE', site);
    try {
      await query("UPDATE spaces SET light_footprint=true, visibility='public' WHERE slug=$1", [site]);
      await setSpaceRootPathCache(site, '', true);
      const root = getSpaceDir(site);
      await configureBlogPublishing(site, []);
      const first = '---\ndate: ' + date + '\n---\n# First\n';
      const other = first.replace('First', 'Other');
      expect(Buffer.byteLength(first)).toBe(Buffer.byteLength(other));
      await fs.writeFile(path.join(root, 'original.md'), first);
      await scanSpace(site);
      const original = (await findPostBySlug(site, 'original'))!.id;
      const broken = first.replace('date: ', 'date: [');
      await fs.writeFile(path.join(root, 'original.md'), broken);
      await scanSpace(site);
      expect(await findPostBySlug(site, 'original')).toBeUndefined();
      await fs.rename(path.join(root, 'original.md'), path.join(root, 'moved.md'));
      await scanSpace(site);
      expect((await getEntry(original))?.relPath).toBe('moved.md');
      expect(await postIssue(site, original)).toBe('date');
      await fs.writeFile(path.join(root, 'moved.md'), first);
      await scanSpace(site);
      expect((await findPostBySlug(site, 'original'))?.id).toBe(original);
      await fs.unlink(path.join(root, 'moved.md'));
      await fs.writeFile(path.join(root, 'replacement.md'), other);
      await scanSpace(site);
      const replacement = await queryOne<{ id: string }>("SELECT id FROM pages_index WHERE space_slug=$1 AND path='replacement.md'", [site]);
      expect(replacement?.id).toBeDefined();
      expect(replacement!.id).not.toBe(original);
      expect(await findPostBySlug(site, 'original')).toBeUndefined();
      expect(await findPostBySlug(site, 'replacement')).toEqual({ id: replacement!.id, slug: 'replacement' });
    } finally {
      vi.unstubAllEnvs();
      await deleteTestSpace(site);
    }
  });
});
