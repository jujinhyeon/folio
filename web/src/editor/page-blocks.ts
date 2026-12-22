import { ensureSyntaxTree, language, syntaxTree } from '@codemirror/language';
import { ChangeSet, EditorSelection, type ChangeSpec, type EditorState, type Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { TreeFragment, type ChangedRange, type SyntaxNode, type Tree } from '@lezer/common';
import { matchBlockIdAtEnd } from '@shared/ofm/blockId';
import { parseGfmTable, serializeGfmTable } from './table/model/gfm-table';
import { blockAnchor, pickBlocks } from './block-selection';
import { lineLead } from './block-commands';
import { undoFacet } from './collab/undo';
import { computeBlockSpecs, isCalloutMarkerLine } from './live-decorations';
import { isMdxState } from './live-preview';

const paragraphIndent = '\u2003';

export interface PageBlock {
  from: number;
  to: number;
  kind: string;
  children: PageBlock[][];
}

export interface BlockRange {
  siblings: PageBlock[];
  first: number;
  last: number;
}

function listItems(doc: Text, list: SyntaxNode): PageBlock[] {
  const items: PageBlock[] = [];
  for (let item = list.firstChild; item; item = item.nextSibling) {
    if (item.name !== 'ListItem') continue;
    const children: PageBlock[][] = [];
    for (let part = item.firstChild; part; part = part.nextSibling) {
      if (part.name === 'BulletList' || part.name === 'OrderedList') children.push(listItems(doc, part));
    }
    const from = doc.lineAt(item.from).from;
    items.push({ from, to: doc.lineAt(item.to).to, kind: item.name, children: children.filter(group => group.length && group[0].from > from) });
  }
  return items;
}

function parseBlocks(doc: Text, tree: Tree, mdx: boolean): PageBlock[] {
  const widgets = computeBlockSpecs({
    doc, tree, mdx, live: true, selection: [], ranges: [{ from: 0, to: doc.length }], renderMarkdownWidgets: true,
  }).filter(spec => spec.kind !== 'rendered-markdown' || !spec.inline);
  const spans: PageBlock[] = widgets.map(widget => ({
    from: doc.lineAt(widget.from).from, to: doc.lineAt(widget.to).to, kind: widget.kind, children: [],
  }));
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === 'FencedCode' && node.getChildren('CodeMark').length < 2) {
      return groupBlocks(spans, doc, node.from);
    }
    if (node.name === 'BulletList' || node.name === 'OrderedList') {
      spans.push(...listItems(doc, node));
    } else if (node.name === 'Paragraph') {
      const last = doc.lineAt(node.to).number;
      const breaks = new Set<number>();
      if (doc.lineAt(node.from).number !== last) {
        node.cursor().iterate(mark => { if (mark.name === 'HardBreak') breaks.add(mark.to); });
      }
      for (let n = doc.lineAt(node.from).number; n <= last; n++) {
        const { from } = doc.line(n);
        while (n < last && breaks.has(doc.line(n + 1).from)) n++;
        spans.push({ from, to: doc.line(n).to, kind: node.name, children: [] });
      }
    } else {
      spans.push({ from: doc.lineAt(node.from).from, to: doc.lineAt(node.to).to, kind: node.name, children: [] });
    }
  }

  return groupBlocks(spans, doc, doc.length + 1);
}

