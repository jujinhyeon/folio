// @vitest-environment jsdom
import { inlineMarkdownToPlainText } from '@shared/inlineText';
import { expect, it } from 'vitest';
import en from '../offlineReader/i18n/en.json';
import { renderReader } from '../offlineReader/view';
import { extractHeadings } from './headings';
import { extractNotes } from './notes';
import { renderMarkdownToHtml } from './pipeline';

const markdown = '**단풍(Maple)**은 나무다.';
const expected = '<p><strong>단풍(Maple)</strong>은 나무다.</p>';

it('closes strong emphasis before a Korean particle in reading view', () => {
  expect(renderMarkdownToHtml(markdown, { space: 'notes', pagePath: 'trees.md' })).toBe(expected);
});

it('renders the same emphasis in a saved offline document', () => {
  const root = document.createElement('main');
  renderReader(root, { id: 'p1', space: 'notes', title: 'Trees', markdown, savedAt: 1234 }, en, 'en');
  expect(root.querySelector('article')?.innerHTML).toBe(expected);
});

it('names a heading and a note in the panels, and a page in the tree, as the page shows them', () => {
  expect(extractHeadings('## ' + markdown)).toEqual([{ level: 2, text: '단풍(Maple)은 나무다.', slug: '단풍maple은-나무다' }]);
  expect(extractNotes('> [!note]\n> ' + markdown)[0].text).toBe('단풍(Maple)은 나무다.');
  expect(inlineMarkdownToPlainText(markdown)).toBe('단풍(Maple)은 나무다.');
});
