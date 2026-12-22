// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { clearEmbedCache } from './EmbedView';
import { attachFootnotePopovers } from './footnotePopover';
import { Markdown } from './index';
import { clearMentionIndex } from './mentionIndex';
import { link } from './ofm/render';
import { clearPageLinksCache } from './wikilinks';

const NOTE = 'A claim.[^1] Another.[^2]\n\n[^1]: The first note with a [guide](https://example.com/guide).\n[^2]: The second note.';

const page = (markdown: string, live: boolean) => (
  <MemoryRouter>
    <Markdown markdown={markdown} live={live} space="eng" pagePath="a.md" />
  </MemoryRouter>
);

const renderNote = (markdown = NOTE, live = false) => render(page(markdown, live));

const card = () => document.querySelector<HTMLElement>('.folio-footnote-tip');
const point = (target: Element, type = 'pointermove', pointerType = 'mouse') =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: type !== 'pointerenter' && type !== 'pointerleave', pointerType }));

afterEach(() => {
  // The pointer is one for all the tests: it leaves the page before the next one is drawn.
  document.querySelectorAll('.folio-markdown').forEach((root) => point(root, 'pointerleave'));
  fireEvent.keyDown(document, { key: 'Escape' });
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearEmbedCache();
  clearMentionIndex();
  clearPageLinksCache();
});

it('shows the note of a clicked footnote mark next to it instead of jumping to the list', () => {
  const { container } = renderNote();
  const mark = container.querySelector<HTMLAnchorElement>('a[data-footnote-ref]')!;
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  mark.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  expect(card()?.textContent?.trim()).toBe('The first note with a guide.');
  expect(card()?.querySelector('a[data-footnote-backref]')).toBeNull();
});

it('shows one note at a time and closes it on Escape and on a press outside', () => {
  const { container } = renderNote();
  const [first, second] = container.querySelectorAll<HTMLAnchorElement>('a[data-footnote-ref]');
  fireEvent.click(first);
  fireEvent.click(second);
  expect(document.querySelectorAll('.folio-footnote-tip')).toHaveLength(1);
  expect(card()?.textContent?.trim()).toBe('The second note.');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(card()).toBeNull();
  fireEvent.click(first);
  fireEvent.mouseDown(document.body);
  expect(card()).toBeNull();
});

it('takes the Escape that closes the note away from the dialog the page is shown in', () => {
  const { container } = renderNote();
  const dialog = vi.fn();
  document.addEventListener('keydown', dialog);
  try {
    fireEvent.click(container.querySelector('a[data-footnote-ref]')!);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(card()).toBeNull();
    expect(dialog).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(dialog).toHaveBeenCalledTimes(1);
  } finally {
    document.removeEventListener('keydown', dialog);
  }
});

it('follows a link of the note as the page follows its own links', () => {
  const { container } = renderNote();
  let followed: string | null = null;
  const original = container.querySelector<HTMLAnchorElement>('section[data-footnotes] a[href="https://example.com/guide"]')!;
  original.addEventListener('click', (event) => {
    followed = original.href;
    event.preventDefault();
  });
  fireEvent.click(container.querySelector('a[data-footnote-ref]')!);
  fireEvent.click(card()!.querySelector('a[href]')!);
  expect(followed).toBe('https://example.com/guide');
  expect(card()).toBeNull();
});

it('shows a note that the note points to in its place, instead of at the list', () => {
  const { container } = renderNote('A claim.[^1]\n\n[^1]: See also[^2].\n[^2]: The second note.');
  const listed = vi.fn();
  container.querySelector('section[data-footnotes] a[data-footnote-ref]')!.addEventListener('click', listed);
  fireEvent.click(container.querySelector('p a[data-footnote-ref]')!);
  expect(card()!.querySelector('[id]')).toBeNull();
  fireEvent.click(card()!.querySelector('a[data-footnote-ref]')!);
  expect(card()?.textContent?.trim()).toBe('The second note.');
  expect(listed).not.toHaveBeenCalled();
});

