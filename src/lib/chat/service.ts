import type { Client } from "@libsql/client";
import { db as defaultDb } from "@/lib/db";
import type { ApiMessage, DbMessage } from "./types";
import { MAX_MESSAGE_LENGTH, MESSAGES_PAGE_SIZE } from "./types";

// ─── Helpers ──────────────────────────────────────────────────

function mapRow(row: Record<string, unknown>): DbMessage {
  return {
    id: Number(row.id),
    senderId: Number(row.sender_id),
    senderNickname: String(row.nickname ?? ""),
    clientId: String(row.client_id),
    body: String(row.body),
    remembered: Number(row.remembered ?? 0) === 1,
    createdAt: String(row.created_at),
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
  };
}

function toApiMessage(msg: DbMessage, currentUserId: number): ApiMessage {
  const isDeleted = msg.deletedAt !== null;
  return {
    id: msg.id,
    senderId: msg.senderId,
    senderNickname: msg.senderNickname,
    clientId: msg.clientId,
    body: isDeleted ? "" : msg.body,
    remembered: isDeleted ? false : msg.remembered,
    createdAt: msg.createdAt,
    isDeleted,
    isOwn: msg.senderId === currentUserId,
  };
}

export function countUnicodeChars(text: string): number {
  return Array.from(text).length;
}

async function fetchMessageByClientId(
  client: Client,
  senderId: number,
  clientId: string
): Promise<DbMessage | null> {
  const existing = await client.execute({
    sql: `SELECT m.id, m.sender_id, u.nickname, m.client_id, m.body, m.remembered,
                 m.created_at, m.deleted_at
          FROM messages m
          JOIN users u ON u.id = m.sender_id
          WHERE m.sender_id = ? AND m.client_id = ?`,
    args: [senderId, clientId],
  });

  if (existing.rows.length === 0) return null;
  return mapRow(existing.rows[0] as unknown as Record<string, unknown>);
}

// ─── Send ──────────────────────────────────────────────────────

export interface SendResult {
  ok: true;
  message: ApiMessage;
  deduplicated: boolean;
}

export interface SendError {
  ok: false;
  status: number;
  error: string;
}

export async function sendMessage(params: {
  senderId: number;
  clientId: string;
  body: string;
  client?: Client;
}): Promise<SendResult | SendError> {
  const client = params.client ?? defaultDb;
  const trimmedBody = params.body.trim();
  const trimmedClientId = params.clientId.trim();

  if (!trimmedClientId || trimmedClientId.length > 100) {
    return { ok: false, status: 400, error: "client_id tidak valid" };
  }

  if (!trimmedBody) {
    return { ok: false, status: 400, error: "Pesan tidak boleh kosong" };
  }

  if (
    countUnicodeChars(trimmedBody) > MAX_MESSAGE_LENGTH ||
    trimmedBody.length > MAX_MESSAGE_LENGTH * 4
  ) {
    return {
      ok: false,
      status: 400,
      error: `Pesan maksimal ${MAX_MESSAGE_LENGTH} karakter`,
    };
  }

  // Idempotent check before insert
  const preExisting = await fetchMessageByClientId(
    client,
    params.senderId,
    trimmedClientId
  );
  if (preExisting) {
    return {
      ok: true,
      message: toApiMessage(preExisting, params.senderId),
      deduplicated: true,
    };
  }

  let newId: number;
  try {
    const insertRes = await client.execute({
      sql: `INSERT INTO messages (sender_id, client_id, body)
            VALUES (?, ?, ?)`,
      args: [params.senderId, trimmedClientId, trimmedBody],
    });
    newId = Number(insertRes.lastInsertRowid);
  } catch (err) {
    // Handle concurrent duplicate insert race on UNIQUE(sender_id, client_id)
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes("unique") || msg.toLowerCase().includes("constraint")) {
      const raceExisting = await fetchMessageByClientId(
        client,
        params.senderId,
        trimmedClientId
      );
      if (raceExisting) {
        return {
          ok: true,
          message: toApiMessage(raceExisting, params.senderId),
          deduplicated: true,
        };
      }
    }
    throw err;
  }

  const newRow = await client.execute({
    sql: `SELECT m.id, m.sender_id, u.nickname, m.client_id, m.body, m.remembered,
                 m.created_at, m.deleted_at
          FROM messages m
          JOIN users u ON u.id = m.sender_id
          WHERE m.id = ?`,
    args: [newId],
  });

  if (newRow.rows.length === 0) {
    return { ok: false, status: 500, error: "Gagal menyimpan pesan" };
  }

  const dbMsg = mapRow(newRow.rows[0] as unknown as Record<string, unknown>);
  return {
    ok: true,
    message: toApiMessage(dbMsg, params.senderId),
    deduplicated: false,
  };
}

