import type { Client } from "@libsql/client";
import type { Migration } from "./types";

export const v006TebakGambar: Migration = {
  version: 6,
  name: "006_tebak_gambar",
  async up(client: Client) {
    // 1. Perluas CHECK constraint sessions.mode agar mendukung 'gambar'
    const tableSqlRes = await client.execute(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sessions'"
    );
    const existingSql = String(tableSqlRes.rows[0]?.sql ?? "");

    if (!existingSql.includes("'gambar'")) {
      await client.executeMultiple(`
        PRAGMA foreign_keys = OFF;
        BEGIN;
        CREATE TABLE sessions_v6 (
          id INTEGER PRIMARY KEY,
          mode TEXT NOT NULL CHECK (mode IN ('kenal', 'jujur', 'gambar')),
          status TEXT NOT NULL CHECK (status IN ('waiting', 'playing', 'finished')),
          current_position INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT
        );
        INSERT INTO sessions_v6 (id, mode, status, current_position, created_at, updated_at)
        SELECT id, mode, status, current_position, created_at, updated_at FROM sessions;
        DROP TABLE sessions;
        ALTER TABLE sessions_v6 RENAME TO sessions;
        CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);
        COMMIT;
        PRAGMA foreign_keys = ON;
      `);
    }

    // 2. Bank kata Tebak Gambar
    await client.execute(
      `CREATE TABLE IF NOT EXISTS drawing_prompts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        word TEXT NOT NULL,
        normalized_word TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    );

    // 3. State tiap ronde Tebak Gambar (terpisah dari answers/answers_fts)
    await client.execute(
      `CREATE TABLE IF NOT EXISTS drawing_rounds (
        session_id INTEGER NOT NULL REFERENCES sessions(id),
        position INTEGER NOT NULL,
        prompt_id INTEGER REFERENCES drawing_prompts(id),
        drawer_user_id INTEGER NOT NULL REFERENCES users(id),
        guesser_user_id INTEGER NOT NULL REFERENCES users(id),
        word TEXT NOT NULL,
        category TEXT NOT NULL,
        strokes_json TEXT NOT NULL DEFAULT '[]',
        strokes_version INTEGER NOT NULL DEFAULT 0,
        guesses_json TEXT NOT NULL DEFAULT '[]',
        revealed_indices_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'drawing' CHECK (status IN ('drawing', 'revealed')),
        solved INTEGER NOT NULL DEFAULT 0,
        solved_by_user_id INTEGER REFERENCES users(id),
        timed_out INTEGER NOT NULL DEFAULT 0,
        drawer_done INTEGER NOT NULL DEFAULT 0,
        guesser_done INTEGER NOT NULL DEFAULT 0,
        started_at TEXT,
        deadline_at TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (session_id, position)
      )`
    );

    await client.execute(
      `CREATE INDEX IF NOT EXISTS idx_drawing_rounds_session
       ON drawing_rounds(session_id, position)`
    );
  },
};
