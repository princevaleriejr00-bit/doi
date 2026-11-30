import type { Client } from "@libsql/client";
import type { Migration } from "./types";

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    nickname TEXT NOT NULL UNIQUE,
    pin_hash TEXT NOT NULL,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY,
    mode TEXT NOT NULL CHECK (mode IN ('kenal', 'jujur')),
    text TEXT NOT NULL UNIQUE,
    options TEXT,
    level INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY,
    mode TEXT NOT NULL CHECK (mode IN ('kenal', 'jujur')),
    status TEXT NOT NULL CHECK (status IN ('waiting', 'playing', 'finished')),
    current_position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS session_players (
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    ready INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS session_questions (
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    question_id INTEGER NOT NULL REFERENCES questions(id),
    position INTEGER NOT NULL,
    skipped INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, question_id)
  )`,
  `CREATE TABLE IF NOT EXISTS answers (
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    question_id INTEGER NOT NULL REFERENCES questions(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    answer TEXT NOT NULL,
    guess TEXT,
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (session_id, question_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_questions_mode ON questions(mode)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_session_questions_session_pos ON session_questions(session_id, position)`,
  `CREATE INDEX IF NOT EXISTS idx_answers_session_question ON answers(session_id, question_id)`,
];

export const v001InitialSchema: Migration = {
  version: 1,
  name: "001_initial_schema",
  async up(client: Client) {
    for (const sql of STATEMENTS) {
      await client.execute(sql);
    }
  },
};
