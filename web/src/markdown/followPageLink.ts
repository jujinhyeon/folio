import type { PageMeta } from '@shared/contracts';
import { requestSearch } from './searchEvent';
import { t } from './i18n/register';
import type { MarkdownPublicSite } from './publicSite';

interface PageLinkContext {
  space: string;
  shareToken?: string;
  publicSite?: MarkdownPublicSite;
  navigate: (url: string) => void;
  showHint: (message: string) => void;
}

export function followPageLink(anchor: HTMLAnchorElement, context: PageLinkContext): boolean {
  const { navigate, shareToken, showHint } = context;
  const route = anchor.dataset.folioNav;
  if (route) {
    navigate(route);
    return true;
  }
  const path = anchor.dataset.folioLink;
  if (!path) return false;
  const fileFallback = anchor.hasAttribute('data-folio-file');
  if (shareToken && fileFallback) return false;
  if (shareToken) {
    showHint(t('link.shareUnavailable'));
    return true;
  }

  const { hash, href } = anchor;
  pageAddress(path, hash, context).then(navigate, () => {
    if (fileFallback) window.open(href, '_blank', 'noopener,noreferrer');
    else showHint(t('link.notFound', { path }));
  });
  return true;
}

async function pageAddress(path: string, hash: string, { publicSite, space }: Pick<PageLinkContext, 'publicSite' | 'space'>): Promise<string> {
  if (publicSite) return publicSite.pageUrl(await publicSite.resolvePath(path)) + hash;
  const response = await fetch(`/api/resolve?space=${encodeURIComponent(space)}&path=${encodeURIComponent(path)}`);
  if (!response.ok) throw new Error('unresolved');
  const meta = (await response.json()) as PageMeta;
  return `/s/${encodeURIComponent(meta.space)}/p/${encodeURIComponent(meta.id)}${hash}`;
}

/**
 * Opens the page of a link in a new tab. The tab opens at once, inside the
 * user's gesture, so a popup blocker lets it through; a path gets its address
 * when the answer arrives.
 */
export function openPageLinkInNewTab(anchor: HTMLAnchorElement, context: Omit<PageLinkContext, 'navigate'>): boolean {
  const { shareToken, showHint } = context;
  const route = anchor.dataset.folioNav;
  if (route) {
    window.open(route, '_blank', 'noopener');
    return true;
  }
  const path = anchor.dataset.folioLink;
  const fileFallback = anchor.hasAttribute('data-folio-file');
  if (!path || (shareToken && fileFallback)) return false;
  if (shareToken) {
    showHint(t('link.shareUnavailable'));
    return true;
  }
  const { hash, href } = anchor;
  const tab = window.open('about:blank', '_blank');
  if (tab) tab.opener = null;
  const show = (url: string, features = 'noopener') => {
    if (tab) tab.location.href = url;
    else window.open(url, '_blank', features);
  };
  pageAddress(path, hash, context).then(show, () => {
    if (fileFallback) return show(href, 'noopener,noreferrer');
    tab?.close();
    showHint(t('link.notFound', { path }));
  });
  return true;
}

export function followWikilink(target: Element, scroll: (fragment: string) => void, offer: (name: string) => void): boolean {
  const link = target.closest<HTMLElement>('a[data-folio-tag], a[data-wikilink-self], [data-wikilink-state]');
  if (!link) return false;
  if (link.dataset.folioTag) requestSearch(`tag:${link.dataset.folioTag}`);
  else if (link.dataset.wikilinkSelf) scroll(link.dataset.wikilinkSelf);
  else if (link.dataset.wikilinkState === 'unresolved') offer(link.dataset.wikilink ?? '');
  else return link.dataset.wikilinkState === 'pending';
  return true;
}
