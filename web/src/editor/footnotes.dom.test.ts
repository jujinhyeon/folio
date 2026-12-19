// @vitest-environment jsdom
import { EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { afterEach, expect, it, vi } from 'vitest';
import { markdownEditorExtensions } from './markdown-setup';
import { livePreview, livePreviewConfig } from './live-preview';
import { attachFootnotePopovers } from '../markdown/footnotePopover';

Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const views: EditorView[] = [];

function mount(doc: string, extra: Extension[] = []) {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [markdownEditorExtensions(), livePreview, livePreviewConfig(true, { pageId: 'HOST', pagePath: 'notes/one.md', space: 'eng', navigate: vi.fn() }), extra],
    }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

const detached: Array<() => void> = [];
/** An embedded note is drawn with <Markdown> inside the editor. */
function embedPage(view: EditorView): HTMLAnchorElement {
  const embedded = view.dom.appendChild(document.createElement('div'));
  embedded.className = 'folio-markdown';
  embedded.innerHTML = '<p>Embedded.<sup><a href="#user-content-fn-e" data-footnote-ref="">1</a></sup></p>'
    + '<section data-footnotes=""><ol><li id="user-content-fn-e">The embedded note.</li></ol></section>';
  detached.push(attachFootnotePopovers(embedded, 'notes/other.md'));
  return embedded.querySelector<HTMLAnchorElement>('a[data-footnote-ref]')!;
}

const card = () => document.querySelector<HTMLElement>('.folio-footnote-tip');
/** The editor measures in an animation frame. */
const frames = async () => {
  for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
};
const click = () => new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
const point = (target: Element, at: PointerEventInit = {}) =>
  target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', ...at }));

afterEach(() => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  detached.splice(0).forEach((detach) => detach());
  views.splice(0).forEach((view) => view.destroy());
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('highlights only the footnote marks that have a note, outside code', () => {
  const view = mount('A claim.[^1] Missing.[^x] Code `[^1]`. Cited.[^src]\n\n[^src]: https://example.com/a\n\n[^1]: The **first** note.');
  const marks = Array.from(view.contentDOM.querySelectorAll('.cm-footnote-ref'), (mark) => mark.textContent);
  expect(marks).toEqual(['[^1]', '[^src]']);
  // A note that is one address is a note, not the address of a link.
  expect(view.contentDOM.querySelector('.cm-line')!.querySelector('a')).toBeNull();
});

it('shows the note of a clicked mark at once and closes it on Escape', () => {
  const view = mount('A claim.[^1]\n\n[^1]: The **first** note.');
  view.contentDOM.querySelector('.cm-footnote-ref')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  expect(card()?.textContent?.trim()).toBe('The first note.');
  expect(card()?.querySelector('strong')?.textContent).toBe('first');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(card()).toBeNull();
});

it('shows the note of a mark in a closed table cell instead of opening the cell', () => {
  const view = mount('Intro\n\n| A |\n| --- |\n| Cell[^1] |\n\n[^1]: The note of a cell.');
  const label = view.contentDOM.querySelector<HTMLElement>('td .cm-md-cell-text')!;
  expect(label.textContent).toBe('Cell[^1]');
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    const hit = this.toString() === '[^1]';
    return (hit ? [new DOMRect(40, 0, 30, 20)] : []) as unknown as DOMRectList;
  });
  const at = { bubbles: true, cancelable: true, button: 0, clientX: 50, clientY: 10 };
  const press = new MouseEvent('mousedown', at);
  label.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  expect(view.contentDOM.querySelector('.cm-md-cellinput')).toBeNull();
  label.dispatchEvent(new MouseEvent('click', at));
  expect(card()?.textContent?.trim()).toBe('The note of a cell.');
});

it('opens a closed cell where it is pressed beside a footnote mark', () => {
  const view = mount('Intro\n\n| A |\n| --- |\n| Cell[^1] |\n\n[^1]: The note of a cell.');
  const label = view.contentDOM.querySelector<HTMLElement>('td .cm-md-cell-text')!;
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    return (this.toString() === '[^1]' ? [new DOMRect(40, 0, 30, 20)] : []) as unknown as DOMRectList;
  });
  label.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 5, clientY: 10 }));
  expect(view.contentDOM.querySelector('.cm-md-cellinput')).not.toBeNull();
  expect(card()).toBeNull();
});

