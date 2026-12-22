/**
 * GFM footnotes in live edit. A mark (`[^label]`) that has a note is drawn as
 * GFM draws it, as a small raised number, and the pointer resting on it or a
 * click on it shows the note next to it (markdown/footnotePopover.ts). The label
 * of the note itself is drawn as that number. Both are one step for the caret
 * and one Backspace, as a status badge is; source mode shows the markdown.
 *
 * A table is one replaced block, so a mark in one of its closed cells is wrapped
 * in place once the grid is drawn. The wrapper keeps the markdown as its text,
 * unseen, and the number is generated content: a press in the cell still finds
 * its place in the source by the text of the cell.
 */
import { syntaxTree } from '@codemirror/language';
import type { Tree } from '@lezer/common';
import { Prec, Transaction, type EditorState, type Range as TextRange, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { normalizeIdentifier } from 'micromark-util-normalize-identifier';
import { renderMarkdownToHtml } from '../markdown/pipeline';
import {
  closeFootnotePopover, forgetFootnoteSpots, hoverFootnotes, leaveKeyboardAway, lookUnderPointer, openFootnotePopover, pinFootnotePopover,
  placeFootnotePopover, pressedByFinger, showFootnotePopover,
  type FootnotePopoverOptions, type HoveredMark, type MarkSpot, type PointerPlace,
} from '../markdown/footnotePopover';
import { isLive, pageContextFacet } from './live-preview';
import { documentReferenceDefinitions } from './reference-links';

// A label has up to 999 characters, none of them a bracket, a space, a tab or a line break.
const DEFINITION = /^ {0,3}\[\^([^[\]\t\n\r ]{1,999})\]:/;
/** What stands before a note that opens in a quote or a list item, outermost first. */
const CONTAINERS = /^(?: {0,3}(?:> ?|(?:[-*+]|\d{1,9}[.)]) {1,4}(?! )))+/;
const QUOTE = /^ {0,3}> ?/;
// A run of backticks with a backtick after it on its line is text.
const FENCE = /^ {0,3}(?:(`{3,})(?!.*`)|(~{3,}))/;
/** A line that starts a block of its own, and so is no lazy line of a note. */
const BLOCK_START = /^ {0,3}(?:\[\^[^[\]\t\n\r ]{1,999}\]:|#{1,6}(?:\s|$)|>|[-*+](?:\s|$)|\d{1,9}[.)](?:\s|$)|`{3,}|~{3,}|<|(?:[-*_][ \t]*){3,}$)/;
const INDENTED = /^(?: {4}|\t)/;
const REFERENCE = /\[\^([^[\]\t\n\r ]{1,999})\]/g;
const WHOLE_MARK = /^\[\^([^[\]\t\n\r ]{1,999})\]$/;
/** Where a mark is text and no mark. */
const LITERAL_NODES = new Set([
  'InlineCode', 'FencedCode', 'CodeBlock', 'CodeText', 'HTMLBlock', 'HTMLTag', 'CommentBlock', 'Comment',
  'ProcessingInstructionBlock', 'URL', 'Autolink',
]);

const INLINE_CODE = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g;

interface Footnotes {
  /** The markdown of each note by its label. */
  notes: ReadonlyMap<string, string>;
  /** The number of each note that has a mark, by its label. */
  numbers: ReadonlyMap<string, number>;
  /** Where each definition starts, and its label. The first one of a label is its note. */
  labels: ReadonlyMap<number, { key: string; first: boolean }>;
}

const cache = new WeakMap<Text, { tree: Tree | undefined; footnotes: Footnotes }>();

/** An odd number of backslashes before a mark escapes it. */
function escaped(text: string, index: number): boolean {
  let count = 0;
  while (index > count && text.charCodeAt(index - count - 1) === 92) count++;
  return count % 2 === 1;
}

/** The marks in a piece of markdown, in order. */
function marksIn(markdown: string): { key: string; index: number }[] {
  const text = markdown.replace(INLINE_CODE, (code) => ' '.repeat(code.length));
  return Array.from(text.matchAll(REFERENCE)).filter((match) => !escaped(text, match.index))
    .map((match) => ({ key: normalizeIdentifier(match[1]), index: match.index }));
}

function literalAt(tree: Tree, pos: number): boolean {
  for (let node: { name: string; parent: unknown } | null = tree.resolveInner(pos, 1); node; node = node.parent as typeof node) {
    if (LITERAL_NODES.has(node.name)) return true;
  }
  return false;
}

/** A line without the quotes and the indentation of the list items around a note, or `null` when it is outside them. */
function insideContainers(text: string, containers: string): string | null {
  let rest = text;
  for (const [part] of containers.matchAll(/ {0,3}(?:> ?|(?:[-*+]|\d{1,9}[.)]) {1,4}(?! ))/g)) {
    if (QUOTE.test(part)) {
      if (!QUOTE.test(rest)) return null;
      rest = rest.replace(QUOTE, '');
    } else if (!rest.trim()) return '';
    else {
      if (rest.slice(0, part.length).trim()) return null;
      rest = rest.slice(part.length);
    }
  }
  return rest;
}

