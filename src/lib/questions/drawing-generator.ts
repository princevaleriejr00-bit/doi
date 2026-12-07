import type { Client } from "@libsql/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db as defaultDb } from "@/lib/db";
import { callAiStructured, type AiRuntimeConfig } from "@/lib/ai";
import type { AiRuntimeDeps } from "@/lib/ai/types";
import {
  DRAWING_MIN_UNUSED_STOCK,
  DRAWING_PROMPT_BATCH_SIZE,
} from "@/lib/constants";
import { consumeRateLimit } from "@/lib/rate-limit";
import { normalizeGuessWord, seedDrawingPrompts } from "./drawing-bank";
import { acquireGenLock, releaseGenLock } from "./gen-lock";
import { diceBigramSimilarity } from "./normalize";
import { checkQuestionSafety } from "./validator";

const STANDARD_CATEGORIES = [
  "Makanan & Minuman",
  "Benda",
  "Hewan",
  "Alam & Tempat",
  "Aktivitas & Kendaraan",
] as const;

export const drawingPromptAiItemSchema = z.object({
  word: z.string().trim().min(2).max(40),
  category: z.string().trim().min(2).max(30),
});

export const drawingBatchAiSchema = z.object({
  prompts: z.array(drawingPromptAiItemSchema).min(3).max(30),
});

export interface DrawingStockStats {
  totalPrompts: number;
  usedCount: number;
  unusedCount: number;
  unusedAiCount: number;
  usedWords: string[];
  unusedWords: string[];
  needsRefill: boolean;
}

export interface DrawingPromptCandidate {
  word: string;
  category: string;
}

export interface ValidatedDrawingPrompt {
  word: string;
  normalizedWord: string;
  category: string;
}

function toCompactWord(normalized: string): string {
  return normalized.replace(/\s+/g, "");
}

function normalizeCategory(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes("makan") || lower.includes("minum")) {
    return "Makanan & Minuman";
  }
  if (lower.includes("hewan") || lower.includes("binatang")) {
    return "Hewan";
  }
  if (lower.includes("alam") || lower.includes("tempat") || lower.includes("cuaca")) {
    return "Alam & Tempat";
  }
  if (
    lower.includes("aktivitas") ||
    lower.includes("kendaraan") ||
    lower.includes("olahraga") ||
    lower.includes("kegiatan")
  ) {
    return "Aktivitas & Kendaraan";
  }
  if (lower.includes("benda") || lower.includes("barang") || lower.includes("alat")) {
    return "Benda";
  }
  return STANDARD_CATEGORIES[1];
}

function isDuplicateOrTooSimilarWord(
  norm: string,
  knownNormalized: string[]
): boolean {
  const compact = toCompactWord(norm);
  for (const existing of knownNormalized) {
    if (existing === norm) return true;
    if (toCompactWord(existing) === compact) return true;
    if (diceBigramSimilarity(norm, existing) >= 0.86) return true;
  }
  return false;
}

export function validateAndFilterDrawingPrompts(
  candidates: DrawingPromptCandidate[],
  existingWords: string[]
): {
  accepted: ValidatedDrawingPrompt[];
  rejectedCount: number;
} {
  const accepted: ValidatedDrawingPrompt[] = [];
  let rejectedCount = 0;

  const knownNormalized = existingWords
    .map((w) => normalizeGuessWord(w))
    .filter((w) => w.length > 0);

  for (const raw of candidates) {
    const word = raw.word.trim().replace(/\s+/g, " ");
    const norm = normalizeGuessWord(word);

    if (!norm || norm.length < 2 || word.length > 35) {
      rejectedCount++;
      continue;
    }

    // Pastikan bukan kalimat panjang atau mengandung angka
    const wordParts = norm.split(" ").filter(Boolean);
    if (wordParts.length > 3 || /\d/.test(norm)) {
      rejectedCount++;
      continue;
    }

    if (!checkQuestionSafety(word).safe) {
      rejectedCount++;
      continue;
    }

    if (isDuplicateOrTooSimilarWord(norm, knownNormalized)) {
      rejectedCount++;
      continue;
    }

    knownNormalized.push(norm);
    accepted.push({
      word,
      normalizedWord: norm,
      category: normalizeCategory(raw.category),
    });
  }

  return { accepted, rejectedCount };
}

