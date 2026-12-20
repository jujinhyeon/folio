import { createHash, ECDH } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { generateVAPIDKeys, getVapidHeaders, sendNotification } from 'web-push';
import { browserPushSchema, type BrowserPushConfig, type BrowserPushMessage, type BrowserPushSubscription } from '../../shared/contracts.js';
import { bindOfflineReaderAccount } from '../auth/offlineReader.js';
import { requireCookieAuth, SESSION_COOKIE_NAME } from '../auth/session.js';
import { activeSessionId } from '../auth/store.js';
import { query, queryOne, withTransaction } from '../db/pool.js';
import { badRequest, notFound, unauthorized } from '../errors.js';
import { publicUrlOrOrigin } from '../publicUrl.js';
import { pwaEnabled } from '../pwa.js';
import { decryptSecret, encryptSecret, hasSecretConfigured } from '../secretCrypto.js';
import { parseBody } from '../validate.js';

type SigningKeys = { public_key: string; private_key_enc: Buffer };

function subject(): string | undefined {
  if (!pwaEnabled() || !hasSecretConfigured()) return;
  const url = URL.parse(publicUrlOrOrigin(''));
  if (url?.protocol === 'https:') return url.origin;
}

async function signingKeys(): Promise<SigningKeys> {
  const existing = await queryOne<SigningKeys>('SELECT public_key, private_key_enc FROM browser_push_keys');
  if (existing) return existing;
  const keys = generateVAPIDKeys();
  await query('INSERT INTO browser_push_keys (public_key, private_key_enc) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [keys.publicKey, encryptSecret(keys.privateKey)]);
  return (await queryOne<SigningKeys>('SELECT public_key, private_key_enc FROM browser_push_keys'))!;
}

function allowedEndpoint(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return false;
  switch (url.hostname) {
    case 'fcm.googleapis.com': return /^\/(fcm\/send|wp)\/[^/]+$/.test(url.pathname);
    case 'updates.push.services.mozilla.com': return /^\/wpush\/v[12]\/[^/]+$/.test(url.pathname);
    case 'web.push.apple.com': return url.pathname.length > 1;
    default: return /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname) && url.pathname === '/w/' && !!url.searchParams.get('token');
  }
}

function validate(subscription: BrowserPushSubscription): URL {
  const url = new URL(subscription.endpoint);
  if (!allowedEndpoint(url)) throw badRequest('Unsupported push service.');
  const { p256dh, auth } = subscription.keys;
  try {
    if (!/^[a-zA-Z0-9_-]{87}$/.test(p256dh) || !/^[a-zA-Z0-9_-]{22}$/.test(auth)) throw new Error();
    ECDH.convertKey(Buffer.from(p256dh, 'base64url'), 'prime256v1');
  } catch {
    throw badRequest('Invalid push subscription keys.');
  }
  return url;
}

async function sessionId(request: FastifyRequest): Promise<string> {
  requireCookieAuth(request);
  const token = request.cookies[SESSION_COOKIE_NAME];
  const id = token && await activeSessionId(token, request.authUser!.id);
  if (!id) throw unauthorized();
  return id;
}

export function registerBrowserPushRoutes(app: FastifyInstance): void {
  const path = '/api/notifications/push';
  const options = { preHandler: bindOfflineReaderAccount };
  app.get(path, options, async (request, reply): Promise<BrowserPushConfig> => {
    reply.header('Cache-Control', 'private, no-store');
    const id = await sessionId(request);
    if (!subject()) throw notFound('Web Push');
    const keys = await signingKeys();
    const current = await queryOne('SELECT 1 FROM browser_push_subscriptions WHERE session_id = $1', [id]);
    return { publicKey: keys.public_key, subscribed: Boolean(current) };
  });
  app.put(path, options, async (request) => {
    const id = await sessionId(request);
    if (!subject()) throw notFound('Web Push');
    const subscription = parseBody(browserPushSchema, request.body);
    const endpoint = validate(subscription);
    const hash = createHash('sha256').update(endpoint.href).digest('hex');
    const encrypted = encryptSecret(JSON.stringify(subscription));
    await withTransaction(async (client) => {
      const session = await client.query('SELECT id FROM sessions WHERE id = $1 AND expires_at > clock_timestamp() FOR UPDATE', [id]);
      if (session.rowCount !== 1) throw unauthorized();
      await client.query('DELETE FROM browser_push_subscriptions WHERE session_id = $1', [id]);
      await client.query(
        `INSERT INTO browser_push_subscriptions (session_id, endpoint_hash, subscription_enc) VALUES ($1, $2, $3)
         ON CONFLICT (endpoint_hash) DO UPDATE SET session_id = EXCLUDED.session_id, subscription_enc = EXCLUDED.subscription_enc`,
        [id, hash, encrypted],
      );
    });
    return { ok: true };
  });
  app.delete(path, options, async (request) => {
    await query('DELETE FROM browser_push_subscriptions WHERE session_id = $1', [await sessionId(request)]);
    return { ok: true };
  });
}

let appleHeader: { publicKey: string; subject: string; expires: number; authorization: string } | undefined;

function authorization(url: URL, contact: string, keys: SigningKeys): string {
  const apple = url.hostname === 'web.push.apple.com';
  if (apple && appleHeader && appleHeader.expires > Date.now() && appleHeader.publicKey === keys.public_key && appleHeader.subject === contact) {
    return appleHeader.authorization;
  }
  const headers = getVapidHeaders(url.origin, contact, keys.public_key, decryptSecret(keys.private_key_enc), 'aes128gcm');
  if (apple) appleHeader = { publicKey: keys.public_key, subject: contact, expires: Date.now() + 3_600_000, authorization: headers.Authorization };
  return headers.Authorization;
}

export async function sendBrowserPush(userIds: string[]): Promise<void> {
  const contact = subject();
  if (!contact || !userIds.length) return;
  const targets = await query<{ session_id: string; subscription_enc: Buffer; unread: number }>(
    `SELECT p.session_id, p.subscription_enc,
            (SELECT COUNT(*)::int FROM notifications n WHERE n.user_id = s.user_id AND n.read_at IS NULL) AS unread
       FROM browser_push_subscriptions p JOIN sessions s ON s.id = p.session_id
       JOIN users u ON u.id = s.user_id
      WHERE s.user_id = ANY($1::uuid[]) AND s.expires_at > clock_timestamp() AND NOT u.disabled AND NOT u.is_system`,
    [userIds],
  );
  if (!targets.length) return;
  const keys = await signingKeys();
  await Promise.allSettled(targets.map(async (target) => {
    if (!target.unread) return;
    const subscription = browserPushSchema.parse(JSON.parse(decryptSecret(target.subscription_enc)));
    const url = validate(subscription);
    const message: BrowserPushMessage = { unread: target.unread };
    try {
      await sendNotification(subscription, JSON.stringify(message), {
        headers: { Authorization: authorization(url, contact, keys) },
        contentEncoding: 'aes128gcm', TTL: 300, timeout: 5000, topic: 'folio-unread',
      });
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) {
        await query('DELETE FROM browser_push_subscriptions WHERE session_id = $1 AND subscription_enc = $2',
          [target.session_id, target.subscription_enc]);
      }
    }
  }));
}
