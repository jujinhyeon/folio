import { syncSavedCopies } from '../src/app/offline/readerSync';
import type { BrowserPushMessage } from '../../shared/contracts';

interface WorkerEvent {
  tag: string;
  data?: { json(): BrowserPushMessage };
  notification: { close(): void };
  waitUntil(promise: Promise<unknown>): void;
}

const worker = self as unknown as {
  addEventListener(name: string, fn: (event: WorkerEvent) => void): void;
  registration: ServiceWorkerRegistration;
  clients: { openWindow(path: string): Promise<unknown> };
};

worker.addEventListener('sync', (event) => {
  if (event.tag === 'folio-drafts') event.waitUntil(syncSavedCopies());
});
worker.addEventListener('periodicsync', (event) => {
  if (event.tag === 'folio-refresh') event.waitUntil(syncSavedCopies());
});
worker.addEventListener('push', (event) => {
  const labels = import.meta.glob<{ notification: string }>('../src/offlineReader/i18n/*.json', { eager: true });
  const language = navigator.language.split('-')[0];
  const body = labels['../src/offlineReader/i18n/' + language + '.json']?.notification ?? 'New notification';
  const unread = event.data?.json()?.unread;
  event.waitUntil(Promise.all([
    worker.registration.showNotification('Folio', { body, icon: '/icons/folio-192.png', tag: 'folio-unread' }),
    Number.isSafeInteger(unread) && unread! > 0 ? navigator.setAppBadge?.(unread)?.catch(() => {}) : undefined,
  ]));
});
worker.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(worker.clients.openWindow('/'));
});
