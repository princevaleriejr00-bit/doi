import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { createTestDb } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import type { AiRuntimeConfig } from "@/lib/ai";
import {
  ensureQuestionStock,
  generateQuestionBatchWithAi,
  getStockStats,
  seedFallbackQuestions,
} from "@/lib/questions/generator";

const mockAiConfig: AiRuntimeConfig = {
  geminiKeys: [{ slot: 1, apiKey: "gem-test-key" }],
  geminiModels: ["gemini-2.5-flash"],
  openrouterKeys: [{ slot: 1, apiKey: "or-test-key" }],
  openrouterModels: ["openrouter/free"],
  timeoutMs: 5000,
};

const TOPICS = [
  "makanan pedas saat hujan sore",
  "film komedi di bioskop malam minggu",
  "lagu favorit waktu menyetir jauh",
  "kebiasaan bangun pagi di hari libur",
  "hadiah kejutan ulang tahun sederhana",
  "tempat nongkrong kopi pinggir jalan",
  "olahraga ringan yang paling disukai",
  "warna baju andalan buat kencan",
  "cara meredakan capek setelah bekerja",
  "cemilan manis tengah malam di kamar",
  "destinasi alam pegunungan atau pantai",
  "buku atau podcast sebelum tidur",
  "kebiasaan membalas pesan singkat",
  "menu makan siang di kantor atau kampus",
  "gaya berfoto saat jalan bersama",
  "kegiatan hari minggu tanpa gawai",
  "minuman segar setelah jalan kaki",
  "cara menunjukkan rasa sayang diam-diam",
  "transportasi umum favorit saat pergi",
  "rencana liburan panjang tahun depan",
];

function makeFakeKenalBatch(count: number) {
  return Array.from({ length: count }, (_, idx) => {
    const topic = TOPICS[idx % TOPICS.length];
    return {
      text: `Apa pilihan yang paling cocok buat kamu soal ${topic}?`,
      options: [
        `Sangat suka ${idx + 1}`,
        `Biasa saja ${idx + 1}`,
        `Kadang-kadang ${idx + 1}`,
        `Jarang banget ${idx + 1}`,
      ],
    };
  });
}

describe("question generator & stock locking integration", () => {
  let db: Client;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(() => {
    setTestDbClient(null);
    db.close();
  });

  it("seeds fallback questions idempotently (>= 30 per mode)", async () => {
    const first = await seedFallbackQuestions(db);
    expect(first.insertedKenal).toBeGreaterThanOrEqual(30);
    expect(first.insertedJujur).toBeGreaterThanOrEqual(30);

    const second = await seedFallbackQuestions(db);
    expect(second.insertedKenal).toBe(0);
    expect(second.insertedJujur).toBe(0);

    const statsKenal = await getStockStats("kenal", db);
    const statsJujur = await getStockStats("jujur", db);
    expect(statsKenal.unusedTotal).toBeGreaterThanOrEqual(30);
    expect(statsJujur.unusedTotal).toBeGreaterThanOrEqual(30);
  });

  it("generates a 20-question AI batch, validates, and saves to Turso", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          modelVersion: "gemini-2.5-flash",
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      questions: makeFakeKenalBatch(20),
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );

    const res = await generateQuestionBatchWithAi(
      "kenal",
      { fetchImpl: mockFetch, sleep: async () => {} },
      mockAiConfig,
      db
    );

    expect(res.generated).toBe(true);
    expect(res.insertedCount).toBe(20);
    expect(res.provider).toBe("gemini");
  });

  it("prevents concurrent duplicate generation with DB lock and works when AI is completely down", async () => {
    // Masukkan semua fallback dulu, lalu tandai hampir semuanya sudah dimainkan (sisa 2 < 10)
    await seedFallbackQuestions(db);
    await db.execute("INSERT INTO sessions (id, mode, status) VALUES (1, 'kenal', 'finished')");
    const allKenal = await db.execute(
      "SELECT id FROM questions WHERE mode = 'kenal' ORDER BY id ASC"
    );
    for (let i = 0; i < allKenal.rows.length - 2; i++) {
      await db.execute({
        sql: "INSERT INTO session_questions (session_id, question_id, position) VALUES (1, ?, ?)",
        args: [Number(allKenal.rows[i].id), i],
      });
    }

    let aiCalls = 0;
    let resolveGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      resolveGate = resolve;
    });

    const slowFetch: typeof fetch = async () => {
      aiCalls++;
      await gate;
      return new Response(
        JSON.stringify({
          modelVersion: "gemini-2.5-flash",
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      questions: makeFakeKenalBatch(20),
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

    const p1 = ensureQuestionStock(
      "kenal",
      { fetchImpl: slowFetch, sleep: async () => {} },
      mockAiConfig,
      db
    );
    // Beri jeda microtask agar p1 sempat mengunci DB
    await new Promise((r) => setTimeout(r, 20));
    const p2 = ensureQuestionStock(
      "kenal",
      { fetchImpl: slowFetch, sleep: async () => {} },
      mockAiConfig,
      db
    );

    const r2 = await p2;
    expect(r2.lockAcquired).toBe(false);
    expect(r2.attemptedAi).toBe(false);

    resolveGate();
    const r1 = await p1;
    expect(r1.lockAcquired).toBe(true);
    expect(r1.attemptedAi).toBe(true);
    expect(r1.aiInserted).toBe(20);
    expect(aiCalls).toBe(1);

    // Sekarang uji jika database baru & seluruh AI mati (503) -> fallback bank tetap terisi
    const dbOffline = await createTestDb();
    const downFetch: typeof fetch = async () =>
      new Response("down", { status: 503 });

    const offlineRes = await ensureQuestionStock(
      "jujur",
      { fetchImpl: downFetch, sleep: async () => {} },
      mockAiConfig,
      dbOffline
    );
    expect(offlineRes.seededFallback).toBeGreaterThanOrEqual(30);
    expect(offlineRes.statsAfter.unusedTotal).toBeGreaterThanOrEqual(30);
    dbOffline.close();
  });
});
