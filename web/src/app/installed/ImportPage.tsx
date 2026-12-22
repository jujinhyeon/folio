import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useBeforeUnloadWarning } from '../../forms/draftStorage';
import { api } from '../api';
import { canEditContent } from '../auth/roles';
import { NotFound } from '../routes/NotFound';
import { Modal } from '../ui/Modal';
import { importedPage, protocolPage, readMarkdown, sharedText } from './incoming';
import { confirmInApp, standalone } from './openApp';
import { clearShareLaunch, shareLaunch } from './shareLaunch';
import './i18n/register';

interface FileLaunchQueue {
  setConsumer(callback: (params: { files: FileSystemFileHandle[] }) => void): void;
}

export default function ImportPage() {
  const { pathname, search, hash } = useLocation();
  if (pathname === '/open-link') {
    const target = protocolPage(new URLSearchParams(search).get('url'));
    return target ? <OpenDocument path={target} /> : <NotFound />;
  }
  return <ImportDialog key={pathname} fromFile={pathname === '/open-markdown'} search={hash.slice(1)} />;
}

function OpenDocument({ path }: { path: string }) {
  useEffect(() => {
    if (standalone()) confirmInApp(path);
  }, [path]);
  return <Navigate to={path} replace />;
}

function ImportDialog({ fromFile, search }: { fromFile: boolean; search: string }) {
  const { t } = useTranslation('installed');
  const { t: app } = useTranslation('app');
  const navigate = useNavigate();
  const client = useQueryClient();
  const [incoming, setIncoming] = useState(() => fromFile ? undefined : sharedText(shareLaunch() ?? search));
  const [destination, setDestination] = useState('');
  const [failure, setFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  useBeforeUnloadWarning(!!incoming);
  const submission = useRef<ReturnType<typeof importedPage> | undefined>(undefined);
  const current = useRef(0);
  const { data, isError } = useQuery({ queryKey: ['spaces'], queryFn: api.listSpaces });
  const choices = data?.spaces.filter((space) => canEditContent(space.myRole)) ?? [];

  async function selectFile(file: Promise<File>) {
    const request = ++current.current;
    submission.current = undefined;
    setIncoming(undefined);
    setInvalid(false);
    setFailure(false);
    try {
      const input = await readMarkdown(await file);
      if (request === current.current) setIncoming(input);
    } catch {
      if (request === current.current) setInvalid(true);
    }
  }

  useEffect(() => {
    if (!fromFile) {
      clearShareLaunch();
      if (search) void navigate('/capture', { replace: true });
      return;
    }
    const queue = (window as Window & { launchQueue?: FileLaunchQueue }).launchQueue;
    if (!queue) return;
    queue.setConsumer(({ files }) => {
      if (files.length === 1) void selectFile(files[0].getFile());
      else if (files.length > 1) setInvalid(true);
    });
    return () => queue.setConsumer(() => {});
  }, [fromFile, navigate, search]);

  function close() {
    if (!busy) void navigate('/', { replace: true });
  }

  const canSubmit = !!incoming && !busy && choices.some((space) => space.slug === destination);
  async function createPage() {
    if (!canSubmit || !incoming) return;
    setBusy(true);
    setFailure(false);
    try {
      submission.current ??= importedPage(destination, incoming);
      const page = await api.createPage(submission.current);
      void client.invalidateQueries({ queryKey: ['tree', destination] });
      void client.invalidateQueries({ queryKey: ['spaces'] });
      void navigate('/s/' + encodeURIComponent(destination) + '/p/' + encodeURIComponent(page.id), { replace: true });
    } catch {
      setBusy(false);
      setFailure(true);
    }
  }

  return (
    <Modal title={t(fromFile ? 'file' : 'share')} onClose={close} footer={
      <>
        <button type="button" onClick={close} disabled={busy} className="rounded-md px-3 py-1.5 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800">
          {app('ui.cancel')}
        </button>
        <button type="button" onClick={createPage} disabled={!canSubmit}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-white dark:text-neutral-900">
          {app(busy ? 'ui.pleaseWait' : 'ui.create')}
        </button>
      </>
    }>
      <div className="ph-mask ph-no-capture flex flex-col gap-3">
        {fromFile && (
          <input type="file" name="markdown" aria-label={t('file')} disabled={busy} accept=".md,.markdown"
            className="w-full file:mr-2 file:rounded file:bg-neutral-100 file:px-2 file:py-1 dark:file:bg-neutral-800"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void selectFile(Promise.resolve(file));
            }} />
        )}
        {(invalid || (!fromFile && !incoming)) && <p role="alert">{t(fromFile ? 'invalid' : 'empty')}</p>}
        {incoming && (
          <>
            <h3 className="break-words font-semibold">{incoming.title}</h3>
            <pre className="max-h-[35dvh] overflow-auto rounded-md bg-neutral-100 p-3 text-xs wrap-anywhere whitespace-pre-wrap dark:bg-neutral-800" dir="auto">{incoming.markdown}</pre>
          </>
        )}
        {isError ? <p role="alert">{app('teams.spacesFailed')}</p>
          : !data ? <p>{app('teams.loadingSpaces')}</p>
          : !choices.length ? <p role="alert">{app('teams.noWritableSpaces')}</p>
          : (
            <label className="flex flex-col gap-1">
              {app('teams.space')}
              <select name="space" disabled={busy} value={destination} className="rounded-md border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"
                onChange={(event) => {
                  submission.current = undefined;
                  setFailure(false);
                  setDestination(event.target.value);
                }}>
                <option value="">—</option>
                {choices.map((space) => <option key={space.slug} value={space.slug}>{space.name}</option>)}
              </select>
            </label>
          )}
        {failure && <p role="alert">{app('teams.createFailed')}</p>}
      </div>
    </Modal>
  );
}
