import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { createTestDb, seedTestUsers } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import { createSessionToken } from "@/lib/session-token";
import {
  GET as chatGet,
  POST as chatPost,
} from "@/app/api/chat/messages/route";
import { GET as syncGet } from "@/app/api/sync/route";
import { MAX_MESSAGE_LENGTH, type ApiMessage } from "@/lib/chat/types";

function req(
  url: string,
  cookie?: string,
  method: "GET" | "POST" = "GET",
  body?: unknown,
  origin = "http://localhost:3000"
): Request {
  const headers: Record<string, string> = {
    host: "localhost:3000",
    origin,
  };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";

  return new Request(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Chat API & combined sync integration", () => {
  let db: Client;
  let c1: string;
  let c2: string;
  let u1Id: number;
  const originalSecret = process.env.SESSION_SECRET;

  beforeEach(async () => {
    process.env.SESSION_SECRET = "chat-api-integration-secret-32-chars!!";
    db = await createTestDb();
    const { user1, user2 } = await seedTestUsers(db);
    u1Id = user1.id;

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
    process.env.SESSION_SECRET = originalSecret;
  });

  it("requires authentication and protects against CSRF", async () => {
    const unauth = await chatGet(req("http://localhost:3000/api/chat/messages"));
    expect(unauth.status).toBe(401);

    const csrf = await chatPost(
      req(
        "http://localhost:3000/api/chat/messages",
        c1,
        "POST",
        { action: "send", clientId: "x", body: "hi" },
        "https://evil.example"
      )
    );
    expect(csrf.status).toBe(403);
  });

  it("sends text/emoji idempotently, ignores forged senderId, and enforces 1000 char limit", async () => {
    const textWithEmoji = "Halo sayang 💙💗 bagaimana harimu?";
    const r1 = await chatPost(
      req("http://localhost:3000/api/chat/messages", c1, "POST", {
        action: "send",
        clientId: "cid-1",
        body: textWithEmoji,
        senderId: 999, // forged
      })
    );
    expect(r1.status).toBe(201);
    const d1 = (await r1.json()) as { message: ApiMessage };
    expect(d1.message.senderId).toBe(u1Id);
    expect(d1.message.body).toBe(textWithEmoji);

    // Resend with identical clientId must NOT duplicate
    const r2 = await chatPost(
      req("http://localhost:3000/api/chat/messages", c1, "POST", {
        action: "send",
        clientId: "cid-1",
        body: textWithEmoji,
      })
    );
    expect(r2.status).toBe(200);
    const d2 = (await r2.json()) as { message: ApiMessage };
    expect(d2.message.id).toBe(d1.message.id);

    const countRes = await db.execute("SELECT COUNT(*) AS cnt FROM messages");
    expect(Number(countRes.rows[0].cnt)).toBe(1);

    // Emoji exact 1000 characters allowed, 1001 rejected
    const exactly1000 = "💙".repeat(MAX_MESSAGE_LENGTH);
    const okEmoji = await chatPost(
      req("http://localhost:3000/api/chat/messages", c1, "POST", {
        action: "send",
        clientId: "cid-1000",
        body: exactly1000,
      })
    );
    expect(okEmoji.status).toBe(201);

    const overLimit = await chatPost(
      req("http://localhost:3000/api/chat/messages", c1, "POST", {
        action: "send",
        clientId: "cid-1001",
        body: `${exactly1000}a`,
      })
    );
    expect(overLimit.status).toBe(400);
  });

  it("supports cursor pagination, unread count, read receipts, remember ownership, and soft-delete", async () => {
    // Kirim 5 pesan dari user1
    for (let i = 1; i <= 5; i++) {
      const res = await chatPost(
        req("http://localhost:3000/api/chat/messages", c1, "POST", {
          action: "send",
          clientId: `m-${i}`,
          body: `Pesan ke-${i}`,
        })
      );
      expect(res.status).toBe(201);
    }

    // User 2 melihat unreadCount = 5
    const page1 = await chatGet(
      req("http://localhost:3000/api/chat/messages?limit=3", c2)
    );
    const body1 = (await page1.json()) as {
      messages: ApiMessage[];
      hasMore: boolean;
      unreadCount: number;
    };
    expect(body1.unreadCount).toBe(5);
    expect(body1.hasMore).toBe(true);
    expect(body1.messages.map((m) => m.body)).toEqual([
      "Pesan ke-3",
      "Pesan ke-4",
      "Pesan ke-5",
    ]);

    // Cursor pagination before_id
    const oldestId = body1.messages[0].id;
    const page2 = await chatGet(
      req(
        `http://localhost:3000/api/chat/messages?before_id=${oldestId}&limit=3`,
        c2
      )
    );
    const body2 = (await page2.json()) as {
      messages: ApiMessage[];
      hasMore: boolean;
    };
    expect(body2.hasMore).toBe(false);
    expect(body2.messages.map((m) => m.body)).toEqual([
      "Pesan ke-1",
      "Pesan ke-2",
    ]);

    // User 2 tidak boleh menandai "Ingat ini" atau menghapus pesan User 1
    const targetId = body1.messages[2].id;
    const remByPartner = await chatPost(
      req("http://localhost:3000/api/chat/messages", c2, "POST", {
        action: "remember",
        messageId: targetId,
        remembered: true,
      })
    );
    expect(remByPartner.status).toBe(403);

    const delByPartner = await chatPost(
      req("http://localhost:3000/api/chat/messages", c2, "POST", {
        action: "delete",
        messageId: targetId,
      })
    );
    expect(delByPartner.status).toBe(403);

    // User 1 menandai pesan ke-5 "Ingat ini"
    const remByAuthor = await chatPost(
      req("http://localhost:3000/api/chat/messages", c1, "POST", {
        action: "remember",
        messageId: targetId,
        remembered: true,
      })
    );
    expect(remByAuthor.status).toBe(200);

    // User 2 menandai terbaca sampai targetId
    const markRes = await chatPost(
      req("http://localhost:3000/api/chat/messages", c2, "POST", {
        action: "read",
        lastReadMessageId: targetId,
      })
    );
    expect(markRes.status).toBe(200);

    // Sync dari User 1 melihat lastReadByPartner = targetId & rememberedIds berisi targetId
    const syncU1 = await syncGet(
      req(`http://localhost:3000/api/sync?after_id=${targetId}`, c1)
    );
    const syncBody = (await syncU1.json()) as {
      lastReadByPartner: number;
      rememberedIds: number[];
      deletedIds: number[];
    };
    expect(syncBody.lastReadByPartner).toBe(targetId);
    expect(syncBody.rememberedIds).toContain(targetId);

    // User 1 menghapus pesan ke-5 -> body di DB dikosongkan dan muncul di deletedIds
    const delByAuthor = await chatPost(
      req("http://localhost:3000/api/chat/messages", c1, "POST", {
        action: "delete",
        messageId: targetId,
      })
    );
    expect(delByAuthor.status).toBe(200);

    const rawRow = await db.execute({
      sql: "SELECT body, deleted_at, remembered FROM messages WHERE id = ?",
      args: [targetId],
    });
    expect(String(rawRow.rows[0].body)).toBe("");
    expect(rawRow.rows[0].deleted_at).not.toBeNull();
    expect(Number(rawRow.rows[0].remembered)).toBe(0);

    const syncU2AfterDel = await syncGet(
      req(`http://localhost:3000/api/sync?after_id=${targetId}`, c2)
    );
    const syncBody2 = (await syncU2AfterDel.json()) as {
      unreadCount: number;
      deletedIds: number[];
      rememberedIds: number[];
    };
    expect(syncBody2.unreadCount).toBe(0);
    expect(syncBody2.deletedIds).toContain(targetId);
    expect(syncBody2.rememberedIds).not.toContain(targetId);
  });

  it("enforces rate limit on sending messages", async () => {
    let hit429 = false;
    for (let i = 0; i < 35; i++) {
      const res = await chatPost(
        req("http://localhost:3000/api/chat/messages", c1, "POST", {
          action: "send",
          clientId: `rl-${i}`,
          body: `Spam ${i}`,
        })
      );
      if (res.status === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);
  });
});
