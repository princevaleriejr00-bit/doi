import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { createTestDb, seedTestUsers } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import { createSessionToken } from "@/lib/session-token";
import { POST as createSessionPost } from "@/app/api/sessions/route";
import { GET as getSessionGet } from "@/app/api/sessions/[id]/route";
import { POST as readyPost } from "@/app/api/sessions/[id]/ready/route";
import { POST as drawPost } from "@/app/api/sessions/[id]/draw/route";
import { POST as guessPost } from "@/app/api/sessions/[id]/guess/route";
import { POST as nextPost } from "@/app/api/sessions/[id]/next/route";
import type { DrawingStroke, SessionStateView } from "@/lib/game/types";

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

describe("Tebak Gambar live session API integration", () => {
  let db: Client;
  let c1: string;
  let c2: string;
  let u1Id: number;
  let u2Id: number;
  const originalSecret = process.env.SESSION_SECRET;

  beforeEach(async () => {
    process.env.SESSION_SECRET = "drawing-game-integration-secret-32";
    db = await createTestDb();
    const { user1, user2 } = await seedTestUsers(db);
    u1Id = user1.id;
    u2Id = user2.id;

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

  it("runs dynamic player-based rounds, protects secret word, supports shapes, scores guesser only, and handles timeout", async () => {
    // 1. Kedua pemain gabung mode 'gambar'
    const sRes1 = await createSessionPost(
      authedRequest("http://localhost:3000/api/sessions", c1, "POST", {
        mode: "gambar",
      })
    );
    expect(sRes1.status).toBe(200);
    const { sessionId } = (await sRes1.json()) as { sessionId: number };

    const sRes2 = await createSessionPost(
      authedRequest("http://localhost:3000/api/sessions", c2, "POST", {
        mode: "gambar",
      })
    );
    expect((await sRes2.json()).sessionId).toBe(sessionId);

    // 2. Ready berdua -> jumlah ronde otomatis = jumlah pemain (2)
    await readyPost(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}/ready`, c1, "POST", {
        ready: true,
      }),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    await readyPost(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}/ready`, c2, "POST", {
        ready: true,
      }),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );

    const p1StateRes = await getSessionGet(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, c1),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    const p1State = (await p1StateRes.json()) as SessionStateView;

    const p2StateRes = await getSessionGet(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, c2),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    const p2State = (await p2StateRes.json()) as SessionStateView;

    expect(p1State.session.mode).toBe("gambar");
    expect(p1State.session.status).toBe("playing");
    expect(p1State.session.totalQuestions).toBe(2);
    expect(p1State.currentDrawingRound).toBeTruthy();
    expect(p2State.currentDrawingRound).toBeTruthy();

    const drawerIsP1 = p1State.currentDrawingRound!.isDrawer;
    const drawerCookie = drawerIsP1 ? c1 : c2;
    const guesserCookie = drawerIsP1 ? c2 : c1;
    const drawerState = drawerIsP1 ? p1State : p2State;
    const guesserState = drawerIsP1 ? p2State : p1State;
    const guesserId = drawerIsP1 ? u2Id : u1Id;

    // 3. Anti-bocoran: pelukis melihat kata asli, penebak selalu melihat null!
    expect(drawerState.currentDrawingRound!.secretWord).toBeTruthy();
    expect(guesserState.currentDrawingRound!.secretWord).toBeNull();
    expect(guesserState.currentDrawingRound!.deadlineAt).toBeTruthy();

    const secretWord = drawerState.currentDrawingRound!.secretWord!;

    // 4. Penebak tidak boleh menggambar (403), pelukis tidak boleh menebak (403)
    const sampleStrokes: DrawingStroke[] = [
      {
        id: "st-1",
        tool: "rect",
        color: "#3b82f6",
        size: 6,
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.7, y: 0.7 },
        ],
      },
      {
        id: "st-2",
        tool: "triangle",
        color: "#ec4899",
        size: 6,
        points: [
          { x: 0.15, y: 0.05 },
          { x: 0.75, y: 0.25 },
        ],
      },
      {
        id: "st-3",
        tool: "circle",
        color: "#f59e0b",
        size: 4,
        points: [
          { x: 0.8, y: 0.1 },
          { x: 0.92, y: 0.22 },
        ],
      },
    ];

    const forbiddenDrawRes = await drawPost(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}/draw`, guesserCookie, "POST", {
        position: 0,
        revision: 1,
        strokes: sampleStrokes,
      }),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    expect(forbiddenDrawRes.status).toBe(403);

    const forbiddenGuessRes = await guessPost(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}/guess`, drawerCookie, "POST", {
        position: 0,
        action: "guess",
        guess: "test",
      }),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    expect(forbiddenGuessRes.status).toBe(403);

    // 5. Pelukis mengirim gambar papan tulis (kotak + segitiga + bulat) -> tersinkron ke penebak
    const okDrawRes = await drawPost(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}/draw`, drawerCookie, "POST", {
        position: 0,
        revision: 1,
        strokes: sampleStrokes,
      }),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    expect(okDrawRes.status).toBe(200);

    const guesserViewAfterDraw = (await (
      await getSessionGet(
        authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, guesserCookie),
        { params: Promise.resolve({ id: String(sessionId) }) }
      )
    ).json()) as SessionStateView;
    expect(guesserViewAfterDraw.currentDrawingRound!.strokes).toHaveLength(3);
    expect(guesserViewAfterDraw.currentDrawingRound!.strokes[1].tool).toBe("triangle");

    // 6. Penebak minta 1 huruf petunjuk + kirim tebakan salah -> tetap phase drawing
    const hintRes = await guessPost(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}/guess`, guesserCookie, "POST", {
        position: 0,
        action: "hint",
      }),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    expect(hintRes.status).toBe(200);
    const afterHint = (await hintRes.json()) as SessionStateView;
    expect(afterHint.currentDrawingRound!.hintsUsed).toBe(1);

    const wrongRes = await guessPost(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}/guess`, guesserCookie, "POST", {
        position: 0,
        action: "guess",
        guess: "TEBAKAN SALAH 999",
      }),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    const afterWrong = (await wrongRes.json()) as SessionStateView;
    expect(afterWrong.currentDrawingRound!.phase).toBe("drawing");
    expect(afterWrong.currentDrawingRound!.guesses).toHaveLength(1);
    expect(afterWrong.currentDrawingRound!.guesses[0].correct).toBe(false);

    // 7. Penebak menebak benar (beda huruf besar/kecil) -> phase revealed, skor HANYA untuk penebak!
    const rightRes = await guessPost(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}/guess`, guesserCookie, "POST", {
        position: 0,
        action: "guess",
        guess: `  ${secretWord.toUpperCase()}  `,
      }),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    const afterRight = (await rightRes.json()) as SessionStateView;
    expect(afterRight.currentDrawingRound!.phase).toBe("revealed");
    expect(afterRight.currentDrawingRound!.solved).toBe(true);
    expect(afterRight.currentDrawingRound!.solvedByUserId).toBe(guesserId);
    expect(afterRight.currentDrawingRound!.secretWord).toBe(secretWord);

    // Penebak skor = 1, pelukis skor = 0
    expect(afterRight.scores.myScore).toBe(1);
    expect(afterRight.scores.partnerScore).toBe(0);

    // 8. Lanjut ke ronde 2 -> peran Pelukis & Penebak bertukar!
    await nextPost(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}/next`, drawerCookie, "POST", {
        position: 0,
      }),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    const r2Start = (await (
      await nextPost(
        authedRequest(`http://localhost:3000/api/sessions/${sessionId}/next`, guesserCookie, "POST", {
          position: 0,
        }),
        { params: Promise.resolve({ id: String(sessionId) }) }
      )
    ).json()) as SessionStateView;

    expect(r2Start.session.currentPosition).toBe(1);
    expect(r2Start.currentDrawingRound!.position).toBe(1);
    // Guesser ronde 1 sekarang menjadi drawer (atau vice versa -> tidak sama dengan ronde 1)
    expect(r2Start.currentDrawingRound!.drawerUserId).toBe(guesserId);

    // 9. Uji waktu habis otomatis di ronde 2 -> status revealed, timedOut = true, skor tidak bertambah
    await db.execute({
      sql: "UPDATE drawing_rounds SET deadline_at = '2020-01-01T00:00:00.000Z' WHERE session_id = ? AND position = 1",
      args: [sessionId],
    });

    const afterTimeoutRes = await getSessionGet(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, drawerCookie),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    const afterTimeout = (await afterTimeoutRes.json()) as SessionStateView;
    expect(afterTimeout.currentDrawingRound!.phase).toBe("revealed");
    expect(afterTimeout.currentDrawingRound!.timedOut).toBe(true);
    expect(afterTimeout.currentDrawingRound!.solved).toBe(false);
    expect(afterTimeout.currentDrawingRound!.secretWord).toBeTruthy();

    // 10. Lanjut ronde 2 selesai -> sesi finished & galeri tersedia
    await nextPost(
      authedRequest(`http://localhost:3000/api/sessions/${sessionId}/next`, drawerCookie, "POST", {
        position: 1,
      }),
      { params: Promise.resolve({ id: String(sessionId) }) }
    );
    const finished = (await (
      await nextPost(
        authedRequest(`http://localhost:3000/api/sessions/${sessionId}/next`, guesserCookie, "POST", {
          position: 1,
        }),
        { params: Promise.resolve({ id: String(sessionId) }) }
      )
    ).json()) as SessionStateView;

    expect(finished.session.status).toBe("finished");
    expect(finished.drawingHistory).toHaveLength(2);
    expect(finished.drawingHistory![0].solved).toBe(true);
    expect(finished.drawingHistory![0].guesserPoint).toBe(1);
    expect(finished.drawingHistory![1].timedOut).toBe(true);
    expect(finished.drawingHistory![1].guesserPoint).toBe(0);
  });
});
