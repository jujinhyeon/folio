/**
 * The card covers of a public site. A cover is often named only by a property of the listed page, which is no
 * reference in the page's text (fileAccess.ts referencedFiles), so the base that shows it is what opens the file:
 * the cover URL names the page that holds the base, and the file route asks here whether that base shows the file.
 */
import type { BaseQueryResponse } from '../../shared/bases/types.js';
import { BASE_MAX_LIMIT } from '../../shared/bases/types.js';
import { splitPropertyId } from '../../shared/bases/expr.js';
import { parseBaseConfig } from '../../shared/bases/parse.js';
import { attachmentUrl } from '../../shared/attachmentUrls.js';
import { baseFenceSources } from '../../shared/markdownFences.js';
import { isMdxPagePath } from '../../shared/mdxMarkdown.js';
import { buildPageDoc } from '../pageDoc.js';
import { readBaseRaw, type PageIndexEntry } from '../storage.js';
import { queryBase } from './query.js';

/** The base texts a public page shows: its own (`.base`), or its ```base blocks (a document, a canvas text card). */
export async function publicBaseSources(entry: PageIndexEntry): Promise<string[]> {
  if (entry.kind === 'base') return [(await readBaseRaw(entry.id)).text];
  const doc = await buildPageDoc(entry, { kind: 'public', space: entry.space });
  return typeof doc.markdown === 'string'
    ? baseFenceSources(doc.markdown, isMdxPagePath(doc.path))
    : (doc.canvas?.document?.nodes ?? []).flatMap((node) => (node.type === 'text' ? baseFenceSources(node.text) : []));
}

const filesPrefix = (space: string) => `/files/${encodeURIComponent(space)}/`;

/** File path -> the pages it is the cover of, in any cards view of `entry` as an anonymous visitor sees it. */
async function findCovers(entry: PageIndexEntry): Promise<Map<string, Set<string>>> {
  const covers = new Map<string, Set<string>>();
  const prefix = filesPrefix(entry.space);
  for (const text of await publicBaseSources(entry)) {
    const { config } = parseBaseConfig(text);
    for (const view of config?.views ?? []) {
      // Only a property of the listed page itself names a cover that opens. A formula can name any file of the space.
      if (view.type !== 'cards' || !view.image || splitPropertyId(view.image).source !== 'note') continue;
      for (let offset = 0, total = 1; offset < total; offset += BASE_MAX_LIMIT) {
        const answer = await queryBase({
          config: { ...config!, views: [view] }, viewName: view.name, space: entry.space, viewer: { kind: 'public', space: entry.space },
          spaceEditor: false, tokenMayWrite: false, thisPageId: entry.id, offset, limit: BASE_MAX_LIMIT,
        }).catch((err: Error) => {
          if (err.name === 'BaseBudgetError') return undefined; // the visitor sees no cards of this view either
          throw err;
        });
        total = answer?.total ?? 0;
        for (const row of answer?.rows ?? []) {
          if (!row.cover?.startsWith(prefix)) continue;
          const file = decodeURIComponent(row.cover.slice(prefix.length));
          covers.set(file, (covers.get(file) ?? new Set()).add(row.id));
        }
      }
    }
  }
  return covers;
}

/** One gallery asks for all its covers at once: they share one run. The caller checks the pages' access every time. */
const COVERS_TTL_MS = 5000;
const recent = new Map<string, { at: number; covers: Promise<Map<string, Set<string>>> }>();

export function publicBaseCovers(entry: PageIndexEntry): Promise<Map<string, Set<string>>> {
  const known = recent.get(entry.id);
  if (known && Date.now() - known.at < COVERS_TTL_MS) return known.covers;
  if (recent.size > 200) recent.clear();
  const covers = findCovers(entry);
  recent.set(entry.id, { at: Date.now(), covers });
  covers.catch(() => recent.delete(entry.id));
  return covers;
}

/** The answer for a visitor: every cover from the space's files names the page whose base shows it. */
export function withPublicCovers(answer: BaseQueryResponse, entry: PageIndexEntry): BaseQueryResponse {
  recent.delete(entry.id); // the covers just sent must open, also right after an edit
  for (const row of answer.rows) {
    if (row.cover?.startsWith(filesPrefix(entry.space))) {
      row.cover = attachmentUrl(`${row.cover}?base=${encodeURIComponent(entry.id)}`, { space: entry.space, publicSite: { space: entry.space } });
    }
  }
  return answer;
}
