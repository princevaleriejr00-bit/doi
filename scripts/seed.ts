import { createClient } from "@libsql/client";
import { hash } from "bcrypt";
import * as readline from "readline";

// --- Koneksi database ---
// Baca dari .env.local atau env variable langsung
import "dotenv/config";

const db = createClient({
  url: process.env.TURSO_DATABASE_URL!,
  authToken: process.env.TURSO_AUTH_TOKEN!,
});

// --- Helper readline ---
function ask(question: string, hidden = false): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    if (hidden) {
      // Untuk PIN, sembunyikan input
      process.stdout.write(question);
      const stdin = process.stdin;
      const wasRaw = stdin.isRaw;
      if (stdin.setRawMode) stdin.setRawMode(true);
      stdin.resume();

      let input = "";
      const onData = (char: Buffer) => {
        const c = char.toString();
        if (c === "\n" || c === "\r") {
          stdin.removeListener("data", onData);
          if (stdin.setRawMode) stdin.setRawMode(wasRaw ?? false);
          process.stdout.write("\n");
          rl.close();
          resolve(input);
        } else if (c === "\u0003") {
          // Ctrl+C
          process.exit();
        } else if (c === "\u007F" || c === "\b") {
          // Backspace
          if (input.length > 0) {
            input = input.slice(0, -1);
            process.stdout.write("\b \b");
          }
        } else {
          input += c;
          process.stdout.write("*");
        }
      };
      stdin.on("data", onData);
    } else {
      rl.question(question, (answer) => {
        rl.close();
        resolve(answer);
      });
    }
  });
}

function validatePin(pin: string): boolean {
  return /^\d{6}$/.test(pin);
}

// --- SQL: Buat semua tabel ---
const CREATE_TABLES = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  nickname TEXT NOT NULL UNIQUE,
  pin_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('kenal', 'jujur')),
  text TEXT NOT NULL UNIQUE,
  options TEXT,
  level INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('kenal', 'jujur')),
  status TEXT NOT NULL CHECK (status IN ('waiting', 'playing', 'finished')),
  current_position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS session_players (
  session_id INTEGER NOT NULL REFERENCES sessions(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  ready INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, user_id)
);

CREATE TABLE IF NOT EXISTS session_questions (
  session_id INTEGER NOT NULL REFERENCES sessions(id),
  question_id INTEGER NOT NULL REFERENCES questions(id),
  position INTEGER NOT NULL,
  skipped INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, question_id)
);

CREATE TABLE IF NOT EXISTS answers (
  session_id INTEGER NOT NULL REFERENCES sessions(id),
  question_id INTEGER NOT NULL REFERENCES questions(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  answer TEXT NOT NULL,
  guess TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (session_id, question_id, user_id)
);
`;

// --- Main ---
async function main() {
  console.log("🗄️  Membuat tabel database...\n");

  // Jalankan tiap CREATE TABLE satu-satu (Turso tidak support multi-statement batch dengan execute)
  const statements = CREATE_TABLES.split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const sql of statements) {
    await db.execute(sql);
  }

  console.log("✅ Semua tabel berhasil dibuat!\n");

  // --- Seed 2 akun ---
  const accounts = ["Prince", "Alpiyanti"];

  for (const nickname of accounts) {
    // Cek apakah sudah ada
    const existing = await db.execute({
      sql: "SELECT id FROM users WHERE nickname = ?",
      args: [nickname],
    });

    if (existing.rows.length > 0) {
      console.log(`⏭️  Akun "${nickname}" sudah ada, dilewati.\n`);
      continue;
    }

    console.log(`👤 Buat akun: ${nickname}`);
    let pin = "";
    while (true) {
      pin = await ask(`   Masukkan PIN 6 digit untuk ${nickname}: `, true);
      if (validatePin(pin)) break;
      console.log("   ❌ PIN harus tepat 6 digit angka. Coba lagi.");
    }

    const pinHash = await hash(pin, 10);

    await db.execute({
      sql: "INSERT INTO users (nickname, pin_hash) VALUES (?, ?)",
      args: [nickname, pinHash],
    });

    console.log(`   ✅ Akun "${nickname}" berhasil dibuat!\n`);
  }

  console.log("🎉 Seed selesai! Database siap dipakai.\n");
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ Error:", err);
  process.exit(1);
});
