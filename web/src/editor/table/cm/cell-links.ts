/**
 * The links in the closed cells of a table: an anchor around each, so that a
 * click opens it as it opens a link of the text (document-links.ts).
 */
import { syntaxTree } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';
import { renderMarkdownToHtml } from '../../../markdown/pipeline';
import { lineLinks } from '../../document-links';
import { pageContextFacet, type PageContext } from '../../live-preview';
import { resolveAssetSrc } from '../../paths';
import { documentReferenceDefinitions } from '../../reference-links';
import { imageInGrid, parseInlineTree, serializeGfmTable } from '../model/gfm-table';
import { domPointAt, rawToDisplayOffset } from '../ui/cell-field';
import { renderInline } from '../ui/inline';

function updateSharedCellLinks(wrap: HTMLElement, context: PageContext, references: string): void {
  const labels = Array.from(wrap.querySelectorAll<HTMLElement>('.cm-md-cell-text[data-link-source]'));
  const cells = renderSharedLines(context, labels.map(label => label.dataset.linkSource!), references);
  for (const anchor of cells.flatMap(cell => Array.from(cell.querySelectorAll('a')))) {
    anchor.classList.add('cm-md-link');
    if (anchor.hasAttribute('data-folio-link') && !anchor.hasAttribute('data-folio-file')) anchor.removeAttribute('href');
    else if (!anchor.hasAttribute('data-folio-nav')) anchor.dataset.target = anchor.getAttribute('href') ?? '';
  }
  cells.forEach((cell, i) => {
    // The grid's own pictures stay: they carry their place in the source.
    const pictures = labels[i].querySelectorAll('img');
    const drawn = cell.querySelectorAll('img');
    if (drawn.length === pictures.length) drawn.forEach((picture, at) => picture.replaceWith(pictures[at]));
    labels[i].replaceChildren(...cell.childNodes);
  });
}

/** Lines of cells as Reading draws them, or nothing when it does not draw one cell for each. */
function renderSharedLines(context: PageContext, lines: readonly string[], references: string): HTMLTableCellElement[] {
  if (!lines.length) return [];
  const source = serializeGfmTable({ header: [''], align: [null], rows: lines.map(line => [line]) });
  const template = document.createElement('template');
  template.innerHTML = renderMarkdownToHtml(source + '\n\n' + references, { ...context, origin: window.location.origin });
  const rows = Array.from(template.content.querySelector('table')?.tBodies[0]?.rows ?? []);
  return rows.length === lines.length ? rows.map(row => row.cells[0]) : [];
}

/** A character no text has, put where the caret could be. */
const CARET = '\uE000';

/**
 * The place in `source` of a click after `shown` characters of `text`, which is
 * how a share link draws it. A caret put there in the source has to be drawn
 * there too. The places with the most text in common on both sides are tried
 * first, and each caret that is drawn elsewhere tells on which side to go on.
 */