it('leaves a press on a footnote mark in an open cell to the cell', () => {
  const view = mount('Intro\n\n| A |\n| --- |\n| Cell[^1] |\n\n[^1]: The note of a cell.');
  view.contentDOM.querySelector<HTMLElement>('td .cm-md-cell-text')!
    .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 5, clientY: 10 }));
  const label = view.contentDOM.querySelector<HTMLElement>('.cm-md-cellinput .cm-md-cell-text')!;
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    return (this.toString() === '[^1]' ? [new DOMRect(40, 0, 30, 20)] : []) as unknown as DOMRectList;
  });
  const at = { bubbles: true, cancelable: true, button: 0, clientX: 50, clientY: 10 };
  const press = new MouseEvent('mousedown', at);
  label.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(false);
  label.dispatchEvent(new MouseEvent('click', at));
  expect(card()).toBeNull();
});

it('keeps the note open while someone else edits the page, and closes it when the reader types', () => {
  const view = mount('A claim.[^1]\n\n[^1]: The note.');
  view.contentDOM.querySelector('.cm-footnote-ref')!.dispatchEvent(click());
  view.dispatch({ changes: { from: 0, insert: 'Elsewhere. ' } });
  expect(card()?.textContent?.trim()).toBe('The note.');
  view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
  expect(card()).toBeNull();
});

it('keeps the note open on an edit elsewhere when something drawn inside the mark splits it', () => {
  class Caret extends WidgetType {
    toDOM() {
      return document.createElement('span');
    }
  }
  const caret = EditorView.decorations.of(Decoration.set([Decoration.widget({ widget: new Caret(), side: 1 }).range(10)]));
  const view = mount('A claim.[^1] Tail.\n\n[^1]: The note.', [caret]);
  const parts = view.contentDOM.querySelectorAll('.cm-footnote-ref');
  expect(parts.length).toBe(2);
  parts[1].dispatchEvent(click());
  view.dispatch({ changes: { from: 0, insert: 'Elsewhere. ' } });
  expect(card()?.textContent?.trim()).toBe('The note.');
});

it('follows the clicked mark of two that stand side by side', () => {
  const view = mount('A claim.[^1][^1] Tail.\n\n[^1]: The note.');
  view.contentDOM.querySelectorAll('.cm-footnote-ref')[1].dispatchEvent(click());
  view.dispatch({ changes: { from: 8, to: 12 } });
  expect(card()?.textContent?.trim()).toBe('The note.');
});

it('closes the note when someone else deletes or changes its mark', () => {
  const view = mount('A claim.[^1] Tail.\n\n[^1]: The note.\n[^2]: Another note.');
  view.contentDOM.querySelector('.cm-footnote-ref')!.dispatchEvent(click());
  view.dispatch({ changes: { from: 8, to: 12 } });
  expect(card()).toBeNull();
  view.dispatch({ changes: { from: 8, insert: '[^1]' } });
  view.contentDOM.querySelector('.cm-footnote-ref')!.dispatchEvent(click());
  view.dispatch({ changes: { from: 10, to: 11, insert: '2' } });
  expect(card()).toBeNull();
});

it('opens only the note when the mark lies in text that opens something else on a click', () => {
  const thread = vi.fn(() => false);
  const view = mount('A claim.[^1]\n\n[^1]: The note.', [EditorView.domEventHandlers({ click: thread })]);
  view.contentDOM.querySelector('.cm-footnote-ref')!.dispatchEvent(click());
  expect(card()?.textContent?.trim()).toBe('The note.');
  expect(thread).not.toHaveBeenCalled();
});

