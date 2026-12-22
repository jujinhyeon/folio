// @vitest-environment jsdom
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState, StateEffect } from '@codemirror/state';
import { EditorView, keymap, type BlockInfo } from '@codemirror/view';
import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { undoKeymap } from './collab/undo';
import { folioCollab } from './collab-sync';
import { livePreview, livePreviewConfig } from './live-preview';
import { markdownEditorExtensions } from './markdown-setup';
import { parseGfmTable } from './table/model/gfm-table';
import { activeBlocks, blockAt, columnDrop, levelDrop, convertBlocks, moveBlocks, pageBlocks } from './page-blocks';
import { editorServicesFacet, type CreatedChildPage } from './editor-services';
import { copySyncedBlock } from './synced-paragraph';
import { dateOptions, mentionCompletions } from './mentions';
import { clearPageIndex } from './page-index';
import { clearMentionIndex } from './mention-index';
import { slashMenu } from './slash-menu';
import { openSearchPanel, searchPanelOpen } from '@codemirror/search';
import { protectPageTitle } from './protected-title';

Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const views: EditorView[] = [];
const docs: Y.Doc[] = [];
function mount(doc: string, at: string, live = true, readOnly = false) {
  const ydoc = new Y.Doc();
  docs.push(ydoc);
  const text = ydoc.getText('content');
  text.insert(0, doc);
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc, selection: { anchor: doc.indexOf(at) + at.length },
      extensions: [
        markdownEditorExtensions(), livePreview, livePreviewConfig(live, { space: 'test', pagePath: 'a.md', pageId: 'P' }),
        protectPageTitle(), EditorState.readOnly.of(readOnly), keymap.of(undoKeymap), folioCollab(text, new Awareness(ydoc)),
      ],
    }),
  });
  views.push(view);
  return view;
}

function key(view: EditorView, key: string, modifiers: KeyboardEventInit = {}) {
  const code = key.length === 1 ? 'Key' + key.toUpperCase() : key;
  view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, key, ...modifiers }));
  const { from, to } = view.state.selection.main;
  return view.state.sliceDoc(from, to);
}

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  for (const doc of docs.splice(0)) doc.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  clearPageIndex();
  clearMentionIndex();
});

it('selects a block before the page and extends in both directions across separators', () => {
  const doc = '# Title\n\nFirst\n\nSecond\n\nLast';
  const view = mount(doc, 'Sec');
  expect(key(view, 'Escape')).toBe('Second');
  expect(key(view, 'ArrowUp', { shiftKey: true })).toBe('First\n\nSecond');
  expect(key(view, 'ArrowDown', { shiftKey: true })).toBe('Second');
  expect(key(view, 'ArrowDown', { shiftKey: true })).toBe('Second\n\nLast');
  expect(key(view, 'Escape')).toBe('');
  expect(key(view, 'a', mod)).toBe('Second');
  expect(key(view, 'a', mod)).toBe(doc);
});

it('moves a parent with its descendants in one undoable collaborative edit', () => {
  const doc = '# Title\n\n- A\n  - A1\n- B\n  - B1';
  const view = mount(doc, '- A');
  key(view, 'ArrowDown', { altKey: true });
  expect(view.state.doc.toString()).toBe('# Title\n\n- B\n  - B1\n- A\n  - A1');
  expect(docs[0].getText('content').toString()).toBe(view.state.doc.toString());
  key(view, 'z', mod);
  expect(view.state.doc.toString()).toBe(doc);
});

it('duplicates a callout without splitting its title and body', () => {
  const callout = '> [!NOTE] Report\n> First\n> Second';
  const view = mount(callout, 'First');
  expect(key(view, 'd', mod)).toBe(callout);
  expect(view.state.doc.toString()).toBe(callout + '\n\n' + callout);
  key(view, 'Backspace');
  expect(view.state.doc.toString()).toBe(callout);
});

it('keeps a table and a fenced block whole when moving several blocks to a new slot', () => {
  const body = '[//]: # (folio-table: bg=A1:blue)\n| A | B |\n| --- | --- |\n| C | D |\n\n```js\nexample()\n```';
  const view = mount('# Title\n\nFirst\n\n' + body + '\n\nLast', 'example');
  key(view, 'Escape');
  expect(key(view, 'ArrowUp', { shiftKey: true })).toBe(body);
  moveBlocks(view, activeBlocks(view.state)!, 0);
  expect(view.state.doc.toString()).toBe('# Title\n\n' + body + '\n\nFirst\n\nLast');
});

it('nests a paragraph under the previous paragraph and restores its place after reloading', () => {
  const doc = '# Title\n\nFirst\n\nSecond';
  const view = mount(doc, 'Sec');
  key(view, 'Tab');
  const reopened = mount(view.state.doc.toString(), 'Fir');
  expect(pageBlocks(reopened.state)).toHaveLength(1);
  expect(key(reopened, 'Escape')).toContain('Second');
  key(view, 'Tab', { shiftKey: true });
  expect(view.state.doc.toString()).toBe(doc);
});