export function sharedToRawOffset(view: EditorView, source: string, text: string, shown: number): number {
  const common = (at: number) => {
    let before = 0;
    while (before < at && before < shown && source[at - before - 1] === text[shown - before - 1]) before++;
    let after = 0;
    while (at + after < source.length && shown + after < text.length && source[at + after] === text[shown + after]) after++;
    return before + after;
  };
  const context = view.state.facet(pageContextFacet);
  const references = documentReferenceDefinitions(view.state.doc, syntaxTree(view.state), [source]);
  const wanted = text.slice(0, shown) + CARET + text.slice(shown);
  const draw = (batch: readonly { at: number }[]) =>
    renderSharedLines(context, batch.map(({ at }) => source.slice(0, at) + CARET + source.slice(at)), references);
  const inLink = (cell: HTMLElement) => Array.from(cell.querySelectorAll('a, .folio-wikilink')).some(link => link.textContent?.includes(CARET));
  // Fewer at a time in a long line, such as one with a picture as a data address.
  const size = Math.max(1, Math.min(16, Math.floor(50_000 / (source.length + 1))));
  let places = Array.from({ length: source.length + 1 }, (_, at) => ({ at, common: common(at), tried: false }))
    .sort((a, b) => b.common - a.common);
  let from = -1;
  let to = source.length + 1;
  for (let round = 0; round < 8; round++) {
    const untried = places.filter(place => !place.tried);
    if (!untried.length) break;
    const alike = untried.filter(place => place.common === untried[0].common);
    const batch = alike.length > size
      ? Array.from({ length: size }, (_, i) => alike[Math.floor(((i + 0.5) * alike.length) / size)])
      : untried.slice(0, size);
    const cells = draw(batch);
    const drawn = cells.map(cell => cell.textContent ?? '');
    const fitting = batch.filter((_, i) => drawn[i] === wanted);
    const outside = fitting.filter(place => !inLink(cells[batch.indexOf(place)]));
    if (outside.length) return Math.min(...outside.map(({ at }) => at));
    if (fitting.length) {
      // At the edge of a link: text typed in it would change the link.
      const [{ at }] = fitting;
      const beside = places.map(place => ({ at: place.at, distance: Math.abs(place.at - at) }))
        .filter(place => place.distance <= 2 || source[place.at - 1] === text[shown - 1] || source[place.at] === text[shown])
        .sort((a, b) => a.distance - b.distance).slice(0, size);
      const free = draw(beside).findIndex(cell => cell.textContent === wanted && !inLink(cell));
      return (beside[free] ?? fitting[0]).at;
    }
    batch.forEach((place, i) => {
      place.tried = true;
      const caret = drawn[i]?.indexOf(CARET) ?? -1;
      if (caret < 0 || drawn[i].replace(CARET, '') !== text) return;
      if (caret < shown) from = Math.max(from, place.at);
      else to = Math.min(to, place.at);
    });
    places = places.filter(place => place.at > from && place.at < to);
  }
  // A caret in some markup changes it (the name of a reference), so no place fits.
  return places[0]?.at ?? Math.max(from, 0);
}

/**
 * Put an anchor around each link of the closed cells. The text the grid drew
 * stays as it is, so a click beside a link still maps to the source.
 */
export function updateCellLinks(wrap: HTMLElement, view: EditorView, context: PageContext, references: string): void {
  if (context.shareToken) return updateSharedCellLinks(wrap, context, references);
  const labels = Array.from(wrap.querySelectorAll<HTMLElement>('.cm-md-cell-text[data-link-source]'));
  const links = lineLinks(view, context, labels.map(label => label.dataset.linkSource!), references);
  // One for all links: the browser updates every live range on every DOM change.
  const range = wrap.ownerDocument.createRange();
  const resolveSrc = (src: string) => resolveAssetSrc(src, context.space, context.pagePath, undefined, context.attachment, context.pageId);
  labels.forEach((label, i) => {
    const source = label.dataset.linkSource!;
    if (label.querySelector('a')) {
      label.replaceChildren();
      renderInline(label, source, { images: { resolveSrc }, line: 0, keepEscapes: false });
    }
    const nodes = parseInlineTree(source);
    for (const { from, to, attributes } of links[i]) {
      const start = rawToDisplayOffset(source, from, imageInGrid, nodes);
      const end = rawToDisplayOffset(source, to, imageInGrid, nodes);
      if (end <= start) continue;
      const first = domPointAt(label, start + 1);
      const last = domPointAt(label, end);
      range.setStart(first.node, first.offset - 1);
      range.setEnd(last.node, last.offset);
      const anchor = label.ownerDocument.createElement('a');
      for (const [name, value] of Object.entries(attributes)) anchor.setAttribute(name, value);
      anchor.append(range.extractContents());
      range.insertNode(anchor);
      // The grid's own link token would underline the same text again.
      for (const token of [anchor.closest('span.cm-md-link'), ...anchor.querySelectorAll('span.cm-md-link')]) {
        token?.replaceWith(...token.childNodes);
      }
    }
    label.normalize();
    for (const token of label.querySelectorAll('span.cm-md-link:empty')) token.remove();
  });
}
