import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../app/api';
import { canEditContent } from '../app/auth/roles';
import { Markdown } from '../markdown';
import { useCollabSession, useDocumentText, useSynced, type CollabSession } from './collab';
import { t } from './i18n';
import { ensurePageIndex, pageIndex, type PageEntry } from './page-index';
import { sourceParagraph, validParagraph } from './synced-paragraph';

interface Props {
  session: CollabSession;
  space: string;
  pageId: string;
  pagePath: string;
  path: string;
  id: string;
  children: ReactNode;
}

export function SyncedBlock(props: Props) {
  const { space, pageId, pagePath, path, children } = props;
  const [source, setSource] = useState<PageEntry | null>(null);
  useEffect(() => {
    if (path === pagePath) return;
    const controller = new AbortController();
    async function load() {
      const pages = pageIndex(space);
      const page = (pages.length ? pages : await ensurePageIndex(space)).find(entry => entry.path === path && entry.kind === 'doc');
      if (!page || controller.signal.aborted) return;
      const { role } = await api.getMyPageRole(page.id, undefined, controller.signal);
      if (!controller.signal.aborted && canEditContent(role ?? undefined)) setSource(page);
    }
    void load().catch(() => {});
    return () => controller.abort();
  }, [space, path, pagePath]);

  if (path === pagePath) return <Paragraph {...props} sourceId={pageId} />;
  if (source?.path !== path) return children;
  return <RemoteParagraph {...props} key={source.id} sourceId={source.id} />;
}

function RemoteParagraph(props: Props & { sourceId: string }) {
  const session = useCollabSession(props.sourceId, props.session.provider.serverUrl, undefined, props.space);
  const synced = useSynced(session);
  const [ready, setReady] = useState(false);
  useEffect(() => { if (synced) setReady(true); }, [synced]);
  if (!session || !ready) return props.children;
  return <Paragraph {...props} session={session} />;
}

function Paragraph({ session, space, path, sourceId, pageId, id, children }: Props & { sourceId: string }) {
  const markdown = useDocumentText(session, true);
  const block = sourceParagraph(markdown, id);
  const [draft, setDraft] = useState<{ original: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const stale = failed || (draft && draft.original !== block?.text);
  if (!draft && !block) return children;

  async function save() {
    if (!draft || busy || !validParagraph(draft.text)) return;
    setBusy(true);
    try {
      if (pageId !== sourceId) {
        const { role } = await api.getMyPageRole(sourceId);
        if (!canEditContent(role ?? undefined) || !session.provider.synced) return setFailed(true);
      }
      const current = sourceParagraph(session.ytext.toString(), id);
      if (!current || current.text !== draft.original || session.doc.isDestroyed) return setFailed(true);
      if (current.text === draft.text) return setDraft(null);
      session.undoManager.stopCapturing();
      session.doc.transact(() => {
        session.ytext.delete(current.from, current.to - current.from);
        session.ytext.insert(current.from, draft.text);
      });
      session.undoManager.stopCapturing();
      setDraft(null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <div className="folio-sync">
    {draft ? <form onSubmit={event => { event.preventDefault(); void save(); }} onKeyDown={event => {
      event.stopPropagation();
      // The input method's own key: it confirms or cancels the text being composed.
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        if (event.key === 'Enter') event.preventDefault();
        return;
      }
      if (event.key === 'Escape' && !busy) setDraft(null);
    }}>
      <input className="folio-sync-input" autoFocus onFocus={event => event.target.select()} aria-label={t('block.editSync')} value={draft.text} readOnly={busy}
        onChange={event => setDraft({ ...draft, text: event.target.value })} />
      {stale && <p role="alert">{t('block.stale')}</p>}
      <div className="folio-sync-actions">
        <button type="submit" disabled={!!stale || busy || !validParagraph(draft.text)}>{t('image.save')}</button>
        <button type="button" disabled={busy} onClick={() => setDraft(null)}>{t('image.cancel')}</button>
      </div>
    </form> : <>
      <Markdown markdown={block!.text} space={space} pagePath={path} pageId={sourceId} embedded={{ depth: 1, chain: [pageId, sourceId] }} />
      <div className="folio-sync-actions">
        <a href={`/s/${encodeURIComponent(space)}/p/${encodeURIComponent(sourceId)}#^${id}`}>{path}</a>
        <button type="button" onClick={() => {
          setFailed(false);
          setDraft({ original: block!.text, text: block!.text });
        }}>{t('block.editSync')}</button>
      </div>
    </>}
  </div>;
}
