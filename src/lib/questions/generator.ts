import type { Client } from "@libsql/client";
import { randomUUID } from "node:crypto";
import { db as defaultDb } from "@/lib/db";
import { callAiStructured, type AiRuntimeConfig } from "@/lib/ai";
import type { AiRuntimeDeps } from "@/lib/ai/types";
import {
  JUJUR_SESSION_SIZE,
  KENAL_SESSION_SIZE,
  QUESTION_BATCH_SIZE,
} from "@/lib/constants";
import { consumeRateLimit } from "@/lib/rate-limit";
import { seedFallbackQuestions } from "./seed-bank";
import {
  jujurBatchAiSchema,
  kenalBatchAiSchema,
  validateAndFilterQuestions,
  type QuestionMode,
  type ValidatedQuestionItem,
} from "./validator";

export { seedFallbackQuestions };

const LOCK_TTL_MS = 60_000;

export interface StockStats {
  unusedTotal: number;
  totalQuestions: number;
  byLevelUnused?: {
    level1: number;
    level2: number;
    level3: number;
  };
  needsRefill: boolean;
}

export async function getStockStats(
  mode: QuestionMode,
  client: Client = defaultDb
): Promise<StockStats> {
  const totalRes = await client.execute({
    sql: "SELECT COUNT(*) AS cnt FROM questions WHERE mode = ?",
    args: [mode],
  });
  const totalQuestions = Number(totalRes.rows[0]?.cnt ?? 0);

  const unusedRes = await client.execute({
    sql: `SELECT q.id, q.level
          FROM questions q
          WHERE q.mode = ?
            AND q.id NOT IN (SELECT DISTINCT question_id FROM session_questions)`,
    args: [mode],
  });

  const unusedTotal = unusedRes.rows.length;

  if (mode === "kenal") {
    return {
      unusedTotal,
      totalQuestions,
      needsRefill: unusedTotal < KENAL_SESSION_SIZE,
    };
  }

  let level1 = 0;
  let level2 = 0;
  let level3 = 0;
  for (const row of unusedRes.rows) {
    const lv = Number(row.level ?? 2);
    if (lv === 1) level1++;
    else if (lv === 2) level2++;
    else if (lv === 3) level3++;
  }

  const needsRefill =
    unusedTotal < JUJUR_SESSION_SIZE || level1 < 1 || level3 < 1;

  return {
    unusedTotal,
    totalQuestions,
    byLevelUnused: { level1, level2, level3 },
    needsRefill,
  };
}

async function acquireGenLock(
  client: Client,
  mode: QuestionMode,
  owner: string,
  nowMs = Date.now()
): Promise<boolean> {
  const nowIso = new Date(nowMs).toISOString();
  const lockUntilIso = new Date(nowMs + LOCK_TTL_MS).toISOString();

  const tx = await client.transaction("write");
  try {
    await tx.execute({
      sql: "DELETE FROM question_gen_locks WHERE mode = ? AND locked_until <= ?",
      args: [mode, nowIso],
    });

    const insertRes = await tx.execute({
      sql: "INSERT OR IGNORE INTO question_gen_locks (mode, locked_until, owner) VALUES (?, ?, ?)",
      args: [mode, lockUntilIso, owner],
    });
    await tx.commit();
    return insertRes.rowsAffected > 0;
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }
}

async function releaseGenLock(
  client: Client,
  mode: QuestionMode,
  owner: string
): Promise<void> {
  await client.execute({
    sql: "DELETE FROM question_gen_locks WHERE mode = ? AND owner = ?",
    args: [mode, owner],
  });
}