/**
 * Mengecek kata mana yang sudah pernah dipakai bermain di `drawing_rounds`
 * dan kata mana yang masih belum dipakai di `drawing_prompts`.
 */
export async function getDrawingStockStats(
  client: Client = defaultDb
): Promise<DrawingStockStats> {
  const [promptsRes, roundsRes] = await Promise.all([
    client.execute(
      `SELECT id, word, normalized_word, COALESCE(source, 'seed') AS source
       FROM drawing_prompts
       ORDER BY id ASC`
    ),
    client.execute(
      `SELECT DISTINCT prompt_id, word
       FROM drawing_rounds`
    ),
  ]);

  const usedPromptIds = new Set<number>();
  const usedNormalized = new Set<string>();
  const usedCompact = new Set<string>();
  const usedWordsSet = new Set<string>();

  for (const row of roundsRes.rows) {
    if (row.prompt_id !== null) {
      usedPromptIds.add(Number(row.prompt_id));
    }
    const rawWord = String(row.word ?? "").trim();
    const norm = normalizeGuessWord(rawWord);
    if (norm) {
      usedNormalized.add(norm);
      usedCompact.add(toCompactWord(norm));
    }
    if (rawWord) {
      usedWordsSet.add(rawWord);
    }
  }

  const unusedWords: string[] = [];
  let usedCount = 0;
  let unusedAiCount = 0;

  for (const row of promptsRes.rows) {
    const id = Number(row.id);
    const word = String(row.word);
    const norm = row.normalized_word
      ? String(row.normalized_word)
      : normalizeGuessWord(word);
    const source = String(row.source ?? "seed");

    const isUsed =
      usedPromptIds.has(id) ||
      usedNormalized.has(norm) ||
      usedCompact.has(toCompactWord(norm));

    if (isUsed) {
      usedCount++;
      usedWordsSet.add(word);
    } else {
      unusedWords.push(word);
      if (source === "ai") {
        unusedAiCount++;
      }
    }
  }

  const totalPrompts = promptsRes.rows.length;
  const unusedCount = unusedWords.length;
  const needsRefill = unusedCount < DRAWING_MIN_UNUSED_STOCK || unusedAiCount < 2;

  return {
    totalPrompts,
    usedCount,
    unusedCount,
    unusedAiCount,
    usedWords: Array.from(usedWordsSet),
    unusedWords,
    needsRefill,
  };
}

function buildDrawingPromptGenerationPrompt(
  usedWords: string[],
  unusedWords: string[]
): {
  systemPrompt: string;
  userPrompt: string;
  geminiSchema: Record<string, unknown>;
} {
  const usedSample = usedWords.slice(-80);
  const unusedSample = unusedWords.slice(-80);

  const usedBlock =
    usedSample.length > 0
      ? `\nKata yang SUDAH PERNAH DIPAKAI bermain (DILARANG KERAS mengulang atau membuat variasi mirip):\n- ${usedSample.join(", ")}`
      : "\n(Belum ada kata yang pernah dipakai bermain.)";

  const unusedBlock =
    unusedSample.length > 0
      ? `\nKata yang SUDAH ADA di stok belum terpakai (JANGAN dibuat lagi):\n- ${unusedSample.join(", ")}`
      : "";

  const systemPrompt = `Kamu adalah pembuat bank kata permainan papan tulis "Tebak Gambar" berbahasa Indonesia untuk dimainkan berdua oleh pasangan.
Aturan WAJIB:
- Setiap kata harus berupa objek nyata, makanan/minuman, hewan, tempat/alam, atau aktivitas visual yang MUDAH DIGAMBAR dengan kuas dan bentuk dasar (kotak, bulat, segitiga, garis) dalam 2 menit.
- Gunakan Bahasa Indonesia yang akrab & populer (1 sampai 3 kata maksimal, tanpa angka, tanpa kata abstrak yang mustahil digambar).
- DILARANG mengulang atau memodifikasi tipis kata yang sudah pernah dipakai maupun kata yang sudah ada di stok.
- DILARANG menyertakan kata sensitif, vulgar, atau orang ketiga/mantan.
- Balas HANYA dengan JSON valid sesuai format.`;

  const userPrompt = `Buat tepat ${DRAWING_PROMPT_BATCH_SIZE} kata/frasa BARU yang unik dan seru untuk digambar di mode Tebak Gambar.
Gunakan variasi merata dari 5 kategori berikut:
- Makanan & Minuman
- Benda
- Hewan
- Alam & Tempat
- Aktivitas & Kendaraan
${usedBlock}${unusedBlock}

Format JSON: {"prompts": [{"word": "...", "category": "Makanan & Minuman"}]}`;

  const geminiSchema = {
    type: "OBJECT",
    properties: {
      prompts: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            word: { type: "STRING" },
            category: { type: "STRING" },
          },
          required: ["word", "category"],
        },
      },
    },
    required: ["prompts"],
  };

  return { systemPrompt, userPrompt, geminiSchema };
}

