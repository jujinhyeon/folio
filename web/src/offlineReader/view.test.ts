// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { protectUnsavedText } from './actions';
import { parseDocumentPath, renderReader } from './view';
import en from './i18n/en.json';

const note = { id: 'p1', space: 'notes', title: 'Travel', markdown: '# Trip\n\nBring **water**.', savedAt: 1234 };

it('lists saved documents at the start URL and opens the selected snapshot read-only', () => {
  const root = document.createElement('main');
  renderReader(root, [note], en, 'en');
  expect(root.querySelector('a[href="/s/notes/p/p1"]')?.textContent).toContain('Travel');
  renderReader(root, note, en, 'en');
  expect(root.querySelector('article strong')?.textContent).toBe('water');
  expect(root.querySelector('textarea, [contenteditable]')).toBeNull();
});

it("shows the document's own leading heading once instead of repeating the title above it", () => {
  const root = document.createElement('main');
  renderReader(root, { ...note, markdown: '# Travel\n\nBring water.' }, en, 'en');
  expect(root.querySelectorAll('h1')).toHaveLength(1);
  expect(root.querySelector('h1 + small.meta')?.textContent).toContain(en.saved);
  renderReader(root, { ...note, markdown: 'No heading here.' }, en, 'en');
  expect(root.querySelector('h1')?.textContent).toBe('Travel');
});

it('keeps titles, frontmatter, embedded media and raw HTML out of an unrelated document view', () => {
  const root = document.createElement('main');
  const content = '---\ntags: [private-tag]\n---\n\nHello ![map](https://example.com/map.png)\n\n<iframe src="https://example.com"></iframe>';
  renderReader(root, { ...note, markdown: content }, en, 'en');
  expect(root.querySelector('img, iframe')).toBeNull();
  expect(root.textContent).toContain('map');
  expect(root.textContent).not.toContain('private-tag');
  renderReader(root, undefined, en, 'en');
  expect(root.textContent).not.toContain('Travel');
  expect(root.textContent).toContain(en.missing);
});

it('reads encoded route segments and treats malformed document links as missing', () => {
  expect(parseDocumentPath('/s/my%20wiki/p/%c3%a9')).toEqual({ space: 'my wiki', id: 'é' });
  expect(parseDocumentPath('/s/my-wiki/p/%xx')).toBeUndefined();
});

it('offers Markdown editing only with edit permission, a revision and no conflict', () => {
  const root = document.createElement('main');
  renderReader(root, { ...note, revision: 'base', editable: false }, en, 'en');
  expect(root.querySelector('.actions button')).toBeNull();
  renderReader(root, { ...note, revision: 'base', editable: true, draft: 'local' }, en, 'en');
  root.querySelector<HTMLButtonElement>('.actions button')?.click();
  expect(root.querySelector('textarea')?.value).toBe('local');
  renderReader(root, { ...note, revision: 'base', editable: true, draft: 'local', conflict: true }, en, 'en');
  expect(root.querySelector('.actions button')).toBeNull();
  expect(root.textContent).toContain(en.conflict);
});

it('keeps unsaved input available to copy when a reader loses edit access', () => {
  const root = document.createElement('main');
  renderReader(root, { ...note, revision: 'base', editable: true }, en, 'en');
  root.querySelector<HTMLButtonElement>('.actions button')!.click();
  const input = root.querySelector('textarea')!;
  input.value = 'Unsaved text';
  protectUnsavedText(input, en);
  expect(input.readOnly).toBe(true);
  expect(input.value).toBe('Unsaved text');
  expect(root.querySelector('.actions button')).toBeNull();
  expect(root.textContent).toContain(en.conflict);
});

it('shows the saved draft for copying after a downgrade even without a conflict flag', () => {
  const root = document.createElement('main');
  renderReader(root, { ...note, editable: false, draft: 'Saved draft' }, en, 'en');
  expect(root.querySelector('textarea')?.value).toBe('Saved draft');
  expect(root.textContent).not.toContain(en.pending);
});

it('lists footnotes under a rule, without a heading or dead links back', () => {
  const root = document.createElement('main');
  renderReader(root, { ...note, markdown: 'Text[^a].\n\n[^a]: The note.\n' }, en, 'en');
  expect(root.querySelector('sup')?.textContent).toBe('1');
  expect(root.querySelector('hr + ol')?.textContent?.trim()).toBe('The note.');
  expect(root.textContent).not.toContain('Footnotes');
});
