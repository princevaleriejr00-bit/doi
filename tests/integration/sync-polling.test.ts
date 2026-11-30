import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { createTestDb, seedTestUsers } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import { createSessionToken } from "@/lib/session-token";
import { seedFallbackQuestions } from "@/lib/questions/seed-bank";
import { POST as createSessionPost } from "@/app/api/sessions/route";
import { POST as readyPost } from "@/app/api/sessions/[id]/ready/route";
import { POST as answerPost } from "@/app/api/sessions/[id]/answer/route";
import { POST as chatPost } from "@/app/api/chat/messages/route";
import { GET as syncGet } from "@/app/api/sync/route";
import type { SessionStateView } from "@/lib/game/types";
import type { ApiMessage } from "@/lib/chat/types";

function req(
  url: string,
  cookie: string,
  method: "GET" | "POST" = "GET",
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

describe("Combined /api/sync (chat + game) integration", () => {
  let db: Client;
  let c1: string;
  let c2: string;
  const originalSecret = process.env.SESSION_SECRET;

  beforeEach(async () => {
    process.env.SESSION_SECRET = "combined-sync-test-secret-32-chars!!";
    db = await createTestDb();
    const { user1, user2 } = await seedTestUsers(db);
    await seedFallbackQuestions(db);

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

  it("returns both chat delta and game state in a single /api/sync call without leaking unrevealed answers", async () => {
    // 1. Buat sesi Seberapa Kenal & kedua pemain ready
    const s1 = await createSessionPost(
      req("http://localhost:3000/api/sessions", c1, "POST", { mode: "kenal" })
    );
    const { sessionId } = (await s1.json()) as { sessionId: number };
    await createSessionPost(
      req("http://localhost:3000/api/sessions", c2, "POST", { mode: "kenal" })
    );

    const ctx = { params: Promise.resolve({ id: String(sessionId) }) };
    await readyPost(
      req(`http://localhost:3000/api/sessions/${sessionId}/ready`, c1, "POST", {
        ready: true,
      }),
      ctx
    );
    await readyPost(
      req(`http://localhost:3000/api/sessions/${sessionId}/ready`, c2, "POST", {
        ready: true,
      }),
      ctx
    );

    // 2. Pemain 1 menjawab soal 0 AND mengirim pesan chat sambil bermain
    await answerPost(
      req(`http://localhost:3000/api/sessions/${sessionId}/answer`, c1, "POST", {
        position: 0,
        answer: "2",
        guess: "1",
      }),
      ctx
    );

    const m1Res = await chatPost(
      req("http://localhost:3000/api/chat/messages", c1, "POST", {
        action: "send",
        clientId: "sync-msg-1",
        body: "Semangat nebaknya ya!",
      })
    );
    const { message: msg1 } = (await m1Res.json()) as { message: ApiMessage };

    // 3. Pemain 2 polling lewat /api/sync?after_id=0&session_id=...
    const syncRes = await syncGet(
      req(
        `http://localhost:3000/api/sync?after_id=0&session_id=${sessionId}`,
        c2
      )
    );
    expect(syncRes.status).toBe(200);
    const syncData = (await syncRes.json()) as {
      messages: ApiMessage[];
      unreadCount: number;
      gameState: SessionStateView;
    };

    expect(syncData.messages).toHaveLength(1);
    expect(syncData.messages[0].id).toBe(msg1.id);
    expect(syncData.unreadCount).toBe(1);
    expect(syncData.gameState.session.status).toBe("playing");
    expect(syncData.gameState.currentQuestion?.partnerAnswered).toBe(true);
    // Privasi game tetap terjaga di /api/sync
    expect(syncData.gameState.currentQuestion?.partnerAnswer).toBeNull();
    expect(syncData.gameState.currentQuestion?.partnerGuess).toBeNull();

    // 4. Pemain 2 menandai pesan dibaca -> unreadCount turun ke 0, after_id memfilter pesan lama
    await chatPost(
      req("http://localhost:3000/api/chat/messages", c2, "POST", {
        action: "read",
        lastReadMessageId: msg1.id,
      })
    );

    // Pastikan markRead mundur (angka lebih kecil) tidak menurunkan progres baca
    await chatPost(
      req("http://localhost:3000/api/chat/messages", c2, "POST", {
        action: "read",
        lastReadMessageId: 0,
      })
    );

    const syncAfterRead = await syncGet(
      req(
        `http://localhost:3000/api/sync?after_id=${msg1.id}&session_id=${sessionId}`,
        c1
      )
    );
    const afterData = (await syncAfterRead.json()) as {
      messages: ApiMessage[];
      lastReadByPartner: number;
    };
    expect(afterData.messages).toHaveLength(0);
    expect(afterData.lastReadByPartner).toBe(msg1.id);
  });
});