function groupBlocks(spans: PageBlock[], doc: Text, limit: number): PageBlock[] {
  const roots: PageBlock[] = [];
  const stack: PageBlock[] = [];
  let end = -1;
  // An item that holds only a formula or an embed covers the same lines as its widget and is still an item.
  const item = (block: PageBlock) => Number(block.kind === 'ListItem');
  for (const block of spans.sort((a, b) => a.from - b.from || b.to - a.to || item(b) - item(a))) {
    if (block.from <= end || block.from >= limit) continue;
    end = block.to;
    const text = doc.lineAt(block.from).text;
    if (roots.length === 0 && !doc.sliceString(0, block.from).trim() && /^#(?:[ \t]|$)/.test(text)) continue;
    const depth = block.kind === 'Paragraph' ? /^\u2003*/.exec(text)![0].length : 0;
    stack.length = Math.min(stack.length, depth);
    const parent = stack.at(-1);
    if (parent) (parent.children[0] ??= []).push(block);
    else roots.push(block);
    for (const ancestor of stack) ancestor.to = block.to;
    if (block.kind === 'Paragraph') stack.push(block);
  }
  return roots;
}

const cache = new WeakMap<Text, { tree: Tree; mdx: boolean; blocks: PageBlock[] }>();

export function pageBlocks(state: EditorState): PageBlock[] {
  const { doc } = state;
  const mdx = isMdxState(state);
  const previous = cache.get(doc);
  if (previous && previous.mdx === mdx && previous.tree === syntaxTree(state)) return previous.blocks;
  const tree = ensureSyntaxTree(state, doc.length, 25);
  if (!tree) return [];
  const blocks = parseBlocks(doc, tree, mdx);
  cache.set(doc, { tree, mdx, blocks });
  return blocks;
}

export function blockAt(siblings: PageBlock[], from: number, to = from): BlockRange | null {
  const first = siblings.findIndex(block => block.from <= from && block.to >= from);
  if (first < 0) return null;
  const start = siblings[first];
  if (to <= start.to) {
    for (const group of start.children) {
      const child = blockAt(group, from, to);
      if (child) return child;
    }
  }
  const last = siblings.findIndex(block => block.from <= to && block.to >= to);
  return last < first ? null : { siblings, first, last };
}

export function activeBlocks(state: EditorState): BlockRange | null {
  const range = state.selection.main;
  if (state.selection.ranges.length !== 1 || (!range.empty && state.field(blockAnchor, false) == null)) return null;
  return blockAt(pageBlocks(state), range.from, range.to);
}

export function bounds({ siblings, first, last }: BlockRange) {
  return { from: siblings[first].from, to: siblings[last].to };
}

export function selectBlocks(view: EditorView, range: BlockRange, anchor = range.first, scroll = true): void {
  const { from, to } = bounds(range);
  view.dispatch({
    selection: anchor === range.last && anchor !== range.first ? { anchor: to, head: from } : { anchor: from, head: to },
    effects: pickBlocks.of(range.siblings[anchor].from),
    userEvent: 'select.block', scrollIntoView: scroll,
  });
}

function orderedItems(list: SyntaxNode): { item: SyntaxNode; mark: SyntaxNode }[] {
  return list.getChildren('ListItem').flatMap(item => {
    const mark = item.getChild('ListMark');
    return mark ? [{ item, mark }] : [];
  });
}

/**
 * New numbers for the ordered lists that gained or lost items in `changes`, as an edit of the changed text.
 * A list keeps the start it had. The later part of a split list counts on, and a part nested in the list starts at 1.
 */
function renumberLists(state: EditorState, changes: ChangeSet): ChangeSet {
  const parser = state.facet(language)?.parser;
  const old = ensureSyntaxTree(state, state.doc.length, 100);
  const doc = changes.apply(state.doc);
  if (!parser || !old) return ChangeSet.empty(doc.length);
  const edited: ChangedRange[] = [];
  changes.iterChangedRanges((fromA, toA, fromB, toB) => { edited.push({ fromA, toA, fromB, toB }); });
  const tree = parser.parse(doc.toString(), TreeFragment.applyChanges(TreeFragment.addTree(old), edited));
  const before = changes.invertedDesc;
  /** Where the list that held the item starts in the old text; undefined for an item the edit wrote. */
  const origins = new Map<number, number | undefined>();
  const origin = (list: SyntaxNode) => {
    if (!origins.has(list.from)) {
      const kept = orderedItems(list).find(({ mark }) => oldList(mark.from));
      origins.set(list.from, kept && oldList(kept.mark.from)!.from);
    }
    return origins.get(list.from);
  };
  const oldList = (pos: number): SyntaxNode | null => {
    if (edited.some(range => pos >= range.fromB && pos < range.toB)) return null;
    const mark = old.resolveInner(before.mapPos(pos, 1), 1);
    const list = mark.name === 'ListMark' ? mark.parent?.parent : null;
    return list?.name === 'OrderedList' ? list : null;
  };
  const counted = new Map<number, number>();
  const numbers: ChangeSpec[] = [];
  tree.iterate({ enter(ref) {
    if (ref.name !== 'OrderedList') return;
    const list = ref.node;
    const items = orderedItems(list);
    const from = origin(list);
    if (from === undefined) return;
    const source = items.map(({ mark }) => oldList(mark.from)).find(found => found)!;
    const first = orderedItems(source)[0].mark;
    let nested = false;
    for (let up = list.parent; up; up = up.parent) if (up.name === 'OrderedList' && origin(up) === from) nested = true;
    let number = nested ? 1 : counted.get(from) ?? Number.parseInt(state.sliceDoc(first.from, first.to), 10);
    if (!nested) counted.set(from, number + items.length);
    if (items.length === orderedItems(source).length && items.every(({ mark }) => oldList(mark.from)?.from === from)) return;
    for (const { item, mark } of items) {
      const written = doc.sliceString(mark.from, mark.to - 1);
      const next = String(number++);
      if (written === next) continue;
      numbers.push({ from: mark.from, to: mark.to - 1, insert: next });
      // A longer number moves the item's text to the right: what belongs to the item moves along.
      const wider = next.length - written.length;
      const line = doc.lineAt(mark.from);
      const inside = columns(listPadding(line.text));
      for (let n = line.number + 1; wider > 0 && n <= doc.lineAt(item.to).number; n++) {
        const row = doc.line(n);
        if (row.text.trim() && columns(/^[ \t]*/.exec(row.text)![0]) >= inside) numbers.push({ from: row.from, insert: ' '.repeat(wider) });
      }
    }
  } });
  return ChangeSet.of(numbers, doc.length);
}

function edit(view: EditorView, spec: ChangeSpec, start: number, length: number, userEvent: string, caret?: number): boolean {
  if (view.state.readOnly) return false;
  const edited = view.state.changes(spec);
  const numbers = renumberLists(view.state, edited);
  const changes = edited.compose(numbers);
  const from = numbers.mapPos(start, -1);
  const manager = view.state.facet(undoFacet)?.undoManager;
  manager?.stopCapturing();
  view.dispatch({
    changes, userEvent, scrollIntoView: true,
    selection: caret == null ? EditorSelection.single(from, numbers.mapPos(start + length, 1)) : EditorSelection.single(numbers.mapPos(caret, 1)),
    effects: caret == null ? pickBlocks.of(from) : [],
  });
  manager?.stopCapturing();
  return true;
}

function separator(a: PageBlock, b: PageBlock): string {
  return (a.kind === 'ListItem' && b.kind === 'ListItem') ? '\n' : '\n\n';
}

export function duplicateBlocks(view: EditorView, range: BlockRange): boolean {
  const { to } = bounds(range);
  const gap = separator(range.siblings[range.last], range.siblings[range.first]);
  const copy = range.siblings.slice(range.first, range.last + 1).map((block, i) => {
    const gap = i ? view.state.sliceDoc(range.siblings[range.first + i - 1].to, block.from) : '';
    const text = view.state.sliceDoc(block.from, block.to);
    return gap + (block.kind === 'Paragraph' ? text.replace(/ \^sync-[a-f0-9-]+$/i, '') : text);
  }).join('');
  return edit(view, { from: to, insert: gap + copy }, to + gap.length, copy.length, 'input.duplicate');
}

function removal(state: EditorState, range: BlockRange, takeBefore: boolean) {
  const { siblings, first, last } = range;
  const { from, to } = bounds(range);
  const previous = siblings[first - 1];
  const next = siblings[last + 1];
  // All children of a parent: the line break before them goes too, or an empty line stays under the parent.
  const wholeGroup = !previous && !next && from > 0 && !pageBlocks(state).some(block => block.from === from);
  const start = takeBefore && previous ? previous.to : from - Number(wholeGroup);
  const end = !takeBefore && next ? next.from : to;
  if (state.sliceDoc(start, from).trim() || state.sliceDoc(to, end).trim()) return { from, to, insert: '' };
  const gap = previous && next ? next.from - previous.to - (end - start) : 0;
  const insert = gap === 1 && separator(previous, next).length === 2 ? '\n' : '';
  return { from: start, to: end, insert };
}

export function deleteBlocks(view: EditorView, range: BlockRange): boolean {
  const cut = removal(view.state, range, range.last === range.siblings.length - 1);
  return edit(view, cut, cut.from, 0, 'delete.block', cut.from + cut.insert.length);
}

export function moveBlocks(view: EditorView, range: BlockRange, slot: number): boolean {
  const { siblings, first, last } = range;
  if (slot < 0 || slot > siblings.length || (slot >= first && slot <= last + 1)) return true;
  const { from, to } = bounds(range);
  const source = view.state.sliceDoc(from, to);
  const cut = removal(view.state, range, slot < first);
  if (slot < first) {
    const target = siblings[slot].from;
    const gap = separator(siblings[last], siblings[slot]);
    const before = slot > 0 && target === siblings[slot - 1].to + 1 && separator(siblings[slot - 1], siblings[first]) === '\n\n' ? '\n' : '';
    return edit(view, [
      { from: target, insert: before + source + gap },
      cut,
    ], target + before.length, source.length, 'move.block');
  }
  const target = siblings[slot - 1].to;
  const gap = separator(siblings[slot - 1], siblings[first]);
  const after = siblings[slot]?.from === target + 1 && separator(siblings[last], siblings[slot]) === '\n\n' ? '\n' : '';
  const removed = cut.to - cut.from - cut.insert.length;
  return edit(view, [
    cut,
    { from: target, insert: gap + source + after },
  ], target - removed + gap.length, source.length, 'move.block');
}

function listPadding(text: string): string {
  return /^\s*(?:[-+*]|\d+[.)])[ \t]+/.exec(text)?.[0] ?? '';
}

