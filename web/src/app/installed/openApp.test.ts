// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { canOpenApp, captureAppLink, confirmAppLink, openApp } from './openApp';

const close = vi.fn();
const open = vi.fn();
const page = '/s/team/p/one?view=doc#chapter';
const messages = new Map<string, (message: { data: string }) => void>();

beforeEach(() => {
  history.replaceState(null, '', page);
  vi.spyOn(window, 'close').mockImplementation(close);
  vi.spyOn(window, 'open').mockImplementation(open);
  vi.stubGlobal('BroadcastChannel', class {
    constructor(readonly name: string) {}
    set onmessage(handler: (message: { data: string }) => void) { messages.set(this.name, handler); }
    postMessage(data: string) { messages.get(this.name)?.({ data }); }
    close() { messages.delete(this.name); }
  });
  vi.useFakeTimers();
});

afterEach(() => {
  messages.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('offers handoff only for the associated web app and a direct document route', async () => {
  const getInstalledRelatedApps = vi.fn().mockResolvedValue([{ platform: 'webapp', id: location.origin + '/' }]);
  vi.stubGlobal('navigator', { getInstalledRelatedApps });
  expect(await canOpenApp()).toBe(true);
  getInstalledRelatedApps.mockResolvedValue([{ platform: 'webapp', id: 'https://example.com/other' }]);
  expect(await canOpenApp()).toBe(false);
  history.replaceState(null, '', '/share/public');
  expect(await canOpenApp()).toBe(false);
  expect(getInstalledRelatedApps).toHaveBeenCalledTimes(2);
});

it('preserves the document and heading and waits for an installed window to confirm', () => {
  const done = vi.fn();
  openApp(done);
  const [url, target, features] = open.mock.calls[0];
  expect(target).toBe('_blank');
  expect(features).toBe('noopener');
  expect(close).not.toHaveBeenCalled();
  vi.stubGlobal('navigator', { standalone: true });
  history.replaceState(null, '', url);
  captureAppLink();
  expect(location.href).toBe(location.origin + page);
  expect(close).not.toHaveBeenCalled();
  confirmAppLink();
  expect(done).toHaveBeenCalledWith(true);
  expect(close).toHaveBeenCalledOnce();
});

it('leaves the source open on a timeout, another page or a tab with history', () => {
  const done = vi.fn();
  openApp(done);
  vi.runAllTimers();
  expect(done).toHaveBeenCalledWith(false);
  openApp(done);
  history.replaceState(null, '', '/s/team/p/two');
  Array.from(messages.values())[0]({ data: 'app' });
  vi.spyOn(history, 'length', 'get').mockReturnValue(2);
  openApp(done);
  Array.from(messages.values())[0]({ data: 'app' });
  expect(close).not.toHaveBeenCalled();
});
