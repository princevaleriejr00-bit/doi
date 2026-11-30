import type { Client } from "@libsql/client";
import type { Migration } from "./types";

export const v005CurhatMessages: Migration = {
  version: 5,
  name: "005_curhat_messages",
  async up(client: Client) {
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
  },
};