/** The width of a line's lead; a tab reaches the next multiple of four. */
function columns(lead: string): number {
  let width = 0;
  for (const char of lead) width += char === '\t' ? 4 - (width % 4) : 1;
  return width;
}

/** The row with the indentation `old` changed to `next`. */
function reindent(row: string, old: string, next: string): string {
  const space = /^[ \t]*/.exec(row)![0];
  const shift = columns(next) - columns(old);
  if (row.startsWith(old) && (shift % 4 === 0 || !space.slice(old.length).includes('\t'))) return next + row.slice(old.length);
  // Text to the left of its block continues a paragraph wherever the block goes.
  if (columns(space) < columns(old)) return row;
  // A tab does not move by less than its own width.
  return ' '.repeat(columns(space) + shift) + row.slice(space.length);
}

export function nestBlocks(view: EditorView, range: BlockRange, out: boolean): boolean {
  const { siblings, first, last } = range;
  const { state } = view;
  const kind = siblings[first].kind;
  if (kind !== 'ListItem' && kind !== 'Paragraph') return false;
  if (siblings.slice(first, last + 1).some(block => block.kind !== kind)) return false;
  const { from, to } = bounds(range);
  const line = state.doc.lineAt(from);
  const previous = siblings[first - 1];
  if (!out && (!previous || previous.kind !== kind)) return false;
  const list = kind === 'ListItem';
  const roots = pageBlocks(state);
  const parent = (items: PageBlock[]): PageBlock | undefined => {
    const block = items.find(item => item.from < from && item.to >= to);
    if (!block) return;
    for (const group of block.children) {
      if (group === siblings) return block;
      const ancestor = parent(group);
      if (ancestor) return ancestor;
    }
  };
  const owner = parent(roots);
  if (out && !owner) return false;
  const indent = (pos: number) => (list ? /^[ \t]*/ : /^\u2003*/).exec(state.doc.lineAt(pos).text)![0];
  const old = indent(from);
  let next = out ? old.slice(1) : old + paragraphIndent;
  if (list) {
    const target = out ? columns(indent(owner!.from)) : columns(listPadding(state.doc.lineAt(previous.from).text));
    const delta = out ? columns(old) - target : target - columns(old);
    if (delta <= 0) return false;
    const tabs = /^ *\t/m.test(state.sliceDoc(from, to));
    next = out ? indent(owner!.from) : tabs ? '\t'.repeat(Math.ceil(delta / 4)) + old : old + ' '.repeat(delta);
  }
  const changes: ChangeSpec[] = [];
  for (let n = line.number; n <= state.doc.lineAt(to).number; n++) {
    const row = state.doc.line(n);
    if (!row.text.trim()) continue;
    const text = reindent(row.text, old, next);
    const kept = row.text.trimStart().length;
    changes.push({ from: row.from, to: row.to - kept, insert: text.slice(0, text.length - kept) });
  }
  const set = state.changes(changes);
  const caret = state.selection.main.empty ? set.mapPos(state.selection.main.head, 1) : undefined;
  return edit(view, set, from, set.mapPos(to, 1) - from, out ? 'input.dedent' : 'input.indent', caret);
}

