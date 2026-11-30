import { loadEnvFiles } from "./env-loader";
import { createTursoClientFromEnv } from "../src/lib/db-core";

async function main() {
  if (!process.argv.includes("--confirm")) {
    console.error(
      "Berbahaya: script ini menghapus seluruh data database. Jalankan ulang dengan --confirm jika benar-benar yakin."
    );
    process.exit(1);
  }

  loadEnvFiles();
  const db = createTursoClientFromEnv();

  console.log("Menghapus semua data...");

  const tables = [
    "answers_fts",
    "answers",
    "session_questions",
    "session_players",
    "sessions",
    "questions",
    "ai_usage",
    "ai_cooldowns",
    "question_gen_locks",
    "rate_limits",
    "users",
  ];

  for (const table of tables) {
    try {
      await db.execute(`DELETE FROM ${table}`);
      console.log(`  - ${table} dikosongkan`);
    } catch {
      // Abaikan jika tabel belum ada
    }
  }

  db.close();
  console.log("Semua data berhasil dihapus.");
}

main().catch((err) => {
  console.error("Error saat reset:", err);
  process.exit(1);
});