it('opens the note of a mark the pointer rests on, and closes it once the pointer leaves', () => {
  const view = mount('A claim.[^1]\n\n[^1]: The **first** note.');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(view.contentDOM.querySelector('.cm-footnote-ref')!);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The first note.');
  point(view.contentDOM.querySelector('.cm-line')!);
  vi.advanceTimersByTime(300);
  expect(card()).toBeNull();
});

it('opens the note of a mark in a closed cell the pointer rests on', () => {
  const view = mount('Intro\n\n| A |\n| --- |\n| Cell[^1] |\n\n[^1]: The note of a cell.');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const label = view.contentDOM.querySelector<HTMLElement>('td .cm-md-cell-text')!;
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    return (this.toString() === '[^1]' ? [new DOMRect(40, 0, 30, 20)] : []) as unknown as DOMRectList;
  });
  point(label, { clientX: 5, clientY: 10 });
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
  point(label, { clientX: 50, clientY: 10 });
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The note of a cell.');
});

it('keeps a note the pointer opened once its mark is clicked', () => {
  const view = mount('A claim.[^1]\n\n[^1]: The **first** note.');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const mark = view.contentDOM.querySelector('.cm-footnote-ref')!;
  point(mark);
  vi.advanceTimersByTime(300);
  const hovered = card();
  expect(hovered).not.toBeNull();
  // jsdom lays out no text: the press lands in the mark, as it does in a browser.
  vi.spyOn(view, 'posAtCoords').mockReturnValue(10);
  const single = { bubbles: true, cancelable: true, button: 0, detail: 1 };
  mark.dispatchEvent(new MouseEvent('mousedown', single));
  mark.dispatchEvent(new MouseEvent('mouseup', single));
  mark.dispatchEvent(new MouseEvent('click', single));
  expect(card()).toBe(hovered);
  point(view.contentDOM.querySelector('.cm-line')!);
  vi.advanceTimersByTime(1000);
  expect(card()).toBe(hovered);
});

it('keeps a note the pointer opened while the pointer moves over the drawn note', () => {
  const view = new EditorView({
    state: EditorState.create({
      doc: 'A claim.[^1]\n\n[^1]: The first note.',
      extensions: [markdownEditorExtensions(), livePreview, livePreviewConfig(true, {
        pageId: 'HOST', pagePath: 'notes/one.md', space: 'eng', navigate: vi.fn(),
        // The app draws the note with <Markdown>, which watches its own footnote marks.
        mountMarkdown(body, source) {
          if (source === null) return;
          const note = body.appendChild(document.createElement('div'));
          note.className = 'folio-markdown';
          note.textContent = source;
          attachFootnotePopovers(note);
        },
      })],
    }),
    parent: document.body,
  });
  views.push(view);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(view.contentDOM.querySelector('.cm-footnote-ref')!);
  vi.advanceTimersByTime(300);
  const shown = card()!;
  const note = shown.querySelector('.folio-markdown')!;
  view.dom.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
  shown.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
  point(note);
  note.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
  vi.advanceTimersByTime(1000);
  expect(card()).toBe(shown);
});

it('keeps the note of a page drawn inside the editor open while the pointer rests on its mark', () => {
  const mark = embedPage(mount('A claim.[^1]\n\n[^1]: The note.'));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(mark);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The embedded note.');
  point(mark);
  vi.advanceTimersByTime(1000);
  expect(card()?.textContent?.trim()).toBe('The embedded note.');
});

it('keeps the note the pointer opened when the other part of a split mark is clicked', () => {
  class Caret extends WidgetType {
    toDOM() {
      return document.createElement('span');
    }
  }
  const caret = EditorView.decorations.of(Decoration.set([Decoration.widget({ widget: new Caret(), side: 1 }).range(10)]));
  const view = mount('A claim.[^1] Tail.\n\n[^1]: The note.', [caret]);
  const parts = view.contentDOM.querySelectorAll<HTMLElement>('.cm-footnote-ref');
  expect(parts.length).toBe(2);
  vi.spyOn(parts[0], 'getBoundingClientRect').mockReturnValue(new DOMRect(40, 100, 10, 20));
  vi.spyOn(parts[1], 'getBoundingClientRect').mockReturnValue(new DOMRect(52, 100, 10, 20));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(parts[0]);
  vi.advanceTimersByTime(300);
  const hovered = card();
  expect(hovered).not.toBeNull();
  vi.spyOn(view, 'posAtCoords').mockReturnValue(11);
  const single = { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 55, clientY: 110 };
  parts[1].dispatchEvent(new MouseEvent('mousedown', single));
  parts[1].dispatchEvent(new MouseEvent('mouseup', single));
  parts[1].dispatchEvent(new MouseEvent('click', single));
  expect(card()).toBe(hovered);
});