export const conversions = ['text', 'heading1', 'heading2', 'heading3', 'list', 'ordered', 'task', 'quote', 'expand'] as const;
export type Conversion = typeof conversions[number];

export function canConvert(state: EditorState, block: PageBlock): boolean {
  if (block.children.length || state.doc.lineAt(block.from).to !== block.to) return false;
  const text = state.doc.lineAt(block.from).text;
  if (text.startsWith(paragraphIndent) || (block.kind === 'ListItem' && /^[ \t]/.test(text))) return false;
  return /^(Paragraph|ATXHeading[1-6]|ListItem)$/.test(block.kind) ||
    (block.kind === 'Blockquote' && !isCalloutMarkerLine(text) && /^> ?[^>]/.test(text));
}

export function convertBlocks(view: EditorView, range: BlockRange, type: Conversion, slash?: { from: number; to: number }): boolean {
  const { state } = view;
  const items = range.siblings.slice(range.first, range.last + 1);
  if (!items.every(item => canConvert(state, item))) return false;
  const { from, to } = bounds(range);
  const lines = items.map((item, index) => {
    let text = state.sliceDoc(item.from, item.to);
    if (slash) {
      const prefix = text.slice(0, slash.from - item.from);
      const lead = lineLead(prefix);
      const atStart = lead.carry.length + lead.marker.length === prefix.length;
      text = (atStart ? prefix : prefix.replace(/[ \t]$/, '')) + text.slice(slash.to - item.from);
    }
    const { carry, marker } = lineLead(text);
    let body = text;
    if (item.kind === 'Blockquote') body = text.replace(/^> ?/, '');
    else if (item.kind !== 'Paragraph') body = text.slice(carry.length + marker.length);
    const prefix = {
      text: '', heading1: '# ', heading2: '## ', heading3: '### ', list: '- ', ordered: (index + 1) + '. ',
      task: /^[-*+] \[[xX]\]/.test(text) ? '- [x] ' : '- [ ] ', quote: '> ', expand: '> [!toggle]- ',
    }[type];
    return prefix + body;
  });
  const list = ['list', 'ordered', 'task'].includes(type);
  const result = lines.join(list ? '\n' : '\n\n');
  const above = range.siblings[range.first - 1];
  const below = range.siblings[range.last + 1];
  const before = above?.to === from - 1 && (!list || above.kind !== 'ListItem') ? '\n' : '';
  const after = below?.from === to + 1 && (!list || below.kind !== 'ListItem') ? '\n' : '';
  const start = from + before.length;
  return edit(view, { from, to, insert: before + result + after }, start, result.length, 'input.convert', slash ? start + result.length : undefined);
}