it('converts only selected paragraphs and keeps inline markup', () => {
  const view = mount('# Title\n\n**First**\n\nSecond\n\nLast', 'Fir');
  key(view, 'Escape');
  key(view, 'ArrowDown', { shiftKey: true });
  convertBlocks(view, activeBlocks(view.state)!, 'task');
  expect(view.state.doc.toString()).toBe('# Title\n\n- [ ] **First**\n- [ ] Second\n\nLast');
});

it('turns text into a heading from a suffix command', () => {
  const view = mount('# Title\n\n**First**/turn', '/turn');
  const pos = view.state.selection.main.head;
  const menu = slashMenu(new CompletionContext(view.state, pos, false))!;
  const item = menu.options.find(entry => entry.label === 'Heading 2')!;
  if (typeof item.apply !== 'function') throw Error('missing command');
  item.apply(view, item, menu.from, pos);
  expect(view.state.doc.toString()).toBe('# Title\n\n## **First**');
});

it('leaves the title, source mode, read-only views and text selections out of block commands', () => {
  const doc = '# Title\n\nFirst\n\nLast';
  for (const view of [mount(doc, 'Title'), mount(doc, 'First', false), mount(doc, 'First', true, true)]) {
    expect(key(view, 'Escape')).toBe('');
  }
  const view = mount(doc, 'First');
  view.dispatch({ selection: { anchor: 9, head: 12 } });
  expect(activeBlocks(view.state)).toBeNull();
});

it('keeps prose belonging to a parent between two child lists', () => {
  const view = mount('- A\n  - B\n\n  Parent details\n\n  - C', '- B');
  expect(key(view, 'Escape')).toBe('  - B');
  key(view, 'Delete');
  expect(view.state.doc.toString()).toContain('  Parent details\n\n  - C');
});

it('separates a converted paragraph from the preceding list', () => {
  const view = mount('- A\n- B\n- C', '- B');
  convertBlocks(view, activeBlocks(view.state)!, 'text');
  expect(pageBlocks(view.state).map(item => item.kind)).toEqual(['ListItem', 'Paragraph', 'ListItem']);
});

it('keeps a paragraph dropped between two list items independent', () => {
  const view = mount('- A\n- B\n- C\n\nLast', 'Last');
  moveBlocks(view, activeBlocks(view.state)!, 1);
  expect(pageBlocks(view.state).map(item => item.kind)).toEqual(['ListItem', 'Paragraph', 'ListItem', 'ListItem']);
});

it('restarts numbering when indenting an explicitly selected item', () => {
  const view = mount('1. First\n2. Second', 'Second');
  key(view, 'Escape');
  key(view, 'Tab');
  expect(view.state.doc.toString()).toBe('1. First\n   1. Second');
});

it('does not move text with the selection shortcut unless a block was selected', () => {
  const doc = 'First\n\nSecond';
  const view = mount(doc, 'Fi');
  key(view, 'ArrowDown', { ...mod, shiftKey: true });
  expect(view.state.doc.toString()).toBe(doc);
});

it('preserves literal numbers and removes an indented heading marker on conversion', () => {
  const view = mount('A\n2. Something\n\n  ## Heading', 'Something');
  convertBlocks(view, activeBlocks(view.state)!, 'heading2');
  expect(view.state.doc.toString()).toContain('## 2. Something');
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  convertBlocks(view, activeBlocks(view.state)!, 'text');
  expect(view.state.doc.toString()).toMatch(/\n\nHeading$/);
});

it('does not move prose into an unterminated fence', () => {
  const doc = 'Prose\n\n```js\ncode';
  const view = mount(doc, 'Prose');
  key(view, 'ArrowDown', { altKey: true });
  expect(view.state.doc.toString()).toBe(doc);
});

it('keeps unselected text after a newly converted list item outside the list', () => {
  const view = mount('A\nB\nC', 'B');
  convertBlocks(view, activeBlocks(view.state)!, 'list');
  expect(pageBlocks(view.state).map(item => item.kind)).toEqual(['Paragraph', 'ListItem', 'Paragraph']);
});

function setLineGeometry(view: EditorView) {
  const height = 24;
  const box = (n: number) => {
    const { from, to } = view.state.doc.line(n);
    return { from, to, top: (n - 1) * height, bottom: n * height, height } as BlockInfo;
  };
  view.coordsAtPos = pos => new DOMRect(0, view.documentTop + box(view.state.doc.lineAt(pos).number).top, 0, height);
  view.lineBlockAt = pos => box(view.state.doc.lineAt(pos).number);
  view.lineBlockAtHeight = y => box(Math.min(view.state.doc.lines, 1 + Math.floor(y / height)));
}

