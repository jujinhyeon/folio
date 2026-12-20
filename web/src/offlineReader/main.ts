import { protectUnsavedText } from './actions';
import { offlineOwner, savedForAccount, listOfflineDocuments, pruneExpiredOfflineDocuments, subscribeOfflineDocuments } from '../app/offline/savedDocuments';
import { DEFAULT_UI_LANGUAGE } from '@shared/uiLanguage';
import { bundlesFrom } from '../i18n/bundles';
import { parseDocumentPath, renderReader, type Labels } from './view';
import './reader.css';
import { restoreTheme } from '../theme';

restoreTheme();

const root = document.querySelector<HTMLElement>('#reader')!;
const bundles = bundlesFrom(import.meta.glob('./i18n/*.json', { eager: true, import: 'default' })) as Record<string, Labels>;
let preference: string | null = null;
try { preference = localStorage.getItem('folio:lang'); } catch { /* Browser storage may be disabled. */ }
const lang = [preference, ...navigator.languages, DEFAULT_UI_LANGUAGE].map((value) => value?.split('-')[0].toLowerCase())
  .map((value) => value === 'ru' ? 'uk' : value).find((value) => value && bundles[value])!;
document.documentElement.lang = lang;
const labels = bundles[lang];

// The worker supplies this entry only for eligible navigations when the network fails. Its
// physical build URL can also be opened directly; it must never be a second online reader.
if (location.pathname !== '/' && !location.pathname.startsWith('/s/')) {
  const home = document.createElement('a');
  home.href = '/';
  home.textContent = labels.open;
  root.append(home);
} else {
  const editing = () => root.querySelector<HTMLTextAreaElement>('textarea[data-editing]');
  let readerAccount: string | null = null;
  let expiryTimer: number | undefined;
  function checkExpiry() {
    return pruneExpiredOfflineDocuments(Date.now(), (deadline) => {
      window.clearTimeout(expiryTimer);
      if (!Number.isFinite(deadline)) return;
      expiryTimer = window.setTimeout(() => {
        void checkExpiry().catch(clear);
      }, Math.min(2_147_483_647, Math.max(0, deadline - Date.now())));
    });
  }
  let generation = 0;
  let readingOffline = false;
  function clear() {
    window.clearTimeout(expiryTimer);
    generation++;
    readingOffline = false;
    root.replaceChildren();
  }
  async function refresh() {
    clear();
    readingOffline = true;
    const current = generation;
    try {
      // Copies not re-verified online within the session lifetime are gone for good.
      await checkExpiry();
      const account = await offlineOwner();
      if (current !== generation) return;
      readerAccount = account;
      const address = parseDocumentPath(location.pathname.replace(/\/$/, ''));
      let content;
      if (address) {
        const doc = account ? await savedForAccount(account, address.id) : undefined;
        if (doc?.space === address.space) content = doc;
      } else {
        const space = location.pathname.split('/')[2];
        const library = account ? await listOfflineDocuments(account) : [];
        content = space ? library.filter((item) => item.space === decodeURIComponent(space)) : library;
      }
      if (current === generation) renderReader(root, content, labels, lang);
    } catch {
      if (current === generation) root.textContent = labels.unavailable;
    }
  }
  function reconnect() {
    if (editing()) return;
    clear();
    location.reload();
  }
  let probe: Promise<boolean> | undefined;
  function canReachServer(): Promise<boolean> {
    if (document.hidden || !navigator.onLine) return Promise.resolve(false);
    // Any HTTP answer below 500 (including a gateway redirect or denial) hands control back to
    // normal navigation. A network failure or a 5xx from the proxy (a redeploy in progress) leaves
    // the saved snapshot available; reloading into the same error would only loop.
    probe ??= fetch('/api/auth/state', { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(5000) })
      .then((response) => response.status < 500, () => false)
      .finally(() => { probe = undefined; });
    return probe;
  }
  async function resume() {
    if (editing()) return;
    if (await canReachServer()) reconnect();
    else if (!document.hidden && !editing()) await refresh();
  }
  subscribeOfflineDocuments(async () => {
    if (!readingOffline) return;
    const input = editing();
    if (input) {
      const address = parseDocumentPath(location.pathname.replace(/\/$/, ''));
      const doc = address && readerAccount ? await savedForAccount(readerAccount, address.id).catch(() => undefined) : undefined;
      if (editing() !== input) return;
      if (doc && doc.space === address?.space) {
        if (!doc.editable || doc.conflict) protectUnsavedText(input, labels);
        return;
      }
    }
    if (document.hidden) clear();
    else void refresh();
  });
  window.addEventListener('beforeunload', (event) => {
    if (editing()) { event.preventDefault(); event.returnValue = true; }
  });
  window.addEventListener('folio-draft-saved', () => { void refresh(); });
  window.addEventListener('online', reconnect);
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) navigator.onLine ? reconnect() : void refresh();
  });
  document.addEventListener('visibilitychange', () => {
    root.hidden = document.hidden;
    if (document.hidden) {
      if (!editing()) clear();
    } else {
      void checkExpiry().then(resume).catch(clear);
    }
  });
  window.setInterval(() => { void canReachServer().then((reachable) => { if (reachable) reconnect(); }); }, 30_000);
  // A single failed navigation can reach this reader on a live network. Offer a retry
  // rather than displaying stored content or automatically repeating the same failing navigation.
  void canReachServer().then((reachable) => {
    if (!reachable) return refresh();
    const retry = document.createElement('a');
    retry.href = location.pathname + location.search + location.hash;
    retry.textContent = labels.retry;
    root.replaceChildren(retry);
  });
}
