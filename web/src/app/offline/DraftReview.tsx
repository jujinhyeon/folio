import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../ui/Modal';
import { replaceSavedDocument, savedForAccount, subscribeOfflineDocuments, type SavedDocument } from './savedDocuments';

export function DraftReview({ account, pageId }: { account: string; pageId: string }) {
  const { t } = useTranslation('app');
  const [copy, setCopy] = useState<SavedDocument>();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = 0;
    function update() {
      const ticket = ++current;
      void savedForAccount(account, pageId).then((doc) => {
        if (ticket === current) setCopy(doc?.draft !== undefined ? doc : undefined);
      }).catch(() => { if (ticket === current) setCopy(undefined); });
    }
    const stop = subscribeOfflineDocuments(update);
    update();
    return () => { current++; stop(); };
  }, [account, pageId]);

  if (copy?.draft === undefined) return null;
  const title = t('offline.reader.changes');
  return (
    <>
      <button type="button" className="rounded px-2 py-1 text-xs text-amber-700 dark:text-amber-300" onClick={() => setOpen(true)}>{title}</button>
      {open && (
        <Modal size="lg" title={title} onClose={() => setOpen(false)} footer={
          <button type="button" className="rounded px-3 py-1 text-red-600" onClick={async () => {
            if (!window.confirm(t('offline.reader.discard') + '?')) return;
            const ok = await replaceSavedDocument(account, copy, { ...copy, draft: undefined, conflict: false }).catch(() => false);
            setFailed(!ok);
            if (ok) setOpen(false);
          }}>{t('offline.reader.discard')}</button>
        }>
          {copy.conflict && <p className="mb-3">{t('offline.reader.conflict')}</p>}
          <textarea className="ph-mask ph-no-capture min-h-56 w-full rounded border p-3 font-mono text-sm" aria-label={title} value={copy.draft} readOnly onFocus={(event) => event.target.select()} />
          {failed && <p role="alert">{t('offline.reader.removeFailed')}</p>}
        </Modal>
      )}
    </>
  );
}