it('moves the note with its mark when the page scrolls, and closes it once the mark is out of view', () => {
  const { container } = renderNote();
  const mark = container.querySelector<HTMLAnchorElement>('a[data-footnote-ref]')!;
  let top = 100;
  vi.spyOn(mark, 'getBoundingClientRect').mockImplementation(() => new DOMRect(40, top, 10, 20));
  fireEvent.click(mark);
  expect(card()?.style.top).toBe('126px');
  top = 60;
  fireEvent.scroll(document);
  expect(card()?.style.top).toBe('86px');
  top = -40;
  fireEvent.scroll(document);
  expect(card()).toBeNull();
});

it('stays open when a box beside the mark scrolls', () => {
  const { container } = renderNote();
  const mark = container.querySelector<HTMLAnchorElement>('a[data-footnote-ref]')!;
  vi.spyOn(mark, 'getBoundingClientRect').mockImplementation(() => new DOMRect(40, 100, 10, 20));
  const beside = document.body.appendChild(document.createElement('div'));
  vi.spyOn(beside, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 300, 400, 100));
  try {
    fireEvent.click(mark);
    fireEvent.scroll(beside);
    expect(card()).not.toBeNull();
  } finally {
    beside.remove();
  }
});

it('stays open when a box outside the page scrolls after the mark moved', () => {
  const { container } = renderNote();
  const mark = container.querySelector<HTMLAnchorElement>('a[data-footnote-ref]')!;
  let top = 100;
  vi.spyOn(mark, 'getBoundingClientRect').mockImplementation(() => new DOMRect(40, top, 10, 20));
  const sidebar = document.body.appendChild(document.createElement('div'));
  vi.spyOn(sidebar, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 300, 400, 100));
  try {
    fireEvent.click(mark);
    top = 140;
    fireEvent.scroll(sidebar);
    expect(card()).not.toBeNull();
  } finally {
    sidebar.remove();
  }
});

it('stays open when a box of the page that does not hold the mark scrolls after the mark moved', () => {
  const { container } = renderNote();
  const mark = container.querySelector<HTMLAnchorElement>('a[data-footnote-ref]')!;
  let top = 100;
  vi.spyOn(mark, 'getBoundingClientRect').mockImplementation(() => new DOMRect(40, top, 10, 20));
  const wide = container.querySelector('.folio-markdown')!.appendChild(document.createElement('div'));
  vi.spyOn(wide, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 300, 400, 100));
  fireEvent.click(mark);
  top = 140;
  fireEvent.scroll(wide);
  expect(card()).not.toBeNull();
});

it('leaves Escape to a dialog that has the focus, and closes the note with it', () => {
  const { container } = renderNote();
  const dialog = vi.fn();
  const other = document.body.appendChild(document.createElement('div'));
  other.setAttribute('role', 'dialog');
  const field = other.appendChild(document.createElement('input'));
  document.addEventListener('keydown', dialog);
  try {
    fireEvent.click(container.querySelector('a[data-footnote-ref]')!);
    field.focus();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
  } finally {
    document.removeEventListener('keydown', dialog);
    other.remove();
  }
});

it('keeps a note that fits neither below nor above its mark inside the window', () => {
  const { container } = renderNote();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('folio-footnote-tip') ? new DOMRect(0, 0, 300, 400) : new DOMRect(40, 380, 10, 20);
  });
  fireEvent.click(container.querySelector('a[data-footnote-ref]')!);
  expect(card()?.style.top).toBe(`${window.innerHeight - 400 - 6}px`);
});

it('opens the note of a mark the pointer rests on, and closes it once the pointer leaves', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const mark = container.querySelector<HTMLAnchorElement>('a[data-footnote-ref]')!;
  point(mark);
  vi.advanceTimersByTime(299);
  expect(card()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(card()?.textContent?.trim()).toBe('The first note with a guide.');
  point(container.querySelector('p')!);
  vi.advanceTimersByTime(299);
  expect(card()).not.toBeNull();
  vi.advanceTimersByTime(1);
  expect(card()).toBeNull();
});

