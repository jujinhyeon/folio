import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadEnv } from '../server/env.js';
import { runMigrations } from './migrate.js';

const LATER = ['073_retired_asset_grants.sql', '074_blog_recalculation.sql'];
const schema = `test_${randomBytes(6).toString('hex')}`;
let admin: Pool;
let pool: Pool;

beforeAll(async () => {
  loadEnv();
  admin = new Pool({ connectionString: process.env.DATABASE_URL });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema},public` });
  // A database of the release before these migrations: the runner takes them for applied.
  await pool.query('CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  await pool.query('INSERT INTO schema_migrations(name) SELECT unnest($1::text[])', [LATER]);
  await runMigrations(pool);
}, 60_000);
afterAll(async () => {
  await pool?.end();
  await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
  await admin.end();
});

it('upgrades a blog: releases a stuck article, keeps published history and the retired pages', async () => {
  const fields = (slug: string, date = '2020-01-01T00:00:00Z') => ({ date, slug, listing: false });
  const page = (id: string, blog: object) => pool.query(
    "INSERT INTO pages_index(id,space_slug,path,kind,title,blog_fields) VALUES ($1,'journal',$1||'.md','doc',$1,$2) ON CONFLICT (id) DO UPDATE SET blog_fields=EXCLUDED.blog_fields", [id, blog]);
  await pool.query("INSERT INTO spaces(slug,name,visibility) VALUES ('journal','Journal','public')");
  await pool.query("INSERT INTO blog_settings(space_slug,undated_ids) VALUES ('journal','{}')");
  await page('published', fields('intro'));
  await page('published', fields('final'));
  await page('holder', fields('news', '2999-01-01T00:00:00Z'));
  await page('waiting', fields('news'));
  await page('holder', fields('other', '2999-01-01T00:00:00Z'));
  await pool.query("INSERT INTO blog_retired_pages(space_slug,page_id) VALUES ('journal','gone')");
  const posts = async () => (await pool.query('SELECT page_id, slug, issue, first_published_at FROM blog_posts ORDER BY page_id')).rows;
  const before = await posts();
  expect(before.find((post) => post.page_id === 'waiting')).toMatchObject({ slug: null, issue: 'slug-conflict' });

  await pool.query('DELETE FROM schema_migrations WHERE name = ANY($1::text[])', [LATER]);
  expect((await runMigrations(pool)).applied).toEqual(LATER);

  const after = await posts();
  expect(after.find((post) => post.page_id === 'waiting')).toMatchObject({ slug: 'news', issue: null, first_published_at: expect.any(Date) });
  expect(after.filter((post) => post.page_id !== 'waiting')).toEqual(before.filter((post) => post.page_id !== 'waiting'));
  expect((await pool.query("SELECT slug FROM blog_post_slugs WHERE page_id='published' ORDER BY slug")).rows).toEqual([{ slug: 'final' }, { slug: 'intro' }]);
  expect((await pool.query('SELECT * FROM blog_retired_pages')).rows).toEqual([{ space_slug: 'journal', page_id: 'gone', path: null, source_hash: null }]);
  expect((await runMigrations(pool)).applied).toEqual([]);
});
