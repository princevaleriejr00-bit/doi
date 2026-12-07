import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { createTestDb, seedTestUsers } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import type { AiRuntimeConfig } from "@/lib/ai";
import { seedDrawingPrompts } from "@/lib/questions/drawing-bank";
import {
  ensureDrawingPromptStock,
  generateDrawingPromptBatchWithAi,
  getDrawingStockStats,
} from "@/lib/questions/drawing-generator";
import { createSessionToken } from "@/lib/session-token";
import { POST as createSessionPost } from "@/app/api/sessions/route";
import { POST as readyPost } from "@/app/api/sessions/[id]/ready/route";
import { POST as leavePost } from "@/app/api/sessions/[id]/leave/route";
import { GET as getSessionGet } from "@/app/api/sessions/[id]/route";
import type { SessionStateView } from "@/lib/game/types";

const mockAiConfig: AiRuntimeConfig = {
  geminiKeys: [{ slot: 1, apiKey: "gem-test-key" }],
  geminiModels: ["gemini-2.5-flash"],
  openrouterKeys: [{ slot: 1, apiKey: "or-test-key" }],
  openrouterModels: ["openrouter/free"],
  timeoutMs: 5000,
};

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

describe("Tebak Gambar AI prompt generator & non-repeating selection", () => {
  let db: Client;
  const originalSecret = process.env.SESSION_SECRET;

  beforeEach(async () => {
    process.env.SESSION_SECRET = "drawing-gen-integration-secret-32c";
    db = await createTestDb();
  });

  afterEach(() => {
    setTestDbClient(null);
    db.close();
    process.env.SESSION_SECRET = originalSecret;
  });

  it("inspects used vs unused words, tells AI what to avoid, deduplicates, and persists new AI prompts", async () => {
    const { user1, user2 } = await seedTestUsers(db);
    await seedDrawingPrompts(db);

    // Simulasikan 1 sesi selesai yang memakai kata 'Kopi Susu' & 'Kacamata'
    await db.execute(
      "INSERT INTO sessions (id, mode, status, current_position) VALUES (99, 'gambar', 'finished', 1)"
    );
    const p1 = await db.execute({
      sql: "SELECT id, word, category FROM drawing_prompts WHERE word = ?",
      args: ["Kopi Susu"],
    });
    const p2 = await db.execute({
      sql: "SELECT id, word, category FROM drawing_prompts WHERE word = ?",
      args: ["Kacamata"],
    });
    await db.execute({
      sql: `INSERT INTO drawing_rounds (session_id, position, prompt_id, drawer_user_id, guesser_user_id, word, category)
            VALUES (99, 0, ?, ?, ?, 'Kopi Susu', 'Makanan & Minuman')`,
      args: [Number(p1.rows[0].id), user1.id, user2.id],
    });
    await db.execute({
      sql: `INSERT INTO drawing_rounds (session_id, position, prompt_id, drawer_user_id, guesser_user_id, word, category)
            VALUES (99, 1, ?, ?, ?, 'Kacamata', 'Benda')`,
      args: [Number(p2.rows[0].id), user2.id, user1.id],
    });

    const statsBefore = await getDrawingStockStats(db);
    expect(statsBefore.usedCount).toBe(2);
    expect(statsBefore.usedWords).toEqual(
      expect.arrayContaining(["Kopi Susu", "Kacamata"])
    );
    expect(statsBefore.unusedWords).not.toContain("Kopi Susu");
    expect(statsBefore.unusedWords).not.toContain("Kacamata");
    expect(statsBefore.needsRefill).toBe(true); // unusedAiCount = 0

    let sentPayload = "";
    const mockFetch: typeof fetch = async (_input, init) => {
      sentPayload = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      prompts: [
                        // Duplikat kata yang sudah pernah dipakai
                        { word: "Kopi Susu", category: "Makanan & Minuman" },
                        // Variasi spasi dari kata terpakai -> harus ditolak!
                        { word: "Kaca Mata", category: "Benda" },
                        // Kata sudah ada di stok belum terpakai ("Pizza") -> harus ditolak!
                        { word: "Pizza", category: "Makanan & Minuman" },
                        // Kata baru yang valid & harus disimpan
                        { word: "Kompas", category: "Benda" },
                        { word: "Gajah Terbang", category: "Hewan" },
                        { word: "Bakpao", category: "Makanan & Minuman" },
                        { word: "Air Terjun", category: "Alam & Tempat" },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    };

    const genRes = await generateDrawingPromptBatchWithAi(
      { fetchImpl: mockFetch, sleep: async () => {} },
      mockAiConfig,
      db
    );

    expect(genRes.generated).toBe(true);
    expect(genRes.insertedCount).toBe(4);
    expect(genRes.rejectedCount).toBe(3);

    // Pastikan prompt ke AI mencantumkan kata terpakai dan kata stok belum terpakai
    expect(sentPayload).toContain("Kopi Susu");
    expect(sentPayload).toContain("Kacamata");
    expect(sentPayload).toContain("Pizza");

    const aiRows = await db.execute(
      "SELECT word, source FROM drawing_prompts WHERE source = 'ai' ORDER BY word ASC"
    );
    expect(aiRows.rows.map((r) => String(r.word))).toEqual([
      "Air Terjun",
      "Bakpao",
      "Gajah Terbang",
      "Kompas",
    ]);

    const statsAfter = await getDrawingStockStats(db);
    expect(statsAfter.unusedAiCount).toBe(4);
    expect(statsAfter.needsRefill).toBe(false);
  });

  it("prevents concurrent duplicate generation with DB lock and handles AI outages cleanly", async () => {
    await db.execute({
      sql: "INSERT INTO question_gen_locks (mode, locked_until, owner) VALUES ('gambar', ?, 'other-worker')",
      args: [new Date(Date.now() + 30_000).toISOString()],
    });

    let fetchCount = 0;
    const lockedRes = await ensureDrawingPromptStock(
      {
        fetchImpl: async () => {
          fetchCount++;
          return new Response("ok", { status: 200 });
        },
        sleep: async () => {},
      },
      mockAiConfig,
      db
    );
    expect(lockedRes.lockAcquired).toBe(false);
    expect(fetchCount).toBe(0);

    // Hapus lock lalu uji saat AI error 503 -> fallback bank tetap tersedia
    await db.execute("DELETE FROM question_gen_locks WHERE mode = 'gambar'");
    const downRes = await ensureDrawingPromptStock(
      {
        fetchImpl: async () => new Response("down", { status: 503 }),
        sleep: async () => {},
      },
      mockAiConfig,
      db
    );
    expect(downRes.lockAcquired).toBe(true);
    expect(downRes.aiInserted).toBe(0);
    expect(downRes.statsAfter.unusedCount).toBeGreaterThanOrEqual(40);
  });

  it("never repeats words across consecutive Tebak Gambar sessions while unused prompts exist", async () => {
    const { user1, user2 } = await seedTestUsers(db);
    // Hanya masukkan 4 kata supaya dalam 2 sesi (2 ronde x 2 sesi = 4 kata) semua terpilih tanpa ulang
    await db.execute(
      "INSERT INTO drawing_prompts (category, word, normalized_word, source) VALUES ('Benda', 'Kursi', 'kursi', 'ai')"
    );
    await db.execute(
      "INSERT INTO drawing_prompts (category, word, normalized_word, source) VALUES ('Benda', 'Meja', 'meja', 'ai')"
    );
    await db.execute(
      "INSERT INTO drawing_prompts (category, word, normalized_word, source) VALUES ('Hewan', 'Rusa', 'rusa', 'ai')"
    );
    await db.execute(
      "INSERT INTO drawing_prompts (category, word, normalized_word, source) VALUES ('Alam & Tempat', 'Danau', 'danau', 'ai')"
    );

    const c1 = `session=${await createSessionToken({ userId: user1.id, nickname: user1.nickname })}`;
    const c2 = `session=${await createSessionToken({ userId: user2.id, nickname: user2.nickname })}`;

    const seenWords = new Set<string>();

    for (let game = 0; game < 2; game++) {
      const s1 = await createSessionPost(
        authedRequest("http://localhost:3000/api/sessions", c1, "POST", { mode: "gambar" })
      );
      const { sessionId } = (await s1.json()) as { sessionId: number };
      await createSessionPost(
        authedRequest("http://localhost:3000/api/sessions", c2, "POST", { mode: "gambar" })
      );

      await readyPost(
        authedRequest(`http://localhost:3000/api/sessions/${sessionId}/ready`, c1, "POST", { ready: true }),
        { params: Promise.resolve({ id: String(sessionId) }) }
      );
      await readyPost(
        authedRequest(`http://localhost:3000/api/sessions/${sessionId}/ready`, c2, "POST", { ready: true }),
        { params: Promise.resolve({ id: String(sessionId) }) }
      );

      const roundsRows = await db.execute({
        sql: "SELECT word FROM drawing_rounds WHERE session_id = ?",
        args: [sessionId],
      });
      for (const r of roundsRows.rows) {
        const word = String(r.word);
        expect(seenWords.has(word)).toBe(false);
        seenWords.add(word);
      }

      const state = (await (
        await getSessionGet(
          authedRequest(`http://localhost:3000/api/sessions/${sessionId}`, c1),
          { params: Promise.resolve({ id: String(sessionId) }) }
        )
      ).json()) as SessionStateView;
      expect(state.session.status).toBe("playing");

      // Keluar agar bisa langsung memulai sesi ke-2
      await leavePost(
        authedRequest(`http://localhost:3000/api/sessions/${sessionId}/leave`, c1, "POST"),
        { params: Promise.resolve({ id: String(sessionId) }) }
      );
      await leavePost(
        authedRequest(`http://localhost:3000/api/sessions/${sessionId}/leave`, c2, "POST"),
        { params: Promise.resolve({ id: String(sessionId) }) }
      );
    }

    expect(seenWords.size).toBe(4);
  });
});
