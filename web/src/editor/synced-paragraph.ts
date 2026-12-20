import { markdownLanguage } from '@codemirror/lang-markdown';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { matchBlockIdAtEnd } from '@shared/ofm/blockId';
import { t } from './i18n';
import { pageContextFacet } from './live-preview';
import { bounds, canConvert, type BlockRange } from './page-blocks';
import { showToast } from './toast';

export const syncReference = /^!\[\[([^#|\[\]\r\n]+\.mdx?)#\^(sync-[a-f0-9-]+)\]\]$/i;

function standalone(text: string) {
  const tree = markdownLanguage.parser.parse(text);
  const first = tree.topNode.firstChild;
  return first?.name === 'Paragraph' && !first.nextSibling && first.from === 0 && first.to === text.length;
}

export function syncTarget(state: EditorState, range: BlockRange) {
  const { shareToken, pageId, pagePath } = state.facet(pageContextFacet);
  const block = range.siblings[range.first];
  if (!pageId || shareToken || range.first !== range.last || block.kind !== 'Paragraph' ||
      !canConvert(state, block) || !/^[^#|\[\]\r\n]+\.mdx?$/i.test(pagePath)) return null;
  const { from, to } = bounds(range);
  const line = state.doc.lineAt(from);
  if ((line.number > 1 && state.doc.line(line.number - 1).text.trim()) ||
      (line.number < state.doc.lines && state.doc.line(line.number + 1).text.trim())) return null;
  const marker = matchBlockIdAtEnd(line.text);
  if (marker && !/^sync-[a-f0-9-]+$/i.test(marker.id)) return null;
  if (!standalone(line.text) || line.text.includes('![[') || line.text.trimEnd() !== line.text) return null;
  return { pagePath, to, id: marker?.id };
}

export async function copySyncedBlock(view: EditorView, range: BlockRange) {
  const target = syncTarget(view.state, range);
  if (!target || view.state.readOnly) return;
  const doc = view.state.doc;
  try {
    const id = target.id ?? 'sync-' + crypto.randomUUID();
    await navigator.clipboard.writeText('![[' + target.pagePath + '#^' + id + ']]');
    if (view.state.doc !== doc || !view.dom.isConnected || view.state.readOnly || !syncTarget(view.state, range)) {
      if (view.dom.isConnected) showToast(view, t('block.copyFailed'));
      return;
    }
    if (!target.id) view.dispatch({ changes: { from: target.to, insert: ' ^' + id }, userEvent: 'input.sync' });
    if (view.dom.isConnected) showToast(view, t('block.copied'));
  } catch {
    if (view.dom.isConnected) showToast(view, t('block.copyFailed'));
  }
}

export function sourceParagraph(markdown: string, id: string) {
  const marker = ' ^' + id;
  const to = markdown.indexOf(marker);
  if (to < 0 || markdown.indexOf(marker, to + marker.length) >= 0) return null;
  const from = markdown.lastIndexOf('\n', to) + 1;
  const end = to + marker.length;
  const previous = markdown.slice(markdown.lastIndexOf('\n', from - 2) + 1, from);
  const next = markdown.slice(end).split('\n', 2);
  if (previous.trim() || next[0] || next[1]?.trim()) return null;
  const text = markdown.slice(from, to);
  if (!validParagraph(text)) return null;
  const tree = markdownLanguage.parser.parse(markdown);
  const paragraph = tree.resolveInner(to + 1, 1);
  if (paragraph?.name === 'Paragraph' && paragraph.parent?.name === 'Document' &&
      paragraph.from === from && paragraph.to === end) return { from, to, text };
  return null;
}

export function validParagraph(text: string) {
  return !!text.trim() && !/[\r\n]/.test(text) && !text.includes('![[') && !matchBlockIdAtEnd(text) && standalone(text);
}
