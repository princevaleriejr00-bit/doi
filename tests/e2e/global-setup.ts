import { createClient } from "@libsql/client";
import bcrypt from "bcrypt";
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { runMigrations } from "../../src/lib/migrations";
import { seedFallbackQuestions } from "../../src/lib/questions/seed-bank";

export default async function globalSetup() {
  const dbPath = resolve(process.cwd(), ".tmp-e2e.db");
  for (const suffix of ["", "-wal", "-shm"]) {
    if (existsSync(`${dbPath}${suffix}`)) {
      rmSync(`${dbPath}${suffix}`, { force: true });
    }
  }

  const client = createClient({ url: `file:${dbPath}` });
  await runMigrations(client);

  const hash1 = await bcrypt.hash("112233", 10);
  const hash2 = await bcrypt.hash("445566", 10);

  await client.execute({
    sql: "INSERT INTO users (nickname, pin_hash) VALUES (?, ?)",
    args: ["PemainBiru", hash1],
  });
  await client.execute({
    sql: "INSERT INTO users (nickname, pin_hash) VALUES (?, ?)",
    args: ["PemainPink", hash2],
  });

  await seedFallbackQuestions(client);
  client.close();
}