it('aligns the gutter with the heading, cancels without editing and inserts below it in one undo step', () => {
  const doc = '# Title\n\n## Section\nNext';
  const view = mount(doc, 'Next');
  setLineGeometry(view);
  view.contentDOM.getBoundingClientRect = () => new DOMRect(50, 0, 700, 400);
  view.coordsAtPos = () => new DOMRect(74, 68, 0, 30);
  const hover = () => view.scrollDOM.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, clientY: view.documentTop + 64 }));
  hover();
  const add = view.dom.querySelector<HTMLButtonElement>('.folio-block-add')!;
  expect(add.hidden).toBe(false);
  expect(add.style.top).toBe('71px');
  expect(view.dom.querySelector<HTMLElement>('.folio-block-handle')!.style.top).toBe(add.style.top);
  add.click();
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(view.state.doc.toString()).toBe(doc);
  expect(view.state.selection.main.head).toBe(doc.length);
  hover();
  add.click();
  const menu = document.querySelector<HTMLElement>('[data-variant="insert"]')!;
  menu.dispatchEvent(new Event('scroll'));
  expect(menu.isConnected).toBe(true);
  const task = Array.from(menu.querySelectorAll('button')).find(button => button.textContent?.startsWith('Checklist'))!;
  task.click();
  expect(view.state.doc.toString()).toBe('# Title\n\n## Section\n\n- [ ] \n\nNext');
  expect(view.state.selection.main.head).toBe(view.state.doc.line(5).to);
  key(view, 'z', mod);
  expect(view.state.doc.toString()).toBe(doc);
});

it('filters the empty-line insert menu without writing the query into the document', () => {
  const doc = '# Title\n\nBody';
  const view = mount(doc, 'Body');
  setLineGeometry(view);
  view.scrollDOM.dispatchEvent(new MouseEvent('mousemove', { clientX: 80, clientY: view.documentTop + 27 }));
  const add = view.dom.querySelector<HTMLButtonElement>('.folio-block-add')!;
  expect(add.hidden).toBe(false);
  expect(view.dom.querySelector<HTMLButtonElement>('.folio-block-handle')!.hidden).toBe(true);
  add.click();
  const search = document.querySelector<HTMLInputElement>('[data-variant="insert"] input')!;
  const labels = Array.from(document.querySelectorAll('.folio-tablemenu__label'), label => label.firstChild?.textContent);
  expect(labels.slice(0, 4)).toEqual(['Plain text', 'Page', 'Checklist', 'Heading 1']);
  search.value = 'zzzzzz';
  search.dispatchEvent(new Event('input'));
  search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  expect(document.querySelector<HTMLElement>('.folio-tablemenu__empty')?.hidden).toBe(false);
  search.value = 'h2';
  search.dispatchEvent(new Event('input'));
  expect(view.state.doc.toString()).toBe(doc);
  search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(view.state.doc.toString()).toBe('# Title\n\n## \n\nBody');
  expect(view.hasFocus).toBe(true);
});

it('selects whole adjacent blocks when dragging from the right margin', () => {
  const view = mount('First\n\nSecond\n\nLast', 'First');
  setLineGeometry(view);
  Object.defineProperty(view.scrollDOM, 'clientWidth', { value: 900 });
  view.contentDOM.getBoundingClientRect = () => new DOMRect(50, 0, 700, 400);
  const y = (pos: number) => view.documentTop + view.lineBlockAt(pos).top + 1;
  view.scrollDOM.dispatchEvent(new MouseEvent('mousedown', { clientX: 800, clientY: y(0), bubbles: true, cancelable: true }));
  window.dispatchEvent(new MouseEvent('mousemove', { clientX: 800, clientY: y(8) }));
  window.dispatchEvent(new MouseEvent('mouseup', { clientX: 800, clientY: y(8) }));
  const { from, to } = view.state.selection.main;
  expect(view.state.sliceDoc(from, to)).toBe('First\n\nSecond');
});

it('cancels a handle drag on Escape or an intervening document change', () => {
  const doc = 'First\n\nSecond\n\nLast';
  const view = mount(doc, 'First');
  setLineGeometry(view);
  view.scrollDOM.getBoundingClientRect = () => new DOMRect(0, 0, 800, 400);
  for (const escape of [true, false]) {
    const y = view.documentTop + 1;
    view.scrollDOM.dispatchEvent(new MouseEvent('mousemove', { clientX: 40, clientY: y }));
    const handle = view.dom.querySelector<HTMLButtonElement>('.folio-block-handle')!;
    expect(handle.hidden).toBe(false);
    handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: y, bubbles: true, cancelable: true }));
    const point = { clientX: 100, clientY: y + 140 };
    window.dispatchEvent(new MouseEvent('mousemove', point));
    expect(view.dom.querySelector<HTMLElement>('.folio-block-guide')!.hidden).toBe(false);
    if (escape) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    else view.dispatch({ changes: { from: 0, insert: 'New\n\n' } });
    window.dispatchEvent(new MouseEvent('mouseup', point));
    expect(view.dom.querySelector('.folio-block-preview')).toBeNull();
    expect(view.state.doc.toString()).toBe(escape ? doc : 'New\n\n' + doc);
  }
});

it('keeps a paragraph independent after moving or removing the last item above it', () => {
  for (const action of ['Delete', 'ArrowDown']) {
    const view = mount('- A\n- B\n\nC', '- B');
    key(view, 'Escape');
    key(view, action, { altKey: action === 'ArrowDown' });
    expect(pageBlocks(view.state)[1]?.kind).toBe('Paragraph');
    expect(view.state.doc.toString()).toContain('- A\n\nC');
  }
});