function buildQuestionPrompt(
  mode: QuestionMode,
  existingTexts: string[]
): { systemPrompt: string; userPrompt: string; geminiSchema: Record<string, unknown> } {
  const avoidSample = existingTexts.slice(-30);
  const avoidBlock =
    avoidSample.length > 0
      ? `\nHindari mengulang atau membuat variasi yang mirip dengan daftar soal berikut:\n${avoidSample
          .map((t, i) => `${i + 1}. ${t}`)
          .join("\n")}`
      : "";

  const safetyRules = `Aturan WAJIB:
- Bahasa Indonesia yang santai, hangat, dan akrab untuk pasangan muda.
- JANGAN memojokkan atau menyalahkan salah satu pihak.
- JANGAN mengungkit mantan, orang ketiga, atau perselingkuhan.
- JANGAN mengandung konten seksual eksplisit.
- JANGAN mengarang fakta spesifik (nama kota, pekerjaan, kejadian khusus, hewan peliharaan).
- Setiap soal unik dan tidak duplikat.`;

  if (mode === "kenal") {
    return {
      systemPrompt: `Kamu adalah pembuat soal permainan pasangan bernama "Seberapa Kenal".\n${safetyRules}\nBalas HANYA dengan JSON valid sesuai format.`,
      userPrompt: `Buat tepat ${QUESTION_BATCH_SIZE} soal pilihan ganda mode "kenal" untuk mengetahui kebiasaan, selera, dan hal ringan sehari-hari pasangan.\nSetiap soal harus punya tepat 4 opsi jawaban yang unik, masuk akal, dan tidak tumpang tindih.\nFormat JSON: {"questions": [{"text": "...", "options": ["opsi 1", "opsi 2", "opsi 3", "opsi 4"]}]}${avoidBlock}`,
      geminiSchema: {
        type: "OBJECT",
        properties: {
          questions: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                text: { type: "STRING" },
                options: {
                  type: "ARRAY",
                  items: { type: "STRING" },
                },
              },
              required: ["text", "options"],
            },
          },
        },
        required: ["questions"],
      },
    };
  }

  return {
    systemPrompt: `Kamu adalah pembuat pertanyaan terbuka permainan pasangan bernama "Kotak Jujur".\n${safetyRules}\nBalas HANYA dengan JSON valid sesuai format.`,
    userPrompt: `Buat tepat ${QUESTION_BATCH_SIZE} pertanyaan terbuka mode "jujur" dengan tingkat kedalaman bertahap:\n- sekitar 7 soal level 1 (ringan, hangat, menyenangkan)\n- sekitar 7 soal level 2 (refleksi komunikasi dan kebutuhan tanpa menghakimi)\n- sekitar 6 soal level 3 (mendalam, harapan, dan rasa aman hubungan)\nFormat JSON: {"questions": [{"text": "...", "level": 1}]}${avoidBlock}`,
    geminiSchema: {
      type: "OBJECT",
      properties: {
        questions: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              text: { type: "STRING" },
              level: { type: "INTEGER" },
            },
            required: ["text", "level"],
          },
        },
      },
      required: ["questions"],
    },
  };
}

