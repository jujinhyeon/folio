import type { Element, ElementContent, Root as HastRoot } from 'hast';
import type { FootnoteDefinition, FootnoteReference, Nodes } from 'mdast';
import { defaultFootnoteBackContent, defaultFootnoteBackLabel, defaultHandlers, type Options } from 'remark-rehype';
import type { Processor } from 'unified';
import { visit } from 'unist-util-visit';
import { footnoteOrder, type FootnoteUses } from '@shared/footnotes';

/**
 * Footnotes of a page that is drawn in pieces (a Mermaid diagram, a base, a page tree or a form stands between them).
 * GFM numbers the marks of the whole document and puts one list of notes at its end, so the numbers are given here
 * from the marks of all pieces, each piece is drawn with them, and the notes leave their piece for the list.
 */
export interface FootnoteNumbers {
  /** Note ids in the order of the list. */
  order: string[];
  marks: Map<FootnoteReference, { number: number; use: number }>;
  notes: Map<FootnoteDefinition, { number: number; uses: number }>;
}

export function numberFootnotes(pieces: readonly FootnoteUses<FootnoteReference>[]): FootnoteNumbers {
  const first = new Map<string, FootnoteUses<FootnoteReference>['notes'][number]>();
  for (const piece of pieces) for (const note of piece.notes) if (!first.has(note.id)) first.set(note.id, note);
  const marks: FootnoteNumbers['marks'] = new Map();
  const uses: number[] = [];
  const order = footnoteOrder(pieces.flatMap(piece => piece.marks), new Map([...first].map(([id, note]) => [id, note.marks])), (mark, number) => {
    const use = uses[number] = (uses[number] ?? 0) + 1;
    marks.set(mark, { number, use });
  });
  return { order, marks, notes: new Map(order.map((id, i) => [first.get(id)!.node, { number: i + 1, uses: uses[i + 1] }])) };
}

/** Keeps the footnote ids of an embedded page apart from the page around it, which may embed it twice. `instance` names the one drawing. */
export function embedFootnotePrefix(instance: string): string {
  return 'embed-' + instance.replace(/\W/g, '') + '-';
}

