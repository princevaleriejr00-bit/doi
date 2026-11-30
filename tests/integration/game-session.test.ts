import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { createTestDb, seedTestUsers } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import { createSessionToken } from "@/lib/session-token";
import { seedFallbackQuestions } from "@/lib/questions/seed-bank";
import { POST as createSessionPost } from "@/app/api/sessions/route";
import { GET as getSessionGet } from "@/app/api/sessions/[id]/route";
import { POST as readyPost } from "@/app/api/sessions/[id]/ready/route";
import { POST as answerPost } from "@/app/api/sessions/[id]/answer/route";
import { POST as nextPost } from "@/app/api/sessions/[id]/next/route";
import { POST as skipPost } from "@/app/api/sessions/[id]/skip/route";
import type { SessionStateView } from "@/lib/game/types";

function authedRequest(
  url: string,
  cookie: string,
  method: "GET" | "POST" = "GET",
  body?: Record<string, unknown>
): Request {
  return new Request(url, {
    method,
    headers: {
      cookie,
      host: "localhost:3000",
      origin: "http://localhost:3000",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

describe("live game session API integration (Kenal & Jujur)", () => {
  let db: Client;
  let c1: string;
  let c2: string;
  const originalSecret = process.env.SESSION_SECRET;

  beforeEach(async () => {
    process.env.SESSION_SECRET = "live-game-integration-test-secret-32c";
    db = await createTestDb();
    const { user1, user2 } = await seedTestUsers(db);
    await seedFallbackQuestions(db);

    const t1 = await createSessionToken({
      userId: user1.id,
      nickname: user1.nickname,
    });
    const t2 = await createSessionToken({
      userId: user2.id,
      nickname: user2.nickname,
    });
    c1 = `session=${t1}`;
    c2 = `session=${t2}`;
  });

  afterEach(() => {
    setTestDbClient(null);
    db.close();
    process.env.SESSION_SECRET = originalSecret;
  });

  it("handles Seberapa Kenal live lifecycle, prevents answer leaks before reveal, and ensures idempotent advances", async () => {
    const s1 = await createSessionPost(
      authedRequest("http://localhost:3000/api/sessions", c1, "POST", {
        mode: "kenal",
      })
    );
    const s2 = await createSessionPost(
      authedRequest("http://localhost:3000/api/sessions", c2, "POST", {
        mode: "kenal",
      })
    );
    const { sessionId } = (await s1.json()) as { sessionId: number };
    const { sessionId: sessionId2 } = (await s2.json()) as {
      sessionId: number;
    };
    expect(sessionId2).toBe(sessionId);

    const ctx = { params: Promise.resolve({ id: String(sessionId) }) };

    // Klik siap bersamaan
    const [r1, r2] = await Promise.all([
      readyPost(
        authedRequest(
          `http://localhost:3000/api/sessions/${sessionId}/ready`,
          c1,
          "POST",
          { ready: true }
        ),
        ctx
      ),
      readyPost(
        authedRequest(
          `http://localhost:3000/api/sessions/${sessionId}/ready`,
          c2,
          "POST",
          { ready: true }
        ),
        ctx
      ),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    const stateRes1 = await getSessionGet(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, c1),
      ctx
    );
    const state1 = (await stateRes1.json()) as SessionStateView;
    expect(state1.session.status).toBe("playing");
    expect(state1.session.totalQuestions).toBe(10);
    expect(state1.currentQuestion?.position).toBe(0);

    // User 1 jawab dulu ('2', tebak '1'). User 2 belum jawab.
    await answerPost(
      authedRequest(
        `http://localhost:3000/api/sessions/${sessionId}/answer`,
        c1,
        "POST",
        { position: 0, answer: "2", guess: "1" }
      ),
      ctx
    );

    // Cek respons API untuk User 2: TIDAK BOLEH mengandung jawaban/tebakan User 1
    const pollU2Before = await getSessionGet(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, c2),
      ctx
    );
    const u2ViewBefore = (await pollU2Before.json()) as SessionStateView;
    expect(u2ViewBefore.currentQuestion?.phase).toBe("answering");
    expect(u2ViewBefore.currentQuestion?.partnerAnswered).toBe(true);
    expect(u2ViewBefore.currentQuestion?.partnerAnswer).toBeNull();
    expect(u2ViewBefore.currentQuestion?.partnerGuess).toBeNull();

    // User 2 juga tidak boleh memaksa Next sebelum menjawab (409)
    const prematureNext = await nextPost(
      authedRequest(
        `http://localhost:3000/api/sessions/${sessionId}/next`,
        c1,
        "POST",
        { position: 0 }
      ),
      ctx
    );
    expect(prematureNext.status).toBe(409);

    // User 2 kirim jawaban ('1', tebak '0') -> U1 benar menebak '1', U2 salah menebak
    await answerPost(
      authedRequest(
        `http://localhost:3000/api/sessions/${sessionId}/answer`,
        c2,
        "POST",
        { position: 0, answer: "1", guess: "0" }
      ),
      ctx
    );

    const revealedU1 = (await (
      await getSessionGet(
        authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, c1),
        ctx
      )
    ).json()) as SessionStateView;
    expect(revealedU1.currentQuestion?.phase).toBe("revealed");
    expect(revealedU1.currentQuestion?.partnerAnswer).toBe("1");
    expect(revealedU1.scores.myScore).toBe(1);
    expect(revealedU1.scores.partnerScore).toBe(0);

    // Klik Lanjut berkali-kali oleh U1 saja -> tetap di position 0
    await Promise.all([
      nextPost(
        authedRequest(
          `http://localhost:3000/api/sessions/${sessionId}/next`,
          c1,
          "POST",
          { position: 0 }
        ),
        ctx
      ),
      nextPost(
        authedRequest(
          `http://localhost:3000/api/sessions/${sessionId}/next`,
          c1,
          "POST",
          { position: 0 }
        ),
        ctx
      ),
    ]);
    const stillPos0 = (await (
      await getSessionGet(
        authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, c1),
        ctx
      )
    ).json()) as SessionStateView;
    expect(stillPos0.currentQuestion?.position).toBe(0);

    // Klik Lanjut paralel dari U2 + stale duplicate -> maju tepat ke position 1 (tidak melompati soal!)
    await Promise.all([
      nextPost(
        authedRequest(
          `http://localhost:3000/api/sessions/${sessionId}/next`,
          c2,
          "POST",
          { position: 0 }
        ),
        ctx
      ),
      nextPost(
        authedRequest(
          `http://localhost:3000/api/sessions/${sessionId}/next`,
          c2,
          "POST",
          { position: 0 }
        ),
        ctx
      ),
    ]);

    const pos1 = (await (
      await getSessionGet(
        authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, c2),
        ctx
      )
    ).json()) as SessionStateView;
    expect(pos1.currentQuestion?.position).toBe(1);
  });

  it("Kotak Jujur starts from level 1 to 3 and never reveals answers of skipped questions", async () => {
    const s1 = await createSessionPost(
      authedRequest("http://localhost:3000/api/sessions", c1, "POST", {
        mode: "jujur",
      })
    );
    const { sessionId } = (await s1.json()) as { sessionId: number };
    await createSessionPost(
      authedRequest("http://localhost:3000/api/sessions", c2, "POST", {
        mode: "jujur",
      })
    );

    const ctx = { params: Promise.resolve({ id: String(sessionId) }) };
    await readyPost(
      authedRequest(
        `http://localhost:3000/api/sessions/${sessionId}/ready`,
        c1,
        "POST",
        { ready: true }
      ),
      ctx
    );
    await readyPost(
      authedRequest(
        `http://localhost:3000/api/sessions/${sessionId}/ready`,
        c2,
        "POST",
        { ready: true }
      ),
      ctx
    );

    // Pastikan soal berurutan level 1 -> 3
    const levelsRes = await db.execute({
      sql: `SELECT q.level FROM session_questions sq JOIN questions q ON q.id = sq.question_id WHERE sq.session_id = ? ORDER BY sq.position ASC`,
      args: [sessionId],
    });
    const levels = levelsRes.rows.map((r) => Number(r.level));
    expect(levels).toHaveLength(5);
    expect(levels[0]).toBe(1);
    expect(levels[levels.length - 1]).toBe(3);
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i]).toBeGreaterThanOrEqual(levels[i - 1]);
    }

    // U1 mengisi jawaban rahasia di soal 0, lalu U2 klik "Belum siap jawab" (skip)
    const secretPartial = "RAHASIA_YANG_TIDAK_BOLEH_DIBUKA";
    await answerPost(
      authedRequest(
        `http://localhost:3000/api/sessions/${sessionId}/answer`,
        c1,
        "POST",
        { position: 0, answer: secretPartial }
      ),
      ctx
    );

    const skipRes = await skipPost(
      authedRequest(
        `http://localhost:3000/api/sessions/${sessionId}/skip`,
        c2,
        "POST",
        { position: 0 }
      ),
      ctx
    );
    expect(skipRes.status).toBe(200);
    const afterSkip = (await skipRes.json()) as SessionStateView;
    expect(afterSkip.session.currentPosition).toBe(1);
    expect(afterSkip.skippedPositions).toContain(0);
    expect(JSON.stringify(afterSkip)).not.toContain(secretPartial);

    // Selesaikan sisa 4 soal
    for (let pos = 1; pos < 5; pos++) {
      await answerPost(
        authedRequest(
          `http://localhost:3000/api/sessions/${sessionId}/answer`,
          c1,
          "POST",
          { position: pos, answer: `Jawaban U1 pos ${pos}` }
        ),
        ctx
      );
      await answerPost(
        authedRequest(
          `http://localhost:3000/api/sessions/${sessionId}/answer`,
          c2,
          "POST",
          { position: pos, answer: `Jawaban U2 pos ${pos}` }
        ),
        ctx
      );
      await nextPost(
        authedRequest(
          `http://localhost:3000/api/sessions/${sessionId}/next`,
          c1,
          "POST",
          { position: pos }
        ),
        ctx
      );
      await nextPost(
        authedRequest(
          `http://localhost:3000/api/sessions/${sessionId}/next`,
          c2,
          "POST",
          { position: pos }
        ),
        ctx
      );
    }

    const finishedRes = await getSessionGet(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, c2),
      ctx
    );
    const finishedJson = await finishedRes.text();
    expect(finishedJson).not.toContain(secretPartial);
    const finishedState = JSON.parse(finishedJson) as SessionStateView;
    expect(finishedState.session.status).toBe("finished");
    expect(finishedState.history[0].skipped).toBe(true);
    expect(finishedState.history[0].myAnswer).toBeNull();
    expect(finishedState.history[0].partnerAnswer).toBeNull();
  });
});