function space(view: EditorView) {
  const pos = view.state.selection.main.head;
  return view.state.facet(EditorView.inputHandler).some(handler => handler(view, pos, pos, ' ', () => view.state.update()));
}

it('uses typed spaces to start a task, a toggle or a quotation in live prose', () => {
  for (const [marker, markdown] of [['[]', '- [ ] '], ['>', '> [!toggle]- '], ['"', '> ']]) {
    const view = mount('# Title\n\n' + marker, marker);
    expect(space(view)).toBe(true);
    expect(view.state.doc.line(3).text).toBe(markdown);
    expect(view.state.selection.main.head).toBe(view.state.doc.length);
  }
  expect(space(mount('```\n[]\n```', '[]'))).toBe(false);
  expect(space(mount('>', '>', false))).toBe(false);
  expect(space(mount('[]', '[]', true, true))).toBe(false);
});

it('checks and unchecks a nested task without adding a line', () => {
  const view = mount('- Parent\n  - [ ] Review', 'Rev');
  key(view, 'Enter', mod);
  expect(view.state.doc.line(2).text).toBe('  - [x] Review');
  key(view, 'Enter', mod);
  expect(view.state.doc.toString()).toBe('- Parent\n  - [ ] Review');
});

it('folds a toggle from its body without changing the document', () => {
  const doc = '> [!toggle]+ Summary\n> Detail';
  const view = mount(doc, 'Detail');
  key(view, 'Enter', mod);
  expect(view.state.selection.main.head).toBe(view.state.doc.line(1).to);
  expect(view.state.doc.toString()).toBe(doc);
});

it('opens a link for selected text and leaves a bare caret for the switcher', () => {
  const view = mount('Text', 'Text');
  key(view, 'k', mod);
  expect(document.querySelector('.folio-link-pop')).toBeNull();
  view.dispatch({ selection: { anchor: 0, head: 4 } });
  key(view, 'k', mod);
  expect(document.querySelector('.folio-link-pop')).toBeTruthy();
  document.querySelector('.folio-link-pop__input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
});

it('converts a paragraph from its leading command and undoes and redoes in one step', () => {
  const view = mount('# Title\n\n/turn**Report**', '/turn');
  const pos = view.state.selection.main.head;
  const menu = slashMenu(new CompletionContext(view.state, pos, false))!;
  const option = menu.options.find(entry => entry.label === 'Heading 2')!;
  if (typeof option.apply !== 'function') throw Error('missing command');
  option.apply(view, option, menu.from, pos);
  expect(view.state.doc.line(3).text).toBe('## **Report**');
  key(view, 'z', mod);
  expect(view.state.doc.line(3).text).toBe('/turn**Report**');
  key(view, 'Z', { ...mod, shiftKey: true, keyCode: 90 });
  expect(view.state.doc.line(3).text).toBe('## **Report**');
});

it('drops a paragraph beside another with inline formatting, pipes and intervening content intact', () => {
  const doc = '# Title\n\n**First**\n\nMiddle\n\nLast | text';
  const view = mount(doc, 'Last');
  const siblings = pageBlocks(view.state);
  columnDrop(view.state, activeBlocks(view.state)!, { siblings, first: 0, last: 0 }, true)!(view);
  const table = parseGfmTable(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to))!;
  expect(table.rows).toEqual([['Last | text', '**First**']]);
  expect(table.attrs?.layout).toBe('columns');
  expect(view.state.doc.toString().endsWith('\n\nMiddle')).toBe(true);
  key(view, 'z', mod);
  expect(view.state.doc.toString()).toBe(doc);
});

it('moves an item and its subtree into another list and back to the root', () => {
  const view = mount('- A\n  - A1\n- B\n  - B1\n- C', '- B');
  const target = blockAt(pageBlocks(view.state), 5)!;
  levelDrop(view.state, activeBlocks(view.state)!, target, true)!(view);
  expect(view.state.doc.toString()).toBe('- A\n  - A1\n  - B\n    - B1\n- C');
  const end = blockAt(pageBlocks(view.state), view.state.doc.length)!;
  levelDrop(view.state, activeBlocks(view.state)!, end, true)!(view);
  expect(view.state.doc.toString()).toBe('- A\n  - A1\n- C\n- B\n  - B1');
});

it('leaves an empty top-level task with Enter', () => {
  const view = mount('- [x] Review\n- [ ] ', '- [ ] ');
  key(view, 'Enter');
  expect(view.state.doc.toString()).toBe('- [x] Review\n\n');
  view.dispatch(view.state.replaceSelection('Body'));
  expect(pageBlocks(view.state).map(block => block.kind)).toEqual(['ListItem', 'Paragraph']);
});