// ─── List (cursor pagination & delta sync) ─────────────────────

export async function listMessages(params: {
  currentUserId: number;
  beforeId?: number;
  afterId?: number;
  limit?: number;
  client?: Client;
}): Promise<{ messages: ApiMessage[]; hasMore: boolean }> {
  const client = params.client ?? defaultDb;
  const pageSize = Math.max(1, Math.min(params.limit ?? MESSAGES_PAGE_SIZE, 100));
  const queryLimit = pageSize + 1;

  let sql: string;
  let args: (number | string)[];

  if (params.afterId !== undefined && params.afterId > 0) {
    sql = `SELECT m.id, m.sender_id, u.nickname, m.client_id, m.body, m.remembered,
                  m.created_at, m.deleted_at
           FROM messages m
           JOIN users u ON u.id = m.sender_id
           WHERE m.id > ?
           ORDER BY m.id ASC
           LIMIT ?`;
    args = [params.afterId, queryLimit];
  } else if (params.beforeId !== undefined && params.beforeId > 0) {
    sql = `SELECT m.id, m.sender_id, u.nickname, m.client_id, m.body, m.remembered,
                  m.created_at, m.deleted_at
           FROM messages m
           JOIN users u ON u.id = m.sender_id
           WHERE m.id < ?
           ORDER BY m.id DESC
           LIMIT ?`;
    args = [params.beforeId, queryLimit];
  } else {
    sql = `SELECT m.id, m.sender_id, u.nickname, m.client_id, m.body, m.remembered,
                  m.created_at, m.deleted_at
           FROM messages m
           JOIN users u ON u.id = m.sender_id
           ORDER BY m.id DESC
           LIMIT ?`;
    args = [queryLimit];
  }

  const res = await client.execute({ sql, args });
  const rows = res.rows as unknown as Record<string, unknown>[];
  const hasMore = rows.length > pageSize;
  const sliced = hasMore ? rows.slice(0, pageSize) : rows;

  const messages = sliced.map((r) => {
    const dbMsg = mapRow(r);
    return toApiMessage(dbMsg, params.currentUserId);
  });

  if (params.afterId === undefined || params.afterId <= 0) {
    messages.reverse();
  }

  return { messages, hasMore };
}

/**
 * Mengambil daftar ID pesan yang dihapus atau ditandai "Ingat ini"
 * agar status pesan yang sudah dimuat sebelumnya tetap sinkron saat polling.
 */
export async function getMessageStateFlags(
  client: Client = defaultDb
): Promise<{ deletedIds: number[]; rememberedIds: number[] }> {
  const [delRes, remRes] = await Promise.all([
    client.execute(
      `SELECT id FROM messages WHERE deleted_at IS NOT NULL ORDER BY id DESC LIMIT 200`
    ),
    client.execute(
      `SELECT id FROM messages WHERE remembered = 1 AND deleted_at IS NULL ORDER BY id DESC LIMIT 200`
    ),
  ]);

  return {
    deletedIds: delRes.rows.map((r) => Number(r.id)),
    rememberedIds: remRes.rows.map((r) => Number(r.id)),
  };
}

