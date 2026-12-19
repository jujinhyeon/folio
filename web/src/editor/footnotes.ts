/**
 * GFM footnotes in live edit: a mark (`[^label]`) that has a note is highlighted,
 * and the pointer resting on it or a click on it shows the note next to it
 * (markdown/footnotePopover.ts).
 *
 * A mark in the text is a mark decoration. A table is one replaced block, so
 * a mark in one of its closed cells is painted with the CSS Custom Highlight
 * API instead, as the comments of a cell are (table-cell-highlights.ts), and a
 * press on it is told from a press on the rest of the cell by its rectangles.
 */
import { syntaxTree } from '@codemirror/language';
import { Prec, RangeSetBuilder, Transaction, type EditorState, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { normalizeIdentifier } from 'micromark-util-normalize-identifier';
import { renderMarkdownToHtml } from '../markdown/pipeline';
import {
  closeFootnotePopover, forgetFootnoteSpots, hoverFootnotes, lookUnderPointer, openFootnotePopover, pinFootnotePopover, placeFootnotePopover,
  showFootnotePopover,
  type FootnotePopoverOptions, type HoveredMark, type MarkSpot, type PointerPlace,
} from '../markdown/footnotePopover';
import { highlightRegistry } from './comment-reading';
import { pageContextFacet } from './live-preview';
import { documentReferenceDefinitions } from './reference-links';

// A label has up to 999 characters, none of them a bracket, a space, a tab or a line break.
const DEFINITION = /^ {0,3}\[\^([^[\]\t\n\r ]{1,999})\]:/;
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

const notesCache = new WeakMap<Text, Map<string, string>>();

/** An odd number of backslashes before a mark escapes it. */
function escaped(text: string, index: number): boolean {
  let count = 0;
  while (index > count && text.charCodeAt(index - count - 1) === 92) count++;
  return count % 2 === 1;
}

/** The notes of the document by their label, as GFM reads them; the first of two with one label wins. */
function notesOf(doc: Text): Map<string, string> {
  const cached = notesCache.get(doc);
  if (cached) return cached;
  const notes = new Map<string, string>();
  let fence: RegExp | null = null;
  let note: { key: string; lines: string[]; blanks: number } | null = null;
  const finish = () => {
    if (note && !notes.has(note.key)) notes.set(note.key, note.lines.join('\n').trim());
    note = null;
  };
  for (const text of doc.iterLines()) {
    if (note) {
      if (!text.trim()) {
        note.blanks++;
        continue;
      }
      // A lazy line continues a paragraph, and a note with nothing on its first line has none.
      const lazy = !note.blanks && note.lines[note.lines.length - 1] !== '' && !BLOCK_START.test(text);
      if (INDENTED.test(text) || lazy) {
        note.lines.push(...Array<string>(note.blanks).fill(''), text.replace(INDENTED, ''));
        note.blanks = 0;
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
    const definition = DEFINITION.exec(text);
    if (definition) note = { key: normalizeIdentifier(definition[1]), lines: [text.slice(definition[0].length).trim()], blanks: 0 };
  }
  finish();
  notesCache.set(doc, notes);
  return notes;
}

/** The markdown of the note with the label, or `undefined` when the document has none. */
export function footnoteDefinition(doc: Text, label: string): string | undefined {
  return notesOf(doc).get(normalizeIdentifier(label));
}

function literalAt(view: EditorView, pos: number): boolean {
  for (let node: { name: string; parent: unknown } | null = syntaxTree(view.state).resolveInner(pos, 1); node; node = node.parent as typeof node) {
    if (LITERAL_NODES.has(node.name)) return true;
  }
  return false;
}

function markDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const notes = notesOf(view.state.doc);
  if (!notes.size) return builder.finish();
  const { doc } = view.state;
  for (const { from, to } of view.visibleRanges) {
    const text = doc.sliceString(from, to);
    for (const match of text.matchAll(REFERENCE)) {
      if (escaped(text, match.index)) continue;
      const start = from + match.index;
      const end = start + match[0].length;
      const key = normalizeIdentifier(match[1]);
      if (!notes.has(key) || literalAt(view, start)) continue;
      const line = doc.lineAt(start);
      // The label of a note is no mark.
      if (doc.sliceString(end, end + 1) === ':' && /^ {0,3}$/.test(doc.sliceString(line.from, start))) continue;
      builder.add(start, end, Decoration.mark({ class: 'cm-footnote-ref', attributes: { 'data-footnote': key } }));
    }
  }
  return builder.finish();
}

/** The open card of a view, and where its mark is in the text; a mark of a cell has no place of its own. */
interface Shown { card: HTMLElement; key: string; at: { from: number; to: number } | null }

const shownBy = new WeakMap<EditorView, Shown>();

type DrawnMark = Pick<FootnotePopoverOptions, 'anchor' | 'markNode' | 'spot'>;

function showNote(view: EditorView, key: string, mark: DrawnMark, at: Shown['at'], hover = false): void {
  const content = notesOf(view.state.doc).get(key);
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
  if (typed || (at && (!label || normalizeIdentifier(label) !== shown.key)) || !notesOf(update.state.doc).has(shown.key)) {
    closeNoteOf(update.view);
    return;
  }
  shown.at = at;
}

/* ------------------------------------------------------------ table cells -- */

const HIGHLIGHT = 'folio-footnote';
const paintedBy = new Map<EditorView, Range[]>();

function repaint(): void {
  const api = highlightRegistry();
  if (!api) return;
  const ranges = Array.from(paintedBy.values()).flat();
  if (ranges.length) api.registry.set(HIGHLIGHT, new api.Highlight(...ranges));
  else api.registry.delete(HIGHLIGHT);
}

/** The marks with a note in a closed cell, as ranges over the text the grid drew. */
function cellMarks(label: HTMLElement, notes: ReadonlyMap<string, string>): Array<{ key: string; range: Range }> {
  const source = label.dataset.linkSource ?? label.textContent ?? '';
  if (!source.includes('[^')) return [];
  const used = new Set<string>();
  const plain = source.replace(/`[^`]*`/g, '');
  for (const match of plain.matchAll(REFERENCE)) {
    if (!escaped(plain, match.index)) used.add(normalizeIdentifier(match[1]));
  }
  const found: Array<{ key: string; range: Range }> = [];
  const walker = label.ownerDocument.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('code, a')) continue;
    const text = node.nodeValue ?? '';
    for (const match of text.matchAll(REFERENCE)) {
      const key = normalizeIdentifier(match[1]);
      if (escaped(text, match.index) || !used.has(key) || !notes.has(key)) continue;
      const range = label.ownerDocument.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      found.push({ key, range });
    }
  }
  return found;
}

/** The text of the closed cells: an open cell is being edited, and a press in it places the caret. */
function closedCell(label: HTMLElement): boolean {
  return !!label.closest('.cm-md-table-widget') && !label.closest('.cm-md-cellinput');
}

function cellLabels(view: EditorView): HTMLElement[] {
  return Array.from(view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-table-widget .cm-md-cell-text')).filter(closedCell);
}

function cellMarkAt(view: EditorView, event: PointerPlace): { key: string; range: Range } | null {
  const label = (event.target as Element | null)?.closest?.<HTMLElement>('.cm-md-cell-text');
  if (!label || !closedCell(label) || !view.contentDOM.contains(label)) return null;
  for (const { key, range } of cellMarks(label, notesOf(view.state.doc))) {
    for (const rect of Array.from(range.getClientRects())) {
      if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) {
        return { key, range };
      }
    }
  }
  return null;
}

function cellSpot({ key, range }: { key: string; range: Range }): MarkSpot {
  return { node: range.startContainer, offset: range.startOffset, note: key };
}

function showCellNote(view: EditorView, hit: { key: string; range: Range }, hover = false): void {
  // A cell drawn anew takes the text of the range with it, and the range shrinks to where the text was.
  const drawn = () => !hit.range.collapsed && hit.range.startContainer.isConnected;
  if (!drawn()) return;
  showNote(view, hit.key, {
    anchor: () => (drawn() ? hit.range.getBoundingClientRect() : null),
    markNode: () => (drawn() ? hit.range.startContainer : null),
    spot: () => cellSpot(hit),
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
    decorations: DecorationSet;
    private frame = 0;
    private readonly observer: MutationObserver | null;
    private readonly unhover: () => void;

    constructor(private readonly view: EditorView) {
      this.decorations = markDecorations(view);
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
      if (update.docChanged || update.viewportChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
        this.decorations = markDecorations(update.view);
      }
      if (update.docChanged || update.viewportChanged) this.schedule();
    }

    private readonly onCellPress = (event: MouseEvent) => {
      if (!plainPress(event) || !cellMarkAt(this.view, event)) return;
      // The cell would open for editing.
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
        const notes = notesOf(this.view.state.doc);
        const ranges = notes.size ? cellLabels(this.view).flatMap((label) => cellMarks(label, notes).map(({ range }) => range)) : [];
        if (ranges.length || paintedBy.has(this.view)) {
          if (ranges.length) paintedBy.set(this.view, ranges);
          else paintedBy.delete(this.view);
          repaint();
        }
      });
    }

    destroy(): void {
      if (this.frame) cancelAnimationFrame(this.frame);
      this.observer?.disconnect();
      this.unhover();
      this.view.dom.removeEventListener('mousedown', this.onCellPress, true);
      this.view.dom.removeEventListener('click', this.onCellClick, true);
      closeNoteOf(this.view);
      if (paintedBy.delete(this.view)) repaint();
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

// Before the comments: a click on a mark shows its note, as a click on a link opens the link.
const footnoteClicks = Prec.high(EditorView.domEventHandlers({
  click(event, view) {
    const mark = (event.target as Element | null)?.closest<HTMLElement>('.cm-footnote-ref');
    if (!mark?.dataset.footnote || !plainPress(event)) return false;
    // A selection made by dragging over the mark is no click on it.
    const selection = view.dom.ownerDocument.getSelection();
    if (!view.state.selection.main.empty || (selection && !selection.isCollapsed)) return false;
    const key = mark.dataset.footnote;
    const at = markAround(view.state, view.posAtDOM(mark, 0), key);
    if (!pinFootnotePopover(at && textSpot(view, at.from, key))) showNote(view, key, textMark(view, mark, key), at);
    return true;
  },
}));

export const footnotes = [footnoteMarks, footnoteClicks];
