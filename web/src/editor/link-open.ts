/**
 * Cmd+click or Ctrl+click (either, on any platform) on a link opens it: an e-mail in
 * the mail client, an external address in a new tab, a page link or wikilink as
 * the in-app page in a new tab. A plain click belongs to document-links.ts where
 * the link is drawn as an anchor, and places the caret elsewhere; double-click
 * selection (dblclick-select.ts) is never a modified click so the two do not meet.
 */
import { EditorView, ViewPlugin } from '@codemirror/view';
import { pageContextFacet } from './live-preview';
import { openDocumentLinkInNewTab, WIDGET_LINKS } from './document-links';
import { pageUrl, resolveWikilinkPage } from './link-preview';
import { cellLinkAt, linkTargetAt, type LinkTarget } from './link-target';
import { fragmentHash } from '../markdown/wikilinks';

/**
 * True when Cmd or Ctrl is down and nothing else is. Either one on any platform:
 * a Mac user reaching for Ctrl+click (the habit from other systems) expects the
 * link to open as well, not the context menu.
 */
export function isOpenModifier(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  if (event.shiftKey || event.altKey) return false;
  return event.metaKey !== event.ctrlKey;
}

/** A new tab that survives an async lookup: opened at once, pointed at the page later. */
function openTabLater(url: Promise<string | null>): void {
  const tab = window.open('', '_blank');
  if (tab) tab.opener = null;
  void url.then((href) => {
    if (!tab) {
      if (href) window.open(href, '_blank', 'noopener');
      return;
    }
    if (href) tab.location.href = href;
    else tab.close();
  });
}

async function resolvePagePath(space: string, path: string, hash?: string): Promise<string | null> {
  const query = `space=${encodeURIComponent(space)}&path=${encodeURIComponent(path)}`;
  const res = await fetch(`/api/resolve?${query}`, { credentials: 'same-origin' });
  if (!res.ok) return null;
  const meta = (await res.json()) as { id?: string };
  return meta.id ? pageUrl(space, meta.id, hash) : null;
}

export function openLinkTarget(view: EditorView, target: LinkTarget): void {
  const { space, pageId, shareToken } = view.state.facet(pageContextFacet);
  switch (target.kind) {
    case 'mail':
      window.location.href = target.href;
      return;
    case 'web':
      window.open(target.href, '_blank', 'noopener,noreferrer');
      return;
    case 'page':
      if (!space || shareToken) return;
      if (target.mapped) window.open(pageUrl(target.mapped.space ?? space, target.mapped.id, target.hash), '_blank', 'noopener');
      else openTabLater(resolvePagePath(space, target.path, target.hash).catch(() => null));
      return;
    case 'wikilink':
      if (!space || !pageId || shareToken) return;
      openTabLater(
        resolveWikilinkPage(pageId, target.path, target.fragment)
          .then((page) => page && pageUrl(page.space ?? space, page.id, fragmentHash(target.fragment)))
          .catch(() => null),
      );
      return;
  }
}

/** The links of a block's preview are opened by the `<Markdown>` that draws them. */
const inPreview = (target: EventTarget | null) => Boolean((target as Element | null)?.closest?.('.folio-markdown'));

/** The link under the pointer where the editor draws it as an anchor; the links of other widgets are the browser's. */
const drawnLink = (target: EventTarget | null) => {
  const anchor = inPreview(target) ? null : (target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]');
  return anchor && (anchor.matches('.cm-folio-document-link') || anchor.closest(`[${WIDGET_LINKS}]`)) ? anchor : null;
};

/**
 * The same for a link drawn as an anchor, and for one inside a table cell,
 * closed or open. A cell opens itself for editing on a plain mousedown, so this
 * listens in the capture phase on the editor root, ahead of the cell, and
 * swallows the press: no editor, no caret change. One listener per editor,
 * however many cells the grid redraws.
 */
const drawnModClick = ViewPlugin.define((view) => {
  const press = (event: MouseEvent) => {
    if (event.button !== 0 || !isOpenModifier(event)) return;
    const anchor = drawnLink(event.target);
    const hit = anchor ? null : cellLinkAt(view, event.target, event.clientX, event.clientY);
    if (!anchor && !hit) return;
    event.preventDefault();
    event.stopPropagation();
    if (anchor) openDocumentLinkInNewTab(anchor, view);
    else if (hit) openLinkTarget(view, hit.link);
  };
  // As for text: macOS turns Ctrl+click into a context-menu click, and no menu over a link.
  const menu = (event: MouseEvent) => {
    if (!event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!drawnLink(event.target) && !cellLinkAt(view, event.target, event.clientX, event.clientY)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  // The middle button on a link of a widget. The browser would take a link to a page for an address beside this one.
  const middle = (event: MouseEvent) => {
    const anchor = event.button === 1 ? drawnLink(event.target) : null;
    if (!anchor || anchor.isContentEditable) return;
    event.preventDefault();
    openDocumentLinkInNewTab(anchor, view);
  };
  view.contentDOM.addEventListener('mousedown', press, true);
  view.contentDOM.addEventListener('contextmenu', menu, true);
  view.contentDOM.addEventListener('auxclick', middle, true);
  return {
    destroy() {
      view.contentDOM.removeEventListener('auxclick', middle, true);
      view.contentDOM.removeEventListener('mousedown', press, true);
      view.contentDOM.removeEventListener('contextmenu', menu, true);
    },
  };
});

export const modClickOpensLinks = [
  drawnModClick,
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0 || !isOpenModifier(event)) return false;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('.cm-md-table-widget, .folio-markdown, input, textarea, button')) return false;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos === null) return false;
      const link = linkTargetAt(view, pos);
      if (!link) return false;
      event.preventDefault();
      openLinkTarget(view, link);
      return true;
    },
    // macOS turns Ctrl+click into a context-menu click; over a link it opened the link above, so no menu.
    contextmenu(event, view) {
      if (!event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || inPreview(event.target)) return false;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos === null || !linkTargetAt(view, pos)) return false;
      event.preventDefault();
      return true;
    },
  }),
];