it('keeps the note open while the pointer is on it', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(container.querySelector('a[data-footnote-ref]')!);
  vi.advanceTimersByTime(300);
  const shown = card()!;
  point(container.querySelector('p')!);
  point(shown, 'pointerenter');
  vi.advanceTimersByTime(1000);
  expect(card()).toBe(shown);
  point(shown, 'pointerleave');
  vi.advanceTimersByTime(300);
  expect(card()).toBeNull();
});

it('opens no note for a pointer that only passes over a mark', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(container.querySelector('a[data-footnote-ref]')!);
  vi.advanceTimersByTime(100);
  point(container.querySelector('p')!);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('opens the note on the tap of a finger, which has no hover', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const mark = container.querySelector<HTMLAnchorElement>('a[data-footnote-ref]')!;
  point(mark, 'pointermove', 'touch');
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
  fireEvent.click(mark);
  expect(card()?.textContent?.trim()).toBe('The first note with a guide.');
});

it('keeps a note open once its mark is clicked, whether the pointer opened it first or not', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const [first, second] = container.querySelectorAll<HTMLAnchorElement>('a[data-footnote-ref]');
  const text = container.querySelector('p')!;
  point(first);
  vi.advanceTimersByTime(300);
  const hovered = card();
  expect(hovered).not.toBeNull();
  fireEvent.mouseDown(first);
  fireEvent.click(first, { detail: 1 });
  expect(card()).toBe(hovered);
  point(text);
  vi.advanceTimersByTime(1000);
  expect(card()).toBe(hovered);
  point(second);
  vi.advanceTimersByTime(100);
  fireEvent.mouseDown(second);
  fireEvent.click(second, { detail: 1 });
  const clicked = card()!;
  expect(clicked.textContent?.trim()).toBe('The second note.');
  vi.advanceTimersByTime(1000);
  point(text);
  vi.advanceTimersByTime(1000);
  expect(card()).toBe(clicked);
});

it('keeps the note of a page drawn inside another open while the pointer rests on its mark', () => {
  const { container } = renderNote();
  // An embedded page is a <Markdown> inside the page that embeds it.
  const host = container.querySelector('.folio-markdown')!.appendChild(document.createElement('div'));
  render(
    <MemoryRouter>
      <Markdown markdown={'Embedded.[^e]\n\n[^e]: The embedded note.'} space="eng" pagePath="b.md" />
    </MemoryRouter>,
    { container: host },
  );
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const mark = host.querySelector('a[data-footnote-ref]')!;
  point(mark);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The embedded note.');
  point(mark);
  vi.advanceTimersByTime(1000);
  expect(card()?.textContent?.trim()).toBe('The embedded note.');
});

it("shows the mark's own note again when the mark is clicked after its card showed another note", () => {
  const { container } = renderNote('A claim.[^1]\n\n[^1]: See also[^2].\n[^2]: The second note.');
  const mark = container.querySelector('p a[data-footnote-ref]')!;
  fireEvent.click(mark, { detail: 1 });
  fireEvent.click(card()!.querySelector('a[data-footnote-ref]')!, { detail: 1 });
  expect(card()?.textContent?.trim()).toBe('The second note.');
  fireEvent.mouseDown(mark);
  fireEvent.click(mark, { detail: 1 });
  expect(card()?.textContent).toContain('See also');
});

it('keeps a note opened with the keyboard while the pointer rests on another mark', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const [first, second] = container.querySelectorAll<HTMLAnchorElement>('a[data-footnote-ref]');
  point(second);
  first.focus();
  fireEvent.click(first);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The first note with a guide.');
  point(second);
  vi.advanceTimersByTime(1000);
  expect(card()?.textContent?.trim()).toBe('The first note with a guide.');
  expect(card()!.contains(document.activeElement)).toBe(true);
});

it('opens no note again after Escape until the pointer has left the mark', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const mark = container.querySelector('a[data-footnote-ref]')!;
  point(mark);
  vi.advanceTimersByTime(300);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(card()).toBeNull();
  point(mark);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
  point(container.querySelector('p')!);
  point(mark);
  vi.advanceTimersByTime(300);
  expect(card()).not.toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  point(container.querySelector('.folio-markdown')!, 'pointerleave');
  point(mark);
  vi.advanceTimersByTime(300);
  expect(card()).not.toBeNull();
});