async function insertValidatedQuestions(
  client: Client,
  items: ValidatedQuestionItem[],
  source: "ai" | "seed"
): Promise<number> {
  let inserted = 0;
  for (const item of items) {
    const res = await client.execute({
      sql: `INSERT OR IGNORE INTO questions (mode, text, options, level, normalized_text, source)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [
        item.mode,
        item.text,
        item.options ? JSON.stringify(item.options) : null,
        item.level,
        item.normalizedText,
        source,
      ],
    });
    if (res.rowsAffected > 0) inserted++;
  }
  return inserted;
}

export interface GenerateBatchResult {
  generated: boolean;
  insertedCount: number;
  rejectedCount: number;
  provider?: string;
  model?: string;
  error?: string;
}

export async function generateQuestionBatchWithAi(
  mode: QuestionMode,
  deps: AiRuntimeDeps = {},
  configOverride?: AiRuntimeConfig,
  client: Client = defaultDb
): Promise<GenerateBatchResult> {
  const existingRes = await client.execute({
    sql: "SELECT text FROM questions WHERE mode = ? ORDER BY id ASC",
    args: [mode],
  });
  const existingTexts = existingRes.rows.map((r) => String(r.text));

  const { systemPrompt, userPrompt, geminiSchema } = buildQuestionPrompt(
    mode,
    existingTexts
  );

  if (mode === "kenal") {
    const aiRes = await callAiStructured(
      {
        task: "question_generation",
        schema: kenalBatchAiSchema,
        systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
        temperature: 0.7,
        maxOutputTokens: 4096,
        geminiResponseSchema: geminiSchema,
      },
      deps,
      configOverride
    );

    if (!aiRes.ok) {
      return {
        generated: false,
        insertedCount: 0,
        rejectedCount: 0,
        error: aiRes.message,
      };
    }

    const { accepted, rejectedCount } = validateAndFilterQuestions(
      "kenal",
      aiRes.data.questions,
      existingTexts
    );
    const insertedCount = await insertValidatedQuestions(client, accepted, "ai");

    return {
      generated: true,
      insertedCount,
      rejectedCount,
      provider: aiRes.provider,
      model: aiRes.model,
    };
  }

  const aiRes = await callAiStructured(
    {
      task: "question_generation",
      schema: jujurBatchAiSchema,
      systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
      temperature: 0.7,
      maxOutputTokens: 4096,
      geminiResponseSchema: geminiSchema,
    },
    deps,
    configOverride
  );

  if (!aiRes.ok) {
    return {
      generated: false,
      insertedCount: 0,
      rejectedCount: 0,
      error: aiRes.message,
    };
  }

  const { accepted, rejectedCount } = validateAndFilterQuestions(
    "jujur",
    aiRes.data.questions,
    existingTexts
  );
  const insertedCount = await insertValidatedQuestions(client, accepted, "ai");

  return {
    generated: true,
    insertedCount,
    rejectedCount,
    provider: aiRes.provider,
    model: aiRes.model,
  };
}

export interface EnsureStockResult {
  statsBefore: StockStats;
  statsAfter: StockStats;
  attemptedAi: boolean;
  lockAcquired: boolean;
  seededFallback: number;
  aiInserted: number;
}

/**
 * Memastikan stok soal tersedia sebelum sesi dimulai.
 * Jika stok belum dimainkan kurang dari satu sesi, mencoba generate dengan lock DB
 * agar dua request bersamaan tidak membuat stok ganda. Jika AI gagal/mati, fallback bank tetap menjamin game berjalan.
 */
export async function ensureQuestionStock(
  mode: QuestionMode,
  deps: AiRuntimeDeps = {},
  configOverride?: AiRuntimeConfig,
  client: Client = defaultDb
): Promise<EnsureStockResult> {
  const statsBefore = await getStockStats(mode, client);
  if (!statsBefore.needsRefill) {
    return {
      statsBefore,
      statsAfter: statsBefore,
      attemptedAi: false,
      lockAcquired: false,
      seededFallback: 0,
      aiInserted: 0,
    };
  }

  const owner = randomUUID();
  const nowMs = deps.now ? deps.now() : Date.now();
  const lockAcquired = await acquireGenLock(client, mode, owner, nowMs);

  if (!lockAcquired) {
    // Request lain sedang generate; tunggu sebentar tidak perlu dobel panggilan AI
    const statsAfter = await getStockStats(mode, client);
    return {
      statsBefore,
      statsAfter,
      attemptedAi: false,
      lockAcquired: false,
      seededFallback: 0,
      aiInserted: 0,
    };
  }

  let seededFallback = 0;
  let aiInserted = 0;
  let attemptedAi = false;

  try {
    // Pastikan soal cadangan ada jika database masih kosong/minim
    const seedRes = await seedFallbackQuestions(client);
    seededFallback =
      mode === "kenal" ? seedRes.insertedKenal : seedRes.insertedJujur;

    const afterSeedStats = await getStockStats(mode, client);
    if (afterSeedStats.needsRefill) {
      const rate = await consumeRateLimit(
        `qgen:${mode}`,
        6,
        3600,
        client,
        nowMs
      );
      if (rate.allowed) {
        attemptedAi = true;
        const aiResult = await generateQuestionBatchWithAi(
          mode,
          deps,
          configOverride,
          client
        );
        aiInserted = aiResult.insertedCount;
      }
    }
  } finally {
    await releaseGenLock(client, mode, owner);
  }

  const statsAfter = await getStockStats(mode, client);
  return {
    statsBefore,
    statsAfter,
    attemptedAi,
    lockAcquired: true,
    seededFallback,
    aiInserted,
  };
}