it('keeps the block drag active when an unrelated extension is reconfigured', () => {
  const view = mount('First\n\nSecond', 'First');
  setLineGeometry(view);
  view.scrollDOM.getBoundingClientRect = () => new DOMRect(0, 0, 900, 400);
  view.contentDOM.getBoundingClientRect = () => new DOMRect(50, 0, 700, 400);
  const y = view.documentTop + 1;
  view.scrollDOM.dispatchEvent(new MouseEvent('mousemove', { clientX: 140, clientY: y }));
  view.dom.querySelector<HTMLButtonElement>('.folio-block-handle')!.dispatchEvent(
    new MouseEvent('mousedown', { clientX: 60, clientY: y, bubbles: true, cancelable: true }),
  );
  const point = { clientX: 730, clientY: y + 50 };
  window.dispatchEvent(new MouseEvent('mousemove', point));
  view.dispatch({ effects: StateEffect.appendConfig.of(EditorState.tabSize.of(4)) });
  window.dispatchEvent(new MouseEvent('mouseup', point));
  expect(parseGfmTable(view.state.doc.toString())?.rows).toEqual([['Second', 'First']]);
});

it('offers people, dates and accessible pages together, with ordinary link and date storage', async () => {
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.endsWith('/tree')
    ? { tree: [{ id: 'Q', title: 'Report', path: 'notes/report.md', kind: 'doc' }] }
    : { users: [{ name: 'Alex', username: 'alex' }] }));
  const view = mount('See @', '@');
  const results = await mentionCompletions(new CompletionContext(view.state, 5, false));
  const writes = results?.options.map(option => option.apply);
  expect(writes).toContain('@alex');
  expect(writes).toContain('[Report](notes/report.md)');
  expect(writes?.some(text => typeof text === 'string' && /^\d{4}-\d\d-\d\d$/.test(text))).toBe(true);
  expect(dateOptions('tomorrow', new Date(2024, 11, 31))[0].apply).toBe('2025-01-01');
  expect(dateOptions('2025-02-29')).toEqual([]);
});

async function startPage() {
  const view = mount('First\n\n/page', '/page');
  let resolve!: (page: CreatedChildPage | null) => void;
  const pending = new Promise<CreatedChildPage | null>(done => { resolve = done; });
  const createChildPage = vi.fn(() => pending);
  const openPage = vi.fn();
  view.dispatch({ effects: StateEffect.appendConfig.of(editorServicesFacet.of({ createChildPage, openPage, openMermaidEditor() {} })) });
  const menu = slashMenu(new CompletionContext(view.state, view.state.doc.length, false))!;
  const item = menu.options[0];
  expect(item.label).toBe('Page');
  if (typeof item.apply !== 'function') throw Error('missing command');
  item.apply(view, item, menu.from, view.state.doc.length);
  await Promise.resolve();
  const input = document.querySelector<HTMLInputElement>('.folio-subpage input')!;
  input.value = 'Plan';
  input.form!.dispatchEvent(new Event('submit', { cancelable: true }));
  expect(createChildPage).toHaveBeenCalledWith({ title: 'Plan', markdown: '' });
  return { view, openPage, finish: async () => {
    resolve({ id: 'Q', path: 'a/plan.md', title: 'Plan' });
    await pending;
    await Promise.resolve();
  } };
}

it('adds space for a child link only when creation succeeds from the gutter', async () => {
  const doc = '# Title\n\nBody\nNext';
  const view = mount(doc, 'Next');
  const createChildPage = vi.fn(async () => ({ id: 'Q', path: 'a/plan.md', title: 'Plan' }));
  view.dispatch({ effects: StateEffect.appendConfig.of(editorServicesFacet.of({ createChildPage, openMermaidEditor() {} })) });
  setLineGeometry(view);
  view.contentDOM.getBoundingClientRect = () => new DOMRect(50, 0, 700, 400);
  view.scrollDOM.dispatchEvent(new MouseEvent('mousemove', { clientX: 80, clientY: view.documentTop + 55 }));
  view.dom.querySelector<HTMLButtonElement>('.folio-block-add')!.click();
  document.querySelectorAll<HTMLButtonElement>('[data-variant="insert"] button')[1].click();
  await Promise.resolve();
  expect(view.state.doc.toString()).toBe(doc);
  const input = document.querySelector<HTMLInputElement>('.folio-subpage input')!;
  input.value = 'Plan';
  input.form!.dispatchEvent(new Event('submit', { cancelable: true }));
  await vi.waitFor(() => expect(view.state.doc.toString()).toBe('# Title\n\nBody\n\n[Plan](a/plan.md)\n\nNext'));
});

it('maps a pending child link through concurrent edits and opens the new page', async () => {
  const { view, finish, openPage } = await startPage();
  view.dispatch({ changes: { from: 0, insert: 'Intro\n\n' } });
  await finish();
  expect(view.state.doc.toString()).toBe('Intro\n\nFirst\n\n[Plan](a/plan.md)');
  expect(openPage).toHaveBeenCalledWith('/s/test/p/Q');
});

it('never overwrites a replaced slash command with a late child link', async () => {
  const { view, finish, openPage } = await startPage();
  view.dispatch({ changes: { from: 7, to: view.state.doc.length, insert: 'Revised' } });
  await finish();
  expect(view.state.doc.toString()).toBe('First\n\nRevised');
  expect(openPage).not.toHaveBeenCalled();
});