it('opens the note for a pen that rests on a mark, as for a mouse', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(container.querySelector('a[data-footnote-ref]')!, 'pointermove', 'pen');
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The first note with a guide.');
});

it('opens no note while a button is held over a mark, as when dragging to select text', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  container.querySelector('a[data-footnote-ref]')!
    .dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', buttons: 1 }));
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('opens no note after Escape for the mark the pointer is on, though its card showed another note', () => {
  const { container } = renderNote('A claim.[^1]\n\n[^1]: See also[^2].\n[^2]: The second note.');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const mark = container.querySelector('p a[data-footnote-ref]')!;
  fireEvent.click(mark, { detail: 1 });
  fireEvent.click(card()!.querySelector('a[data-footnote-ref]')!, { detail: 1 });
  point(mark);
  vi.advanceTimersByTime(100);
  fireEvent.keyDown(document, { key: 'Escape' });
  vi.advanceTimersByTime(300);
  expect(card()).toBeNull();
  point(mark);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('opens no note after Escape for a mark the pointer was waiting on, and opens the next mark it rests on', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const [first, second] = container.querySelectorAll<HTMLAnchorElement>('a[data-footnote-ref]');
  point(first);
  vi.advanceTimersByTime(300);
  point(second);
  vi.advanceTimersByTime(100);
  fireEvent.keyDown(document, { key: 'Escape' });
  vi.advanceTimersByTime(300);
  expect(card()).toBeNull();
  point(second);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
  point(first);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The first note with a guide.');
});

it('keeps the note the pointer opened while a press on its mark moves the pointer', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const mark = container.querySelector('a[data-footnote-ref]')!;
  point(mark);
  vi.advanceTimersByTime(300);
  const hovered = card();
  expect(hovered).not.toBeNull();
  mark.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', buttons: 1 }));
  fireEvent.mouseDown(mark, { buttons: 1, detail: 1 });
  mark.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', buttons: 1 }));
  vi.advanceTimersByTime(400);
  fireEvent.mouseUp(mark, { detail: 1 });
  fireEvent.click(mark, { detail: 1 });
  expect(card()).toBe(hovered);
});

it('opens no note for a press on a mark that the pointer rests on', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const mark = container.querySelector('a[data-footnote-ref]')!;
  point(mark);
  mark.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', buttons: 1 }));
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('opens no note for the mark the pointer waits on when Escape is pressed with no note open', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const mark = container.querySelector('a[data-footnote-ref]')!;
  point(mark);
  vi.advanceTimersByTime(100);
  fireEvent.keyDown(document, { key: 'Escape' });
  vi.advanceTimersByTime(300);
  expect(card()).toBeNull();
  point(mark);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it.each([false, true].flatMap((live) => [
  [live, 'text before it', 'A claim.[^1] Another.[^2]', 'A new claim.[^1] Another.[^2]'],
  [live, 'a mark of another note before it', 'A claim.[^1] Another.[^2]', 'New.[^0] A claim.[^1] Another.[^2]'],
  [live, 'a mark of the same note before it', 'One line goes on.[^2]', 'One line[^2] goes on.[^2]'],
  [live, 'a paragraph with a mark of the same note before it', 'Another.[^2]', 'New.[^2]\n\nAnother.[^2]'],
] as const))('opens no note after Escape for the mark the pointer rests on while a page (live: %s) is drawn anew with %s', (live, _, before, after) => {
  const notes = '\n\n[^0]: An added note.\n[^1]: The first note.\n[^2]: The second note.';
  const { container, rerender } = renderNote(before + notes, live);
  const last = () => Array.from(container.querySelectorAll('p a[data-footnote-ref]')).at(-1)!;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(last());
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The second note.');
  fireEvent.keyDown(document, { key: 'Escape' });
  rerender(page(after + notes, live));
  point(last());
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
  point(container.querySelector('p')!);
  point(last());
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The second note.');
});

it.each([false, true])('opens the note of the mark that takes the place of the one dismissed with Escape (live: %s)', (live) => {
  const { container, rerender } = renderNote(NOTE, live);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(container.querySelector('a[data-footnote-ref]')!);
  vi.advanceTimersByTime(300);
  expect(card()).not.toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  rerender(page('A claim. Another.[^2]\n\n[^2]: The second note.', live));
  point(container.querySelector('a[data-footnote-ref]')!);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The second note.');
});

/** Two pages to embed, which load after `loaded`, and the names of the people, which arrive after `named`. */
function stubEmbed({ loaded = () => Promise.resolve(), named = Promise.resolve() } = {}) {
  const embedded = (id: string, markdown: string) => ({ id, space: 'eng', path: `notes/${id}.md`, title: id, markdown });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    let body: unknown = null;
    if (url === '/api/pages/HOST/meta') {
      body = { links: [['Other', 'P2'], ['Next', 'P3']].map(([linkPath, targetPageId]) => link({ linkPath, syntax: 'embed', kind: 'page', targetPageId })) };
    } else if (url.startsWith('/api/pages/P2/embed')) {
      await loaded();
      body = embedded('P2', 'Embedded.[^e]\n\n[^e]: The embedded note.');
    } else if (url.startsWith('/api/pages/P3/embed')) {
      body = embedded('P3', 'Next.[^n]\n\n[^n]: The next note.');
    } else if (url.endsWith('/mentionable')) {
      await named;
      body = { users: [{ username: 'ann', name: 'Ann Example' }] };
    }
    return { ok: !!body, status: body ? 200 : 404, json: async () => body ?? { error: 'not found' } } as Response;
  }));
}