it('opens no note for a mark of a cell that was drawn anew while the pointer rested on it', () => {
  const view = mount('Intro\n\n| A |\n| --- |\n| Cell[^1] |\n\n[^1]: The note of a cell.');
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    return (this.toString() === '[^1]' ? [new DOMRect(40, 0, 30, 20)] : []) as unknown as DOMRectList;
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const label = view.contentDOM.querySelector<HTMLElement>('td .cm-md-cell-text')!;
  point(label, { clientX: 50, clientY: 10 });
  view.dispatch({ changes: { from: view.state.doc.toString().indexOf('Cell'), insert: 'X' } });
  expect(label.isConnected).toBe(false);
  vi.advanceTimersByTime(300);
  expect(card()).toBeNull();
});

it('opens the note of the next mark the pointer rests on while the note before closes', () => {
  const detach: Array<() => void> = [];
  const view = new EditorView({
    state: EditorState.create({
      doc: 'A claim.[^1] Another.[^2]\n\n[^1]: The first note.\n[^2]: The second note.',
      extensions: [markdownEditorExtensions(), livePreview, livePreviewConfig(true, {
        pageId: 'HOST', pagePath: 'notes/one.md', space: 'eng', navigate: vi.fn(),
        mountMarkdown(body, source) {
          if (source === null) return detach.splice(0).forEach((stop) => stop());
          const note = body.appendChild(document.createElement('div'));
          note.className = 'folio-markdown';
          note.textContent = source;
          detach.push(attachFootnotePopovers(note));
        },
      })],
    }),
    parent: document.body,
  });
  views.push(view);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const [first, second] = view.contentDOM.querySelectorAll('.cm-footnote-ref');
  point(first);
  vi.advanceTimersByTime(300);
  const shown = card()!;
  shown.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
  shown.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
  vi.advanceTimersByTime(100);
  point(second);
  vi.advanceTimersByTime(200);
  expect(card()).toBeNull();
  vi.advanceTimersByTime(100);
  expect(card()?.textContent?.trim()).toBe('The second note.');
});

it('closes the note the pointer opened once a press that began on its mark drags off it', () => {
  const view = mount('A claim.[^1] and more text after it.\n\n[^1]: The note.');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const mark = view.contentDOM.querySelector('.cm-footnote-ref')!;
  point(mark);
  vi.advanceTimersByTime(300);
  expect(card()).not.toBeNull();
  vi.spyOn(view, 'posAtCoords').mockReturnValue(10);
  mark.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', buttons: 1 }));
  mark.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, detail: 1 }));
  point(view.contentDOM.querySelector('.cm-line')!, { buttons: 1 });
  vi.advanceTimersByTime(300);
  expect(card()).toBeNull();
});