it('copies a reference without copying the source text and reuses its ID', async () => {
  const view = mount('# Title\n\nExample', 'Example');
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await copySyncedBlock(view, activeBlocks(view.state)!);
  const marker = view.state.doc.line(3).text.split(' ')[1];
  expect(marker).toMatch(/^\^sync-/);
  await copySyncedBlock(view, activeBlocks(view.state)!);
  expect(writeText.mock.calls).toEqual([['![[a.md#' + marker + ']]'], ['![[a.md#' + marker + ']]']]);
});

it('keeps a single sync source after duplicating a paragraph and preserves literal code', () => {
  const view = mount('Original ^sync-abcd\n\n```\nExample ^sync-123\n```', 'Original');
  key(view, 'Escape');
  key(view, 'ArrowDown', { shiftKey: true });
  const copy = key(view, 'd', mod);
  expect(copy).toBe('Original\n\n```\nExample ^sync-123\n```');
  expect(view.state.doc.toString().split('^sync-abcd')).toHaveLength(2);
});

it('removes the old marker when converting at the start of a heading, task, quote or list', () => {
  for (const prefix of ['## ', '- [x] ', '> ', '- ', '1. ']) {
    const view = mount('# Title\n\n' + prefix + '/turnReview', '/turn');
    const pos = view.state.selection.main.head;
    const menu = slashMenu(new CompletionContext(view.state, pos, false))!;
    const option = menu.options.find(item => item.label === 'Heading 3')!;
    if (typeof option.apply !== 'function') throw Error('missing command');
    option.apply(view, option, menu.from, pos);
    expect(view.state.doc.line(3).text).toBe('### Review');
  }
});

it('retains the typed subpage title while another author edits the paragraph above', async () => {
  const view = mount('First\n\n/page', '/page');
  const pos = view.state.doc.length;
  const menu = slashMenu(new CompletionContext(view.state, pos, false))!;
  const item = menu.options[0];
  if (typeof item.apply !== 'function') throw Error('missing command');
  item.apply(view, item, menu.from, pos);
  await Promise.resolve();
  const input = document.querySelector<HTMLInputElement>('.folio-subpage input')!;
  input.value = 'In progress';
  view.dispatch({ changes: { from: 0, insert: 'Intro\n\n' } });
  expect(document.querySelector<HTMLInputElement>('.folio-subpage input')?.value).toBe('In progress');
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(document.querySelector('.folio-subpage')).toBeNull();
  expect(view.state.doc.toString()).toBe('Intro\n\nFirst\n\n/page');
});

it('consumes the link shortcut on a partial link selection without opening the switcher', () => {
  const doc = 'See [example](example.md) today';
  const view = mount(doc, 'See');
  view.dispatch({ selection: { anchor: 0, head: 8 } });
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'k', code: 'KeyK', ...mod });
  view.contentDOM.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(view.state.doc.toString()).toBe(doc);
  expect(document.querySelector('.folio-link-pop')).toBeNull();
});

it('keeps Shift+Enter lines in one paragraph and ordinary Enter lines separate', () => {
  const view = mount('# Title\n\nFirstSecond\nThird', 'First');
  key(view, 'Enter', { shiftKey: true });
  expect(view.state.doc.toString()).toBe('# Title\n\nFirst  \nSecond\nThird');
  expect(key(view, 'Escape')).toBe('First  \nSecond');
  expect(key(view, 'd', mod)).toBe('First  \nSecond');
  expect(view.state.doc.toString()).toBe('# Title\n\nFirst  \nSecond\n\nFirst  \nSecond\nThird');
});

it('keeps formatted lines together when lifting an indented paragraph after Shift+Enter', () => {
  const view = mount('Parent\n\n\u2003**FirstSecond**', 'First');
  key(view, 'Enter', { shiftKey: true });
  expect(view.state.doc.toString()).toBe('Parent\n\n\u2003**First  \n\u2003Second**');
  expect(key(view, 'Escape')).toBe('\u2003**First  \n\u2003Second**');
  key(view, 'Tab', { shiftKey: true });
  expect(view.state.doc.toString()).toBe('Parent\n\n**First  \nSecond**');
});

/** Types as the browser does: each input handler sees the character first. */
function type(view: EditorView, text: string) {
  for (const char of text) {
    const { from, to } = view.state.selection.main;
    const insert = () => view.state.update(view.state.replaceSelection(char), { userEvent: 'input.type' });
    if (!view.state.facet(EditorView.inputHandler).some(handler => handler(view, from, to, char, insert))) view.dispatch(insert());
  }
}

function remoteInsert(at: number, text: string) {
  const other = new Y.Doc();
  docs.push(other);
  Y.applyUpdate(other, Y.encodeStateAsUpdate(docs[0]));
  other.getText('content').insert(at, text);
  Y.applyUpdate(docs[0], Y.encodeStateAsUpdate(other));
}