/** The note a mark's `href` names, the same after an embedded page is drawn by a new instance. */
export function footnoteName(href: string): string {
  return href.replace(/^#user-content-embed-\w+-(?=fn-)/, '#user-content-');
}

/** What the numbers put into the HTML of one piece: the piece is drawn again only when this changes. */
export function footnoteSignature(uses: FootnoteUses<FootnoteReference>, numbers: FootnoteNumbers): string {
  const mark = (node: FootnoteReference) => {
    const at = numbers.marks.get(node);
    return at ? at.number + '.' + at.use : '-';
  };
  return JSON.stringify([uses.marks.map(mark), uses.notes.map(note => [numbers.notes.get(note.node) ?? null, note.marks.map(mark)])]);
}

/** Remark plugin: a mark of a note in another piece of the page is a mark here too. GFM reads `[^x]` as one only after `[^x]:`. */
export function remarkKnownFootnotes(this: Processor, ids: Iterable<string>) {
  const known = Array.from(ids, id => id.toUpperCase());
  const data = this.data();
  (data.micromarkExtensions ??= []).push({
    document: {
      null: {
        name: 'knownFootnotes',
        tokenize(_effects, _ok, nok) {
          const context = this.parser as { gfmFootnotes?: string[] };
          const defined = context.gfmFootnotes ??= [];
          for (const id of known) if (!defined.includes(id)) defined.push(id);
          return nok;
        },
      },
    },
  });
}

/** Between remark-rehype and rehype-raw, a note is a node of its own: raw HTML around it cannot take it apart. */
export const NOTE_NODE = 'footnoteNote';
interface NoteNode { type: typeof NOTE_NODE; number: number; id: string; children: ElementContent[] }

export function footnoteRehypeOptions(numbers: FootnoteNumbers, idPrefix: string): Options {
  type State = Parameters<typeof defaultHandlers.footnoteReference>[0];
  const drawMark = (state: State, node: Nodes & { identifier: string }, number: number, use: number): Element =>
    defaultHandlers.footnoteReference({
      ...state,
      footnoteOrder: numbers.order.map(id => id.toUpperCase()),
      footnoteCounts: new Map([[node.identifier.toUpperCase(), use - 1]]),
    }, { ...node, type: 'footnoteReference', number } as unknown as FootnoteReference);
  return {
    allowDangerousHtml: true,
    clobberPrefix: 'user-content-' + idPrefix,
    handlers: {
      footnoteReference(state: State, node: FootnoteReference) {
        const at = numbers.marks.get(node);
        if (!at) return { type: 'text', value: '[^' + (node.label ?? node.identifier) + ']' };
        const mark = drawMark(state, node, at.number, at.use);
        (mark.children[0] as Element).properties.ariaDescribedBy = [idPrefix + 'footnote-label'];
        return mark;
      },
      footnoteDefinition(state: State, node: FootnoteDefinition) {
        const content = state.all(node) as ElementContent[];
        const at = numbers.notes.get(node);
        let id = '';
        if (at) {
          const back: ElementContent[] = [];
          for (let use = 1; use <= at.uses; use++) {
            const mark = drawMark(state, node, at.number, use).children[0] as Element;
            id = String(mark.properties.href).slice(1);
            if (use > 1) back.push({ type: 'text', value: ' ' });
            back.push({
              type: 'element', tagName: 'a',
              properties: {
                href: '#' + String(mark.properties.id), dataFootnoteBackref: '',
                ariaLabel: defaultFootnoteBackLabel(at.number - 1, use), className: ['data-footnote-backref'],
              },
              children: defaultFootnoteBackContent(at.number - 1, use),
            });
          }
          const last = content.filter(child => child.type === 'element').at(-1);
          if (last?.tagName === 'p') last.children.push({ type: 'text', value: ' ' }, ...back);
          else content.push(...back);
        }
        const note: NoteNode = { type: NOTE_NODE, number: at?.number ?? 0, id, children: state.wrap(content, true) as ElementContent[] };
        return note as unknown as Element;
      },
    },
  };
}

/** Rehype plugin, right after rehype-raw: the notes become list items where they are written, so that every other plugin sees them in document order. */
export function rehypeAdoptNotes(notes: Map<Element, number>) {
  return (tree: HastRoot) => {
    visit(tree, (node, index, parent) => {
      const note = node as unknown as NoteNode;
      if (note.type !== NOTE_NODE || !parent || index === undefined) return;
      const item: Element = { type: 'element', tagName: 'li', properties: note.id ? { id: note.id } : {}, children: note.children };
      notes.set(item, note.number);
      parent.children[index] = item;
      return index;
    });
  };
}

/** Rehype plugin: takes the notes out of the piece. A note that no mark points to is not shown, as in GFM. */
export function rehypeTakeNotes(notes: ReadonlyMap<Element, number>) {
  const strip = (parent: { children: unknown[] }): void => {
    for (let i = 0; i < parent.children.length; i++) {
      const node = parent.children[i] as Element;
      if (node.type !== 'element') continue;
      strip(node);
      if (!notes.has(node)) continue;
      const before = parent.children[i - 1] as { type: string; value?: string } | undefined;
      const blank = before?.type === 'text' && before.value === '\n';
      parent.children.splice(blank ? i - 1 : i, blank ? 2 : 1);
      i -= blank ? 2 : 1;
    }
  };
  return (tree: HastRoot) => {
    if (notes.size) strip(tree);
  };
}

/** The list of notes at the end of the page, from its sanitized items. */
export function footnoteSection(items: readonly string[], idPrefix: string): string {
  return '<section data-footnotes class="footnotes"><h2 class="sr-only" id="user-content-' + idPrefix + 'footnote-label">Footnotes</h2>\n'
    + '<ol>\n' + items.join('\n') + '\n</ol>\n</section>';
}
