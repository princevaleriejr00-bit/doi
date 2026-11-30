import type { Client } from "@libsql/client";
import type { Migration } from "./types";

async function columnExists(
  client: Client,
  table: string,
  column: string
): Promise<boolean> {
  const info = await client.execute(`PRAGMA table_info(${table})`);
  return info.rows.some((row) => String(row.name) === column);
}

async function addColumnIfMissing(
  client: Client,
  table: string,
  column: string,
  definition: string
): Promise<void> {
  const exists = await columnExists(client, table, column);
  if (!exists) {
    await client.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export const v002AiAndPrivacy: Migration = {
  version: 2,
  name: "002_ai_and_privacy",
  async up(client: Client) {
    await addColumnIfMissing(
      client,
      "users",
      "ai_consent",
      "INTEGER NOT NULL DEFAULT 0"
    );
    await addColumnIfMissing(client, "users", "ai_consent_at", "TEXT");

    await addColumnIfMissing(client, "questions", "normalized_text", "TEXT");
    await addColumnIfMissing(
      client,
      "questions",
      "source",
      "TEXT NOT NULL DEFAULT 'seed'"
    );

    await addColumnIfMissing(client, "sessions", "updated_at", "TEXT");
    await addColumnIfMissing(client, "session_players", "last_seen_at", "TEXT");
    await addColumnIfMissing(client, "session_players", "left_at", "TEXT");

    await client.execute(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_questions_mode_normalized
       ON questions(mode, normalized_text)
       WHERE normalized_text IS NOT NULL`
    );

    await client.execute(
      `CREATE TABLE IF NOT EXISTS ai_usage (
        id INTEGER PRIMARY KEY,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        key_slot INTEGER NOT NULL,
        usage_date TEXT NOT NULL,
        request_count INTEGER NOT NULL DEFAULT 0,
        error_code INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(provider, model, key_slot, usage_date, error_code)
      )`
    );

    await client.execute(
      `CREATE TABLE IF NOT EXISTS ai_cooldowns (
        scope TEXT PRIMARY KEY,
        cooldown_until TEXT NOT NULL,
        reason TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    );

    await client.execute(
      `CREATE TABLE IF NOT EXISTS question_gen_locks (
        mode TEXT PRIMARY KEY,
        locked_until TEXT NOT NULL,
        owner TEXT NOT NULL
      )`
    );

    await client.execute(
      `CREATE TABLE IF NOT EXISTS rate_limits (
        rate_key TEXT PRIMARY KEY,
        window_start TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0
      )`
    );
  },
};
