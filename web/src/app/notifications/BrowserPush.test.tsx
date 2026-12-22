// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18next from 'i18next';
import { api } from '../api';
import { BrowserPush } from './BrowserPush';
import '../i18n/register';

vi.mock('../offline/readerReady', () => ({ canRegisterOfflineReader: () => true }));

const requestPermission = vi.fn();
const subscribe = vi.fn();
const getSubscription = vi.fn();

function open() {
  const client = new QueryClient();
  client.setQueryData(['auth', 'state'], { user: { id: 'alice' } });
  render(<QueryClientProvider client={client}><BrowserPush /></QueryClientProvider>);
}

beforeEach(async () => {
  await i18next.changeLanguage('en');
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { requestPermission });
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({
    pushManager: { getSubscription, subscribe },
  }) } });
  getSubscription.mockResolvedValue(null);
  vi.spyOn(api, 'browserPushConfig').mockResolvedValue({ publicKey: 'key', subscribed: false });
  vi.spyOn(api, 'enableBrowserPush').mockResolvedValue({ ok: true });
  vi.spyOn(api, 'removeBrowserPush').mockResolvedValue({ ok: true });
  open();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('waits for an explicit click and respects denied permission', async () => {
  const button = await screen.findByRole('button', { name: 'Enable notifications on this device' });
  expect(requestPermission).not.toHaveBeenCalled();
  requestPermission.mockResolvedValue('denied');
  fireEvent.click(button);
  await screen.findByRole('alert');
  expect(subscribe).not.toHaveBeenCalled();
  expect(api.enableBrowserPush).not.toHaveBeenCalled();
});

it('binds opt-in and opt-out to the signed-in account', async () => {
  requestPermission.mockResolvedValue('granted');
  const data = { endpoint: 'https://example.com/push', keys: { auth: 'auth', p256dh: 'key' } };
  subscribe.mockResolvedValue({ endpoint: data.endpoint, toJSON: () => data });
  fireEvent.click(await screen.findByRole('button'));
  fireEvent.click(await screen.findByRole('button', { name: 'Disable notifications on this device' }));
  await screen.findByRole('button', { name: 'Enable notifications on this device' });
  expect(api.enableBrowserPush).toHaveBeenCalledWith('alice', data);
  expect(api.removeBrowserPush).toHaveBeenCalledWith('alice');
});

it('shows a subscription made for a replaced server key as off and renews it when enabled', async () => {
  cleanup();
  const subscription = (endpoint: string, key: string) => ({
    endpoint, options: { applicationServerKey: new TextEncoder().encode(key).buffer }, unsubscribe: vi.fn(async () => true),
    toJSON: () => ({ endpoint, keys: { auth: 'auth', p256dh: 'key' } }),
  });
  const old = subscription('https://example.com/old', 'old key');
  vi.mocked(api.browserPushConfig).mockResolvedValue({ publicKey: btoa('new key').replace(/=+$/, ''), subscribed: true });
  getSubscription.mockResolvedValue(old);
  requestPermission.mockResolvedValue('granted');
  subscribe.mockResolvedValue(subscription('https://example.com/new', 'new key'));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Enable notifications on this device' }));
  await screen.findByRole('button', { name: 'Disable notifications on this device' });
  expect(old.unsubscribe).toHaveBeenCalledOnce();
  expect(api.enableBrowserPush).toHaveBeenCalledWith('alice', expect.objectContaining({ endpoint: 'https://example.com/new' }));
});
