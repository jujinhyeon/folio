import { ulid } from 'ulidx';
import * as Y from 'yjs';
import * as yamlModule from 'js-yaml';
import type { CreatePageBody } from '@shared/contracts';
import { extractH1 } from '@shared/pageTitle';
import { stripFrontmatter } from '../../markdown/frontmatter';
import { encodeYState } from '../offline/ydocPersistence';

export const documentPath = /^\/s\/[^/]+\/p\/[^/]+\/?$/;
/** What a document address may name inside the document. */
const documentParams = new Set(['view', 'thread', 'row', 'block', 'heading']);

/** The installed app's link to a document, for `protocol_handlers` in the manifest. */
export function appLink({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>): string | undefined {
  if (!documentPath.test(pathname)) return;
  const params = new URLSearchParams([...new URLSearchParams(search)].filter(([key]) => documentParams.has(key))).toString();
  return 'web+folio:' + pathname.replace(/\/$/, '') + (params && '?' + params) + hash;
}

export function protocolPage(value: string | null): string | undefined {
  const match = /^web\+folio:\/{1,2}s\/([^/?#]+)\/p\/([^/?#]+)(\?[^#]*)?(#.*)?$/i.exec(value ?? '');
  if (!match) return;
  try {
    const [space, id] = match.slice(1, 3).map(decodeURIComponent);
    if (![space, id].every((part) => /^[\p{L}\p{M}\p{N}_. -]+$/u.test(part) && part.trim() && !/^\.{1,2}$/.test(part))) return;
    const params = new URLSearchParams(match[3]);
    if ([...params.keys()].some((key) => !documentParams.has(key))) return;
    return '/s/' + encodeURIComponent(space) + '/p/' + encodeURIComponent(id) + (params.size ? '?' + params : '') + (match[4] ?? '');
  } catch {
    return;
  }
}

// CJS interop, see shared/tables/yaml.ts.
const yaml = (yamlModule as unknown as { default?: typeof yamlModule }).default ?? yamlModule;

export interface Incoming {
  title: string;
  markdown: string;
}

/** The title the content already carries, in the server's order: the first H1, then a front matter `title`. */
function ownTitle(markdown: string): string | undefined {
  const heading = extractH1(stripFrontmatter(markdown));
  if (heading) return heading;
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  if (!block) return;
  try {
    const title = (yaml.load(block) as { title?: unknown } | null)?.title;
    if (typeof title === 'string') return title.replace(/[\r\n]+/g, ' ').trim() || undefined;
  } catch {
    // Unreadable front matter names nothing.
  }
}

export function sharedText(search: string): Incoming | undefined {
  const params = new URLSearchParams(search);
  const title = (params.get('title') ?? '').replace(/[\r\n]+/g, ' ').trim();
  const text = params.get('text') ?? '';
  const url = params.get('url') ?? '';
  const markdown = [text, url && !text.includes(url) ? url : ''].filter(Boolean).join('\n\n') || title;
  if (!markdown.trim() || markdown.includes('\0')) return;
  return { title: (ownTitle(markdown) || title || markdown.trim().split(/[\r\n]/)[0]).slice(0, 160), markdown };
}

export async function readMarkdown(file: File): Promise<Incoming> {
  if (!/\.(md|markdown)$/i.test(file.name) || file.size > 4 * 1024 * 1024) throw new Error('Invalid Markdown file');
  const markdown = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  if (markdown.includes('\0') || !markdown.trim()) throw new Error('Invalid Markdown text');
  return { title: (ownTitle(markdown) || file.name.replace(/\.[^.]+$/, '')).trim().slice(0, 160), markdown };
}

/** Without a title of its own the page would be named by its file slug, so the confirmed title becomes its H1. */
function titledMarkdown({ title, markdown }: Incoming): string {
  if (ownTitle(markdown)) return markdown;
  const body = stripFrontmatter(markdown);
  const frontmatter = markdown.slice(0, markdown.length - body.length);
  const heading = frontmatter + '# ' + title + '\n';
  return body.trim() === title ? heading : heading + '\n' + body.replace(/^(?:[ \t]*\r?\n)+/, '');
}

export function importedPage(space: string, incoming: Incoming): CreatePageBody {
  const doc = new Y.Doc();
  try {
    doc.getText('content').insert(0, titledMarkdown(incoming));
    return { space, parentPath: '', kind: 'doc', title: incoming.title, id: ulid(), ydocState: encodeYState(Y.encodeStateAsUpdate(doc)) };
  } finally {
    doc.destroy();
  }
}