it('counts a numbered list on after a block edit, in one undo step', () => {
  const doc = '1. A\n2. B\n3. C';
  const drop = (view: EditorView) => levelDrop(view.state, activeBlocks(view.state)!, blockAt(pageBlocks(view.state), view.state.doc.length)!, true)!(view);
  for (const [before, at, run, after] of [
    [doc, 'A', view => key(view, 'ArrowDown', { altKey: true }), '1. B\n2. A\n3. C'],
    [doc, 'A', view => key(view, 'd', mod), '1. A\n2. A\n3. B\n4. C'],
    [doc, 'A', view => { key(view, 'Escape'); key(view, 'Delete'); }, '1. B\n2. C'],
    [doc, 'B', view => { key(view, 'Escape'); key(view, 'Tab'); }, '1. A\n   1. B\n2. C'],
    [doc + '\n\nD', 'D', view => convertBlocks(view, activeBlocks(view.state)!, 'ordered'), doc + '\n\n4. D'],
    [doc + '\n\nD', 'D', view => moveBlocks(view, activeBlocks(view.state)!, 1), '1. A\n\nD\n\n2. B\n3. C'],
    ['1. A\n   1. B\n   2. C\n2. D', 'B', drop, '1. A\n   1. C\n2. D\n3. B'],
    ['1. A\n   1. B\n   2. C\n\n- D', 'C', drop, '1. A\n   1. B\n\n- D\n1. C'],
  ] as [string, string, (view: EditorView) => void, string][]) {
    const view = mount(before, at);
    run(view);
    expect(view.state.doc.toString()).toBe(after);
    key(view, 'z', mod);
    expect(view.state.doc.toString()).toBe(before);
  }
});

it('nests an item with a line that continues it from the margin', () => {
  const view = mount('- A\n  - B\n  - C\ncontinued', '- C');
  key(view, 'Escape');
  key(view, 'Tab');
  expect(view.state.doc.toString()).toBe('- A\n  - B\n    - C\ncontinued');
});

it('keeps the children of an item whose number gets longer', () => {
  const items = Array.from({ length: 9 }, (_, i) => i + 1 + '. Item');
  const view = mount([...items.slice(0, 8), '9. Last', '   - Child'].join('\n'), '1. Item');
  expect(key(view, 'd', mod)).toBe('2. Item');
  expect(view.state.doc.toString()).toMatch(/\n10\. Last\n {4}- Child$/);
});

it('leaves the numbers of a list alone when only its neighbour changes', () => {
  const view = mount('Text\n\n1. A\n1. B', 'Text');
  key(view, 'd', mod);
  expect(view.state.doc.toString()).toBe('Text\n\nText\n\n1. A\n1. B');
});

it('makes a quotation from a typed quotation mark, which closes itself', () => {
  const view = mount('# Title\n\n', '# Title\n\n');
  type(view, '" Said');
  expect(view.state.doc.toString()).toBe('# Title\n\n> Said');
});

it('keeps the line below a typed task, toggle or quotation out of the new block', () => {
  for (const [marker, markdown] of [['[]', '- [ ] '], ['>', '> [!toggle]- '], ['"', '> ']]) {
    const view = mount('Above\nBelow', 'Above');
    key(view, 'Enter');
    type(view, marker + ' New');
    expect(view.state.doc.toString()).toBe('Above\n' + markdown + 'New\n\nBelow');
    expect(pageBlocks(view.state)).toHaveLength(3);
  }
  const list = mount('[]\n- [ ] Next', '[]');
  type(list, ' New');
  expect(list.state.doc.toString()).toBe('- [ ] New\n- [ ] Next');
});

it('keeps blocks selected while another author edits elsewhere', () => {
  const view = mount('First\n\nSecond\n\nThird', 'Second');
  key(view, 'Escape');
  remoteInsert(5, ' line');
  key(view, 'ArrowDown', { altKey: true });
  expect(view.state.doc.toString()).toBe('First line\n\nThird\n\nSecond');
  remoteInsert(0, 'Intro\n\n');
  expect(key(view, 'ArrowUp', { shiftKey: true })).toBe('Third\n\nSecond');
  key(view, 'Delete');
  expect(view.state.doc.toString()).toBe('Intro\n\nFirst line');
});

it('keeps the block menu open while another author edits elsewhere', () => {
  const view = mount('First\n\nSecond\n\nThird', 'Second');
  const menu = () => document.querySelector<HTMLElement>('[data-variant="blocks"]');
  const open = () => key(view, '/', { ...mod, code: 'Slash' });
  open();
  remoteInsert(5, ' line');
  Array.from(menu()!.querySelectorAll('button')).find(button => button.textContent === 'Delete')!.click();
  expect(view.state.doc.toString()).toBe('First line\n\nThird');
  open();
  remoteInsert(view.state.doc.length, '!');
  expect(menu()).toBeNull();
});

it('inserts at the moved line when another author edits above an open insert menu', () => {
  const view = mount('First\n\nSecond', 'Second');
  setLineGeometry(view);
  view.scrollDOM.dispatchEvent(new MouseEvent('mousemove', { clientX: 80, clientY: view.documentTop + 27 }));
  view.dom.querySelector<HTMLButtonElement>('.folio-block-add')!.click();
  const search = document.querySelector<HTMLInputElement>('[data-variant="insert"] input')!;
  search.value = 'h2';
  search.dispatchEvent(new Event('input'));
  remoteInsert(0, 'Intro\n\n');
  search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(view.state.doc.toString()).toBe('Intro\n\nFirst\n\n## \n\nSecond');
});

