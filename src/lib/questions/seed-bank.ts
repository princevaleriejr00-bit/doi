import type { Client } from "@libsql/client";
import {
  FALLBACK_JUJUR_QUESTIONS,
  FALLBACK_KENAL_QUESTIONS,
} from "./fallback-bank";
import { normalizeQuestionText } from "./normalize";
import { seedDrawingPrompts } from "./drawing-bank";

export async function seedFallbackQuestions(
  client: Client
): Promise<{
  insertedKenal: number;
  insertedJujur: number;
  insertedGambar: number;
}> {
  const existingRes = await client.execute(
    "SELECT mode, text, normalized_text FROM questions"
  );
  const existingNormalized = new Set<string>();
  for (const row of existingRes.rows) {
    const mode = String(row.mode);
    const norm = row.normalized_text
      ? String(row.normalized_text)
      : normalizeQuestionText(String(row.text));
    existingNormalized.add(`${mode}:${norm}`);
  }

  let insertedKenal = 0;
  for (const q of FALLBACK_KENAL_QUESTIONS) {
    const norm = normalizeQuestionText(q.text);
    const key = `kenal:${norm}`;
    if (existingNormalized.has(key)) continue;

    const res = await client.execute({
      sql: `INSERT OR IGNORE INTO questions (mode, text, options, level, normalized_text, source)
            VALUES ('kenal', ?, ?, NULL, ?, 'seed')`,
      args: [q.text.trim(), JSON.stringify(q.options), norm],
    });
    if (res.rowsAffected > 0) {
      insertedKenal++;
      existingNormalized.add(key);
    }
  }

  let insertedJujur = 0;
  for (const q of FALLBACK_JUJUR_QUESTIONS) {
    const norm = normalizeQuestionText(q.text);
    const key = `jujur:${norm}`;
    if (existingNormalized.has(key)) continue;

    const res = await client.execute({
      sql: `INSERT OR IGNORE INTO questions (mode, text, options, level, normalized_text, source)
            VALUES ('jujur', ?, NULL, ?, ?, 'seed')`,
      args: [q.text.trim(), q.level, norm],
    });
    if (res.rowsAffected > 0) {
      insertedJujur++;
      existingNormalized.add(key);
    }
  }

  let insertedGambar = 0;
  try {
    insertedGambar = await seedDrawingPrompts(client);
  } catch {
    // Abaikan jika dipanggil pada skema sebelum migrasi v006
  }

  return { insertedKenal, insertedJujur, insertedGambar };
}