/**
 * The notes of the document as GFM reads them; the first of two with one label
 * wins. They are numbered in the order of their first marks: those of the text,
 * then those inside the notes. The syntax tree tells which marks are text, for
 * example those in a comment or a code block of a list; past its end, in a long
 * document that is still being read, the lines alone decide.
 */
function footnotesOf(doc: Text, tree?: Tree): Footnotes {
  const cached = cache.get(doc);
  if (cached && cached.tree === tree) return cached.footnotes;
  const notes = new Map<string, { content: string; marks: string[] }>();
  const order = new Set<string>();
  const labels = new Map<number, { key: string; first: boolean }>();
  const parsed = tree?.length ?? 0;
  let from = 0;
  let next = 0;
  let fence: RegExp | null = null;
  let note: { key: string; containers: string; lines: string[]; blanks: number; marks: string[] } | null = null;
  const finish = () => {
    if (note && !notes.has(note.key)) notes.set(note.key, { content: note.lines.join('\n').trim(), marks: note.marks });
    note = null;
  };
  const read = (text: string, start: number) => (text.includes('[^') ? marksIn(text) : [])
    .filter(({ index }) => !tree || start + index >= parsed || !literalAt(tree, start + index)).map(({ key }) => key);
  for (const text of doc.iterLines()) {
    from = next;
    next += text.length + 1;
    if (note) {
      const inner = insideContainers(text, note.containers);
      if (!(inner ?? text).trim()) {
        note.blanks++;
        continue;
      }
      // A lazy line continues a paragraph, and a note with nothing on its first line has none.
      const lazy = !note.blanks && note.lines[note.lines.length - 1] !== '' && !BLOCK_START.test(inner ?? text);
      if ((inner !== null && INDENTED.test(inner)) || lazy) {
        note.lines.push(...Array<string>(note.blanks).fill(''), (inner ?? text).replace(INDENTED, ''));
        note.blanks = 0;
        note.marks.push(...read(text, from));
        continue;
      }
      finish();
    }
    if (fence) {
      if (fence.test(text)) fence = null;
      continue;
    }
    const opening = FENCE.exec(text);
    if (opening) {
      const run = opening[1] ?? opening[2];
      fence = new RegExp(`^ {0,3}${run[0] === '`' ? '`' : '~'}{${run.length},}\\s*$`);
      continue;
    }
    const containers = text.includes('[^') ? CONTAINERS.exec(text)?.[0] ?? '' : '';
    const definition = DEFINITION.exec(text.slice(containers.length));
    const at = definition ? from + containers.length + definition[0].indexOf('[') : 0;
    if (definition && (!tree || at >= parsed || !literalAt(tree, at))) {
      const key = normalizeIdentifier(definition[1]);
      const start = containers.length + definition[0].length;
      labels.set(at, { key, first: !notes.has(key) });
      note = { key, containers, lines: [text.slice(start).trim()], blanks: 0, marks: read(text.slice(start), from + start) };
    } else read(text, from).forEach((key) => order.add(key));
  }
  finish();
  const numbers = new Map<string, number>();
  // The set grows while it is read: a note can hold the first mark of another.
  for (const key of order) {
    const found = notes.get(key);
    if (!found) continue;
    numbers.set(key, numbers.size + 1);
    found.marks.forEach((mark) => order.add(mark));
  }
  const footnotes = { notes: new Map(Array.from(notes, ([key, { content }]) => [key, content])), numbers, labels };
  cache.set(doc, { tree, footnotes });
  return footnotes;
}

