import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { createTestDb, seedTestUsers } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import { createSessionToken } from "@/lib/session-token";
import {
  GET as pushGet,
  POST as pushPost,
  DELETE as pushDelete,
} from "@/app/api/push/subscribe/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { POST as chatPost } from "@/app/api/chat/messages/route";
import {
  savePushSubscription,
  sendPartnerPushNotification,
  type VapidConfig,
} from "@/lib/push/service";

const TEST_VAPID: VapidConfig = {
  publicKey: "BTestPublicKey1234567890",
  privateKey: "TestPrivateKey1234567890",
  subject: "mailto:test@example.com",
};

function req(
  url: string,
  cookie: string,
  method: "GET" | "POST" | "DELETE" = "GET",
  body?: unknown
): Request {
  return new Request(url, {
    method,
    headers: {
      cookie,
      host: "localhost:3000",
      origin: "http://localhost:3000",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Web Push notifications, cleanup, and failure isolation", () => {
  let db: Client;
  let c1: string;
  let c2: string;
  let u1Id: number;
  let u2Id: number;
  const origSecret = process.env.SESSION_SECRET;
  const origPub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const origPriv = process.env.VAPID_PRIVATE_KEY;

  beforeEach(async () => {
    process.env.SESSION_SECRET = "push-test-secret-key-32-chars-minimum!";
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = TEST_VAPID.publicKey;
    process.env.VAPID_PRIVATE_KEY = TEST_VAPID.privateKey;
    db = await createTestDb();
    const { user1, user2 } = await seedTestUsers(db);
    u1Id = user1.id;
    u2Id = user2.id;

    c1 = `session=${await createSessionToken({
      userId: user1.id,
      nickname: user1.nickname,
    })}`;
    c2 = `session=${await createSessionToken({
      userId: user2.id,
      nickname: user2.nickname,
    })}`;
  });

  afterEach(() => {
    setTestDbClient(null);
    db.close();
    process.env.SESSION_SECRET = origSecret;
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = origPub;
    process.env.VAPID_PRIVATE_KEY = origPriv;
  });

  it("subscribes, unsubscribes, and removes subscription on logout", async () => {
    const endpoint = "https://push.example.com/sub/abc";
    const subRes = await pushPost(
      req("http://localhost:3000/api/push/subscribe", c2, "POST", {
        endpoint,
        keys: {
          p256dh: "p256dh-key-example-123456",
          auth: "auth-key-123456",
        },
      })
    );
    expect(subRes.status).toBe(201);

    const statusRes = await pushGet(
      req(
        `http://localhost:3000/api/push/subscribe?endpoint=${encodeURIComponent(
          endpoint
        )}`,
        c2
      )
    );
    const statusBody = (await statusRes.json()) as {
      enabled: boolean;
      subscribed: boolean;
    };
    expect(statusBody.enabled).toBe(true);
    expect(statusBody.subscribed).toBe(true);

    // Logout removes subscription
    const outRes = await logoutPost(
      req("http://localhost:3000/api/auth/logout", c2, "POST", { endpoint })
    );
    expect(outRes.status).toBe(200);

    const rows = await db.execute({
      sql: "SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?",
      args: [u2Id],
    });
    expect(Number(rows.rows[0].cnt)).toBe(0);

    // Delete endpoint directly also works
    await savePushSubscription({
      userId: u1Id,
      endpoint: "https://push.example.com/sub/del",
      p256dh: "p256dh-key-example-123456",
      auth: "auth-key-123456",
      client: db,
    });
    const delRes = await pushDelete(
      req("http://localhost:3000/api/push/subscribe", c1, "DELETE", {
        endpoint: "https://push.example.com/sub/del",
      })
    );
    expect(delRes.status).toBe(200);
    const u1Rows = await db.execute({
      sql: "SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?",
      args: [u1Id],
    });
    expect(Number(u1Rows.rows[0].cnt)).toBe(0);
  });

  it("sends default title/body without message content and removes expired (404/410) subscriptions", async () => {
    await savePushSubscription({
      userId: u2Id,
      endpoint: "https://push.example.com/valid",
      p256dh: "p256dh-valid-12345",
      auth: "auth-valid-123",
      client: db,
    });
    await savePushSubscription({
      userId: u2Id,
      endpoint: "https://push.example.com/gone-410",
      p256dh: "p256dh-410-123456",
      auth: "auth-410-123",
      client: db,
    });
    await savePushSubscription({
      userId: u2Id,
      endpoint: "https://push.example.com/missing-404",
      p256dh: "p256dh-404-123456",
      auth: "auth-404-123",
      client: db,
    });

    const sentPayloads: string[] = [];
    const summary = await sendPartnerPushNotification({
      senderId: u1Id,
      senderNickname: "Prince",
      client: db,
      vapidOverride: TEST_VAPID,
      senderFn: async (sub, payload) => {
        if (sub.endpoint.endsWith("gone-410")) {
          const err = new Error("Gone") as Error & { statusCode: number };
          err.statusCode = 410;
          throw err;
        }
        if (sub.endpoint.endsWith("missing-404")) {
          const err = new Error("Not Found") as Error & { statusCode: number };
          err.statusCode = 404;
          throw err;
        }
        sentPayloads.push(payload);
      },
    });

    expect(summary).toEqual({
      attempted: 3,
      sent: 1,
      expiredRemoved: 2,
      failed: 0,
    });

    expect(sentPayloads).toHaveLength(1);
    const parsed = JSON.parse(sentPayloads[0]) as { title: string; body: string };
    expect(parsed.body).toBe("Pesan baru dari Prince");

    const remaining = await db.execute("SELECT endpoint FROM push_subscriptions");
    expect(remaining.rows).toHaveLength(1);
    expect(String(remaining.rows[0].endpoint)).toBe(
      "https://push.example.com/valid"
    );
  });

  it("chat send still succeeds even if push notification fails", async () => {
    // Subscribe invalid/unreachable endpoint for partner
    await savePushSubscription({
      userId: u2Id,
      endpoint: "https://127.0.0.1:1/unreachable-push-endpoint",
      p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
      auth: "tBHItJI5svbpez7KI4CCXg",
      client: db,
    });

    const sendRes = await chatPost(
      req("http://localhost:3000/api/chat/messages", c1, "POST", {
        action: "send",
        clientId: "push-fail-safe-1",
        body: "Halo meski push gagal!",
      })
    );

    expect(sendRes.status).toBe(201);
  });
});