it('lifts, nests and drops tab-indented items with their children', () => {
  const doc = '- A\n\t- B\n\t\t- C';
  const lifted = mount(doc, '- B');
  key(lifted, 'Tab', { shiftKey: true });
  expect(lifted.state.doc.toString()).toBe('- A\n- B\n\t- C');
  key(lifted, 'Tab');
  expect(lifted.state.doc.toString()).toBe(doc);
  const numbered = mount('1. A\n\t1. B\n\t2. C\n\t\t- D', '2. C');
  key(numbered, 'Tab');
  expect(numbered.state.doc.toString()).toBe('1. A\n\t1. B\n\t\t1. C\n\t\t\t- D');
  const mixed = mount('- A\n  - B\n\t- C\n- D', '- B');
  levelDrop(mixed.state, activeBlocks(mixed.state)!, blockAt(pageBlocks(mixed.state), mixed.state.doc.length)!, true)!(mixed);
  expect(pageBlocks(mixed.state)).toHaveLength(3);
});

it('checks a task inside a toggle or a quotation', () => {
  for (const lead of ['> [!toggle]+ Summary\n> ', '> ', '> > ']) {
    const view = mount(lead + '- [ ] Review', 'Review');
    key(view, 'Enter', mod);
    expect(view.state.doc.toString()).toBe(lead + '- [x] Review');
  }
  const code = '> ```\n> - [ ] Review\n> ```';
  const literal = mount(code, 'Review');
  key(literal, 'Enter', mod);
  expect(literal.state.doc.toString()).not.toContain('[x]');
});

it('closes the find panel with Escape before it selects a block', () => {
  const view = mount('Text', 'Text');
  openSearchPanel(view);
  view.focus();
  expect(key(view, 'Escape')).toBe('');
  expect(searchPanelOpen(view.state)).toBe(false);
  expect(key(view, 'Escape')).toBe('Text');
});

it('takes back Shift+Enter with one Backspace', () => {
  for (const [doc, at] of [['FirstSecond', 'First'], ['First', 'First'], ['Parent\n\n\u2003FirstSecond', 'First']]) {
    const view = mount(doc, at);
    key(view, 'Enter', { shiftKey: true });
    key(view, 'Backspace');
    expect(view.state.doc.toString()).toBe(doc);
  }
});

it('moves a list item that holds only a formula or an embed as an item', () => {
  for (const item of ['- $$x$$', '- ![[note]]']) {
    const view = mount('- A\n' + item + '\n- C', '- C');
    key(view, 'ArrowUp', { altKey: true });
    expect(view.state.doc.toString()).toBe('- A\n- C\n' + item);
  }
});

it('leaves no empty line in a list after its only child is deleted', () => {
  const view = mount('- A\n  - B\n- C', '- B');
  key(view, 'Escape');
  key(view, 'Delete');
  expect(view.state.doc.toString()).toBe('- A\n- C');
});

it('lifts the last child when it is dropped on the lower half of its parent', () => {
  const doc = '- A\n  - B\n    - C';
  const view = mount(doc, 'A');
  setLineGeometry(view);
  view.scrollDOM.getBoundingClientRect = () => new DOMRect(0, 0, 800, 400);
  const row = (n: number) => view.documentTop + (n - 1) * 24;
  view.scrollDOM.dispatchEvent(new MouseEvent('mousemove', { clientX: 40, clientY: row(2) + 5 }));
  view.dom.querySelector<HTMLButtonElement>('.folio-block-handle')!
    .dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: row(2) + 5, bubbles: true, cancelable: true }));
  const point = { clientX: 100, clientY: row(1) + 18 };
  window.dispatchEvent(new MouseEvent('mousemove', point));
  window.dispatchEvent(new MouseEvent('mouseup', point));
  expect(view.state.doc.toString()).toBe('- A\n- B\n  - C');
  key(view, 'z', mod);
  expect(view.state.doc.toString()).toBe(doc);
});

it('leaves Escape and Enter in the subpage title to a running composition', async () => {
  const view = mount('/page', '/page');
  const menu = slashMenu(new CompletionContext(view.state, 5, false))!;
  const item = menu.options[0];
  if (typeof item.apply !== 'function') throw Error('missing command');
  item.apply(view, item, menu.from, 5);
  await Promise.resolve();
  const input = document.querySelector<HTMLInputElement>('.folio-subpage input')!;
  const press = (key: string, isComposing: boolean) => {
    const event = new KeyboardEvent('keydown', { key, isComposing, bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    return event.defaultPrevented;
  };
  press('Escape', true);
  expect(input.isConnected).toBe(true);
  expect(press('Enter', true)).toBe(true);
  expect(press('Enter', false)).toBe(false);
  press('Escape', false);
  expect(input.isConnected).toBe(false);
});