const footnotesIn = (state: EditorState) => footnotesOf(state.doc, syntaxTree(state));

/** The markdown of the note with the label, or `undefined` when the document has none. */
export function footnoteDefinition(doc: Text, label: string): string | undefined {
  return footnotesOf(doc).notes.get(normalizeIdentifier(label));
}

/** The number of a note in place of its mark, or of the label the note starts with. */
class NumberWidget extends WidgetType {
  constructor(readonly key: string, readonly number: number, readonly label = false) {
    super();
  }

  eq(other: NumberWidget): boolean {
    return other.key === this.key && other.number === this.number && other.label === this.label;
  }

  toDOM(): HTMLElement {
    const dom = document.createElement(this.label ? 'span' : 'sup');
    dom.className = this.label ? 'cm-footnote-label' : 'cm-footnote-ref';
    dom.textContent = this.label ? `${this.number}.` : String(this.number);
    if (!this.label) dom.dataset.footnote = this.key;
    return dom;
  }

  /** The click on a mark shows its note (footnoteClicks). */
  ignoreEvent(): boolean {
    return false;
  }
}

interface Drawn {
  decorations: DecorationSet;
  /** The marks and labels drawn as numbers: one step for the caret each. */
  atomic: DecorationSet;
  /** A mark stays markdown because the caret is inside it, where only typing puts it. */
  revealed: boolean;
}

function drawFootnotes(view: EditorView): Drawn {
  const { state } = view;
  const { doc } = state;
  const { notes, numbers, labels } = footnotesIn(state);
  if (!notes.size) return { decorations: Decoration.none, atomic: Decoration.none, revealed: false };
  const live = isLive(state);
  const ranges: TextRange<Decoration>[] = [];
  const atomic: TextRange<Decoration>[] = [];
  let revealed = false;
  /** Draws the number, unless the caret is inside. */
  const draw = (from: number, to: number, widget: NumberWidget): boolean => {
    if (!live) return false;
    if (state.selection.ranges.some(({ head, anchor }) => (head > from && head < to) || (anchor > from && anchor < to))) {
      revealed = true;
      return false;
    }
    const range = Decoration.replace({ widget }).range(from, to);
    ranges.push(range);
    atomic.push(range);
    return true;
  };
  for (const { from, to } of view.visibleRanges) {
    const text = doc.sliceString(from, to);
    for (const match of text.matchAll(REFERENCE)) {
      if (escaped(text, match.index)) continue;
      const start = from + match.index;
      const end = start + match[0].length;
      const key = normalizeIdentifier(match[1]);
      const number = numbers.get(key);
      if (!notes.has(key) || literalAt(syntaxTree(state), start)) continue;
      const label = labels.get(start);
      if (label) {
        // The label of a note is no mark. One that no mark points to has no number, and a second note with it is not shown.
        if (number !== undefined && label.first) draw(start, end + 1, new NumberWidget(key, number, true));
        continue;
      }
      if (number === undefined || !draw(start, end, new NumberWidget(key, number))) {
        ranges.push(Decoration.mark({ class: 'cm-footnote-ref cm-footnote-ref--source', attributes: { 'data-footnote': key } }).range(start, end));
      }
    }
    if (live) {
      syntaxTree(state).iterate({
        from,
        to,
        enter(node) {
          if (node.name !== 'FootnoteDefinition') return;
          const last = doc.lineAt(Math.min(node.to, to)).number;
          for (let n = doc.lineAt(Math.max(node.from, from)).number; n <= last; n++) {
            ranges.push(Decoration.line({ class: 'cm-footnote-note' }).range(doc.line(n).from));
          }
        },
      });
    }
  }
  return { decorations: Decoration.set(ranges, true), atomic: Decoration.set(atomic, true), revealed };
}