export function columnDrop(state: EditorState, source: BlockRange, target: BlockRange, left: boolean) {
  if (source.first !== source.last || target.first !== target.last ||
      source.siblings !== target.siblings || source.first === target.first || source.siblings !== pageBlocks(state)) return null;
  const a = source.siblings[source.first];
  const b = target.siblings[target.first];
  if (![a, b].every(block => block.kind === 'Paragraph' && canConvert(state, block))) return null;
  const cells = (left ? [a, b] : [b, a]).map(block => state.sliceDoc(block.from, block.to));
  if (cells.some(text => matchBlockIdAtEnd(text) || text.trim() !== text)) return null;
  const insert = serializeGfmTable({
    header: ['', ''], align: [null, null], rows: [cells], attrs: { bg: {}, width: {}, layout: 'columns' },
  });
  const parsed = parseGfmTable(insert);
  if (!parsed || parsed.rows.length !== 1 || parsed.rows[0].some((cell, index) => cells[index] !== cell)) return null;
  const cut = removal(state, source, source.first > target.first);
  const changes = state.changes([cut, { from: b.from, to: b.to, insert }]);
  const start = changes.mapPos(b.from, -1);
  const next = changes.apply(state.doc);
  const before = start > 0 && next.lineAt(start - 1).text.trim() ? '\n' : '';
  const end = start + insert.length;
  const after = end < next.length && next.lineAt(end + 1).text.trim() ? '\n' : '';
  const result = changes.compose(ChangeSet.of([{ from: start, insert: before }, { from: end, insert: after }], next.length));
  return (view: EditorView) => edit(view, result, start + before.length, insert.length, 'move.columns');
}