it('opens no note after Escape for the mark a press dragged the pointer to', () => {
  const view = mount('A claim.[^1] Other.[^2]\n\n[^1]: First.\n[^2]: Second.');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const [first, second] = view.contentDOM.querySelectorAll('.cm-footnote-ref');
  point(first);
  vi.advanceTimersByTime(300);
  first.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', buttons: 1 }));
  point(second, { buttons: 1 });
  // The card of the first mark closes while the press drags on.
  vi.advanceTimersByTime(300);
  expect(card()).toBeNull();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  point(second);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('opens no note after Escape for the mark the pointer rests on while someone else writes before it', () => {
  const view = mount('A claim.[^1] Other.\n\n[^1]: The note.');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(view.contentDOM.querySelector('.cm-footnote-ref')!);
  vi.advanceTimersByTime(300);
  expect(card()).not.toBeNull();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  view.dispatch({ changes: { from: 0, insert: 'New ' } });
  point(view.contentDOM.querySelector('.cm-footnote-ref')!);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('opens no note after Escape for the mark the pointer rests on while someone else rewrites its line', () => {
  const view = mount('A claim.[^1] Other.\n\n[^1]: The note.');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(view.contentDOM.querySelector('.cm-footnote-ref')!);
  vi.advanceTimersByTime(300);
  expect(card()).not.toBeNull();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  view.dispatch({ changes: { from: 0, to: view.state.doc.line(1).to, insert: 'Another claim.[^1] Other.' } });
  point(view.contentDOM.querySelector('.cm-footnote-ref')!);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it.each([['its cell', 'Cell'], ['another cell of its table', 'Head']])(
  'opens no note after Escape for the mark of a closed cell while someone else writes in %s',
  (_, before) => {
    const view = mount('Intro\n\n| Head |\n| --- |\n| Cell[^1] |\n\n[^1]: The note of a cell.');
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
      return (this.toString() === '[^1]' ? [new DOMRect(40, 0, 30, 20)] : []) as unknown as DOMRectList;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const rest = () => point(view.contentDOM.querySelector('td .cm-md-cell-text')!, { clientX: 50, clientY: 10 });
    rest();
    vi.advanceTimersByTime(300);
    expect(card()).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    view.dispatch({ changes: { from: view.state.doc.toString().indexOf(before), insert: 'X' } });
    rest();
    vi.advanceTimersByTime(1000);
    expect(card()).toBeNull();
    point(view.contentDOM.querySelector('.cm-line')!);
    rest();
    vi.advanceTimersByTime(300);
    expect(card()?.textContent?.trim()).toBe('The note of a cell.');
  },
);

it('opens the note of the mark that takes the place of the one dismissed with Escape', () => {
  const view = mount('A claim.[^1][^2] Tail.\n\n[^1]: The first note.\n[^2]: The second note.');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(view.contentDOM.querySelector('.cm-footnote-ref')!);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The first note.');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  view.dispatch({ changes: { from: 8, to: 12 } });
  point(view.contentDOM.querySelector('.cm-footnote-ref')!);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The second note.');
});

it('closes the note of a closed cell, and ends the wait for it, when the mark scrolls away inside the cell the pointer rests on', () => {
  const view = mount('Intro\n\n| A |\n| --- |\n| A long cell[^1] |\n\n[^1]: The note of a cell.');
  let top = 0;
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    return (this.toString() === '[^1]' ? [new DOMRect(40, top, 30, 20)] : []) as unknown as DOMRectList;
  });
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(40, top, 30, 20));
  const label = view.contentDOM.querySelector('td .cm-md-cell-text')!;
  document.elementFromPoint = () => label;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(label, { clientX: 50, clientY: 10 });
  vi.advanceTimersByTime(100);
  // The pointer stays on the text of the cell, so the browser sends no pointer event.
  top = 40;
  document.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
  point(label, { clientX: 50, clientY: 50 });
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The note of a cell.');
  top = 80;
  document.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(300);
  expect(card()).toBeNull();
});

it('opens the note of the mark that takes the place of the one the pointer was waiting on', () => {
  const view = mount('A claim.[^1][^2] Tail.\n\n[^1]: The first note.\n[^2]: The second note.');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(view.contentDOM.querySelector('.cm-footnote-ref')!);
  vi.advanceTimersByTime(100);
  view.dispatch({ changes: { from: 8, to: 12 } });
  point(view.contentDOM.querySelector('.cm-footnote-ref')!);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The second note.');
});

/** Writes as someone else above the text, and lets the editor measure: it scrolls then to keep the text in its place. */
async function writeAbove(view: EditorView, place: { settled: boolean }) {
  view.dispatch({ changes: { from: 0, insert: 'Added.\n\n' } });
  place.settled = false;
  view.requestMeasure({ read() {}, write() { place.settled = true; } });
  await frames();
  document.dispatchEvent(new Event('scroll'));
}

it.each([['the note is open', 300, 5000], ['the pointer waits', 100, 200]])(
  'shows the note of the mark the pointer rests on when someone else writes above it and the page scrolls to keep its place, while %s',
  async (_, before, after) => {
    const view = mount('Intro.\n\nA claim.[^1] Tail.\n\n[^1]: The note.');
    const mark = () => view.contentDOM.querySelector('.cm-footnote-ref')!;
    const place = { settled: true };
    document.elementFromPoint = () => (place.settled ? mark() : view.contentDOM.querySelector('.cm-line'));
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(40, 0, 30, 20));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    point(mark());
    vi.advanceTimersByTime(before);
    await writeAbove(view, place);
    vi.advanceTimersByTime(after);
    expect(card()?.textContent?.trim()).toBe('The note.');
  },
);

it('opens no note after Escape for the mark of a page drawn inside the editor while someone else writes above it', async () => {
  const view = mount('Intro.');
  const mark = embedPage(view);
  const place = { settled: true };
  document.elementFromPoint = () => (place.settled ? mark : view.contentDOM.querySelector('.cm-line'));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  point(mark);
  vi.advanceTimersByTime(300);
  expect(card()?.textContent?.trim()).toBe('The embedded note.');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await writeAbove(view, place);
  point(mark);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('moves the note of a page drawn inside the editor with its mark on an edit of someone else, and closes it when the reader types', async () => {
  const view = mount('Intro.');
  const mark = embedPage(view);
  let top = 100;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this === mark ? new DOMRect(40, top, 10, 20) : new DOMRect(0, 0, 200, 40);
  });
  mark.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1 }));
  expect(card()?.style.top).toBe('126px');
  top = 160;
  view.dispatch({ changes: { from: 0, insert: 'Added.\n\n' } });
  await frames();
  expect(card()?.style.top).toBe('186px');
  view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
  expect(card()).toBeNull();
});