/** The open card of a view, and where its mark is in the text; a mark of a cell has no place of its own. */
interface Shown { card: HTMLElement; key: string; at: { from: number; to: number } | null }

const shownBy = new WeakMap<EditorView, Shown>();

type DrawnMark = Pick<FootnotePopoverOptions, 'anchor' | 'markNode' | 'spot'>;

function showNote(view: EditorView, key: string, mark: DrawnMark, at: Shown['at'], hover = false): void {
  const content = footnotesIn(view.state).notes.get(key);
  if (content === undefined) return;
  const context = view.state.facet(pageContextFacet);
  const references = documentReferenceDefinitions(view.state.doc, syntaxTree(view.state), [content]);
  const source = references ? `${content}\n\n${references}` : content;
  const card = showFootnotePopover({
    ...mark,
    spotAt: (event) => hoveredMark(view, event)?.spot ?? null,
    hover,
    page: view.dom,
    fill(body) {
      if (context.mountMarkdown) return context.mountMarkdown(body, source);
      const note = document.createElement('div');
      note.className = 'folio-markdown';
      note.innerHTML = renderMarkdownToHtml(source, { ...context, origin: window.location.origin });
      body.append(note);
    },
    onClose(body) {
      context.mountMarkdown?.(body, null);
    },
  });
  shownBy.set(view, { card, key, at });
}

function closeNoteOf(view: EditorView): void {
  const shown = shownBy.get(view);
  if (shown && openFootnotePopover() === shown.card) closeFootnotePopover();
  shownBy.delete(view);
}

/** Where the mark of the open card is drawn: the mark itself, or its place in the text once it was drawn anew. */
function textMark(view: EditorView, mark: HTMLElement, key: string): DrawnMark {
  const at = () => shownBy.get(view)?.at;
  return {
    anchor() {
      if (mark.isConnected) return mark.getBoundingClientRect();
      const from = at()?.from;
      const coords = from === undefined ? null : view.coordsAtPos(from, 1);
      return coords ? new DOMRect(coords.left, coords.top, Math.max(1, coords.right - coords.left), coords.bottom - coords.top) : null;
    },
    markNode() {
      if (mark.isConnected) return mark;
      const from = at()?.from;
      return from === undefined ? null : view.domAtPos(from).node;
    },
    spot() {
      const from = at()?.from;
      return from === undefined ? null : textSpot(view, from, key);
    },
  };
}

const textSpot = (view: EditorView, from: number, note: string): MarkSpot => ({ node: view.contentDOM, offset: from, note });

/** The whole mark with the label at a position of the text: something drawn inside a mark splits its element. */
function markAround(state: EditorState, pos: number, key: string): { from: number; to: number } | null {
  const line = state.doc.lineAt(pos);
  for (const match of line.text.matchAll(REFERENCE)) {
    const from = line.from + match.index;
    const to = from + match[0].length;
    if (from <= pos && pos < to && normalizeIdentifier(match[1]) === key) return { from, to };
  }
  return null;
}

function lookAgain(): void {
  placeFootnotePopover();
  lookUnderPointer();
}

/**
 * The text changed under an open card. The reader's own edit closes it; an edit
 * of someone else moves it with its mark, or closes it when the mark or the
 * note is gone.
 */
function followEdit(update: ViewUpdate): void {
  const typed = update.transactions.some((tr) => tr.annotation(Transaction.userEvent) !== undefined);
  // Also the card of a page embedded in the text.
  if (typed) closeFootnotePopover();
  const shown = shownBy.get(update.view);
  if (!shown) return;
  const at = shown.at && { from: update.changes.mapPos(shown.at.from, 1), to: update.changes.mapPos(shown.at.to, -1) };
  const label = at && WHOLE_MARK.exec(update.state.doc.sliceString(at.from, at.to))?.[1];
  if (typed || (at && (!label || normalizeIdentifier(label) !== shown.key)) || !footnotesIn(update.state).notes.has(shown.key)) {
    closeNoteOf(update.view);
    return;
  }
  shown.at = at;
}

