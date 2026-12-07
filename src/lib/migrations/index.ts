import type { Client } from "@libsql/client";
import type { Migration } from "./types";
import { v001InitialSchema } from "./v001_initial_schema";
import { v002AiAndPrivacy } from "./v002_ai_and_privacy";
import { v003AnswersFts } from "./v003_answers_fts";
import { v004Chat } from "./v004_chat";
import { v005CurhatMessages } from "./v005_curhat_messages";
import { v006TebakGambar } from "./v006_tebak_gambar";
import { v007DrawingPromptsSource } from "./v007_drawing_prompts_source";

export const MIGRATIONS: Migration[] = [
  v001InitialSchema,
  v002AiAndPrivacy,
  v003AnswersFts,
  v004Chat,
  v005CurhatMessages,
  v006TebakGambar,
  v007DrawingPromptsSource,
];

export interface MigrationResult {
  applied: number[];
  currentVersion: number;
}

export async function runMigrations(client: Client): Promise<MigrationResult> {
  await client.execute(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
  );

  const existing = await client.execute(
    "SELECT version FROM schema_migrations ORDER BY version ASC"
  );
  const appliedSet = new Set(existing.rows.map((r) => Number(r.version)));

  const appliedNow: number[] = [];

  for (const migration of MIGRATIONS) {
    if (appliedSet.has(migration.version)) continue;

    await migration.up(client);
    await client.execute({
      sql: "INSERT INTO schema_migrations (version, name) VALUES (?, ?)",
      args: [migration.version, migration.name],
    });
    appliedNow.push(migration.version);
    appliedSet.add(migration.version);
  }

  const maxVersion =
    appliedSet.size > 0 ? Math.max(...Array.from(appliedSet)) : 0;

  return {
    applied: appliedNow,
    currentVersion: maxVersion,
  };
}
