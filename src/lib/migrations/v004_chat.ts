import type { Client } from "@libsql/client";
import type { Migration } from "./types";

export const v004Chat: Migration = {
  version: 4,
  name: "004_chat",
  async up(client: Client) {
    await client.execute(
      `CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sender_id INTEGER NOT NULL REFERENCES users(id),
        client_id TEXT NOT NULL,
        body TEXT NOT NULL,
        remembered INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        deleted_at TEXT,
        UNIQUE (sender_id, client_id)
      )`
    );

    await client.execute(
      `CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at DESC)`
    );

    await client.execute(
      `CREATE INDEX IF NOT EXISTS idx_messages_sender_deleted_id
       ON messages(sender_id, deleted_at, id)`
    );

    await client.execute(
      `CREATE INDEX IF NOT EXISTS idx_messages_remembered
       ON messages(remembered, deleted_at, id)`
    );

    await client.execute(
      `CREATE TABLE IF NOT EXISTS chat_reads (
        user_id INTEGER PRIMARY KEY REFERENCES users(id),
        last_read_message_id INTEGER NOT NULL DEFAULT 0
      )`
    );

    await client.execute(
      `CREATE TABLE IF NOT EXISTS push_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    );

    await client.execute(
      `CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
       ON push_subscriptions(user_id)`
    );

    // Add ai_chat_consent column if not already present
    try {
      await client.execute(
        `ALTER TABLE users ADD COLUMN ai_chat_consent INTEGER NOT NULL DEFAULT 0`
      );
    } catch {
      // Column may already exist
    }

    // FTS5 for chat message search
    try {
      await client.execute(
        `CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
          message_id UNINDEXED,
          body,
          tokenize='unicode61'
        )`
      );

      await client.execute(
        `CREATE TRIGGER IF NOT EXISTS trg_messages_fts_insert
         AFTER INSERT ON messages
         BEGIN
           INSERT INTO messages_fts(message_id, body)
           VALUES (NEW.id, NEW.body);
         END`
      );

      await client.execute(
        `CREATE TRIGGER IF NOT EXISTS trg_messages_fts_delete
         AFTER UPDATE OF deleted_at ON messages
         WHEN NEW.deleted_at IS NOT NULL
         BEGIN
           DELETE FROM messages_fts WHERE message_id = OLD.id;
         END`
      );

      await client.execute(
        `CREATE TRIGGER IF NOT EXISTS trg_messages_fts_hard_delete
         AFTER DELETE ON messages
         BEGIN
           DELETE FROM messages_fts WHERE message_id = OLD.id;
         END`
      );
    } catch (err) {
      console.warn("FTS5 for messages not available, chat search will use LIKE fallback:", err);
    }
  },
};