/* ------------------------------------------------------------ table cells -- */

const CELL_MARK = 'cm-md-cell-footnote';

/** Wraps the marks of a closed cell that have a note, and brings the numbers of those wrapped before up to date. */
function numberCell(label: HTMLElement, { numbers }: Footnotes): void {
  for (const mark of label.querySelectorAll<HTMLElement>(`.${CELL_MARK}`)) {
    const number = numbers.get(mark.dataset.footnote ?? '');
    if (number === undefined) mark.replaceWith(...mark.childNodes);
    else if (mark.dataset.number !== String(number)) mark.dataset.number = String(number);
  }
  const source = label.dataset.linkSource ?? label.textContent ?? '';
  if (!source.includes('[^')) return;
  const used = new Set(marksIn(source).map(({ key }) => key));
  const texts: globalThis.Text[] = [];
  const walker = label.ownerDocument.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest(`code, a, .${CELL_MARK}`)) texts.push(node as globalThis.Text);
  }
  for (const node of texts) {
    // From the last one: a split leaves the text before it in place.
    for (const match of Array.from(node.data.matchAll(REFERENCE)).reverse()) {
      const key = normalizeIdentifier(match[1]);
      const number = numbers.get(key);
      if (number === undefined || !used.has(key) || escaped(node.data, match.index)) continue;
      const text = node.splitText(match.index);
      text.splitText(match[0].length);
      const mark = label.ownerDocument.createElement('span');
      mark.className = CELL_MARK;
      mark.dataset.footnote = key;
      mark.dataset.number = String(number);
      text.replaceWith(mark);
      mark.append(text);
    }
  }
}

