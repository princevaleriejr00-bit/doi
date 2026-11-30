import type { Client } from "@libsql/client";
import { db as defaultDb } from "@/lib/db";
import type { RetrievedFact } from "./types";

export const MAX_CONTEXT_FACTS = 8;

function resolveAnswerDisplay(
  mode: string,
  rawAnswer: string,
  optionsJson: string | null
): string {
  if (mode === "kenal" && optionsJson) {
    try {
      const parsed = JSON.parse(optionsJson) as unknown;
      if (Array.isArray(parsed)) {
        const idx = Number.parseInt(rawAnswer, 10);
        if (Number.isInteger(idx) && idx >= 0 && idx < parsed.length) {
          return String(parsed[idx]);
        }
      }
    } catch {
      return rawAnswer;
    }
  }
  return rawAnswer;
}

function buildFtsTerms(query: string): string | null {
  const words = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);

  const unique = Array.from(new Set(words)).slice(0, 6);
  if (unique.length === 0) return null;
  // Bungkus tiap kata dalam tanda kutip ganda agar aman dari operator sintaks FTS5
  return unique.map((w) => `"${w}"`).join(" OR ");
}

function extractLikeKeywords(query: string): string[] {
  const words = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);
  return Array.from(new Set(words)).slice(0, 4);
}

interface RawFactRow {
  session_id: unknown;
  question_id: unknown;
  mode: unknown;
  question_text: unknown;
  options: unknown;
  user_id: unknown;
  nickname: unknown;
  answer: unknown;
  created_at: unknown;
}

function mapRowsToFacts(
  rows: RawFactRow[],
  currentUserId: number
): RetrievedFact[] {
  return rows.map((row) => {
    const sessionId = Number(row.session_id);
    const questionId = Number(row.question_id);
    const userId = Number(row.user_id);
    const mode = String(row.mode) as "kenal" | "jujur";
    const optionsJson = row.options !== null ? String(row.options) : null;

    return {
      factId: `F-${sessionId}-${questionId}-${userId}`,
      sessionId,
      questionId,
      mode,
      questionText: String(row.question_text),
      respondentUserId: userId,
      respondentNickname: String(row.nickname),
      isCurrentUser: userId === currentUserId,
      answerText: resolveAnswerDisplay(mode, String(row.answer), optionsJson),
      createdAt: String(row.created_at),
    };
  });
}

/**
 * Mengambil maksimal 8 fakta dari jawaban game dengan syarat ketat:
 * 1. Soal tidak dilewati (sq.skipped = 0).
 * 2. Jawaban sudah terbuka (kedua pemain sudah menjawab soal tsb di sesi tsb).
 * 3. Pemilik jawaban mengaktifkan `users.ai_consent = 1`.
 */
export async function retrieveOpenFactsForUser(params: {
  userId: number;
  query: string;
  client?: Client;
}): Promise<RetrievedFact[]> {
  const client = params.client ?? defaultDb;
  const collected = new Map<string, RetrievedFact>();

  // Base WHERE wajib untuk privasi:
  // - sq.skipped = 0
  // - u.ai_consent = 1
  // - soal pada sesi tersebut punya tepat 2 jawaban
  const baseVisibilityCondition = `
    sq.skipped = 0
    AND u.ai_consent = 1
    AND (
      SELECT COUNT(*)
      FROM answers a2
      WHERE a2.session_id = a.session_id AND a2.question_id = a.question_id
    ) = 2
  `;

  // 1. Coba FTS5 search dulu
  const ftsQuery = buildFtsTerms(params.query);
  let ftsWorked = false;

  if (ftsQuery) {
    try {
      const ftsRes = await client.execute({
        sql: `SELECT a.session_id, a.question_id, q.mode, q.text AS question_text,
                     q.options, a.user_id, u.nickname, a.answer, a.created_at
              FROM answers_fts fts
              JOIN answers a ON a.rowid = fts.answer_rowid
              JOIN session_questions sq ON sq.session_id = a.session_id AND sq.question_id = a.question_id
              JOIN questions q ON q.id = a.question_id
              JOIN users u ON u.id = a.user_id
              WHERE answers_fts MATCH ?
                AND ${baseVisibilityCondition}
              ORDER BY bm25(answers_fts), a.created_at DESC
              LIMIT ?`,
        args: [ftsQuery, MAX_CONTEXT_FACTS],
      });
      ftsWorked = true;
      for (const fact of mapRowsToFacts(
        ftsRes.rows as unknown as RawFactRow[],
        params.userId
      )) {
        collected.set(fact.factId, fact);
      }
    } catch {
      ftsWorked = false;
    }
  }

  // 2. Fallback LIKE jika FTS5 tidak tersedia atau tidak dijalankan
  if (!ftsWorked) {
    const keywords = extractLikeKeywords(params.query);
    if (keywords.length > 0) {
      const likeClauses = keywords
        .map(() => "(LOWER(q.text) LIKE ? OR LOWER(a.answer) LIKE ?)")
        .join(" OR ");
      const likeArgs = keywords.flatMap((kw) => [`%${kw}%`, `%${kw}%`]);

      const likeRes = await client.execute({
        sql: `SELECT a.session_id, a.question_id, q.mode, q.text AS question_text,
                     q.options, a.user_id, u.nickname, a.answer, a.created_at
              FROM answers a
              JOIN session_questions sq ON sq.session_id = a.session_id AND sq.question_id = a.question_id
              JOIN questions q ON q.id = a.question_id
              JOIN users u ON u.id = a.user_id
              WHERE (${likeClauses})
                AND ${baseVisibilityCondition}
              ORDER BY a.created_at DESC
              LIMIT ?`,
        args: [...likeArgs, MAX_CONTEXT_FACTS],
      });

      for (const fact of mapRowsToFacts(
        likeRes.rows as unknown as RawFactRow[],
        params.userId
      )) {
        collected.set(fact.factId, fact);
      }
    }
  }

  // 3. Lengkapi dengan jawaban terbuka terbaru hingga maksimal 8 item
  if (collected.size < MAX_CONTEXT_FACTS) {
    const recentRes = await client.execute({
      sql: `SELECT a.session_id, a.question_id, q.mode, q.text AS question_text,
                   q.options, a.user_id, u.nickname, a.answer, a.created_at
            FROM answers a
            JOIN session_questions sq ON sq.session_id = a.session_id AND sq.question_id = a.question_id
            JOIN questions q ON q.id = a.question_id
            JOIN users u ON u.id = a.user_id
            WHERE ${baseVisibilityCondition}
            ORDER BY a.created_at DESC, a.session_id DESC
            LIMIT ?`,
      args: [MAX_CONTEXT_FACTS],
    });

    for (const fact of mapRowsToFacts(
      recentRes.rows as unknown as RawFactRow[],
      params.userId
    )) {
      if (collected.size >= MAX_CONTEXT_FACTS) break;
      if (!collected.has(fact.factId)) {
        collected.set(fact.factId, fact);
      }
    }
  }

  return Array.from(collected.values()).slice(0, MAX_CONTEXT_FACTS);
}
