import { describe, it, expect } from "vitest";
import { createClient } from "@libsql/client";
import { runMigrations, MIGRATIONS } from "@/lib/migrations";

describe("versioned database migrations", () => {
  it("applies all migrations idempotently and migrates legacy Stage 1 tables", async () => {
    const client = createClient({ url: ":memory:" });

    // Simulasikan database Stage 1 lama tanpa kolom ai_consent / ai_usage
    await client.execute(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        nickname TEXT NOT NULL UNIQUE,
        pin_hash TEXT NOT NULL,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT
      )
    `);
    await client.execute({
      sql: "INSERT INTO users (nickname, pin_hash) VALUES (?, ?)",
      args: ["Lama", "hash"],
    });

    const first = await runMigrations(client);
    expect(first.applied).toEqual(MIGRATIONS.map((m) => m.version));
    expect(first.currentVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1].version);

    // Jalankan kedua kali: tidak boleh error dan tidak menerapkan ulang
    const second = await runMigrations(client);
    expect(second.applied).toEqual([]);
    expect(second.currentVersion).toBe(first.currentVersion);

    // Pastikan kolom baru ada dan default ai_consent = 0
    const userRes = await client.execute("SELECT nickname, ai_consent FROM users");
    expect(userRes.rows[0].nickname).toBe("Lama");
    expect(Number(userRes.rows[0].ai_consent)).toBe(0);

    // Pastikan semua tabel PRD + tabel sistem ada
    const tablesRes = await client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
    );
    const names = tablesRes.rows.map((r) => String(r.name));
    expect(names).toEqual(
      expect.arrayContaining([
        "users",
        "questions",
        "sessions",
        "session_players",
        "session_questions",
        "answers",
        "ai_usage",
        "ai_cooldowns",
        "question_gen_locks",
        "rate_limits",
        "messages",
        "chat_reads",
        "push_subscriptions",
        "curhat_messages",
        "drawing_prompts",
        "drawing_rounds",
        "schema_migrations",
      ])
    );

    const chatConsentRes = await client.execute("SELECT ai_chat_consent FROM users");
    expect(Number(chatConsentRes.rows[0].ai_chat_consent)).toBe(0);

    client.close();
  });

  it("populates FTS5 index when answers are inserted", async () => {
    const client = createClient({ url: ":memory:" });
    await runMigrations(client);

    await client.execute({
      sql: "INSERT INTO users (nickname, pin_hash) VALUES (?, ?)",
      args: ["U1", "h1"],
    });
    await client.execute({
      sql: "INSERT INTO questions (mode, text, options) VALUES (?, ?, ?)",
      args: ["kenal", "Minuman favorit saat hujan?", JSON.stringify(["Kopi susu", "Teh hangat", "Coklat", "Matcha"])],
    });
    await client.execute({
      sql: "INSERT INTO sessions (mode, status) VALUES ('kenal', 'playing')",
    });
    await client.execute({
      sql: "INSERT INTO answers (session_id, question_id, user_id, answer, guess) VALUES (1, 1, 1, '1', '0')",
    });

    const ftsRes = await client.execute({
      sql: "SELECT question_text, answer_text FROM answers_fts WHERE answers_fts MATCH ?",
      args: ["hangat"],
    });
    expect(ftsRes.rows).toHaveLength(1);
    expect(String(ftsRes.rows[0].answer_text)).toBe("Teh hangat");

    client.close();
  });

  it("populates messages_fts on insert and removes entry when message is soft-deleted", async () => {
    const client = createClient({ url: ":memory:" });
    await runMigrations(client);

    await client.execute({
      sql: "INSERT INTO users (nickname, pin_hash) VALUES (?, ?)",
      args: ["Prince", "h1"],
    });

    await client.execute({
      sql: "INSERT INTO messages (sender_id, client_id, body) VALUES (1, 'c1', 'Aku kangen makan bakso malam ini')",
    });

    const ftsBefore = await client.execute({
      sql: "SELECT message_id, body FROM messages_fts WHERE messages_fts MATCH ?",
      args: ["bakso"],
    });
    expect(ftsBefore.rows).toHaveLength(1);

    await client.execute({
      sql: "UPDATE messages SET deleted_at = CURRENT_TIMESTAMP, body = '', remembered = 0 WHERE id = 1",
    });

    const ftsAfter = await client.execute({
      sql: "SELECT message_id, body FROM messages_fts WHERE messages_fts MATCH ?",
      args: ["bakso"],
    });
    expect(ftsAfter.rows).toHaveLength(0);

    client.close();
  });
});