// ─── Delete (soft delete) ──────────────────────────────────────

export async function deleteMessage(params: {
  messageId: number;
  userId: number;
  client?: Client;
}): Promise<{ ok: boolean; status: number; error?: string }> {
  const client = params.client ?? defaultDb;

  const existing = await client.execute({
    sql: "SELECT sender_id, deleted_at FROM messages WHERE id = ?",
    args: [params.messageId],
  });

  if (existing.rows.length === 0) {
    return { ok: false, status: 404, error: "Pesan tidak ditemukan" };
  }

  const row = existing.rows[0];
  if (Number(row.sender_id) !== params.userId) {
    return {
      ok: false,
      status: 403,
      error: "Hanya pengirim yang bisa menghapus pesan ini",
    };
  }

  if (row.deleted_at !== null) {
    // Idempotent: sudah dihapus sebelumnya
    return { ok: true, status: 200 };
  }

  await client.execute({
    sql: `UPDATE messages
          SET deleted_at = CURRENT_TIMESTAMP, body = '', remembered = 0
          WHERE id = ? AND sender_id = ?`,
    args: [params.messageId, params.userId],
  });

  return { ok: true, status: 200 };
}

// ─── Remember / unremember ─────────────────────────────────────

export async function toggleRemembered(params: {
  messageId: number;
  userId: number;
  remembered: boolean;
  client?: Client;
}): Promise<{ ok: boolean; status: number; error?: string }> {
  const client = params.client ?? defaultDb;

  const existing = await client.execute({
    sql: "SELECT sender_id, deleted_at FROM messages WHERE id = ?",
    args: [params.messageId],
  });

  if (existing.rows.length === 0) {
    return { ok: false, status: 404, error: "Pesan tidak ditemukan" };
  }

  const row = existing.rows[0];
  if (Number(row.sender_id) !== params.userId) {
    return {
      ok: false,
      status: 403,
      error: "Hanya penulis pesan yang boleh menandai Ingat ini",
    };
  }

  if (row.deleted_at !== null) {
    return {
      ok: false,
      status: 400,
      error: "Pesan yang sudah dihapus tidak bisa ditandai",
    };
  }

  await client.execute({
    sql: `UPDATE messages
          SET remembered = ?
          WHERE id = ? AND sender_id = ?`,
    args: [params.remembered ? 1 : 0, params.messageId, params.userId],
  });

  return { ok: true, status: 200 };
}

// ─── Read status ───────────────────────────────────────────────

export async function markRead(params: {
  userId: number;
  lastReadMessageId: number;
  client?: Client;
}): Promise<void> {
  const client = params.client ?? defaultDb;

  await client.execute({
    sql: `INSERT INTO chat_reads (user_id, last_read_message_id)
          VALUES (?, ?)
          ON CONFLICT(user_id)
          DO UPDATE SET last_read_message_id = MAX(last_read_message_id, excluded.last_read_message_id)`,
    args: [params.userId, params.lastReadMessageId],
  });
}

export async function getUnreadCount(params: {
  userId: number;
  client?: Client;
}): Promise<number> {
  const client = params.client ?? defaultDb;

  const res = await client.execute({
    sql: `SELECT COUNT(*) as cnt
          FROM messages m
          WHERE m.sender_id != ?
            AND m.deleted_at IS NULL
            AND m.id > COALESCE(
              (SELECT last_read_message_id FROM chat_reads WHERE user_id = ?),
              0
            )`,
    args: [params.userId, params.userId],
  });

  return Number(res.rows[0]?.cnt ?? 0);
}

export async function getPartnerLastRead(params: {
  userId: number;
  client?: Client;
}): Promise<number> {
  const client = params.client ?? defaultDb;

  const res = await client.execute({
    sql: `SELECT last_read_message_id
          FROM chat_reads
          WHERE user_id != ?
          LIMIT 1`,
    args: [params.userId],
  });

  return Number(res.rows[0]?.last_read_message_id ?? 0);
}
