import { pwaSwitchedOff } from '../offline/sessionLifetime';

type RelatedApps = { getInstalledRelatedApps?(): Promise<{ platform?: string; id?: string }[]> };

const documentPath = /^\/s\/[^/]+\/p\/[^/]+\/?$/;
const marker = /^#folio-open=([a-f0-9-]{36})(#.*)?$/;
const timeout = 15000;
let incoming: { token: string; path: string } | undefined;

export function standalone() {
  return !!(window.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone);
}

function supported() {
  return window.top === window && !pwaSwitchedOff() && documentPath.test(location.pathname) &&
    typeof BroadcastChannel !== 'undefined' && typeof crypto.randomUUID === 'function';
}

export async function canOpenApp() {
  if (!supported() || standalone() || incoming) return false;
  try {
    const apps = await (navigator as Navigator & RelatedApps).getInstalledRelatedApps?.();
    return !!apps?.some((app) => app.platform === 'webapp' && app.id === location.origin + '/');
  } catch {
    return false;
  }
}

export function captureAppLink() {
  const match = marker.exec(location.hash);
  if (!match || !supported()) return;
  const url = new URL(location.href);
  url.hash = match[2] ?? '';
  history.replaceState(history.state, '', url.href);
  incoming = { token: match[1], path: url.pathname };
  if (!standalone()) replyToSource('browser');
}

function replyToSource(mode: 'browser' | 'app') {
  if (!incoming || location.pathname !== incoming.path) return;
  const channel = new BroadcastChannel('folio-open:' + incoming.token);
  const href = location.href;
  if (mode === 'browser') {
    channel.onmessage = ({ data }) => {
      channel.close();
      if (data === 'cancel' && location.href === href && history.length === 1) window.close();
    };
    window.setTimeout(() => channel.close(), timeout);
  }
  channel.postMessage(mode);
  if (mode === 'app') channel.close();
}

export function confirmAppLink() {
  if (!incoming || !standalone()) return;
  replyToSource('app');
  incoming = undefined;
}

export function openApp(done: (opened: boolean) => void) {
  if (!supported() || standalone()) return done(false);
  const source = location.href;
  const url = new URL(source);
  const token = crypto.randomUUID();
  url.hash = 'folio-open=' + token + url.hash;
  const channel = new BroadcastChannel('folio-open:' + token);
  const timer = window.setTimeout(() => finish(false), timeout);
  function finish(opened: boolean) {
    window.clearTimeout(timer);
    channel.close();
    done(opened);
    if (opened && location.href === source && history.length === 1) window.close();
  }
  channel.onmessage = ({ data }) => {
    if (data === 'browser') channel.postMessage('cancel');
    finish(data === 'app');
  };
  window.open(url.href, '_blank', 'noopener');
}