export interface GenerateDrawingBatchResult {
  generated: boolean;
  insertedCount: number;
  rejectedCount: number;
  provider?: string;
  model?: string;
  error?: string;
}

/**
 * Mengecek kata yang pernah dipakai & belum dipakai, lalu meminta AI membuat
 * kata-kata baru yang unik dan menyimpannya ke `drawing_prompts` di database.
 */
export async function generateDrawingPromptBatchWithAi(
  deps: AiRuntimeDeps = {},
  configOverride?: AiRuntimeConfig,
  client: Client = defaultDb
): Promise<GenerateDrawingBatchResult> {
  const stats = await getDrawingStockStats(client);
  const allKnownWords = Array.from(
    new Set([...stats.usedWords, ...stats.unusedWords])
  );

  const { systemPrompt, userPrompt, geminiSchema } =
    buildDrawingPromptGenerationPrompt(stats.usedWords, stats.unusedWords);

  const aiRes = await callAiStructured(
    {
      task: "question_generation",
      schema: drawingBatchAiSchema,
      systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
      temperature: 0.75,
      maxOutputTokens: 2048,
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

  const { accepted, rejectedCount } = validateAndFilterDrawingPrompts(
    aiRes.data.prompts,
    allKnownWords
  );

  let insertedCount = 0;
  for (const item of accepted) {
    const res = await client.execute({
      sql: `INSERT OR IGNORE INTO drawing_prompts (category, word, normalized_word, source)
            VALUES (?, ?, ?, 'ai')`,
      args: [item.category, item.word, item.normalizedWord],
    });
    if (res.rowsAffected > 0) insertedCount++;
  }

  return {
    generated: true,
    insertedCount,
    rejectedCount,
    provider: aiRes.provider,
    model: aiRes.model,
  };
}

export interface EnsureDrawingStockResult {
  statsBefore: DrawingStockStats;
  statsAfter: DrawingStockStats;
  attemptedAi: boolean;
  lockAcquired: boolean;
  seededFallback: number;
  aiInserted: number;
}

/**
 * Memastikan stok kata Tebak Gambar selalu segar dan tidak mengulang kata yang pernah dipakai.
 * Mengambil lock DB agar request bersamaan tidak memanggil AI dua kali.
 */
export async function ensureDrawingPromptStock(
  deps: AiRuntimeDeps = {},
  configOverride?: AiRuntimeConfig,
  client: Client = defaultDb
): Promise<EnsureDrawingStockResult> {
  const statsBefore = await getDrawingStockStats(client);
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
  const lockAcquired = await acquireGenLock(client, "gambar", owner, nowMs);

  if (!lockAcquired) {
    const statsAfter = await getDrawingStockStats(client);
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
    if (statsBefore.totalPrompts === 0) {
      seededFallback = await seedDrawingPrompts(client);
    }

    const afterSeed = await getDrawingStockStats(client);
    if (afterSeed.needsRefill) {
      const rate = await consumeRateLimit(
        "qgen:gambar",
        12,
        3600,
        client,
        nowMs
      );
      if (rate.allowed) {
        attemptedAi = true;
        const aiResult = await generateDrawingPromptBatchWithAi(
          deps,
          configOverride,
          client
        );
        aiInserted = aiResult.insertedCount;
      }
    }

    const afterAi = await getDrawingStockStats(client);
    if (afterAi.unusedCount === 0) {
      seededFallback += await seedDrawingPrompts(client);
    }
  } finally {
    await releaseGenLock(client, "gambar", owner);
  }

  const statsAfter = await getDrawingStockStats(client);
  return {
    statsBefore,
    statsAfter,
    attemptedAi,
    lockAcquired: true,
    seededFallback,
    aiInserted,
  };
}
