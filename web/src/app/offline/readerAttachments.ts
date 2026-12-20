import type { PageDoc } from '@shared/contracts';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { visit } from 'unist-util-visit';
import { isExternalUrl, isPageLinkPath, resolveRelativePath, splitFragment } from '../../markdown/resolvePath';

export const MAX_FILES = 12;
export type FileContext = Pick<PageDoc, 'path' | 'space' | 'id'>;

function filePath(href: string, page?: FileContext): string | undefined {
  const { path } = splitFragment(href);
  if (!path || /[\\\x00-\x1f]|%2f|%5c/i.test(path)) return;
  const origin = globalThis.location?.origin ?? 'https://example.com';
  let target = path;
  if (!isExternalUrl(path) && !path.startsWith('/')) {
    if (!page?.path || isPageLinkPath(path)) return;
    target = '/files/' + encodeURIComponent(page.space) + '/' + resolveRelativePath(page.path, path);
  }
  try {
    const url = new URL(target, origin);
    if (url.origin !== origin || url.username || url.password || /^(?:\/\/)|(?:^|\/)(?:\.|%2e){1,2}(?:$|\/)/i.test(target)) return;
    const pathname = url.pathname;
    if (!/^\/(?:a\/[a-f0-9]{64}\/[^/]+|files\/[^/]+\/.+)$/.test(pathname)) return;
    if (page && pathname.startsWith('/files/') && !pathname.startsWith('/files/' + encodeURIComponent(page.space) + '/')) return;
    decodeURIComponent(pathname);
    return pathname;
  } catch {
    return;
  }
}

export function attachmentPaths(markdown: string, page?: FileContext): string[] {
  const paths = new Set<string>();
  const definitions = new Map<string, string>();
  const tree = unified().use(remarkParse).parse(markdown);
  visit(tree, 'definition', (node) => {
    if (!definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
  });
  visit(tree, (node) => {
    if (paths.size > MAX_FILES) return false;
    const href = node.type === 'image' || node.type === 'link' ? node.url
      : node.type === 'imageReference' || node.type === 'linkReference' ? definitions.get(node.identifier) : undefined;
    const path = href && filePath(href, page);
    if (path) paths.add(path);
  });
  return [...paths];
}
