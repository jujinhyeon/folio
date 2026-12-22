import { pwaSwitchedOff } from '../offline/sessionLifetime';
import { appLink, documentPath } from './incoming';

type RelatedApps = { getInstalledRelatedApps?(): Promise<{ platform?: string; id?: string }[]> };

const channelName = 'folio-app';
const preferenceKey = 'folio:open-in-app';
/** With no sign of a browser prompt or of the app after this long, nothing handled the link. */
const FAILURE_MS = 4000;
/** A first launch waits for the reader to answer the browser's prompts. */
const PROMPT_MS = 120_000;

export function standalone() {
  return !!(window.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone);
}

/** Whether this browser profile has the installed app. Only Chromium answers. */
export async function appInstalled(): Promise<boolean> {
  if (window.top !== window || pwaSwitchedOff() || typeof BroadcastChannel === 'undefined') return false;
  try {
    const apps = await (navigator as Navigator & RelatedApps).getInstalledRelatedApps?.();
    return !!apps?.some((app) => app.platform === 'webapp' && app.id === location.origin + '/');
  } catch {
    return false;
  }
}

export function opensInApp(): boolean {
  try {
    return localStorage.getItem(preferenceKey) === '1';
  } catch {
    return false;
  }
}

export function setOpensInApp(on: boolean) {
  try {
    if (on) localStorage.setItem(preferenceKey, '1');
    else localStorage.removeItem(preferenceKey);
  } catch { /* Without storage the browser asks again on every visit. */ }
}

/** A tab that starts on a document from outside Folio, not a reload, a step back or a link of Folio's own. */
export function startsOnLink(): boolean {
  const entry = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
  let ownLink = false;
  try {
    ownLink = !!document.referrer && new URL(document.referrer).origin === location.origin;
  } catch { /* Not an address. */ }
  return entry?.type === 'navigate' && !ownLink && documentPath.test(location.pathname);
}

/** The app window received a document: the tab that sent it stops waiting. */
export function confirmInApp(path: string) {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage(new URL(path, location.origin).pathname);
  channel.close();
}

/**
 * Hands this document to the installed app through its `web+folio:` link. The
 * browser asks once and remembers the answer, and the app reuses its open window.
 * This tab stays as it is. `done` is not called while nothing is known, for
 * example when the reader dismisses the browser's prompt.
 */
export function openInApp(done: (opened: boolean) => void, follow = (url: string) => { location.href = url; }) {
  const url = appLink(location);
  if (!url || standalone()) return done(false);
  const path = location.pathname.replace(/\/$/, '');
  const channel = new BroadcastChannel(channelName);
  let left = !document.hasFocus();
  const leave = () => { left = true; };
  const finish = (opened?: boolean) => {
    window.clearTimeout(failure);
    window.clearTimeout(prompt);
    window.removeEventListener('blur', leave);
    channel.close();
    if (opened !== undefined) done(opened);
  };
  const failure = window.setTimeout(() => { if (!left) finish(false); }, FAILURE_MS);
  const prompt = window.setTimeout(() => finish(), PROMPT_MS);
  window.addEventListener('blur', leave);
  channel.onmessage = ({ data }) => { if (data === path) finish(true); };
  follow(url);
}
