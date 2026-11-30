import type { Client } from "@libsql/client";
import type { Migration } from "./types";

export const v003AnswersFts: Migration = {
  version: 3,
  name: "003_answers_fts",
  async up(client: Client) {
    try {
      await client.execute(
        `CREATE VIRTUAL TABLE IF NOT EXISTS answers_fts USING fts5(
          answer_rowid UNINDEXED,
          question_text,
          answer_text,
          tokenize='unicode61'
        )`
      );

      await client.execute(
        `CREATE TRIGGER IF NOT EXISTS trg_answers_fts_insert
         AFTER INSERT ON answers
         BEGIN
           INSERT INTO answers_fts(answer_rowid, question_text, answer_text)
           SELECT
             NEW.rowid,
             q.text,
             CASE
               WHEN q.mode = 'kenal' AND q.options IS NOT NULL AND NEW.answer GLOB '[0-3]'
                 THEN COALESCE(json_extract(q.options, '$[' || NEW.answer || ']'), NEW.answer)
               ELSE NEW.answer
             END
           FROM questions q
           WHERE q.id = NEW.question_id;
         END`
      );

      await client.execute(
        `CREATE TRIGGER IF NOT EXISTS trg_answers_fts_update
         AFTER UPDATE OF answer ON answers
         BEGIN
           DELETE FROM answers_fts WHERE answer_rowid = OLD.rowid;
           INSERT INTO answers_fts(answer_rowid, question_text, answer_text)
           SELECT
             NEW.rowid,
             q.text,
             CASE
               WHEN q.mode = 'kenal' AND q.options IS NOT NULL AND NEW.answer GLOB '[0-3]'
                 THEN COALESCE(json_extract(q.options, '$[' || NEW.answer || ']'), NEW.answer)
               ELSE NEW.answer
             END
           FROM questions q
           WHERE q.id = NEW.question_id;
         END`
      );

      await client.execute(
        `CREATE TRIGGER IF NOT EXISTS trg_answers_fts_delete
         AFTER DELETE ON answers
         BEGIN
           DELETE FROM answers_fts WHERE answer_rowid = OLD.rowid;
         END`
      );

      // Backfill existing answers if any
      await client.execute(
        `INSERT INTO answers_fts(answer_rowid, question_text, answer_text)
         SELECT
           a.rowid,
           q.text,
           CASE
             WHEN q.mode = 'kenal' AND q.options IS NOT NULL AND a.answer GLOB '[0-3]'
               THEN COALESCE(json_extract(q.options, '$[' || a.answer || ']'), a.answer)
             ELSE a.answer
           END
         FROM answers a
         JOIN questions q ON q.id = a.question_id
         WHERE a.rowid NOT IN (SELECT answer_rowid FROM answers_fts)`
      );
    } catch (err) {
      // Jika environment SQLite tidak mendukung FTS5, retrieval akan memakai fallback LIKE
      console.warn("FTS5 tidak tersedia, fallback ke pencarian LIKE:", err);
    }
  },
};
