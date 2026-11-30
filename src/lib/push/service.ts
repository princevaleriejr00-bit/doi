import { sendNotification } from "web-push";
import type { Client } from "@libsql/client";
import { db as defaultDb } from "@/lib/db";

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface StoredPushSubscription {
  id: number;
  userId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type PushSenderFn = (
  subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  },
  payload: string,
  vapid: VapidConfig
) => Promise<void>;

export function getVapidConfig(): VapidConfig | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const rawSubject = process.env.VAPID_SUBJECT?.trim();

  if (!publicKey || !privateKey) {
    return null;
  }

  const subject =
    rawSubject &&
    (rawSubject.startsWith("mailto:") || rawSubject.startsWith("https://"))
      ? rawSubject
      : "mailto:admin@example.com";

  return { publicKey, privateKey, subject };
}

const defaultPushSender: PushSenderFn = async (subscription, payload, vapid) => {
  await sendNotification(subscription, payload, {
    vapidDetails: {
      subject: vapid.subject,
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
    },
    TTL: 60 * 60,
  });
};

export async function savePushSubscription(params: {
  userId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  client?: Client;
}): Promise<void> {
  const client = params.client ?? defaultDb;

  await client.execute({
    sql: `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(endpoint) DO UPDATE SET
            user_id = excluded.user_id,
            p256dh = excluded.p256dh,
            auth = excluded.auth`,
    args: [params.userId, params.endpoint, params.p256dh, params.auth],
  });
}

export async function deletePushSubscriptionByEndpoint(params: {
  userId: number;
  endpoint: string;
  client?: Client;
}): Promise<void> {
  const client = params.client ?? defaultDb;
  await client.execute({
    sql: "DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?",
    args: [params.userId, params.endpoint],
  });
}

export async function deleteAllPushSubscriptionsForUser(
  userId: number,
  client: Client = defaultDb
): Promise<void> {
  await client.execute({
    sql: "DELETE FROM push_subscriptions WHERE user_id = ?",
    args: [userId],
  });
}

export async function hasUserPushSubscription(params: {
  userId: number;
  endpoint?: string;
  client?: Client;
}): Promise<boolean> {
  const client = params.client ?? defaultDb;
  if (params.endpoint) {
    const res = await client.execute({
      sql: "SELECT 1 FROM push_subscriptions WHERE user_id = ? AND endpoint = ? LIMIT 1",
      args: [params.userId, params.endpoint],
    });
    return res.rows.length > 0;
  }

  const res = await client.execute({
    sql: "SELECT 1 FROM push_subscriptions WHERE user_id = ? LIMIT 1",
    args: [params.userId],
  });
  return res.rows.length > 0;
}

export interface PushDispatchSummary {
  attempted: number;
  sent: number;
  expiredRemoved: number;
  failed: number;
}

/**
 * Mengirim notifikasi Web Push ke pasangan saat pesan baru dikirim.
 * Payload TIDAK pernah menyertakan isi pesan.
 * Subscription kedaluwarsa (404/410) langsung dihapus dari database.
 * Kegagalan push TIDAK melempar error agar pengiriman pesan utama tetap sukses.
 */
export async function sendPartnerPushNotification(params: {
  senderId: number;
  senderNickname: string;
  client?: Client;
  senderFn?: PushSenderFn;
  vapidOverride?: VapidConfig | null;
}): Promise<PushDispatchSummary> {
  const vapid =
    params.vapidOverride !== undefined ? params.vapidOverride : getVapidConfig();
  if (!vapid) {
    return { attempted: 0, sent: 0, expiredRemoved: 0, failed: 0 };
  }

  const client = params.client ?? defaultDb;
  const senderFn = params.senderFn ?? defaultPushSender;

  const subsRes = await client.execute({
    sql: `SELECT id, user_id, endpoint, p256dh, auth
          FROM push_subscriptions
          WHERE user_id != ?`,
    args: [params.senderId],
  });

  if (subsRes.rows.length === 0) {
    return { attempted: 0, sent: 0, expiredRemoved: 0, failed: 0 };
  }

  // Hanya nama pengirim, TANPA isi pesan
  const payload = JSON.stringify({
    title: "Berdua",
    body: `Pesan baru dari ${params.senderNickname}`,
    url: "/lobby?chat=open",
  });

  let sent = 0;
  let expiredRemoved = 0;
  let failed = 0;

  for (const row of subsRes.rows) {
    const endpoint = String(row.endpoint);
    const p256dh = String(row.p256dh);
    const auth = String(row.auth);

    try {
      await senderFn(
        {
          endpoint,
          keys: { p256dh, auth },
        },
        payload,
        vapid
      );
      sent++;
    } catch (err) {
      const statusCode =
        typeof err === "object" && err !== null && "statusCode" in err
          ? Number((err as { statusCode?: unknown }).statusCode)
          : 0;

      if (statusCode === 404 || statusCode === 410) {
        try {
          await client.execute({
            sql: "DELETE FROM push_subscriptions WHERE endpoint = ?",
            args: [endpoint],
          });
          expiredRemoved++;
        } catch {
          failed++;
        }
      } else {
        failed++;
      }
    }
  }

  return {
    attempted: subsRes.rows.length,
    sent,
    expiredRemoved,
    failed,
  };
}