export function levelDrop(state: EditorState, source: BlockRange, target: BlockRange, after: boolean) {
  const { from, to } = bounds(source);
  const block = target.siblings[target.first];
  if (source.siblings === target.siblings || (block.kind !== 'Paragraph' && block.kind !== 'ListItem') ||
      source.siblings.slice(source.first, source.last + 1).some(item => item.kind !== block.kind)) return null;
  const list = block.kind === 'ListItem';
  const indent = (pos: number) => (list ? /^[ \t]*/ : /^\u2003*/).exec(state.doc.lineAt(pos).text)![0];
  const prefix = indent(from);
  const dest = indent(block.from);
  const rows = state.sliceDoc(from, to).split('\n').map(row => row.trim() ? reindent(row, prefix, dest) : row);
  // A numbered item that joins no numbered list starts one.
  const moved = rows.join('\n');
  const body = list ? moved.replace(/^([ \t]*)\d+(?=[.)])/, (_, space) => space + '1') : moved;
  const at = after ? block.to : block.from;
  // The last child, dropped after its parent, is already in place: only its level changes.
  if (after && at === to && block.from < from) {
    return (view: EditorView) => edit(view, { from, to, insert: body }, from, body.length, 'move.block');
  }
  if (at >= from && at <= to) return null;
  const cut = removal(state, source, source.last === source.siblings.length - 1);
  if (cut.from < at && at < cut.to) return null;
  const gap = separator(block, block);
  const insert = after ? gap + body : body + gap;
  const start = at - (at >= cut.to ? cut.to - cut.from - cut.insert.length : 0) + (after ? gap.length : 0);
  return (view: EditorView) => edit(view, [cut, { from: at, insert }], start, body.length, 'move.block');
}
