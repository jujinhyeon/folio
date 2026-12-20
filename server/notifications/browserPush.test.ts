import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import * as fastifyCookieModule from '@fastify/cookie';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateRequestDetails, generateVAPIDKeys, sendNotification } from 'web-push';
import { requireSession, SESSION_COOKIE_NAME } from '../auth/session.js';
import { createApiToken, createSession, createUser, destroySession } from '../auth/store.js';
import { query } from '../db/pool.js';
import { setUpTestSchema } from '../db/testSchema.js';
import { HttpError } from '../errors.js';
import { registerBrowserPushRoutes, sendBrowserPush } from './browserPush.js';

vi.mock('web-push', async (actual) => ({ ...await actual<typeof import('web-push')>(), sendNotification: vi.fn() }));

describe('browser push subscriptions', () => {
  let teardown: () => Promise<void>;
  const app = Fastify();
  const url = '/api/notifications/push';
  const payload = {
    endpoint: 'https://web.push.apple.com/sample',
    keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') },
  };
  let owner: string;
  let token: string;
  const headers = () => ({ cookie: `${SESSION_COOKIE_NAME}=${token}`, 'x-folio-offline-account': owner });
  const state = () => app.inject({ url, headers: headers() });
  const put = (subscription = payload) => app.inject({ url, method: 'PUT', headers: headers(), payload: subscription });

  beforeAll(async () => {
    teardown = await setUpTestSchema();
    const user = await createUser({ email: 'reader@example.com', name: 'Reader', passwordHash: 'x', isAdmin: false });
    owner = user.id;
    await query("INSERT INTO notifications (user_id, kind) VALUES ($1, 'review_due')", [owner]);
    await app.register(fastifyCookieModule.default);
    app.decorateRequest('authUser', null);
    app.addHook('onRequest', requireSession);
    app.setErrorHandler((err, _, reply) => reply.status(err instanceof HttpError ? err.status : 500).send());
    registerBrowserPushRoutes(app);
    await app.ready();
  });

  const secret = randomBytes(32).toString('hex');
  beforeEach(async () => {
    vi.stubEnv('PUBLIC_URL', 'https://wiki.example.com');
    vi.stubEnv('FOLIO_SECRET', secret);
    vi.stubEnv('FOLIO_PWA', 'on');
    token = (await createSession(owner)).token;
    vi.resetAllMocks();
  });
  afterEach(async () => {
    await destroySession(token);
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    await app.close();
    await teardown();
  });

  it('exposes a stable public key and only the opt-in of the current session', async () => {
    const initial = (await state()).json();
    expect(initial).toEqual({ publicKey: expect.any(String), subscribed: false });
    expect((await put()).json()).toEqual({ ok: true });
    expect((await state()).json()).toEqual({ ...initial, subscribed: true });
    const other = (await createSession(owner)).token;
    try {
      const independent = await app.inject({ url, headers: { cookie: `${SESSION_COOKIE_NAME}=${other}` } });
      expect(independent.json()).toEqual(initial);
    } finally {
      await destroySession(other);
    }
    expect((await app.inject({ url, method: 'DELETE', headers: headers() })).json()).toEqual({ ok: true });
    expect((await state()).json()).toEqual(initial);
  });

  it('refuses bearer tokens, switched accounts and non-provider endpoints', async () => {
    const bearer = await createApiToken(owner, 'Test', ['read', 'write']);
    expect((await app.inject({ url, headers: { authorization: `Bearer ${bearer.token}` } })).statusCode).toBe(403);
    expect((await app.inject({ url, headers: { ...headers(), 'x-folio-offline-account': 'changed' } })).statusCode).toBe(409);
    for (const endpoint of ['https://example.com/test', 'https://web.push.apple.com.example.com/test', 'http://web.push.apple.com/test',
      'https://web.push.apple.com:8443/test', 'https://fcm.googleapis.com/not-push']) {
      expect((await put({ ...payload, endpoint })).statusCode).toBe(400);
    }
    expect((await put({ ...payload, keys: { ...payload.keys, p256dh: 'invalid' } })).statusCode).toBe(400);
    expect((await state()).json().subscribed).toBe(false);
  });

  it('accepts simultaneous subscriptions from tabs using the same session', async () => {
    const other = { ...payload, endpoint: 'https://fcm.googleapis.com/fcm/send/sample' };
    const results = await Promise.all([put(), put(other)]);
    expect(results.map((response) => response.statusCode)).toEqual([200, 200]);
    expect(await query('SELECT 1 FROM browser_push_subscriptions')).toHaveLength(1);
  });

  it('moves a reused endpoint to the new session and ignores a late unsubscribe from the old one', async () => {
    const first = token;
    await put();
    const second = (await createSession(owner)).token;
    token = second;
    try {
      await put();
      token = first;
      expect((await state()).json().subscribed).toBe(false);
      await app.inject({ url, method: 'DELETE', headers: headers() });
      token = second;
      expect((await state()).json().subscribed).toBe(true);
    } finally {
      await destroySession(first);
      token = second;
    }
  });

  it('keeps subscription data encrypted and sends only the unread count with a reusable Apple authorization', async () => {
    await put();
    const [row] = await query<{ subscription_enc: Buffer }>('SELECT subscription_enc FROM browser_push_subscriptions');
    expect(row.subscription_enc.includes(payload.endpoint)).toBe(false);
    await sendBrowserPush([owner]);
    await sendBrowserPush([owner]);
    const [first, second] = vi.mocked(sendNotification).mock.calls;
    const [subscription, body, options] = first;
    expect(JSON.parse(String(body))).toEqual({ unread: 1 });
    const details = generateRequestDetails(subscription, String(body), options);
    expect(details.headers.Authorization).toMatch(/^vapid /);
    expect(details.headers.Authorization).toEqual(second[2]?.headers?.Authorization);
    expect(details.headers['Content-Encoding']).toBe('aes128gcm');
    await destroySession(token);
    expect(await query('SELECT 1 FROM browser_push_subscriptions')).toHaveLength(0);
    await sendBrowserPush([owner]);
    expect(sendNotification).toHaveBeenCalledTimes(2);
  });

  it('preserves subscriptions on temporary errors and removes gone endpoints', async () => {
    await put();
    vi.mocked(sendNotification).mockRejectedValueOnce({ statusCode: 503 }).mockRejectedValueOnce({ statusCode: 410 });
    await sendBrowserPush([owner]);
    expect((await state()).json().subscribed).toBe(true);
    await sendBrowserPush([owner]);
    expect((await state()).json().subscribed).toBe(false);
  });

  it('stops sending when the PWA is off or the session expired', async () => {
    await put();
    vi.stubEnv('FOLIO_PWA', 'off');
    expect((await state()).statusCode).toBe(404);
    expect((await put()).statusCode).toBe(404);
    await sendBrowserPush([owner]);
    vi.stubEnv('FOLIO_PWA', 'on');
    await query('UPDATE sessions SET expires_at = now() WHERE user_id = $1', [owner]);
    await sendBrowserPush([owner]);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
