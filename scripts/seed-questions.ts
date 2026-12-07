import { loadEnvFiles } from "./env-loader";
import { createTursoClientFromEnv } from "../src/lib/db-core";
import { runMigrations } from "../src/lib/migrations";
import { seedFallbackQuestions } from "../src/lib/questions/seed-bank";

async function main() {
  loadEnvFiles();
  const client = createTursoClientFromEnv();

  await runMigrations(client);
  const res = await seedFallbackQuestions(client);
  console.log(
    `Soal cadangan ditambahkan: kenal=${res.insertedKenal}, jujur=${res.insertedJujur}, gambar=${res.insertedGambar}`
  );

  const counts = await client.execute(
    "SELECT mode, COUNT(*) AS total FROM questions GROUP BY mode"
  );
  for (const row of counts.rows) {
    console.log(`Total stok ${String(row.mode)}: ${Number(row.total)} soal`);
  }

  client.close();
}

main().catch((err) => {
  console.error("Gagal seed soal cadangan:", err);
  process.exit(1);
});
