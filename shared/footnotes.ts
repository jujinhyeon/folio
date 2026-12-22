import type { FootnoteDefinition, Nodes } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

const parser = unified().use(remarkParse).use(remarkGfm);

/** The footnote marks of some text and its notes, each note with the marks in it. Both in document order. */
export interface FootnoteUses<Mark extends Nodes = Nodes> {
  marks: Mark[];
  notes: { id: string; node: FootnoteDefinition; marks: Mark[]; ancestors: readonly Nodes[] }[];
}

type FootnoteMark = Extract<Nodes, { type: 'footnoteReference' }>;

export function footnoteUses(tree: Nodes): FootnoteUses<FootnoteMark> {
  const uses: FootnoteUses<FootnoteMark> = { marks: [], notes: [] };
  const walk = (node: Nodes, marks: FootnoteMark[], ancestors: readonly Nodes[]): void => {
    if (node.type === 'footnoteReference') marks.push(node);
    if (!('children' in node)) return;
    let inside = marks;
    if (node.type === 'footnoteDefinition') {
      inside = [];
      uses.notes.push({ id: node.identifier, node, marks: inside, ancestors });
    }
    const path = [...ancestors, node];
    for (const child of node.children as Nodes[]) walk(child, inside, path);
  };
  walk(tree, uses.marks, []);
  return uses;
}

/** Notes in the order GitHub lists them: by first mark in the text, then by first mark in the notes listed so far. */
export function footnoteOrder<Mark extends { identifier: string }>(
  marks: readonly Mark[], notes: ReadonlyMap<string, readonly Mark[]>, visit?: (mark: Mark, number: number) => void,
): string[] {
  const order: string[] = [];
  const numbers = new Map<string, number>();
  const read = (list: readonly Mark[]) => {
    for (const mark of list) {
      if (!notes.has(mark.identifier)) continue;
      let number = numbers.get(mark.identifier);
      if (number === undefined) numbers.set(mark.identifier, number = order.push(mark.identifier));
      visit?.(mark, number);
    }
  };
  read(marks);
  for (let i = 0; i < order.length; i++) read(notes.get(order[i])!);
  return order;
}

/**
 * Takes the continuation lines of a block that sat inside a quote or an indented
 * list back to the left edge: `quoteDepth` quote markers off, or up to
 * `indent` blanks (the column the block started at). A one-line block is
 * returned as it is.
 */
export function dedentContinuation(text: string, indent: number, quoteDepth: number): string {
  if (!text.includes('\n')) return text;
  const quoteRe = quoteDepth > 0 ? new RegExp(`^(?:[ \\t]*>[ \\t]?){1,${quoteDepth}}`) : null;
  return text
    .split('\n')
    .map((line, i) => {
      if (i === 0) return line;
      if (quoteRe) return line.replace(quoteRe, '');
      let k = 0;
      while (k < indent && (line[k] === ' ' || line[k] === '\t')) k++;
      return line.slice(k);
    })
    .join('\n');
}

/** `part` of `body` followed by the notes of `body` that its footnote marks need, so that it can be drawn on its own. */
export function withFootnotes(part: string, body: string): string {
  if (!part.includes('[^') || !body.includes(']:')) return part;
  const sources = new Map<string, string>();
  for (const { id, node, ancestors } of footnoteUses(parser.parse(body)).notes) {
    const start = node.position?.start;
    if (sources.has(id) || start?.offset === undefined) continue;
    const quotes = ancestors.filter(ancestor => ancestor.type === 'blockquote').length;
    sources.set(id, dedentContinuation(body.slice(start.offset, node.position!.end.offset), start.column - 1, quotes).trimEnd());
  }
  if (!sources.size) return part;
  const uses = footnoteUses(parser.parse(part + '\n\n' + [...sources.values()].join('\n\n')));
  const marks = new Map<string, FootnoteMark[]>();
  const own = new Set<string>();
  for (const note of uses.notes) {
    if (marks.has(note.id)) continue;
    marks.set(note.id, note.marks);
    if ((note.node.position?.start.offset ?? 0) < part.length) own.add(note.id);
  }
  const missing = footnoteOrder(uses.marks, marks).filter(id => !own.has(id)).map(id => sources.get(id)!);
  return missing.length ? part + '\n\n' + missing.join('\n\n') : part;
}
