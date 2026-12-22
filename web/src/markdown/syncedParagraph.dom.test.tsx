// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { clearEmbedCache } from './EmbedView';
import { Markdown } from './index';
import { link } from './ofm/render';
import { syncedParagraph } from './syncedParagraph';
import { clearPageLinksCache } from './wikilinks';

vi.mock('./Backlinks', () => ({ Backlinks: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearEmbedCache();
  clearPageLinksCache();
});

it('changes a synced copy together with its paragraph on a live page', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/meta')) return Response.json({ links: [link({ linkPath: 'a.md', syntax: 'embed', kind: 'page', targetPageId: 'P', fragment: '^sync-12ab', fragmentKind: 'block', fragmentResolved: true })] });
    if (url.includes('/embed')) return Response.json({ id: 'P', space: 'eng', path: 'a.md', title: 'A', markdown: 'First text' });
    return Response.json({}, { status: 404 });
  }));
  const page = (text: string) => (
    <MemoryRouter>
      <Markdown live markdown={`${text} ^sync-12ab\n\n![[a.md#^sync-12ab]]`} space="eng" pagePath="a.md" pageId="P" />
    </MemoryRouter>
  );
  const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((done) => setTimeout(done, 0)); });
  const { container, rerender } = render(page('First text'));
  await settle();
  const copy = () => container.querySelector('[data-folio-embed] .folio-markdown')?.textContent?.trim();
  expect(copy()).toBe('First text');
  rerender(page('Second text'));
  await settle();
  expect(copy()).toBe('Second text');
});

it('reads one line between blank lines and nothing else', () => {
  expect(syncedParagraph('# A\n\nOne[^1] ^sync-1a\n\n[^1]: Note', '^sync-1a')).toBe('One[^1]\n\n[^1]: Note');
  for (const other of ['- One ^sync-1a', 'Zero\nOne ^sync-1a', 'One ^sync-1a\n\nTwo ^sync-1a', 'One']) expect(syncedParagraph(other, '^sync-1a')).toBeNull();
});
