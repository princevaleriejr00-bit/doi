import bcrypt from "bcrypt";
import * as readline from "node:readline";
import { loadEnvFiles } from "./env-loader";
import { createTursoClientFromEnv } from "../src/lib/db-core";
import { runMigrations } from "../src/lib/migrations";
import { seedFallbackQuestions } from "../src/lib/questions/seed-bank";
import { BCRYPT_SALT_ROUNDS, PIN_LENGTH } from "../src/lib/constants";

function askText(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function askSecret(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return askText(question);
  }

  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    let input = "";
    const onData = (chunk: Buffer) => {
      const str = chunk.toString("utf8");
      for (const ch of str) {
        if (ch === "\n" || ch === "\r") {
          stdin.removeListener("data", onData);
          stdin.setRawMode(Boolean(wasRaw));
          stdin.pause();
          process.stdout.write("\n");
          resolve(input.trim());
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(Boolean(wasRaw));
          process.stdout.write("\nDibatalkan.\n");
          process.exit(1);
        }
        if (ch === "\u007F" || ch === "\b") {
          if (input.length > 0) {
            input = input.slice(0, -1);
            process.stdout.write("\b \b");
          }
        } else if (ch >= " ") {
          input += ch;
          process.stdout.write("*");
        }
      }
    };

    stdin.on("data", onData);
  });
}

function isValidNickname(name: string): boolean {
  return name.length >= 1 && name.length <= 40;
}

function isValidPin(pin: string): boolean {
  return new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);
}

async function main() {
  loadEnvFiles();
  const client = createTursoClientFromEnv();

  console.log("Menjalankan migrasi database...");
  await runMigrations(client);

  const existingRes = await client.execute(
    "SELECT id, nickname FROM users ORDER BY id ASC"
  );

  if (existingRes.rows.length >= 2) {
    console.log(
      `Sudah ada ${existingRes.rows.length} akun terdaftar (${existingRes.rows
        .map((r) => String(r.nickname))
        .join(", ")}). Tidak menambah akun baru.`
    );
    client.close();
    return;
  }

  const needed = 2 - existingRes.rows.length;
  console.log(`\nMembuat ${needed} akun pengguna (nama dan PIN tidak disimpan di kode).\n`);

  for (let i = existingRes.rows.length + 1; i <= 2; i++) {
    const envName = process.env[`SEED_USER_${i}_NAME`]?.trim();
    const envPin = process.env[`SEED_USER_${i}_PIN`]?.trim();

    let nickname = envName ?? "";
    while (!isValidNickname(nickname)) {
      nickname = await askText(`Masukkan nama panggilan akun ${i}: `);
      if (!isValidNickname(nickname)) {
        console.log("Nama harus 1-40 karakter.");
      }
    }

    const dup = await client.execute({
      sql: "SELECT id FROM users WHERE LOWER(nickname) = LOWER(?)",
      args: [nickname],
    });
    if (dup.rows.length > 0) {
      console.log(`Akun "${nickname}" sudah ada, dilewati.`);
      continue;
    }

    let pin = envPin ?? "";
    while (!isValidPin(pin)) {
      pin = await askSecret(`Masukkan PIN ${PIN_LENGTH} digit untuk ${nickname}: `);
      if (!isValidPin(pin)) {
        console.log(`PIN harus tepat ${PIN_LENGTH} digit angka. Coba lagi.`);
      }
    }

    const pinHash = await bcrypt.hash(pin, BCRYPT_SALT_ROUNDS);
    await client.execute({
      sql: "INSERT INTO users (nickname, pin_hash, ai_consent, ai_chat_consent) VALUES (?, ?, 1, 1)",
      args: [nickname, pinHash],
    });

    console.log(`Akun "${nickname}" berhasil disimpan.\n`);
  }

  const qSeed = await seedFallbackQuestions(client);
  console.log(
    `Soal cadangan: +${qSeed.insertedKenal} kenal, +${qSeed.insertedJujur} jujur.`
  );

  client.close();
  console.log("Seed akun & soal selesai.");
}

main().catch((err) => {
  console.error("Gagal menjalankan seed:", err);
  process.exit(1);
});