/** The text of the closed cells: an open cell is being edited, and shows its markdown. */
function closedCells(view: EditorView): HTMLElement[] {
  return Array.from(view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-table-widget .cm-md-cell-text'))
    .filter((label) => !label.closest('.cm-md-cellinput'));
}

function cellMarkAt(view: EditorView, event: Pick<PointerPlace, 'target'>): HTMLElement | null {
  const mark = (event.target as Element | null)?.closest?.<HTMLElement>(`.${CELL_MARK}`);
  return mark?.dataset.footnote && view.contentDOM.contains(mark) ? mark : null;
}

const cellSpot = (mark: HTMLElement): MarkSpot => ({ node: mark, offset: 0, note: mark.dataset.footnote! });

function showCellNote(view: EditorView, mark: HTMLElement, hover = false): void {
  if (!mark.isConnected) return;
  // A cell drawn anew takes its marks with it.
  showNote(view, mark.dataset.footnote!, {
    anchor: () => (mark.isConnected ? mark.getBoundingClientRect() : null),
    markNode: () => (mark.isConnected ? mark : null),
    spot: () => cellSpot(mark),
  }, null, hover);
}

/** The mark of the text or of a closed cell under the pointer. */
function hoveredMark(view: EditorView, event: PointerPlace): HoveredMark | null {
  const mark = (event.target as Element | null)?.closest?.<HTMLElement>('.cm-footnote-ref');
  const key = mark?.dataset.footnote;
  if (mark && key && view.contentDOM.contains(mark)) {
    const at = markAround(view.state, view.posAtDOM(mark, 0), key);
    if (!at) return null;
    return {
      spot: textSpot(view, at.from, key),
      open() {
        if (!mark.isConnected) return;
        showNote(view, key, textMark(view, mark, key), markAround(view.state, view.posAtDOM(mark, 0), key), true);
      },
    };
  }
  const hit = cellMarkAt(view, event);
  return hit && { spot: cellSpot(hit), open: () => showCellNote(view, hit, true) };
}

function plainPress(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

const footnoteMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet = Decoration.none;
    atomic: DecorationSet = Decoration.none;
    private revealed = false;
    private frame = 0;
    private readonly observer: MutationObserver | null;
    private readonly unhover: () => void;

    constructor(private readonly view: EditorView) {
      this.draw();
      view.dom.addEventListener('mousedown', this.onCellPress, true);
      view.dom.addEventListener('click', this.onCellClick, true);
      this.unhover = hoverFootnotes(view.dom, (place) => hoveredMark(view, place));
      // A cell that closes without a change is drawn anew outside any update.
      this.observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver((records) => {
        if (records.some((record) => (record.target as Element).closest?.('.cm-md-table-widget'))) this.schedule();
      });
      this.observer?.observe(view.contentDOM, { childList: true, subtree: true });
      this.schedule();
    }

    update(update: ViewUpdate): void {
      if (update.docChanged) {
        forgetFootnoteSpots();
        followEdit(update);
        // Once the measure is over: the editor ends it with a scroll that keeps the text in its place.
        update.view.requestMeasure({ read: () => queueMicrotask(lookAgain) });
      }
      if (
        update.docChanged || update.viewportChanged || (update.selectionSet && this.revealed) ||
        isLive(update.state) !== isLive(update.startState) || syntaxTree(update.state) !== syntaxTree(update.startState)
      ) this.draw();
      if (update.docChanged || update.viewportChanged) this.schedule();
    }

    private draw(): void {
      ({ decorations: this.decorations, atomic: this.atomic, revealed: this.revealed } = drawFootnotes(this.view));
    }

    private readonly onCellPress = (event: MouseEvent) => {
      if (!plainPress(event) || !cellMarkAt(this.view, event)) return;
      // The cell would open for editing.
      leaveKeyboardAway();
      event.preventDefault();
      event.stopPropagation();
    };

    private readonly onCellClick = (event: MouseEvent) => {
      if (!plainPress(event)) return;
      const hit = cellMarkAt(this.view, event);
      if (!hit) return;
      event.preventDefault();
      event.stopPropagation();
      if (!pinFootnotePopover(cellSpot(hit))) showCellNote(this.view, hit);
    };

    // After the update: the grid is drawn anew in place during it.
    private schedule(): void {
      if (this.frame || typeof requestAnimationFrame !== 'function') return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        if (!this.view.dom.isConnected) return;
        const footnotes = footnotesIn(this.view.state);
        for (const label of closedCells(this.view)) numberCell(label, footnotes);
      });
    }

    destroy(): void {
      if (this.frame) cancelAnimationFrame(this.frame);
      this.observer?.disconnect();
      this.unhover();
      this.view.dom.removeEventListener('mousedown', this.onCellPress, true);
      this.view.dom.removeEventListener('click', this.onCellClick, true);
      closeNoteOf(this.view);
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
  },
);

function pressedMark(event: MouseEvent): HTMLElement | null {
  const mark = (event.target as Element | null)?.closest<HTMLElement>('.cm-footnote-ref');
  return mark?.dataset.footnote ? mark : null;
}

// Before the comments: a click on a mark shows its note, as a click on a link opens the link.
const footnoteClicks = Prec.high(EditorView.domEventHandlers({
  // A tap would give the text the focus, and bring up the on-screen keyboard over the note.
  mousedown(event) {
    if (!pressedByFinger() || !plainPress(event) || !pressedMark(event)) return false;
    leaveKeyboardAway();
    return true;
  },
  click(event, view) {
    const mark = pressedMark(event);
    if (!mark || !plainPress(event)) return false;
    // A selection made by dragging over the mark is no click on it. A tap leaves an earlier selection as it is.
    const selection = view.dom.ownerDocument.getSelection();
    if (!pressedByFinger() && (!view.state.selection.main.empty || (selection && !selection.isCollapsed))) return false;
    const key = mark.dataset.footnote!;
    const at = markAround(view.state, view.posAtDOM(mark, 0), key);
    if (!pinFootnotePopover(at && textSpot(view, at.from, key))) showNote(view, key, textMark(view, mark, key), at);
    return true;
  },
}));

export const footnotes = [footnoteMarks, footnoteClicks];
