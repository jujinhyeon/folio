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

beforeEach(async () => {
  await i18next.changeLanguage('en');
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { requestPermission });
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({
    pushManager: { getSubscription: async () => null, subscribe },
  }) } });
  vi.spyOn(api, 'browserPushConfig').mockResolvedValue({ publicKey: 'key', subscribed: false });
  vi.spyOn(api, 'enableBrowserPush').mockResolvedValue({ ok: true });
  vi.spyOn(api, 'removeBrowserPush').mockResolvedValue({ ok: true });
  const client = new QueryClient();
  client.setQueryData(['auth', 'state'], { user: { id: 'alice' } });
  render(<QueryClientProvider client={client}><BrowserPush /></QueryClientProvider>);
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
