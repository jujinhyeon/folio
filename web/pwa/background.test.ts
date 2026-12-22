import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const listeners = new Map<string, (event: object) => void>();
const matchAll = vi.fn();
const openWindow = vi.fn(async () => null);

beforeAll(async () => {
  vi.stubGlobal('self', {
    addEventListener: (name: string, fn: (event: object) => void) => listeners.set(name, fn),
    registration: {}, clients: { matchAll, openWindow },
  });
  await import('./background');
});
afterAll(() => vi.unstubAllGlobals());

function click() {
  let done: Promise<unknown> | undefined;
  listeners.get('notificationclick')!({ notification: { close() {} }, waitUntil: (promise: Promise<unknown>) => { done = promise; } });
  return done;
}

it('focuses an open window on a notification click and opens one only when there is none', async () => {
  const client = (focused: boolean, visibilityState: string) => ({ focused, visibilityState, focus: vi.fn(async () => {}), navigate: vi.fn() });
  const hidden = client(false, 'hidden');
  const visible = client(false, 'visible');
  const focused = client(true, 'visible');
  matchAll.mockResolvedValueOnce([hidden, visible, focused]).mockResolvedValueOnce([hidden, visible]).mockResolvedValueOnce([hidden]).mockResolvedValueOnce([]);
  for (const expected of [focused, visible, hidden]) {
    await click();
    expect(expected.focus).toHaveBeenCalledOnce();
    expect(expected.navigate).not.toHaveBeenCalled();
  }
  expect(openWindow).not.toHaveBeenCalled();
  await click();
  expect(openWindow).toHaveBeenCalledWith('/');
});
