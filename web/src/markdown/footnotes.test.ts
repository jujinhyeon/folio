// @vitest-environment jsdom
import { expect, it } from 'vitest';
import './i18n/register';
import { ReadingDocument } from './readingDocument';

const options = { space: 'example', pagePath: 'page.md' };
const DIAGRAM = '```mermaid\ngraph TD; A-->B\n```';
const BASE = '```base\nviews: []\n```';
const FORM = '::form{id="11111111-1111-4111-8111-111111111111"}';

/** The page as a reader gets it: an `<hr>` for each block that is drawn apart. */
function draw(markdown: string, doc = new ReadingDocument(false)): HTMLElement {
  const root = document.createElement('div');
  for (const region of doc.render(markdown, false, options)) {
    if (region.type !== 'html') root.append(document.createElement('hr'));
    else root.insertAdjacentHTML('beforeend', region.innerHtmlProp.__html);
  }
  return root;
}
const marks = (root: Element) => Array.from(root.querySelectorAll('[data-footnote-ref]'), (mark) => mark.textContent);
const notes = (root: Element) => Array.from(root.querySelectorAll('section[data-footnotes] > ol > li'), (note) => note.textContent!.replace(/\s+/g, ' ').trim());

it.each([['a diagram', DIAGRAM], ['a base', BASE], ['a page tree', '::pagetree'], ['a form', FORM]])('numbers marks and notes across %s and lists the notes after it', (_, island) => {
  const root = draw(`[^b]: Second note.\n\nOne[^a] two[^b].\n\n${island}\n\nThree[^b] four[^none].\n\n[^a]: First note.\n[^unused]: Nobody points here.\n\n${island}`);
  expect(root.querySelectorAll('hr')).toHaveLength(2);
  expect(marks(root)).toEqual(['1', '2', '2']);
  expect(notes(root)).toEqual(['First note. ↩', 'Second note. ↩ ↩2']);
  expect(root.textContent).toContain('four[^none].');
  expect(root.lastElementChild!.matches('section[data-footnotes]')).toBe(true);
  expect(root.querySelectorAll('section[data-footnotes]')).toHaveLength(1);
});

it('links each mark to its note and each arrow back to its mark', () => {
  const root = draw(`One[^a] and again[^a].\n\n${DIAGRAM}\n\n[^a]: See also.[^b]\n[^b]: The other.`);
  // The sanitizer prefixes ids once more than hrefs.
  const target = (link: Element) => root.querySelector(`[id="user-content-${link.getAttribute('href')!.slice(1)}"]`);
  const refs = Array.from(root.querySelectorAll('[data-footnote-ref]'));
  expect(refs.map((ref) => target(ref)?.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['See also.2 ↩ ↩2', 'See also.2 ↩ ↩2', 'The other. ↩']);
  expect(Array.from(root.querySelectorAll('[data-footnote-backref]'), (back) => refs.indexOf(target(back)!))).toEqual([0, 1, 2]);
});

it('keeps the notes out of the section they are written in, and the page numbering in the order of the source', () => {
  const root = draw(`## Part\n\nText.[^a]\n\n[^a]: TODO first\n\nTODO second\n\n${DIAGRAM}\n\n## Next`);
  expect(root.querySelector('.folio-collapsible-stub')!.textContent).toBe('2 hidden blocks');
  expect(root.querySelector('section [data-todo-index]')!.getAttribute('data-todo-index')).toBe('0');
  expect(Array.from(root.querySelectorAll('.folio-collapsible h2'), (heading) => heading.id)).toEqual(['user-content-part', 'user-content-next']);
});

it('draws a page that is edited live as it draws the page anew', () => {
  const live = new ReadingDocument(true);
  const filler = Array.from({ length: 12 }, (_, i) => `## Section ${i}\n\nWords[^a] and[^b].`).join('\n\n');
  const steps = [
    `${filler}\n\n${DIAGRAM}\n\n[^a]: Note a.`,
    `${filler}\n\n${DIAGRAM}\n\n[^a]: Note a.\n[^b]: Note b.`,
    `First[^b].\n\n${filler}\n\n${DIAGRAM}\n\n[^a]: Note a.\n[^b]: Note b.`,
    `First[^b].\n\n${filler}\n\n${DIAGRAM}\n\n[^b]: Note b, changed.[^c]\n\n::pagetree\n\n[^c]: Note c.`,
    `${filler}\n\n${DIAGRAM}`,
  ];
  // Text between blocks differs with the regions a page is cut into.
  const blocks = (root: Element) => root.innerHTML.replace(/>\n+/g, '>').replace(/\n+</g, '<');
  for (const markdown of steps) {
    const drawn = blocks(draw(markdown, live));
    expect(drawn).toBe(blocks(draw(markdown, new ReadingDocument(true))));
    expect(drawn).toBe(blocks(draw(markdown)));
  }
});
