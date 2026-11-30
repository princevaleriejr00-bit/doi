import { createClient } from "@libsql/client";
import "dotenv/config";

const db = createClient({
  url: process.env.TURSO_DATABASE_URL!,
  authToken: process.env.TURSO_AUTH_TOKEN!,
});

async function main() {
  console.log("⚠️  Menghapus semua data...\n");

  const tables = [
    "answers",
    "session_questions",
    "session_players",
    "sessions",
    "questions",
    "users",
  ];

  for (const table of tables) {
    await db.execute(`DELETE FROM ${table}`);
    console.log(`   🗑️  ${table} dikosongkan`);
  }

  console.log("\n✅ Semua data berhasil dihapus. Jalankan seed.ts untuk isi ulang.\n");
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ Error:", err);
  process.exit(1);
});
