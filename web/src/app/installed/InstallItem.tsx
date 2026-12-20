import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, X } from 'lucide-react';
import { pwaSwitchedOff } from '../offline/sessionLifetime';
import { MenuItem } from '../ui/Menu';
import { useToast } from '../ui/Toast';
import { canOpenApp, openApp, standalone } from './openApp';
import './i18n/register';

interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome?: string } | undefined>;
}

const mode = typeof window === 'undefined' ? undefined : window.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)');
const listeners = new Set<() => void>();
const installedKey = 'folio:app-installed';
const dismissKey = 'folio:install-dismissed-until';
const week = 7 * 24 * 60 * 60 * 1000;
let pending: InstallPrompt | undefined;
let installed = false;
let dismissedUntil = 0;

function changed() {
  for (const update of listeners) update();
}

function dismiss() {
  dismissedUntil = Date.now() + week;
  try { localStorage.setItem(dismissKey, String(dismissedUntil)); } catch {}
  changed();
}

function markInstalled() {
  pending = undefined;
  installed = true;
  changed();
}

function announceInstallation() {
  markInstalled();
  try {
    localStorage.setItem(installedKey, String(Date.now()));
    localStorage.removeItem(installedKey);
  } catch {}
}

if (typeof window !== 'undefined') {
  try { dismissedUntil = Number(localStorage.getItem(dismissKey)) || 0; } catch {}
  window.addEventListener('storage', (event) => {
    if (event.key === installedKey && event.newValue) return markInstalled();
    if (event.key !== dismissKey) return;
    dismissedUntil = Number(event.newValue) || 0;
    changed();
  });
  window.addEventListener('beforeinstallprompt', (event) => {
    if (pwaSwitchedOff() || standalone() || window.top !== window || typeof (event as InstallPrompt).prompt !== 'function') return;
    event.preventDefault();
    pending = event as InstallPrompt;
    installed = false;
    changed();
  });
  window.addEventListener('appinstalled', announceInstallation);
  mode?.addEventListener?.('change', () => standalone() ? announceInstallation() : changed());
  if (standalone() && window.top === window && !pwaSwitchedOff()) announceInstallation();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function available() {
  if (pwaSwitchedOff() || installed || standalone() || window.top !== window) return null;
  if (pending) return 'prompt';
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  return null;
}

function notice() {
  return Date.now() < dismissedUntil ? null : available();
}

function useInstall(showNotice: boolean) {
  const { t } = useTranslation('installed');
  const toast = useToast();
  const kind = useSyncExternalStore(subscribe, showNotice ? notice : available);
  async function install() {
    if (kind === 'ios') return toast(t('ios'), 'info');
    if (!pending) return;
    const event = pending;
    pending = undefined;
    changed();
    try {
      const result = await event.prompt();
      if (result?.outcome === 'dismissed') dismiss();
    } catch {
      toast(t('installFailed'));
    }
  }
  return { kind, install, t };
}

export function InstallNotice({ path = location.pathname }: { path?: string }) {
  const { kind, install, t } = useInstall(true);
  const toast = useToast();
  const [opening, setOpening] = useState(false);
  const [showOpen, setShowOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let active = true;
    setShowOpen(false);
    void canOpenApp().then((allowed) => { if (active) setShowOpen(allowed); });
    return () => { active = false; };
  }, [path]);
  const open = showOpen && !kind && !hidden;
  function launch() {
    if (!open) return void install();
    setOpening(true);
    openApp((opened) => {
      setOpening(false);
      if (opened) setShowOpen(false);
      else toast(t('openFailed'));
    });
  }
  const { t: app } = useTranslation('app');
  if (!kind && !open) return null;
  const action = t(open ? 'open' : 'install');
  return (
    <aside aria-label={action} data-report-exclude=""
      className="fixed inset-x-3 bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:bottom-auto sm:top-[calc(3.75rem+env(safe-area-inset-top))] z-40 mx-auto sm:left-auto sm:right-4 flex w-fit max-w-[min(26rem,calc(100vw-1.5rem))] items-center gap-3 rounded-xl border border-neutral-200 bg-white py-2.5 pr-2 pl-3 text-sm text-neutral-900 shadow-lg dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100">
      <img src="/icons/folio-192.png" width="36" height="36" alt="" className="shrink-0 rounded-lg" />
      <div className="min-w-0" role="status">
        <div className="font-semibold">{kind === 'ios' ? t('install') : 'Folio'}</div>
        <div className="text-xs text-neutral-600 dark:text-neutral-300 wrap-anywhere">{kind === 'ios' ? t('ios') : location.host}</div>
      </div>
      {(open || kind === 'prompt') && (
        <button type="button" disabled={opening} onClick={launch} className="rounded-lg bg-blue-600 px-3 py-2 font-medium whitespace-nowrap text-white hover:bg-blue-700">
          {action}
        </button>
      )}
      <button type="button" aria-label={app('ui.close')} onClick={open ? () => setHidden(true) : dismiss} className="rounded-lg p-2 hover:bg-neutral-100 dark:hover:bg-neutral-800">
        <X size={18} aria-hidden="true" />
      </button>
    </aside>
  );
}

export function InstallItem({ close }: { close: () => void }) {
  const { kind, install, t } = useInstall(false);
  if (!kind) return null;
  return (
    <MenuItem icon={<Download size={14} />} onSelect={() => {
      close();
      void install();
    }}>
      {t('install')}
    </MenuItem>
  );
}
