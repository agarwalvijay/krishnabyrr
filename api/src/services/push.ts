/**
 * Push notification service.
 *
 * Android devices register an FCM token and get their pushes from the
 * Firebase Admin SDK. The iOS app registers an Expo push token
 * ("ExponentPushToken[...]"), which goes through Expo's push service: Expo
 * holds the Apple push key from the EAS build, so no Apple key lives here.
 *
 * Env vars required:
 *   FIREBASE_PROJECT_ID
 *   FIREBASE_CLIENT_EMAIL
 *   FIREBASE_PRIVATE_KEY   (paste the full PEM from the service-account JSON;
 *                           literal \n in the .env file is fine)
 */

import pool from '../db/client';

// Lazy-init the Admin SDK so missing env vars don't crash the server
// for deployments that haven't configured Firebase yet.
let messaging: import('firebase-admin/messaging').Messaging | null = null;

function getMessaging(): import('firebase-admin/messaging').Messaging | null {
  if (messaging) return messaging;

  const projectId   = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey  = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (!projectId || !clientEmail || !privateKey) return null;

  try {
    const admin = require('firebase-admin') as typeof import('firebase-admin');
    // Only initialise once (handles hot-reload in dev)
    const app = admin.apps.length
      ? admin.app()
      : admin.initializeApp({
          credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
        });
    messaging = admin.messaging(app);
    return messaging;
  } catch (err) {
    console.error('[push] Firebase Admin init failed:', err);
    return null;
  }
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface PushPayload {
  title:    string;
  body:     string;
  data?:    Record<string, string>;
}

// ── Core send ─────────────────────────────────────────────────────────────────

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export const isExpoToken = (token: string): boolean =>
  token.startsWith('ExponentPushToken[') || token.startsWith('ExpoPushToken[');

/**
 * Sends to Expo push tokens. Returns the ids of tokens Expo says are no longer
 * registered (the app was deleted, or notifications were turned off).
 */
async function sendViaExpo(
  rows: Array<{ id: string; fcm_token: string }>,
  payload: PushPayload,
): Promise<string[]> {
  try {
    const res = await fetch(EXPO_PUSH_URL, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body:    JSON.stringify(rows.map(r => ({
        to:    r.fcm_token,
        title: payload.title,
        body:  payload.body,
        data:  payload.data ?? {},
        sound: 'default',
      }))),
      signal: AbortSignal.timeout(10_000),
    });
    const json = await res.json().catch(() => null) as
      { data?: Array<{ status: string; message?: string; details?: { error?: string } }> } | null;
    if (!res.ok || !json?.data) {
      console.error('[push] Expo send failed:', res.status, JSON.stringify(json)?.slice(0, 300));
      return [];
    }
    const stale: string[] = [];
    json.data.forEach((ticket, i) => {
      if (ticket.status === 'ok') return;
      if (ticket.details?.error === 'DeviceNotRegistered') stale.push(rows[i].id);
      else console.error('[push] Expo ticket error:', ticket.details?.error, ticket.message);
    });
    return stale;
  } catch (err) {
    console.error('[push] Expo send failed:', err);
    return [];
  }
}

/**
 * Send a push notification to all registered devices for a customer.
 * Silently no-ops if the customer has no tokens; Android tokens are skipped
 * when Firebase isn't configured. Stale/invalid tokens are cleaned up
 * automatically.
 */
export async function pushToCustomer(
  customerId: string,
  payload: PushPayload,
): Promise<void> {
  const { rows } = await pool.query<{ id: string; fcm_token: string }>(
    `SELECT id, fcm_token FROM device_tokens WHERE customer_id = $1`,
    [customerId],
  );
  if (!rows.length) return;

  const expoRows = rows.filter(r => isExpoToken(r.fcm_token));
  const fcmRows  = rows.filter(r => !isExpoToken(r.fcm_token));
  const m = fcmRows.length ? getMessaging() : null;

  const staleIds: string[] = expoRows.length ? await sendViaExpo(expoRows, payload) : [];

  await Promise.all(
    (m ? fcmRows : []).map(async ({ id, fcm_token }) => {
      try {
        await m!.send({
          token:        fcm_token,
          notification: { title: payload.title, body: payload.body },
          data:         payload.data ?? {},
          android: {
            notification: {
              color:    '#1A6B6B',
              priority: 'high',
            },
          },
        });
      } catch (err: unknown) {
        // FCM error codes that mean the token is permanently invalid
        const code = (err as { errorInfo?: { code?: string } })?.errorInfo?.code ?? '';
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          staleIds.push(id);
        } else {
          console.error('[push] send failed:', code, err);
        }
      }
    }),
  );

  // Remove stale tokens — fire-and-forget
  if (staleIds.length) {
    pool.query(
      `DELETE FROM device_tokens WHERE id = ANY($1)`,
      [staleIds],
    ).catch((e) => console.error('[push] stale token cleanup failed:', e.message));
  }
}