const host = (markdown: string, live = true) => (
  <MemoryRouter>
    <Markdown markdown={markdown} live={live} space="eng" pagePath="notes/host.md" pageId="HOST" embedded={{ depth: 0, chain: ['HOST'] }} />
  </MemoryRouter>
);
const markOf = (container: Element, note: string) => container.querySelector<HTMLElement>(`p a[data-footnote-ref][href$="fn-${note}"]`);
/** Lets what was fetched arrive and be drawn, while the timers stand still. */
const settle = () => act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); });

it.each(['nothing', 'pointerover', 'scroll', 'Escape'])('opens no note after Escape for the mark of an embedded page that is mounted again by an edit around it, with this event meanwhile: %s', async (between) => {
  stubEmbed();
  const mark = () => container.querySelector('p a[data-footnote-ref]')!;
  const { container, rerender } = render(host('Intro.\n\n![[Other]]\n\nEnd.'));
  await waitFor(() => expect(mark()).not.toBeNull());
  await act(async () => {});
  const before = mark();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(before);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The embedded note.');
  fireEvent.keyDown(document, { key: 'Escape' });
  rerender(host('Intro.\n\nMore.\n\n![[Other]]\n\nEnd!'));
  document.elementFromPoint = () => container.querySelector('p');
  if (between === 'pointerover') point(container.querySelector('p')!, 'pointerover');
  if (between === 'scroll') fireEvent.scroll(document);
  if (between === 'Escape') {
    point(container.querySelector('p')!, 'pointerover');
    fireEvent.keyDown(document, { key: 'Escape' });
  }
  vi.useRealTimers();
  await waitFor(() => expect(mark()).not.toBeNull());
  await act(async () => {});
  expect(mark()).not.toBe(before);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(mark());
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('opens no note after Escape for the mark the pointer rests on when the keyboard opened and closed another note', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const [first, second] = container.querySelectorAll<HTMLAnchorElement>('p a[data-footnote-ref]');
  point(second);
  vi.advanceTimersByTime(300);
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(first, { detail: 0 });
  expect(card()?.textContent?.trim()).toBe('The first note with a guide.');
  fireEvent.mouseDown(document.body);
  expect(card()).toBeNull();
  point(second);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('takes a mark that scrolls away from under a still pointer for left, and one that scrolls under it for not yet reached', () => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const [first, second] = container.querySelectorAll('p a[data-footnote-ref]');
  const text = container.querySelector('p')!;
  point(first);
  vi.advanceTimersByTime(100);
  // The browser tells what is under the pointer now, and sends no move.
  point(text, 'pointerover');
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
  point(first);
  vi.advanceTimersByTime(300);
  expect(card()).not.toBeNull();
  point(text, 'pointerover');
  vi.advanceTimersByTime(300);
  expect(card()).toBeNull();
  point(second, 'pointerover');
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
  point(second);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The second note.');
});

it('opens the note of a mark of the next page after the mark of a page that is gone was dismissed with Escape', () => {
  const before = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(before.container.querySelector('a[data-footnote-ref]')!);
  vi.advanceTimersByTime(300);
  fireEvent.keyDown(document, { key: 'Escape' });
  before.unmount();
  const { container } = render(
    <MemoryRouter>
      <Markdown markdown={NOTE} space="eng" pagePath="b.md" />
    </MemoryRouter>,
  );
  point(container.querySelector('a[data-footnote-ref]')!);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The first note with a guide.');
});

it.each(['its own card', 'a card the keyboard opened'])('opens no note after Escape for a mark that %s lay over', (which) => {
  const { container } = renderNote();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const root = container.querySelector('.folio-markdown')!;
  const [first, second] = container.querySelectorAll<HTMLAnchorElement>('p a[data-footnote-ref]');
  document.elementFromPoint = () => card() ?? second;
  point(second);
  vi.advanceTimersByTime(300);
  if (which !== 'its own card') {
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(first, { detail: 0 });
  }
  // The card came between the pointer and the mark.
  point(root, 'pointerleave');
  point(card()!, 'pointerenter');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(card()).toBeNull();
  point(second, 'pointerover');
  point(second);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
  point(container.querySelector('p')!);
  point(second);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The second note.');
});

it('opens the note of a mark dismissed with Escape once the mark has scrolled away and back, after an edit too', async () => {
  const { container, rerender } = renderNote('A claim.[^1]\n\n[^1]: The note.', true);
  const mark = container.querySelector('p a[data-footnote-ref]')!;
  document.elementFromPoint = () => mark;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(mark);
  vi.advanceTimersByTime(300);
  fireEvent.keyDown(document, { key: 'Escape' });
  rerender(page('A claim.[^1] More.\n\n[^1]: The note.', true));
  expect(container.querySelector('p a[data-footnote-ref]')).toBe(mark);
  await act(async () => {});
  point(container.querySelector('p')!, 'pointerover');
  point(mark, 'pointerover');
  point(mark);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The note.');
});

it('moves the note of an embedded page with its mark when the page around it is drawn anew', async () => {
  stubEmbed();
  const { container, rerender } = render(host('Intro.\n\n![[Other]]\n\nEnd.'));
  await waitFor(() => expect(container.querySelector('p a[data-footnote-ref]')).not.toBeNull());
  await act(async () => {});
  let top = 100;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.matches('a[data-footnote-ref]') ? new DOMRect(40, top, 10, 20) : new DOMRect(0, 0, 200, 40);
  });
  fireEvent.click(container.querySelector('p a[data-footnote-ref]')!, { detail: 1 });
  expect(card()?.style.top).toBe('126px');
  top = 160;
  rerender(host('Intro with more words.\n\n![[Other]]\n\nEnd.'));
  await act(async () => {});
  expect(card()?.style.top).toBe('186px');
});

