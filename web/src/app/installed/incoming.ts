import { ulid } from 'ulidx';
import * as Y from 'yjs';
import type { CreatePageBody } from '@shared/contracts';
import { encodeYState } from '../offline/ydocPersistence';

export function protocolPage(value: string | null): string | undefined {
  const match = /^web\+folio:\/{1,2}s\/([^/]+)\/p\/([^/]+)$/i.exec(value ?? '');
  if (!match) return;
  try {
    const [space, id] = match.slice(1).map(decodeURIComponent);
    if (![space, id].every((part) => /^[\p{L}\p{M}\p{N}_. -]+$/u.test(part) && part.trim() && !/^\.{1,2}$/.test(part))) return;
    return '/s/' + encodeURIComponent(space) + '/p/' + encodeURIComponent(id);
  } catch {
    return;
  }
}

export interface Incoming {
  title: string;
  markdown: string;
}

export function sharedText(search: string): Incoming | undefined {
  const params = new URLSearchParams(search);
  const title = (params.get('title') ?? '').replace(/[\r\n]+/g, ' ').trim();
  const text = params.get('text') ?? '';
  const url = params.get('url') ?? '';
  const markdown = [text, url && !text.includes(url) ? url : ''].filter(Boolean).join('\n\n') || title;
  if (!markdown.trim() || markdown.includes('\0')) return;
  return { title: (title || markdown.trim().split(/[\r\n]/)[0]).slice(0, 160), markdown };
}

export async function readMarkdown(file: File): Promise<Incoming> {
  if (!/\.(md|markdown)$/i.test(file.name) || file.size > 4 * 1024 * 1024) throw new Error('Invalid Markdown file');
  const markdown = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  if (markdown.includes('\0') || !markdown.trim()) throw new Error('Invalid Markdown text');
  const heading = /^#\s+([^\r\n]+)/m.exec(markdown)?.[1];
  return { title: (heading || file.name.replace(/\.[^.]+$/, '')).trim().slice(0, 160), markdown };
}

export function importedPage(space: string, incoming: Incoming): CreatePageBody {
  const doc = new Y.Doc();
  try {
    doc.getText('content').insert(0, incoming.markdown);
    return { space, parentPath: '', kind: 'doc', title: incoming.title, id: ulid(), ydocState: encodeYState(Y.encodeStateAsUpdate(doc)) };
  } finally {
    doc.destroy();
  }
}
