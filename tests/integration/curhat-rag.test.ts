import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { createTestDb, seedTestUsers } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import { createSessionToken } from "@/lib/session-token";
import { seedFallbackQuestions } from "@/lib/questions/seed-bank";
import { retrieveOpenFactsForUser } from "@/lib/curhat/retrieval";
import { runCurhatTurn } from "@/lib/curhat/service";
import type { AiRuntimeConfig } from "@/lib/ai";
import { POST as consentPost } from "@/app/api/user/ai-consent/route";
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
  let c1: string;
  const originalSecret = process.env.SESSION_SECRET;

  beforeEach(async () => {
    process.env.SESSION_SECRET = "curhat-integration-test-secret-32chars";
    db = await createTestDb();
    const seeded = await seedTestUsers(db);
    u1 = seeded.user1;
    u2 = seeded.user2;
    await seedFallbackQuestions(db);

    const t1 = await createSessionToken({
      userId: u1.id,
      nickname: u1.nickname,
    });
    c1 = `session=${t1}`;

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

  it("excludes all answers by default (ai_consent=0) and respects per-user consent + open-only + non-skipped rules", async () => {
    // Default kedua user ai_consent = 0 -> 0 fakta
    const defaultFacts = await retrieveOpenFactsForUser({
      userId: u1.id,
      query: "capek kerja ngobrol",
      client: db,
    });
    expect(defaultFacts).toHaveLength(0);

    // Aktifkan consent hanya untuk u1 lewat API
    const toggleRes = await consentPost(
      new Request("http://localhost:3000/api/user/ai-consent", {
        method: "POST",
        headers: {
          cookie: c1,
          host: "localhost:3000",
          origin: "http://localhost:3000",
          "content-type": "application/json",
        },
        body: JSON.stringify({ aiConsent: true }),
      })
    );
    expect(toggleRes.status).toBe(200);

    // Sekarang hanya jawaban u1 di Q1 yang boleh masuk; jawaban u2 tetap ditolak!
    const u1OnlyFacts = await retrieveOpenFactsForUser({
      userId: u1.id,
      query: "capek kerja ngobrol",
      client: db,
    });
    expect(u1OnlyFacts).toHaveLength(1);
    expect(u1OnlyFacts[0].respondentUserId).toBe(u1.id);

    // Aktifkan consent u2 juga -> hanya Q1 kedua user yang masuk; Q2 (unrevealed) dan Q3 (skipped) TETAP dilarang!
    await db.execute({
      sql: "UPDATE users SET ai_consent = 1 WHERE id = ?",
      args: [u2.id],
    });
    const bothFacts = await retrieveOpenFactsForUser({
      userId: u1.id,
      query: "capek kerja rahasia",
      client: db,
    });
    expect(bothFacts).toHaveLength(2);
    const joined = JSON.stringify(bothFacts);
    expect(joined).not.toContain("RAHASIA_BELUM_TERBUKA");
    expect(joined).not.toContain("RAHASIA_SOAL_DISKIP");
  });

  it("rejects hallucinated fact IDs, never sends curhat to Gemini, and never stores curhat text in DB", async () => {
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

    const secretCurhatText = "CURHAT_PRIBADI_TIDAK_BOLEH_DISIMPAN_99182";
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

    // Pastikan tidak ada teks curhat di seluruh tabel database
    const tables = ["ai_usage", "ai_cooldowns", "answers", "rate_limits", "users", "sessions", "messages"];
    for (const tbl of tables) {
      const rows = await db.execute(`SELECT * FROM ${tbl}`);
      expect(JSON.stringify(rows.rows)).not.toContain(secretCurhatText);
    }
  });

  it("enforces mutual ai_chat_consent, prioritizes FTS/remembered chat with neighbors, and excludes deleted messages", async () => {
    setTestDbClient(db);

    const t2 = await createSessionToken({
      userId: u2.id,
      nickname: u2.nickname,
    });
    const c2 = `session=${t2}`;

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

    // Default kedua user ai_chat_consent = 0 -> 0 chat facts
    const noConsentFacts = await retrieveOpenFactsForUser({
      userId: u1.id,
      query: "lembur kantor",
      client: db,
    });
    expect(noConsentFacts.filter((f) => f.sourceType === "chat")).toHaveLength(0);

    // Aktifkan aiChatConsent hanya untuk u1 -> TETAP 0 chat facts (wajib berdua!)
    const u1ConsentRes = await consentPost(
      new Request("http://localhost:3000/api/user/ai-consent", {
        method: "POST",
        headers: {
          cookie: c1,
          host: "localhost:3000",
          origin: "http://localhost:3000",
          "content-type": "application/json",
        },
        body: JSON.stringify({ aiChatConsent: true }),
      })
    );
    expect(u1ConsentRes.status).toBe(200);

    const oneSidedFacts = await retrieveOpenFactsForUser({
      userId: u1.id,
      query: "lembur kantor",
      client: db,
    });
    expect(oneSidedFacts.filter((f) => f.sourceType === "chat")).toHaveLength(0);

    // Aktifkan aiChatConsent untuk u2 juga -> chat facts sekarang boleh masuk
    const u2ConsentRes = await consentPost(
      new Request("http://localhost:3000/api/user/ai-consent", {
        method: "POST",
        headers: {
          cookie: c2,
          host: "localhost:3000",
          origin: "http://localhost:3000",
          "content-type": "application/json",
        },
        body: JSON.stringify({ aiChatConsent: true }),
      })
    );
    expect(u2ConsentRes.status).toBe(200);

    const mutualFacts = await retrieveOpenFactsForUser({
      userId: u1.id,
      query: "lembur kantor",
      client: db,
    });
    const chatFacts = mutualFacts.filter((f) => f.sourceType === "chat");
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

    // Matikan consent u1 -> langsung berlaku pada request berikutnya
    await consentPost(
      new Request("http://localhost:3000/api/user/ai-consent", {
        method: "POST",
        headers: {
          cookie: c1,
          host: "localhost:3000",
          origin: "http://localhost:3000",
          "content-type": "application/json",
        },
        body: JSON.stringify({ aiChatConsent: false }),
      })
    );

    const revokedFacts = await retrieveOpenFactsForUser({
      userId: u1.id,
      query: "lembur kantor",
      client: db,
    });
    expect(revokedFacts.filter((f) => f.sourceType === "chat")).toHaveLength(0);
  });
});
