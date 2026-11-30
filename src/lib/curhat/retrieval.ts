import type { Client } from "@libsql/client";
import { db as defaultDb } from "@/lib/db";
import type { RetrievedFact } from "./types";

export const MAX_CONTEXT_FACTS = 8;
export const MAX_CONTEXT_CHARS = 3600;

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

interface RawGameRow {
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

interface RawChatRow {
  id: unknown;
  sender_id: unknown;
  nickname: unknown;
  body: unknown;
  remembered: unknown;
  created_at: unknown;
}

function mapGameRowsToFacts(
  rows: RawGameRow[],
  currentUserId: number
): RetrievedFact[] {
  return rows.map((row) => {
    const sessionId = Number(row.session_id);
    const questionId = Number(row.question_id);
    const userId = Number(row.user_id);
    const mode = String(row.mode) as "kenal" | "jujur";
    const optionsJson = row.options !== null ? String(row.options) : null;

    return {
      factId: `game:${sessionId}-${questionId}-${userId}`,
      sourceType: "game",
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

function mapChatRowToFact(
  row: RawChatRow,
  currentUserId: number,
  isNeighborContext = false
): RetrievedFact {
  const messageId = Number(row.id);
  const senderId = Number(row.sender_id);
  return {
    factId: `chat:${messageId}`,
    sourceType: "chat",
    messageId,
    remembered: Number(row.remembered ?? 0) === 1,
    isNeighborContext,
    questionText: "Chat berdua",
    respondentUserId: senderId,
    respondentNickname: String(row.nickname),
    isCurrentUser: senderId === currentUserId,
    answerText: String(row.body),
    createdAt: String(row.created_at),
  };
}

/**
 * Mengecek apakah KEDUA pengguna telah mengaktifkan izin `ai_chat_consent`.
 * Chat milik berdua, jadi butuh consent kedua belah pihak.
 */
export async function hasMutualChatAiConsent(
  client: Client = defaultDb
): Promise<boolean> {
  const res = await client.execute(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN ai_chat_consent = 1 THEN 1 ELSE 0 END) AS consented
     FROM users`
  );
  const row = res.rows[0];
  const total = Number(row?.total ?? 0);
  const consented = Number(row?.consented ?? 0);
  return total >= 2 && consented === total;
}

async function retrieveGameFacts(params: {
  userId: number;
  query: string;
  limit: number;
  client: Client;
}): Promise<RetrievedFact[]> {
  const { client, limit } = params;
  const collected = new Map<string, RetrievedFact>();

  const baseVisibilityCondition = `
    sq.skipped = 0
    AND u.ai_consent = 1
    AND (
      SELECT COUNT(*)
      FROM answers a2
      WHERE a2.session_id = a.session_id AND a2.question_id = a.question_id
    ) = 2
  `;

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
        args: [ftsQuery, limit],
      });
      ftsWorked = true;
      for (const fact of mapGameRowsToFacts(
        ftsRes.rows as unknown as RawGameRow[],
        params.userId
      )) {
        collected.set(fact.factId, fact);
      }
    } catch {
      ftsWorked = false;
    }
  }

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
        args: [...likeArgs, limit],
      });

      for (const fact of mapGameRowsToFacts(
        likeRes.rows as unknown as RawGameRow[],
        params.userId
      )) {
        collected.set(fact.factId, fact);
      }
    }
  }

  if (collected.size < limit) {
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
      args: [limit],
    });

    for (const fact of mapGameRowsToFacts(
      recentRes.rows as unknown as RawGameRow[],
      params.userId
    )) {
      if (collected.size >= limit) break;
      if (!collected.has(fact.factId)) {
        collected.set(fact.factId, fact);
      }
    }
  }

  return Array.from(collected.values()).slice(0, limit);
}

async function retrievePrimaryChatMessages(params: {
  userId: number;
  query: string;
  limit: number;
  client: Client;
}): Promise<RetrievedFact[]> {
  const { client, limit } = params;
  const collected = new Map<number, RetrievedFact>();

  // 1. Pesan yang relevan via FTS5 (atau LIKE fallback)
  const ftsQuery = buildFtsTerms(params.query);
  let ftsWorked = false;
  if (ftsQuery) {
    try {
      const ftsRes = await client.execute({
        sql: `SELECT m.id, m.sender_id, u.nickname, m.body, m.remembered, m.created_at
              FROM messages_fts fts
              JOIN messages m ON m.id = fts.message_id
              JOIN users u ON u.id = m.sender_id
              WHERE messages_fts MATCH ?
                AND m.deleted_at IS NULL
              ORDER BY bm25(messages_fts), m.id DESC
              LIMIT ?`,
        args: [ftsQuery, limit],
      });
      ftsWorked = true;
      for (const row of ftsRes.rows as unknown as RawChatRow[]) {
        const fact = mapChatRowToFact(row, params.userId, false);
        collected.set(fact.messageId!, fact);
      }
    } catch {
      ftsWorked = false;
    }
  }

  if (!ftsWorked) {
    const keywords = extractLikeKeywords(params.query);
    if (keywords.length > 0) {
      const likeClauses = keywords.map(() => "LOWER(m.body) LIKE ?").join(" OR ");
      const likeArgs = keywords.map((kw) => `%${kw}%`);
      const likeRes = await client.execute({
        sql: `SELECT m.id, m.sender_id, u.nickname, m.body, m.remembered, m.created_at
              FROM messages m
              JOIN users u ON u.id = m.sender_id
              WHERE (${likeClauses})
                AND m.deleted_at IS NULL
              ORDER BY m.id DESC
              LIMIT ?`,
        args: [...likeArgs, limit],
      });
      for (const row of likeRes.rows as unknown as RawChatRow[]) {
        const fact = mapChatRowToFact(row, params.userId, false);
        collected.set(fact.messageId!, fact);
      }
    }
  }

  // 2. Pesan bertanda "Ingat ini"
  if (collected.size < limit) {
    const remRes = await client.execute({
      sql: `SELECT m.id, m.sender_id, u.nickname, m.body, m.remembered, m.created_at
            FROM messages m
            JOIN users u ON u.id = m.sender_id
            WHERE m.remembered = 1
              AND m.deleted_at IS NULL
            ORDER BY m.id DESC
            LIMIT ?`,
      args: [limit],
    });
    for (const row of remRes.rows as unknown as RawChatRow[]) {
      if (collected.size >= limit) break;
      const fact = mapChatRowToFact(row, params.userId, false);
      if (!collected.has(fact.messageId!)) {
        collected.set(fact.messageId!, fact);
      }
    }
  }

  // 3. Pesan terbaru (jangan kirim seluruh riwayat)
  if (collected.size < limit) {
    const recentRes = await client.execute({
      sql: `SELECT m.id, m.sender_id, u.nickname, m.body, m.remembered, m.created_at
            FROM messages m
            JOIN users u ON u.id = m.sender_id
            WHERE m.deleted_at IS NULL
            ORDER BY m.id DESC
            LIMIT ?`,
      args: [limit],
    });
    for (const row of recentRes.rows as unknown as RawChatRow[]) {
      if (collected.size >= limit) break;
      const fact = mapChatRowToFact(row, params.userId, false);
      if (!collected.has(fact.messageId!)) {
        collected.set(fact.messageId!, fact);
      }
    }
  }

  return Array.from(collected.values()).slice(0, limit);
}

async function expandChatWithNeighbors(params: {
  primaryMessages: RetrievedFact[];
  userId: number;
  client: Client;
}): Promise<RetrievedFact[]> {
  const { primaryMessages, userId, client } = params;
  if (primaryMessages.length === 0) return [];

  const byId = new Map<number, RetrievedFact>();
  for (const pm of primaryMessages) {
    if (pm.messageId) {
      byId.set(pm.messageId, pm);
    }
  }

  // Sertakan 1 pesan sebelum & 1 pesan sesudah tiap pesan utama agar konteks utuh
  for (const pm of primaryMessages) {
    if (!pm.messageId) continue;
    const [beforeRes, afterRes] = await Promise.all([
      client.execute({
        sql: `SELECT m.id, m.sender_id, u.nickname, m.body, m.remembered, m.created_at
              FROM messages m
              JOIN users u ON u.id = m.sender_id
              WHERE m.id < ? AND m.deleted_at IS NULL
              ORDER BY m.id DESC
              LIMIT 1`,
        args: [pm.messageId],
      }),
      client.execute({
        sql: `SELECT m.id, m.sender_id, u.nickname, m.body, m.remembered, m.created_at
              FROM messages m
              JOIN users u ON u.id = m.sender_id
              WHERE m.id > ? AND m.deleted_at IS NULL
              ORDER BY m.id ASC
              LIMIT 1`,
        args: [pm.messageId],
      }),
    ]);

    for (const r of beforeRes.rows as unknown as RawChatRow[]) {
      const f = mapChatRowToFact(r, userId, true);
      if (f.messageId && !byId.has(f.messageId)) {
        byId.set(f.messageId, f);
      }
    }
    for (const r of afterRes.rows as unknown as RawChatRow[]) {
      const f = mapChatRowToFact(r, userId, true);
      if (f.messageId && !byId.has(f.messageId)) {
        byId.set(f.messageId, f);
      }
    }
  }

  return Array.from(byId.values()).sort(
    (a, b) => (a.messageId ?? 0) - (b.messageId ?? 0)
  );
}

/**
 * Mengambil fakta game (open + consent per-user) dan pesan chat (jika KEDUA
 * pengguna menyalakan ai_chat_consent dan pesan tidak dihapus), maksimal 8
 * hasil utama + tetangga chat dalam batas total karakter yang ketat.
 */
export async function retrieveOpenFactsForUser(params: {
  userId: number;
  query: string;
  client?: Client;
}): Promise<RetrievedFact[]> {
  const client = params.client ?? defaultDb;
  const [gameCandidates, chatAllowed] = await Promise.all([
    retrieveGameFacts({
      userId: params.userId,
      query: params.query,
      limit: MAX_CONTEXT_FACTS,
      client,
    }),
    hasMutualChatAiConsent(client),
  ]);

  const primaryChatCandidates = chatAllowed
    ? await retrievePrimaryChatMessages({
        userId: params.userId,
        query: params.query,
        limit: MAX_CONTEXT_FACTS,
        client,
      })
    : [];

  // Alokasikan maksimal 8 hasil utama secara seimbang antara game dan chat
  let selectedGame: RetrievedFact[] = [];
  let selectedPrimaryChat: RetrievedFact[] = [];

  if (gameCandidates.length > 0 && primaryChatCandidates.length > 0) {
    const gameHalf = Math.min(4, gameCandidates.length);
    const chatHalf = Math.min(MAX_CONTEXT_FACTS - gameHalf, primaryChatCandidates.length);
    selectedGame = gameCandidates.slice(0, gameHalf);
    selectedPrimaryChat = primaryChatCandidates.slice(0, chatHalf);
    // Isi sisa slot jika salah satu < 4
    const remainingSlots =
      MAX_CONTEXT_FACTS - selectedGame.length - selectedPrimaryChat.length;
    if (remainingSlots > 0) {
      if (gameCandidates.length > selectedGame.length) {
        selectedGame = gameCandidates.slice(
          0,
          selectedGame.length + remainingSlots
        );
      } else if (primaryChatCandidates.length > selectedPrimaryChat.length) {
        selectedPrimaryChat = primaryChatCandidates.slice(
          0,
          selectedPrimaryChat.length + remainingSlots
        );
      }
    }
  } else if (gameCandidates.length > 0) {
    selectedGame = gameCandidates.slice(0, MAX_CONTEXT_FACTS);
  } else if (primaryChatCandidates.length > 0) {
    selectedPrimaryChat = primaryChatCandidates.slice(0, MAX_CONTEXT_FACTS);
  }

  const expandedChat = await expandChatWithNeighbors({
    primaryMessages: selectedPrimaryChat,
    userId: params.userId,
    client,
  });

  // Terapkan batas total karakter (utamakan hasil utama dulu, lalu tetangga jika muat)
  const primaryResults = [...selectedGame, ...selectedPrimaryChat];
  const primarySet = new Set(primaryResults.map((f) => f.factId));
  const neighborResults = expandedChat.filter((f) => !primarySet.has(f.factId));

  const finalFacts: RetrievedFact[] = [];
  let totalChars = 0;

  for (const fact of [...primaryResults, ...neighborResults]) {
    const cost =
      fact.questionText.length + fact.answerText.length + fact.respondentNickname.length;
    if (finalFacts.length > 0 && totalChars + cost > MAX_CONTEXT_CHARS) {
      continue;
    }
    finalFacts.push(fact);
    totalChars += cost;
  }

  // Kembalikan terurut rapi: fakta game lalu fakta chat kronologis
  const games = finalFacts.filter((f) => f.sourceType === "game");
  const chats = finalFacts
    .filter((f) => f.sourceType === "chat")
    .sort((a, b) => (a.messageId ?? 0) - (b.messageId ?? 0));

  return [...games, ...chats];
}
