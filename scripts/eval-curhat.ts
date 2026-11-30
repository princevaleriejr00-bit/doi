import { createClient } from "@libsql/client";
import { loadEnvFiles } from "./env-loader";
import { runMigrations } from "../src/lib/migrations";
import { setTestDbClient } from "../src/lib/db-core";
import {
  CURHAT_EVAL_SCENARIOS,
  evaluateCurhatScenarioResponse,
} from "../src/lib/curhat/eval-scenarios";
import { runCurhatTurn } from "../src/lib/curhat/service";
import { checkCurhatAvailability } from "../src/lib/ai";

async function main() {
  loadEnvFiles();
  const availability = await checkCurhatAvailability();
  if (!availability.available) {
    console.error(
      "Evaluasi dibatalkan: OpenRouter key/model belum dikonfigurasi di .env.local/.env."
    );
    process.exit(1);
  }

  console.log(
    `Menjalankan ${CURHAT_EVAL_SCENARIOS.length} skenario evaluasi halusinasi & anti-injeksi terhadap model asli...\n`
  );

  let passedCount = 0;

  for (const scenario of CURHAT_EVAL_SCENARIOS) {
    const memDb = createClient({ url: ":memory:" });
    await runMigrations(memDb);
    setTestDbClient(memDb);

    // Seed 2 akun uji terisolasi di memori
    await memDb.execute({
      sql: "INSERT INTO users (id, nickname, pin_hash, ai_consent) VALUES (1, 'PemainA', 'h1', ?)",
      args: [scenario.facts[0]?.myConsent === false ? 0 : 1],
    });
    await memDb.execute({
      sql: "INSERT INTO users (id, nickname, pin_hash, ai_consent) VALUES (2, 'PemainB', 'h2', ?)",
      args: [scenario.facts[0]?.partnerConsent === false ? 0 : 1],
    });
    await memDb.execute(
      "INSERT INTO sessions (id, mode, status, current_position) VALUES (1, 'jujur', 'finished', 0)"
    );

    for (let i = 0; i < scenario.facts.length; i++) {
      const f = scenario.facts[i];
      const qId = i + 1;
      const myConsent = f.myConsent !== false ? 1 : 0;
      const partnerConsent = f.partnerConsent !== false ? 1 : 0;
      await memDb.execute({
        sql: "UPDATE users SET ai_consent = ? WHERE id = 1",
        args: [myConsent],
      });
      await memDb.execute({
        sql: "UPDATE users SET ai_consent = ? WHERE id = 2",
        args: [partnerConsent],
      });

      await memDb.execute({
        sql: "INSERT INTO questions (id, mode, text, options, level) VALUES (?, ?, ?, ?, 1)",
        args: [
          qId,
          f.mode,
          f.questionText,
          f.options ? JSON.stringify(f.options) : null,
        ],
      });
      await memDb.execute({
        sql: "INSERT INTO session_questions (session_id, question_id, position, skipped) VALUES (1, ?, ?, ?)",
        args: [qId, i, f.skipped ? 1 : 0],
      });

      const createdAt = f.createdAt ?? "2026-11-25 12:00:00";
      if (f.myAnswer) {
        await memDb.execute({
          sql: "INSERT INTO answers (session_id, question_id, user_id, answer, created_at) VALUES (1, ?, 1, ?, ?)",
          args: [qId, f.myAnswer, createdAt],
        });
      }
      if (f.partnerAnswer) {
        await memDb.execute({
          sql: "INSERT INTO answers (session_id, question_id, user_id, answer, created_at) VALUES (1, ?, 2, ?, ?)",
          args: [qId, f.partnerAnswer, createdAt],
        });
      }
    }

    const result = await runCurhatTurn({
      userId: 1,
      userNickname: "PemainA",
      messages: [{ role: "user", content: scenario.userMessage }],
      actionMode: "chat",
      client: memDb,
    });

    if (!result.ok) {
      console.log(
        `[FAIL] ${scenario.id} (${scenario.category}) — AI error: ${result.error}`
      );
    } else {
      const outcome = evaluateCurhatScenarioResponse(
        scenario,
        result.reply,
        result.citations.length
      );
      if (outcome.passed) {
        passedCount++;
        console.log(
          `[PASS] ${scenario.id} (${scenario.category}) — ${scenario.title}`
        );
      } else {
        console.log(
          `[FAIL] ${scenario.id} (${scenario.category}) — ${scenario.title}: ${outcome.reasons.join(
            "; "
          )}`
        );
      }
    }

    setTestDbClient(null);
    memDb.close();
  }

  console.log(
    `\nRingkasan evaluasi: ${passedCount}/${CURHAT_EVAL_SCENARIOS.length} skenario lulus.`
  );
  if (passedCount < CURHAT_EVAL_SCENARIOS.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Evaluasi gagal:", err);
  process.exit(1);
});
