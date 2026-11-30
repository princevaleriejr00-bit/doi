import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { createTestDb, seedTestUsers } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import { seedFallbackQuestions } from "@/lib/questions/seed-bank";
import { retrieveOpenFactsForUser } from "@/lib/curhat/retrieval";
import { runCurhatTurn } from "@/lib/curhat/service";
import type { AiRuntimeConfig } from "@/lib/ai";
import { createSessionToken } from "@/lib/session-token";
import { GET as curhatGet, DELETE as curhatDelete } from "@/app/api/curhat/route";
import {
  listCurhatMessages,
  clearCurhatMessages,
} from "@/lib/curhat/repository";
import {
  sendMessage as sendChatMessage,
  deleteMessage as deleteChatMessage,
  toggleRemembered as toggleChatRemembered,
} from "@/lib/chat/service";

const mockAiConfig: AiRuntimeConfig = {
  geminiKeys: [{ slot: 1, apiKey: "gem-never-use" }],
  geminiModels: ["gemini-2.5-flash"],
  openrouterKeys: [{ slot: 1, apiKey: "or-curhat-key" }],
  openrouterModels: ["openrouter/free"],
  timeoutMs: 5000,
};

describe("Curhat AI RAG, privacy, consent, and citation verification", () => {
  let db: Client;
  let u1: { id: number; nickname: string };
  let u2: { id: number; nickname: string };
  const originalSecret = process.env.SESSION_SECRET;

  beforeEach(async () => {
    process.env.SESSION_SECRET = "curhat-integration-test-secret-32chars";
    db = await createTestDb();
    const seeded = await seedTestUsers(db);
    u1 = seeded.user1;
    u2 = seeded.user2;
    await seedFallbackQuestions(db);

    // Buat 1 sesi dengan 3 soal:
    // Q1: terbuka (2 jawaban, skipped=0) -> mode kenal / jujur
    // Q2: belum terbuka (baru 1 jawaban u2, skipped=0)
    // Q3: skipped=1 (1 jawaban u2, skipped=1)
    await db.execute(
      "INSERT INTO sessions (id, mode, status, current_position) VALUES (1, 'jujur', 'playing', 2)"
    );
    const qs = await db.execute(
      "SELECT id FROM questions WHERE mode = 'jujur' ORDER BY id ASC LIMIT 3"
    );
    const q1 = Number(qs.rows[0].id);
    const q2 = Number(qs.rows[1].id);
    const q3 = Number(qs.rows[2].id);

    await db.execute({
      sql: "INSERT INTO session_questions (session_id, question_id, position, skipped) VALUES (1, ?, 0, 0)",
      args: [q1],
    });
    await db.execute({
      sql: "INSERT INTO session_questions (session_id, question_id, position, skipped) VALUES (1, ?, 1, 0)",
      args: [q2],
    });
    await db.execute({
      sql: "INSERT INTO session_questions (session_id, question_id, position, skipped) VALUES (1, ?, 2, 1)",
      args: [q3],
    });

    // Q1 terbuka oleh kedua pemain
    await db.execute({
      sql: "INSERT INTO answers (session_id, question_id, user_id, answer) VALUES (1, ?, ?, ?)",
      args: [q1, u1.id, "Aku pengin kita lebih sering ngobrol santai sore hari"],
    });
    await db.execute({
      sql: "INSERT INTO answers (session_id, question_id, user_id, answer) VALUES (1, ?, ?, ?)",
      args: [q1, u2.id, "Aku butuh dipeluk dulu kalau lagi capek kerja"],
    });

    // Q2 hanya dijawab u2 (BELUM terbuka!)
    await db.execute({
      sql: "INSERT INTO answers (session_id, question_id, user_id, answer) VALUES (1, ?, ?, ?)",
      args: [q2, u2.id, "RAHASIA_BELUM_TERBUKA"],
    });

    // Q3 di-skip meski u2 sudah jawab
    await db.execute({
      sql: "INSERT INTO answers (session_id, question_id, user_id, answer) VALUES (1, ?, ?, ?)",
      args: [q3, u2.id, "RAHASIA_SOAL_DISKIP"],
    });
  });

  afterEach(() => {
    setTestDbClient(null);
    db.close();
    process.env.SESSION_SECRET = originalSecret;
  });

  it("automatically allows open non-skipped game answers without consent toggle while keeping unrevealed and skipped answers secret", async () => {
    // Kedua user tetap mendapat fakta Q1 yang sudah terbuka berdua tanpa perlu toggle ai_consent
    const facts = await retrieveOpenFactsForUser({
      userId: u1.id,
      query: "capek kerja rahasia",
      client: db,
    });
    expect(facts).toHaveLength(2);
    const joined = JSON.stringify(facts);
    expect(joined).toContain("ngobrol santai sore hari");
    expect(joined).toContain("dipeluk dulu kalau lagi capek kerja");
    // Q2 (belum terbuka) & Q3 (skipped) TETAP tidak pernah bocor
    expect(joined).not.toContain("RAHASIA_BELUM_TERBUKA");
    expect(joined).not.toContain("RAHASIA_SOAL_DISKIP");
  });

  it("rejects hallucinated fact IDs, never sends curhat to Gemini, and saves curhat privately per user only in curhat_messages", async () => {
    setTestDbClient(db);
    await db.execute("UPDATE users SET ai_consent = 1");

    let calledUrl = "";
    let sentBody = "";

    const mockFetch: typeof fetch = async (input, init) => {
      calledUrl = String(input);
      sentBody = String(init?.body ?? "");

      // Model mencoba mengembalikan 1 ID valid dan 1 ID halusinasi palsu
      const validFacts = await retrieveOpenFactsForUser({
        userId: u1.id,
        query: "capek",
        client: db,
      });
      const partnerFact = validFacts.find((f) => f.respondentUserId === u2.id)!;

      return new Response(
        JSON.stringify({
          model: "nvidia/nemotron-3-super-120b-a12b:free",
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply: "Pelan-pelan ya, dia sempat cerita butuh dipeluk saat capek.",
                  used_fact_ids: [partnerFact.factId, "F-PALSU-999-999"],
                }),
              },
            },
          ],
        }),
        { status: 200 }
      );
    };

    const secretCurhatText = "CURHAT_PRIBADI_HARUS_DISIMPAN_PRIVAT_99182";
    const turn = await runCurhatTurn({
      userId: u1.id,
      userNickname: u1.nickname,
      messages: [{ role: "user", content: secretCurhatText }],
      actionMode: "chat",
      deps: { fetchImpl: mockFetch, sleep: async () => {} },
      configOverride: mockAiConfig,
      client: db,
    });

    expect(turn.ok).toBe(true);
    if (turn.ok) {
      // ID palsu harus ditolak; hanya 1 citation asli dari DB yang tampil
      expect(turn.citations).toHaveLength(1);
      expect(turn.citations[0].answerText).toBe(
        "Aku butuh dipeluk dulu kalau lagi capek kerja"
      );
      expect(turn.isCrisisIntervention).toBe(false);
    }

    // Pastikan hanya ke OpenRouter dengan data_collection: deny
    expect(calledUrl).toContain("openrouter.ai");
    expect(calledUrl).not.toContain("googleapis");
    const parsedReq = JSON.parse(sentBody);
    expect(parsedReq.provider).toEqual({
      data_collection: "deny",
      allow_fallbacks: true,
    });
    expect(sentBody).not.toContain("RAHASIA_BELUM_TERBUKA");
    expect(sentBody).not.toContain("RAHASIA_SOAL_DISKIP");

    // Curhat user + balasan AI & sitasi tersimpan di curhat_messages milik u1
    const u1History = await listCurhatMessages(u1.id, 50, db);
    expect(u1History).toHaveLength(2);
    expect(u1History[0]).toMatchObject({ role: "user", content: secretCurhatText });
    expect(u1History[1]).toMatchObject({
      role: "assistant",
      content: "Pelan-pelan ya, dia sempat cerita butuh dipeluk saat capek.",
      isCrisisIntervention: false,
      isDraft: false,
    });
    expect(u1History[1].citations).toHaveLength(1);

    // Isolasi ketat: u2 tidak bisa melihat curhat u1 melalui history maupun RAG
    const u2History = await listCurhatMessages(u2.id, 50, db);
    expect(u2History).toHaveLength(0);
    const u2Facts = await retrieveOpenFactsForUser({
      userId: u2.id,
      query: secretCurhatText,
      client: db,
    });
    expect(JSON.stringify(u2Facts)).not.toContain(secretCurhatText);

    // Pastikan tidak ada teks curhat bocor ke tabel lain (chat berdua, game, usage)
    const tables = ["ai_usage", "ai_cooldowns", "answers", "rate_limits", "users", "sessions", "messages"];
    for (const tbl of tables) {
      const rows = await db.execute(`SELECT * FROM ${tbl}`);
      expect(JSON.stringify(rows.rows)).not.toContain(secretCurhatText);
    }

    // Uji API GET & DELETE /api/curhat dengan isolasi user + CSRF check
    const c1 = `session=${await createSessionToken({ userId: u1.id, nickname: u1.nickname })}`;
    const c2 = `session=${await createSessionToken({ userId: u2.id, nickname: u2.nickname })}`;

    const getU1Res = await curhatGet(
      new Request("http://localhost:3000/api/curhat", {
        headers: { host: "localhost:3000", cookie: c1 },
      })
    );
    expect(getU1Res.status).toBe(200);
    const getU1Json = await getU1Res.json();
    expect(getU1Json.history).toHaveLength(2);
    expect(getU1Json.history[0].content).toBe(secretCurhatText);

    const getU2Res = await curhatGet(
      new Request("http://localhost:3000/api/curhat", {
        headers: { host: "localhost:3000", cookie: c2 },
      })
    );
    const getU2Json = await getU2Res.json();
    expect(getU2Json.history).toHaveLength(0);

    // DELETE dengan origin asing ditolak CSRF 403
    const csrfDelRes = await curhatDelete(
      new Request("http://localhost:3000/api/curhat", {
        method: "DELETE",
        headers: {
          host: "localhost:3000",
          origin: "https://evil.example",
          cookie: c1,
        },
      })
    );
    expect(csrfDelRes.status).toBe(403);
    expect((await listCurhatMessages(u1.id, 50, db))).toHaveLength(2);

    // Simpan juga curhatan user bila AI sedang 503 agar tidak hilang
    const downRes = await runCurhatTurn({
      userId: u2.id,
      userNickname: u2.nickname,
      messages: [{ role: "user", content: "CURHAT_U2_SAAT_AI_MATI" }],
      actionMode: "chat",
      deps: {
        fetchImpl: async () => new Response("error", { status: 503 }),
        sleep: async () => {},
      },
      configOverride: mockAiConfig,
      client: db,
    });
    expect(downRes.ok).toBe(false);
    expect(await listCurhatMessages(u2.id, 50, db)).toHaveLength(1);

    // DELETE milik u1 menghapus curhat u1 saja tanpa menyentuh u2
    const delU1Res = await curhatDelete(
      new Request("http://localhost:3000/api/curhat", {
        method: "DELETE",
        headers: {
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: c1,
        },
      })
    );
    expect(delU1Res.status).toBe(200);
    expect(await listCurhatMessages(u1.id, 50, db)).toHaveLength(0);
    expect(await listCurhatMessages(u2.id, 50, db)).toHaveLength(1);

    await clearCurhatMessages(u2.id, db);
    expect(await listCurhatMessages(u2.id, 50, db)).toHaveLength(0);
  });

  it("prioritizes FTS/remembered chat with neighbors automatically without consent toggle and excludes deleted messages", async () => {
    setTestDbClient(db);

    // Buat beberapa pesan chat
    const r1 = await sendChatMessage({
      senderId: u1.id,
      clientId: "cid-1",
      body: "Kamu udah makan siang belum hari ini?",
      client: db,
    });
    const r2 = await sendChatMessage({
      senderId: u2.id,
      clientId: "cid-2",
      body: "Belum nih, masih lembur di kantor sampai malam.",
      client: db,
    });
    const r3 = await sendChatMessage({
      senderId: u1.id,
      clientId: "cid-3",
      body: "Jangan lupa jaga kesehatan ya, nanti aku beliin teh hangat.",
      client: db,
    });
    const rDeleted = await sendChatMessage({
      senderId: u2.id,
      clientId: "cid-4",
      body: "RAHASIA_CHAT_DIHAPUS_LEMBUR",
      client: db,
    });
    if (!r1.ok || !r2.ok || !r3.ok || !rDeleted.ok) {
      throw new Error("Failed to seed chat messages");
    }
    const m1 = r1.message;
    const m2 = r2.message;
    const m3 = r3.message;
    const mDeleted = rDeleted.message;

    // Tandai m2 sebagai "Ingat ini" dan hapus mDeleted
    await toggleChatRemembered({
      messageId: m2.id,
      userId: u2.id,
      remembered: true,
      client: db,
    });
    await deleteChatMessage({
      messageId: mDeleted.id,
      userId: u2.id,
      client: db,
    });

    // Tanpa perlu toggle ai_chat_consent, pesan chat aktif langsung dapat diakses RAG
    const retrievedFacts = await retrieveOpenFactsForUser({
      userId: u1.id,
      query: "lembur kantor",
      client: db,
    });
    const chatFacts = retrievedFacts.filter((f) => f.sourceType === "chat");
    expect(chatFacts.length).toBeGreaterThanOrEqual(2);
    expect(chatFacts.some((f) => f.messageId === m2.id && f.remembered === true)).toBe(true);
    // Pesan tetangga (m1 / m3) ikut terbawa untuk menjaga konteks
    expect(
      chatFacts.some((f) => f.messageId === m1.id || f.messageId === m3.id)
    ).toBe(true);
    // Pesan yang sudah dihapus tidak pernah muncul (baik via FTS5 maupun fallback)
    expect(JSON.stringify(chatFacts)).not.toContain("RAHASIA_CHAT_DIHAPUS_LEMBUR");
    expect(chatFacts.some((f) => f.messageId === mDeleted.id)).toBe(false);

    // Uji runCurhatTurn dengan sitasi chat + tolak factId chat fiktif
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          model: "nvidia/nemotron-3-super-120b-a12b:free",
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply: "Kelihatannya dia lagi capek karena lembur di kantor.",
                  used_fact_ids: [`chat:${m2.id}`, "chat:999999"],
                }),
              },
            },
          ],
        }),
        { status: 200 }
      );

    const turn = await runCurhatTurn({
      userId: u1.id,
      userNickname: u1.nickname,
      messages: [{ role: "user", content: "Kenapa dia belakangan sibuk terus ya?" }],
      actionMode: "chat",
      deps: { fetchImpl: mockFetch, sleep: async () => {} },
      configOverride: mockAiConfig,
      client: db,
    });

    expect(turn.ok).toBe(true);
    if (turn.ok) {
      expect(turn.citations).toHaveLength(1);
      expect(turn.citations[0].factId).toBe(`chat:${m2.id}`);
      expect(turn.citations[0].sourceType).toBe("chat");
      expect(turn.citations[0].answerText).toContain("lembur di kantor");
    }
  });
});
