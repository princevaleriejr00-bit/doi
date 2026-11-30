import "server-only";
import type { Client } from "@libsql/client";
import { db as defaultDb } from "@/lib/db";
import type { StoredCurhatMessage, VerifiedCitation } from "./types";

export const CURHAT_HISTORY_LIMIT = 200;

const ensuredClients = new WeakSet<object>();

async function ensureCurhatMessagesTable(client: Client): Promise<void> {
  if (ensuredClients.has(client)) return;

  await client.execute(
    `CREATE TABLE IF NOT EXISTS curhat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      citations_json TEXT,
      is_crisis INTEGER NOT NULL DEFAULT 0,
      is_draft INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
  );

  await client.execute(
    `CREATE INDEX IF NOT EXISTS idx_curhat_messages_user_id
     ON curhat_messages(user_id, id)`
  );

  ensuredClients.add(client);
}

function parseCitations(raw: unknown): VerifiedCitation[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as VerifiedCitation[]) : [];
  } catch {
    return [];
  }
}

function mapCurhatRow(row: Record<string, unknown>): StoredCurhatMessage {
  return {
    id: Number(row.id),
    role: row.role === "assistant" ? "assistant" : "user",
    content: String(row.content ?? ""),
    citations: parseCitations(row.citations_json),
    isCrisisIntervention: Number(row.is_crisis ?? 0) === 1,
    isDraft: Number(row.is_draft ?? 0) === 1,
    createdAt: String(row.created_at ?? ""),
  };
}

/**
 * Mengambil riwayat pesan curhat milik pengguna tertentu saja (urut kronologis).
 */
export async function listCurhatMessages(
  userId: number,
  limit = CURHAT_HISTORY_LIMIT,
  client: Client = defaultDb
): Promise<StoredCurhatMessage[]> {
  await ensureCurhatMessagesTable(client);
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));

  const res = await client.execute({
    sql: `SELECT id, role, content, citations_json, is_crisis, is_draft, created_at
          FROM (
            SELECT id, role, content, citations_json, is_crisis, is_draft, created_at
            FROM curhat_messages
            WHERE user_id = ?
            ORDER BY id DESC
            LIMIT ?
          )
          ORDER BY id ASC`,
    args: [userId, safeLimit],
  });

  return res.rows.map((r) =>
    mapCurhatRow(r as unknown as Record<string, unknown>)
  );
}

/**
 * Menyimpan satu pesan curhat (pengguna atau asisten AI) secara privat per user_id.
 */
export async function saveCurhatMessage(params: {
  userId: number;
  role: "user" | "assistant";
  content: string;
  citations?: VerifiedCitation[];
  isCrisisIntervention?: boolean;
  isDraft?: boolean;
  client?: Client;
}): Promise<StoredCurhatMessage> {
  const client = params.client ?? defaultDb;
  await ensureCurhatMessagesTable(client);

  const citations = params.citations ?? [];
  const citationsJson =
    citations.length > 0 ? JSON.stringify(citations) : null;
  const isCrisis = params.isCrisisIntervention ? 1 : 0;
  const isDraft = params.isDraft ? 1 : 0;

  const insertRes = await client.execute({
    sql: `INSERT INTO curhat_messages (user_id, role, content, citations_json, is_crisis, is_draft)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [
      params.userId,
      params.role,
      params.content,
      citationsJson,
      isCrisis,
      isDraft,
    ],
  });

  const insertedId = Number(insertRes.lastInsertRowid ?? 0);
  if (insertedId > 0) {
    const rowRes = await client.execute({
      sql: `SELECT id, role, content, citations_json, is_crisis, is_draft, created_at
            FROM curhat_messages
            WHERE id = ? AND user_id = ?`,
      args: [insertedId, params.userId],
    });
    if (rowRes.rows.length > 0) {
      return mapCurhatRow(rowRes.rows[0] as unknown as Record<string, unknown>);
    }
  }

  return {
    id: insertedId || Date.now(),
    role: params.role,
    content: params.content,
    citations,
    isCrisisIntervention: Boolean(params.isCrisisIntervention),
    isDraft: Boolean(params.isDraft),
    createdAt: new Date().toISOString(),
  };
}

/**
 * Menghapus seluruh riwayat curhat milik pengguna yang sedang login saja.
 */
export async function clearCurhatMessages(
  userId: number,
  client: Client = defaultDb
): Promise<number> {
  await ensureCurhatMessagesTable(client);
  const res = await client.execute({
    sql: "DELETE FROM curhat_messages WHERE user_id = ?",
    args: [userId],
  });
  return Number(res.rowsAffected ?? 0);
}