it.each([false, true])('opens the note of the mark the pointer rests on when the page is drawn anew during the wait (live: %s)', async (live) => {
  const { container, rerender } = renderNote('A claim.[^1]\n\n[^1]: The note.', live);
  const mark = () => container.querySelector('p a[data-footnote-ref]')!;
  document.elementFromPoint = () => mark();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(mark());
  vi.advanceTimersByTime(100);
  rerender(page('A claim.[^1] More.\n\n[^1]: The note, changed.', live));
  await act(async () => {});
  vi.advanceTimersByTime(200);
  expect(card()?.textContent?.trim()).toBe('The note, changed.');
});

it('opens no note once the page is gone or its mark has left the pointer during the wait', async () => {
  const { container, rerender, unmount } = renderNote('A claim.[^1]\n\n[^1]: The note.', true);
  const mark = () => container.querySelector('p a[data-footnote-ref]')!;
  document.elementFromPoint = () => container.querySelector('p');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(mark());
  rerender(page('More. A claim.[^1]\n\n[^1]: The note.', true));
  await act(async () => {});
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
  point(mark());
  unmount();
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it.each([[false, 'h'], [false, 'e'], [true, 'h'], [true, 'e']])('opens the note of the mark the pointer rests on when the page and the one it embeds are drawn anew at once during the wait (live: %s, mark: %s)', async (live, note) => {
  let arrive = () => {};
  stubEmbed({ named: new Promise<void>((done) => { arrive = done; }) });
  const { container } = render(host('A claim.[^h] @ann\n\n![[Other]]\n\n[^h]: The outer note.', live));
  await waitFor(() => expect(markOf(container, 'e')).not.toBeNull());
  await act(async () => {});
  document.elementFromPoint = () => markOf(container, note) ?? container.querySelector('p');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(markOf(container, note)!);
  vi.advanceTimersByTime(100);
  arrive();
  await settle();
  expect(container.innerHTML).toContain('Ann Example');
  vi.advanceTimersByTime(200);
  expect(card()?.textContent?.trim()).toBe(note === 'h' ? 'The outer note.' : 'The embedded note.');
});

it('opens the note of the mark the pointer rests on when its embedded page is mounted again during the wait', async () => {
  stubEmbed();
  const { container, rerender } = render(host('Intro.\n\n![[Other]]\n\nEnd.'));
  await waitFor(() => expect(markOf(container, 'e')).not.toBeNull());
  await act(async () => {});
  const before = markOf(container, 'e')!;
  document.elementFromPoint = () => markOf(container, 'e') ?? container.querySelector('p');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(before);
  vi.advanceTimersByTime(100);
  rerender(host('Intro.\n\nMore.\n\n![[Other]]\n\nEnd!'));
  await settle();
  expect(markOf(container, 'e')).not.toBe(before);
  vi.advanceTimersByTime(200);
  expect(card()?.textContent?.trim()).toBe('The embedded note.');
});

it.each(['h', 'n'].flatMap((note) => ['nothing', 'pointerover', 'scroll'].map((between) => [note, between])))('opens no note after Escape for a mark that moves up and back while an embedded page above it is mounted again (mark: %s, event meanwhile: %s)', async (note, between) => {
  let load = () => {};
  let loaded = Promise.resolve();
  stubEmbed({ loaded: () => loaded });
  const notes = 'A claim.[^h]\n\n![[Next]]\n\n[^h]: The outer note.';
  const { container, rerender } = render(host(`Intro.\n\n![[Other]]\n\nMiddle.\n\n${notes}`));
  await waitFor(() => expect(markOf(container, 'e') && markOf(container, 'n')).not.toBeNull());
  await act(async () => {});
  const text = container.querySelector('p')!;
  document.elementFromPoint = () => (markOf(container, 'e') ? markOf(container, note) : text);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(markOf(container, note)!);
  vi.advanceTimersByTime(300);
  expect(card()).not.toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  loaded = new Promise<void>((done) => { load = done; });
  clearEmbedCache();
  rerender(host(`Intro.\n\nMore.\n\n![[Other]]\n\nMiddle!\n\n${notes}`));
  await settle();
  expect(markOf(container, 'e')).toBeNull();
  if (between === 'pointerover') point(text, 'pointerover');
  if (between === 'scroll') fireEvent.scroll(document);
  load();
  await settle();
  expect(markOf(container, 'e')).not.toBeNull();
  point(markOf(container, note)!, 'pointerover');
  point(markOf(container, note)!);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('keeps a clicked note of an embedded page while the one above it is mounted again', async () => {
  let load = () => {};
  let loaded = Promise.resolve();
  stubEmbed({ loaded: () => loaded });
  const { container, rerender } = render(host('Intro.\n\n![[Other]]\n\nMiddle.\n\n![[Next]]'));
  await waitFor(() => expect(markOf(container, 'e') && markOf(container, 'n')).not.toBeNull());
  await act(async () => {});
  // Without the page above it the mark is above the window.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.matches('a[data-footnote-ref]') ? new DOMRect(40, markOf(container, 'e') ? 200 : -200, 10, 20) : new DOMRect(0, 0, 200, 40);
  });
  fireEvent.click(markOf(container, 'n')!, { detail: 1 });
  expect(card()?.style.top).toBe('226px');
  loaded = new Promise<void>((done) => { load = done; });
  clearEmbedCache();
  rerender(host('Intro.\n\nMore.\n\n![[Other]]\n\nMiddle!\n\n![[Next]]'));
  await settle();
  expect(markOf(container, 'e')).toBeNull();
  load();
  await settle();
  expect(markOf(container, 'e')).not.toBeNull();
  expect(card()?.textContent?.trim()).toBe('The next note.');
  expect(card()?.style.top).toBe('226px');
});

it.each([[true, 'The embedded note.'], [false, undefined]])('goes on with the wait on a mark whose page left the document before it was detached (back in time: %s)', async (back, shown) => {
  const draw = (parent: Element, note: string) => {
    const root = parent.appendChild(document.createElement('div'));
    root.className = 'folio-markdown';
    root.innerHTML = `<p><a href="#user-content-fn-x" data-footnote-ref="">1</a></p><section data-footnotes=""><ol><li id="user-content-fn-x">${note}</li></ol></section>`;
    return root;
  };
  const outer = draw(document.body, 'The outer note.');
  const inner = draw(outer, 'The embedded note.');
  const detach = [attachFootnotePopovers(inner, 'embedded.md'), attachFootnotePopovers(outer, 'host.md')];
  let target: Element = inner.querySelector('a')!;
  document.elementFromPoint = () => target;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(target);
  vi.advanceTimersByTime(100);
  inner.remove();
  target = outer;
  detach.push(attachFootnotePopovers(outer, 'host.md'));
  await Promise.resolve();
  if (back) {
    const again = draw(outer, 'The embedded note.');
    target = again.querySelector('a')!;
    detach.push(attachFootnotePopovers(again, 'embedded.md'));
    await Promise.resolve();
  }
  vi.advanceTimersByTime(200);
  expect(card()?.textContent?.trim()).toBe(shown);
  detach.forEach((stop) => stop());
  outer.remove();
});

it('copies the code of a note from the card, once', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    const { container } = renderNote('A claim.[^1]\n\n[^1]: An example\n\n    ```js\n    const a = 1;\n    ```');
    fireEvent.click(container.querySelector('a[data-footnote-ref]')!);
    await act(async () => { fireEvent.click(card()!.querySelector('[data-code-copy]')!); });
    expect(writeText.mock.calls).toEqual([['const a = 1;']]);
    expect(card()).not.toBeNull();
  } finally {
    delete (navigator as { clipboard?: unknown }).clipboard;
  }
});

it('shows a note that stands behind a page tree', () => {
  const { container } = renderNote('A claim.[^1]\n\n::pagetree\n\n[^1]: The far note.');
  fireEvent.click(container.querySelector('a[data-footnote-ref]')!);
  expect(card()?.textContent?.trim()).toBe('The far note.');
});

it('gives the footnotes of a page and of a page embedded in it twice ids of their own', async () => {
  stubEmbed();
  const { container } = render(host('Outer.[^e]\n\n![[Other]]\n\n![[Other]]\n\n[^e]: The outer note.'));
  await waitFor(() => expect(container.querySelectorAll('section[data-footnotes]')).toHaveLength(3));
  const ids = Array.from(container.querySelectorAll('[id]'), (node) => node.id);
  expect(new Set(ids).size).toBe(ids.length);
});
