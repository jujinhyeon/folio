import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { pwaSwitchedOff } from '../offline/sessionLifetime';
import { MenuItem } from '../ui/Menu';
import { useToast } from '../ui/Toast';
import './i18n/register';

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

const mode = typeof window === 'undefined' ? undefined : window.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)');
const listeners = new Set<() => void>();
let pending: InstallPrompt | undefined;
let installed = false;

function changed() {
  for (const update of listeners) update();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    if (pwaSwitchedOff() || typeof (event as InstallPrompt).prompt !== 'function') return;
    event.preventDefault();
    pending = event as InstallPrompt;
    installed = false;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    pending = undefined;
    installed = true;
    changed();
  });
  mode?.addEventListener?.('change', changed);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function available() {
  if (pwaSwitchedOff() || installed || mode?.matches || (navigator as Navigator & { standalone?: boolean }).standalone) return false;
  return !!pending || /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function InstallItem({ close }: { close: () => void }) {
  const { t } = useTranslation('installed');
  const toast = useToast();
  const visible = useSyncExternalStore(subscribe, available);
  if (!visible) return null;

  return (
    <MenuItem icon={<Download size={14} />} onSelect={() => {
      close();
      if (!pending) {
        toast(t('ios'), 'info');
        return;
      }
      const event = pending;
      pending = undefined;
      changed();
      void event.prompt().catch(() => toast(t('installFailed')));
    }}>
      {t('install')}
    </MenuItem>
  );
}