/** A closed cell whose mark can move while the pointer stays at one place on the text of the cell. */
function longCell() {
  const view = mount('Intro.\n\n| A |\n| --- |\n| A long cell[^1] |\n\n[^1]: The note of a cell.');
  const box = { top: 0 };
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    return (this.toString() === '[^1]' ? [new DOMRect(40, box.top, 30, 20)] : []) as unknown as DOMRectList;
  });
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(40, box.top, 30, 20));
  const label = () => view.contentDOM.querySelector('td .cm-md-cell-text')!;
  document.elementFromPoint = () => label();
  return {
    view,
    move: (dx = 0) => point(label(), { clientX: 50 + dx, clientY: 10 }),
    scrollTo(top: number) {
      box.top = top;
      document.dispatchEvent(new Event('scroll'));
    },
    shiftTo(top: number) { box.top = top; },
  };
}

it('opens no note after Escape for the mark of a closed cell that scrolled under the pointer', () => {
  const { move, scrollTo, shiftTo } = longCell();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  shiftTo(40);
  move();
  scrollTo(0);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  move(1);
  vi.advanceTimersByTime(1000);
  expect(card()).toBeNull();
});

it('keeps the note of a closed cell open when its mark scrolls away from the pointer and back in time', () => {
  const { move, scrollTo } = longCell();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  move();
  vi.advanceTimersByTime(300);
  scrollTo(40);
  vi.advanceTimersByTime(100);
  scrollTo(0);
  vi.advanceTimersByTime(5000);
  expect(card()?.textContent?.trim()).toBe('The note of a cell.');
});

it.each([['the note is open', 300], ['the pointer waits', 100]])(
  'shows no note of a closed cell once an edit of someone else moved its mark from under the pointer, while %s',
  async (_, before) => {
    const { view, move, shiftTo } = longCell();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    move();
    vi.advanceTimersByTime(before);
    shiftTo(40);
    view.dispatch({ changes: { from: 0, insert: 'Added.\n\n' } });
    await frames();
    vi.advanceTimersByTime(1000);
    expect(card()).toBeNull();
  },
);
