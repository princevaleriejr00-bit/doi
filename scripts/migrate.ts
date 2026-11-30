import { loadEnvFiles } from "./env-loader";
import { createTursoClientFromEnv } from "../src/lib/db-core";
import { runMigrations } from "../src/lib/migrations";

async function main() {
  loadEnvFiles();
  const client = createTursoClientFromEnv();

  console.log("Menjalankan migrasi database...");
  const result = await runMigrations(client);

  if (result.applied.length === 0) {
    console.log(`Database sudah up-to-date (versi ${result.currentVersion}).`);
  } else {
    console.log(
      `Berhasil menerapkan migrasi versi: ${result.applied.join(", ")} (versi saat ini: ${result.currentVersion}).`
    );
  }
  client.close();
}

main().catch((err) => {
  console.error("Gagal menjalankan migrasi:", err);
  process.exit(1);
});
