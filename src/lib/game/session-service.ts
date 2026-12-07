import type { Client, Transaction } from "@libsql/client";
import { db as defaultDb } from "@/lib/db";
import { JUJUR_SESSION_SIZE, KENAL_SESSION_SIZE } from "@/lib/constants";
import { ensureQuestionStock } from "@/lib/questions/generator";
import { ensureDrawingPromptStock } from "@/lib/questions/drawing-generator";
import type { QuestionMode, GameMode } from "@/lib/questions/validator";
import { GameServiceError } from "./errors";
import {
  advanceDrawingRound,
  getDrawingSessionViewData,
  initDrawingRoundsForSession,
  submitDrawingAction,
  type DrawingGuessAction,
} from "./drawing-service";
import { computeKenalScores } from "./scoring";
import type {
  ActiveQuestionView,
  PlayerView,
  SessionHistoryItem,
  SessionStateView,
  SessionStatus,
} from "./types";

const PARTNER_ONLINE_WINDOW_MS = 8000;

export { GameServiceError };

function getSessionSize(mode: QuestionMode): number {
  return mode === "kenal" ? KENAL_SESSION_SIZE : JUJUR_SESSION_SIZE;
}

async function getUserThemeMap(client: Client | Transaction): Promise<Map<number, "blue" | "pink">> {
  const res = await client.execute("SELECT id FROM users ORDER BY id ASC");
  const map = new Map<number, "blue" | "pink">();
  res.rows.forEach((row, index) => {
    map.set(Number(row.id), index === 1 ? "pink" : "blue");
  });
  return map;
}

async function pickSessionQuestionIds(
  tx: Transaction,
  mode: QuestionMode
): Promise<number[]> {
  const needed = getSessionSize(mode);

  if (mode === "kenal") {
    const unusedRes = await tx.execute({
      sql: `SELECT q.id
            FROM questions q
            WHERE q.mode = 'kenal'
              AND q.id NOT IN (SELECT DISTINCT question_id FROM session_questions)
            ORDER BY RANDOM()
            LIMIT ?`,
      args: [needed],
    });

    const ids = unusedRes.rows.map((r) => Number(r.id));
    if (ids.length >= needed) return ids;

    // Fallback jika semua soal belum dimainkan habis dan AI mati: ambil yang paling lama/jarang dimainkan
    const placeholders =
      ids.length > 0 ? ids.map(() => "?").join(",") : null;
    const extraRes = await tx.execute({
      sql: `SELECT q.id
            FROM questions q
            LEFT JOIN session_questions sq ON sq.question_id = q.id
            WHERE q.mode = 'kenal'
              ${placeholders ? `AND q.id NOT IN (${placeholders})` : ""}
            GROUP BY q.id
            ORDER BY COUNT(sq.session_id) ASC, RANDOM()
            LIMIT ?`,
      args: [...ids, needed - ids.length],
    });

    return [...ids, ...extraRes.rows.map((r) => Number(r.id))];
  }

  // Mode 'jujur': bertahap dari level 1 (ringan) ke level 3 (dalam), total 5 soal
  const unusedRes = await tx.execute({
    sql: `SELECT q.id, COALESCE(q.level, 2) AS level
          FROM questions q
          WHERE q.mode = 'jujur'
            AND q.id NOT IN (SELECT DISTINCT question_id FROM session_questions)
          ORDER BY RANDOM()`,
  });

  const pool = unusedRes.rows.map((r) => ({
    id: Number(r.id),
    level: Number(r.level),
  }));

  const pickByTargetLevels = (
    candidates: Array<{ id: number; level: number }>,
    targetLevels: number[]
  ) => {
    const chosen: Array<{ id: number; level: number }> = [];
    const usedIds = new Set<number>();

    for (const target of targetLevels) {
      const exact = candidates.find(
        (c) => c.level === target && !usedIds.has(c.id)
      );
      if (exact) {
        chosen.push(exact);
        usedIds.add(exact.id);
      }
    }

    for (const c of candidates) {
      if (chosen.length >= needed) break;
      if (!usedIds.has(c.id)) {
        chosen.push(c);
        usedIds.add(c.id);
      }
    }
    return chosen;
  };

  let picked = pickByTargetLevels(pool, [1, 1, 2, 2, 3]);

  if (picked.length < needed) {
    const alreadyIds = picked.map((p) => p.id);
    const placeholders =
      alreadyIds.length > 0 ? alreadyIds.map(() => "?").join(",") : null;
    const extraRes = await tx.execute({
      sql: `SELECT q.id, COALESCE(q.level, 2) AS level
            FROM questions q
            LEFT JOIN session_questions sq ON sq.question_id = q.id
            WHERE q.mode = 'jujur'
              ${placeholders ? `AND q.id NOT IN (${placeholders})` : ""}
            GROUP BY q.id
            ORDER BY COUNT(sq.session_id) ASC, RANDOM()`,
      args: alreadyIds,
    });
    const extraPool = extraRes.rows.map((r) => ({
      id: Number(r.id),
      level: Number(r.level),
    }));
    picked = [
      ...picked,
      ...pickByTargetLevels(extraPool, [1, 2, 3]).slice(
        0,
        needed - picked.length
      ),
    ];
  }

  // Urutkan agar soal ringan (level 1) selalu muncul lebih dulu menuju level 3
  picked.sort((a, b) => a.level - b.level);
  return picked.slice(0, needed).map((p) => p.id);
}

/**
 * Bergabung atau membuat ruang main untuk mode yang dipilih.
 */
export async function joinOrCreateSession(
  userId: number,
  mode: GameMode,
  client: Client = defaultDb
): Promise<{ sessionId: number }> {
  const nowIso = new Date().toISOString();
  const tx = await client.transaction("write");

  try {
    // 1. Jika user sudah aktif di sesi waiting/playing untuk mode yang sama, kembalikan sesi itu (idempotent)
    const ownActiveRes = await tx.execute({
      sql: `SELECT s.id, s.mode, s.status
            FROM sessions s
            JOIN session_players sp ON sp.session_id = s.id
            WHERE sp.user_id = ?
              AND sp.left_at IS NULL
              AND s.status IN ('waiting', 'playing')
            ORDER BY s.id DESC
            LIMIT 1`,
      args: [userId],
    });

    if (ownActiveRes.rows.length > 0) {
      const existing = ownActiveRes.rows[0];
      const existingId = Number(existing.id);
      const existingMode = String(existing.mode);

      if (existingMode === mode) {
        await tx.execute({
          sql: "UPDATE session_players SET last_seen_at = ? WHERE session_id = ? AND user_id = ?",
          args: [nowIso, existingId, userId],
        });
        await tx.commit();
        return { sessionId: existingId };
      }

      // Jika sedang bermain di mode lain, user harus keluar dulu
      if (String(existing.status) === "playing") {
        await tx.rollback();
        throw new GameServiceError(
          "Kamu masih punya permainan yang sedang berlangsung. Selesaikan atau keluar dulu.",
          409
        );
      }

      // Jika hanya di waiting room mode lain, tandai keluar dari waiting room lama
      await tx.execute({
        sql: "UPDATE session_players SET left_at = ?, ready = 0 WHERE session_id = ? AND user_id = ?",
        args: [nowIso, existingId, userId],
      });
      const remainingRes = await tx.execute({
        sql: "SELECT COUNT(*) AS cnt FROM session_players WHERE session_id = ? AND left_at IS NULL",
        args: [existingId],
      });
      if (Number(remainingRes.rows[0]?.cnt ?? 0) === 0) {
        await tx.execute({
          sql: "UPDATE sessions SET status = 'finished', updated_at = ? WHERE id = ?",
          args: [nowIso, existingId],
        });
      }
    }

    // 2. Cari sesi waiting untuk mode yang sama dengan < 2 pemain aktif
    const waitingRes = await tx.execute({
      sql: `SELECT s.id
            FROM sessions s
            WHERE s.mode = ?
              AND s.status = 'waiting'
              AND (SELECT COUNT(*) FROM session_players sp WHERE sp.session_id = s.id AND sp.left_at IS NULL) < 2
            ORDER BY s.id DESC
            LIMIT 1`,
      args: [mode],
    });

    let sessionId: number;
    if (waitingRes.rows.length > 0) {
      sessionId = Number(waitingRes.rows[0].id);
      await tx.execute({
        sql: `INSERT INTO session_players (session_id, user_id, ready, last_seen_at, left_at)
              VALUES (?, ?, 0, ?, NULL)
              ON CONFLICT(session_id, user_id) DO UPDATE SET
                ready = 0,
                last_seen_at = excluded.last_seen_at,
                left_at = NULL`,
        args: [sessionId, userId, nowIso],
      });
    } else {
      const createRes = await tx.execute({
        sql: "INSERT INTO sessions (mode, status, current_position, updated_at) VALUES (?, 'waiting', 0, ?)",
        args: [mode, nowIso],
      });
      sessionId = Number(createRes.lastInsertRowid);
      await tx.execute({
        sql: `INSERT INTO session_players (session_id, user_id, ready, last_seen_at, left_at)
              VALUES (?, ?, 0, ?, NULL)`,
        args: [sessionId, userId, nowIso],
      });
    }

    await tx.commit();
    return { sessionId };
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function getActiveSessionForUser(
  userId: number,
  client: Client = defaultDb
): Promise<{ id: number; mode: GameMode; status: SessionStatus } | null> {
  const res = await client.execute({
    sql: `SELECT s.id, s.mode, s.status
          FROM sessions s
          JOIN session_players sp ON sp.session_id = s.id
          WHERE sp.user_id = ?
            AND sp.left_at IS NULL
            AND s.status IN ('waiting', 'playing')
          ORDER BY s.id DESC
          LIMIT 1`,
    args: [userId],
  });

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  return {
    id: Number(row.id),
    mode: String(row.mode) as GameMode,
    status: String(row.status) as SessionStatus,
  };
}

export async function setPlayerReady(
  sessionId: number,
  userId: number,
  ready: boolean,
  client: Client = defaultDb
): Promise<SessionStateView> {
  const nowIso = new Date().toISOString();

  // Cek mode dulu untuk prepare stok di luar lock write DB jika perlu
  const checkRes = await client.execute({
    sql: "SELECT mode, status FROM sessions WHERE id = ?",
    args: [sessionId],
  });
  if (checkRes.rows.length === 0) {
    throw new GameServiceError("Sesi tidak ditemukan", 404);
  }
  const mode = String(checkRes.rows[0].mode) as GameMode;

  if (ready && String(checkRes.rows[0].status) === "waiting") {
    if (mode === "gambar") {
      await ensureDrawingPromptStock({}, undefined, client);
    } else {
      await ensureQuestionStock(mode, {}, undefined, client);
    }
  }

  const tx = await client.transaction("write");
  try {
    const sessRes = await tx.execute({
      sql: "SELECT id, mode, status FROM sessions WHERE id = ?",
      args: [sessionId],
    });
    if (sessRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Sesi tidak ditemukan", 404);
    }

    const playerRes = await tx.execute({
      sql: "SELECT left_at FROM session_players WHERE session_id = ? AND user_id = ?",
      args: [sessionId, userId],
    });
    if (playerRes.rows.length === 0 || playerRes.rows[0].left_at !== null) {
      await tx.rollback();
      throw new GameServiceError("Kamu tidak terdaftar di sesi ini", 403);
    }

    const status = String(sessRes.rows[0].status) as SessionStatus;
    if (status === "waiting") {
      await tx.execute({
        sql: "UPDATE session_players SET ready = ?, last_seen_at = ? WHERE session_id = ? AND user_id = ?",
        args: [ready ? 1 : 0, nowIso, sessionId, userId],
      });

      const playersRes = await tx.execute({
        sql: "SELECT user_id, ready FROM session_players WHERE session_id = ? AND left_at IS NULL",
        args: [sessionId],
      });

      const allReady =
        playersRes.rows.length >= 2 &&
        playersRes.rows.every((p) => Number(p.ready) === 1);

      if (allReady) {
        if (mode === "gambar") {
          const playerIds = playersRes.rows.map((p) => Number(p.user_id));
          await initDrawingRoundsForSession(tx, sessionId, playerIds, nowIso);
        } else {
          const existingQuestionsRes = await tx.execute({
            sql: "SELECT COUNT(*) AS cnt FROM session_questions WHERE session_id = ?",
            args: [sessionId],
          });

          if (Number(existingQuestionsRes.rows[0]?.cnt ?? 0) === 0) {
            const pickedIds = await pickSessionQuestionIds(tx, mode);
            if (pickedIds.length === 0) {
              await tx.rollback();
              throw new GameServiceError(
                "Soal belum tersedia. Coba jalankan seed soal terlebih dahulu.",
                503
              );
            }

            for (let pos = 0; pos < pickedIds.length; pos++) {
              await tx.execute({
                sql: `INSERT OR IGNORE INTO session_questions (session_id, question_id, position, skipped)
                      VALUES (?, ?, ?, 0)`,
                args: [sessionId, pickedIds[pos], pos],
              });
            }
          }
        }

        await tx.execute({
          sql: "UPDATE sessions SET status = 'playing', current_position = 0, updated_at = ? WHERE id = ? AND status = 'waiting'",
          args: [nowIso, sessionId],
        });
      }
    }

    await tx.commit();
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }

  return getSessionState(sessionId, userId, client, false);
}

export async function submitAnswer(
  sessionId: number,
  userId: number,
  params: { position: number; answer: string; guess: string | null },
  client: Client = defaultDb
): Promise<SessionStateView> {
  const nowIso = new Date().toISOString();
  const tx = await client.transaction("write");

  try {
    const sessRes = await tx.execute({
      sql: "SELECT mode, status, current_position FROM sessions WHERE id = ?",
      args: [sessionId],
    });
    if (sessRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Sesi tidak ditemukan", 404);
    }

    const mode = String(sessRes.rows[0].mode) as GameMode;
    const status = String(sessRes.rows[0].status) as SessionStatus;
    const currentPosition = Number(sessRes.rows[0].current_position);

    if (mode === "gambar") {
      await tx.rollback();
      throw new GameServiceError(
        "Gunakan endpoint khusus Tebak Gambar untuk menggambar atau menebak",
        400
      );
    }

    const playerCheck = await tx.execute({
      sql: "SELECT left_at FROM session_players WHERE session_id = ? AND user_id = ?",
      args: [sessionId, userId],
    });
    if (playerCheck.rows.length === 0 || playerCheck.rows[0].left_at !== null) {
      await tx.rollback();
      throw new GameServiceError("Kamu tidak terdaftar di sesi ini", 403);
    }

    if (status !== "playing") {
      await tx.commit();
      return getSessionState(sessionId, userId, client, false);
    }

    if (params.position !== currentPosition) {
      // Idempotent jika user mengirim ulang untuk soal sebelumnya
      await tx.commit();
      return getSessionState(sessionId, userId, client, false);
    }

    if (mode === "kenal") {
      if (!/^[0-3]$/.test(params.answer) || !params.guess || !/^[0-3]$/.test(params.guess)) {
        await tx.rollback();
        throw new GameServiceError("Pilihan jawaban dan tebakan harus antara 0 sampai 3", 400);
      }
    } else {
      if (!params.answer.trim()) {
        await tx.rollback();
        throw new GameServiceError("Jawaban tidak boleh kosong", 400);
      }
    }

    const qRes = await tx.execute({
      sql: "SELECT question_id, skipped FROM session_questions WHERE session_id = ? AND position = ?",
      args: [sessionId, currentPosition],
    });
    if (qRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Soal tidak ditemukan", 404);
    }
    if (Number(qRes.rows[0].skipped) === 1) {
      await tx.commit();
      return getSessionState(sessionId, userId, client, false);
    }

    const questionId = Number(qRes.rows[0].question_id);

    await tx.execute({
      sql: `INSERT OR IGNORE INTO answers (session_id, question_id, user_id, answer, guess, done)
            VALUES (?, ?, ?, ?, ?, 0)`,
      args: [
        sessionId,
        questionId,
        userId,
        params.answer.trim(),
        mode === "kenal" ? params.guess : null,
      ],
    });

    await tx.execute({
      sql: "UPDATE session_players SET last_seen_at = ? WHERE session_id = ? AND user_id = ?",
      args: [nowIso, sessionId, userId],
    });

    await tx.commit();
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }

  return getSessionState(sessionId, userId, client, false);
}

export async function submitGambarRoundAction(
  sessionId: number,
  userId: number,
  userNickname: string,
  params: DrawingGuessAction,
  client: Client = defaultDb
): Promise<SessionStateView> {
  return submitDrawingAction(
    sessionId,
    userId,
    userNickname,
    params,
    getSessionState,
    client
  );
}

export async function markQuestionDoneAndAdvance(
  sessionId: number,
  userId: number,
  position: number,
  client: Client = defaultDb
): Promise<SessionStateView> {
  const modeCheck = await client.execute({
    sql: "SELECT mode FROM sessions WHERE id = ?",
    args: [sessionId],
  });
  if (modeCheck.rows.length > 0 && String(modeCheck.rows[0].mode) === "gambar") {
    return advanceDrawingRound(
      sessionId,
      userId,
      position,
      getSessionState,
      client
    );
  }

  const nowIso = new Date().toISOString();
  const tx = await client.transaction("write");

  try {
    const sessRes = await tx.execute({
      sql: "SELECT status, current_position FROM sessions WHERE id = ?",
      args: [sessionId],
    });
    if (sessRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Sesi tidak ditemukan", 404);
    }

    const playerCheck = await tx.execute({
      sql: "SELECT left_at FROM session_players WHERE session_id = ? AND user_id = ?",
      args: [sessionId, userId],
    });
    if (playerCheck.rows.length === 0 || playerCheck.rows[0].left_at !== null) {
      await tx.rollback();
      throw new GameServiceError("Kamu tidak terdaftar di sesi ini", 403);
    }

    const status = String(sessRes.rows[0].status) as SessionStatus;
    const currentPosition = Number(sessRes.rows[0].current_position);

    // Idempotent: jika sudah lanjut ke posisi berikutnya atau selesai, tidak melompati soal!
    if (status !== "playing" || currentPosition !== position) {
      await tx.commit();
      return getSessionState(sessionId, userId, client, false);
    }

    const qRes = await tx.execute({
      sql: "SELECT question_id, skipped FROM session_questions WHERE session_id = ? AND position = ?",
      args: [sessionId, position],
    });
    if (qRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Soal tidak ditemukan", 404);
    }

    if (Number(qRes.rows[0].skipped) === 1) {
      await tx.commit();
      return getSessionState(sessionId, userId, client, false);
    }

    const questionId = Number(qRes.rows[0].question_id);

    const ansCountRes = await tx.execute({
      sql: "SELECT COUNT(*) AS cnt FROM answers WHERE session_id = ? AND question_id = ?",
      args: [sessionId, questionId],
    });
    if (Number(ansCountRes.rows[0]?.cnt ?? 0) < 2) {
      await tx.rollback();
      throw new GameServiceError("Menunggu kedua jawaban masuk dulu", 409);
    }

    await tx.execute({
      sql: "UPDATE answers SET done = 1 WHERE session_id = ? AND question_id = ? AND user_id = ?",
      args: [sessionId, questionId, userId],
    });

    const doneRes = await tx.execute({
      sql: "SELECT COUNT(*) AS cnt FROM answers WHERE session_id = ? AND question_id = ? AND done = 1",
      args: [sessionId, questionId],
    });

    if (Number(doneRes.rows[0]?.cnt ?? 0) >= 2) {
      const totalRes = await tx.execute({
        sql: "SELECT COUNT(*) AS cnt FROM session_questions WHERE session_id = ?",
        args: [sessionId],
      });
      const totalQuestions = Number(totalRes.rows[0]?.cnt ?? 0);
      const nextPosition = position + 1;

      if (nextPosition >= totalQuestions) {
        await tx.execute({
          sql: `UPDATE sessions
                SET status = 'finished', updated_at = ?
                WHERE id = ? AND status = 'playing' AND current_position = ?`,
          args: [nowIso, sessionId, position],
        });
      } else {
        await tx.execute({
          sql: `UPDATE sessions
                SET current_position = ?, updated_at = ?
                WHERE id = ? AND status = 'playing' AND current_position = ?`,
          args: [nextPosition, nowIso, sessionId, position],
        });
      }
    }

    await tx.execute({
      sql: "UPDATE session_players SET last_seen_at = ? WHERE session_id = ? AND user_id = ?",
      args: [nowIso, sessionId, userId],
    });

    await tx.commit();
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }

  return getSessionState(sessionId, userId, client, false);
}

export async function skipCurrentQuestion(
  sessionId: number,
  userId: number,
  position: number,
  client: Client = defaultDb
): Promise<SessionStateView> {
  const nowIso = new Date().toISOString();
  const tx = await client.transaction("write");

  try {
    const sessRes = await tx.execute({
      sql: "SELECT mode, status, current_position FROM sessions WHERE id = ?",
      args: [sessionId],
    });
    if (sessRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Sesi tidak ditemukan", 404);
    }

    const mode = String(sessRes.rows[0].mode) as QuestionMode;
    if (mode !== "jujur") {
      await tx.rollback();
      throw new GameServiceError("Lewati soal hanya tersedia di Kotak Jujur", 400);
    }

    const playerCheck = await tx.execute({
      sql: "SELECT left_at FROM session_players WHERE session_id = ? AND user_id = ?",
      args: [sessionId, userId],
    });
    if (playerCheck.rows.length === 0 || playerCheck.rows[0].left_at !== null) {
      await tx.rollback();
      throw new GameServiceError("Kamu tidak terdaftar di sesi ini", 403);
    }

    const status = String(sessRes.rows[0].status) as SessionStatus;
    const currentPosition = Number(sessRes.rows[0].current_position);

    if (status !== "playing" || currentPosition !== position) {
      await tx.commit();
      return getSessionState(sessionId, userId, client, false);
    }

    const qRes = await tx.execute({
      sql: "SELECT question_id, skipped FROM session_questions WHERE session_id = ? AND position = ?",
      args: [sessionId, position],
    });
    if (qRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Soal tidak ditemukan", 404);
    }

    const questionId = Number(qRes.rows[0].question_id);

    // Jangan izinkan skip jika kedua jawaban sudah terbuka
    const ansCountRes = await tx.execute({
      sql: "SELECT COUNT(*) AS cnt FROM answers WHERE session_id = ? AND question_id = ?",
      args: [sessionId, questionId],
    });
    if (Number(ansCountRes.rows[0]?.cnt ?? 0) >= 2) {
      await tx.rollback();
      throw new GameServiceError("Kedua jawaban sudah masuk dan terbuka", 409);
    }

    await tx.execute({
      sql: "UPDATE session_questions SET skipped = 1 WHERE session_id = ? AND position = ?",
      args: [sessionId, position],
    });

    const totalRes = await tx.execute({
      sql: "SELECT COUNT(*) AS cnt FROM session_questions WHERE session_id = ?",
      args: [sessionId],
    });
    const totalQuestions = Number(totalRes.rows[0]?.cnt ?? 0);
    const nextPosition = position + 1;

    if (nextPosition >= totalQuestions) {
      await tx.execute({
        sql: `UPDATE sessions
              SET status = 'finished', updated_at = ?
              WHERE id = ? AND status = 'playing' AND current_position = ?`,
        args: [nowIso, sessionId, position],
      });
    } else {
      await tx.execute({
        sql: `UPDATE sessions
              SET current_position = ?, updated_at = ?
              WHERE id = ? AND status = 'playing' AND current_position = ?`,
        args: [nextPosition, nowIso, sessionId, position],
      });
    }

    await tx.execute({
      sql: "UPDATE session_players SET last_seen_at = ? WHERE session_id = ? AND user_id = ?",
      args: [nowIso, sessionId, userId],
    });

    await tx.commit();
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }

  return getSessionState(sessionId, userId, client, false);
}

export async function leaveSession(
  sessionId: number,
  userId: number,
  client: Client = defaultDb
): Promise<{ ok: true }> {
  const nowIso = new Date().toISOString();
  const tx = await client.transaction("write");

  try {
    const sessRes = await tx.execute({
      sql: "SELECT status FROM sessions WHERE id = ?",
      args: [sessionId],
    });
    if (sessRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Sesi tidak ditemukan", 404);
    }

    await tx.execute({
      sql: "UPDATE session_players SET left_at = ?, ready = 0 WHERE session_id = ? AND user_id = ?",
      args: [nowIso, sessionId, userId],
    });

    const remainingRes = await tx.execute({
      sql: "SELECT COUNT(*) AS cnt FROM session_players WHERE session_id = ? AND left_at IS NULL",
      args: [sessionId],
    });

    const status = String(sessRes.rows[0].status) as SessionStatus;
    const remaining = Number(remainingRes.rows[0]?.cnt ?? 0);

    if (status === "playing" || remaining === 0) {
      await tx.execute({
        sql: "UPDATE sessions SET status = 'finished', updated_at = ? WHERE id = ?",
        args: [nowIso, sessionId],
      });
    }

    await tx.commit();
    return { ok: true };
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function getSessionState(
  sessionId: number,
  userId: number,
  client: Client = defaultDb,
  touchHeartbeat = true
): Promise<SessionStateView> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (touchHeartbeat) {
    await client.execute({
      sql: "UPDATE session_players SET last_seen_at = ? WHERE session_id = ? AND user_id = ? AND left_at IS NULL",
      args: [nowIso, sessionId, userId],
    });
  }

  const sessRes = await client.execute({
    sql: "SELECT id, mode, status, current_position, created_at FROM sessions WHERE id = ?",
    args: [sessionId],
  });
  if (sessRes.rows.length === 0) {
    throw new GameServiceError("Sesi tidak ditemukan", 404);
  }
  const sRow = sessRes.rows[0];
  const mode = String(sRow.mode) as GameMode;
  const status = String(sRow.status) as SessionStatus;
  const currentPosition = Number(sRow.current_position);

  const playersRes = await client.execute({
    sql: `SELECT sp.user_id, sp.ready, sp.last_seen_at, sp.left_at, u.nickname
          FROM session_players sp
          JOIN users u ON u.id = sp.user_id
          WHERE sp.session_id = ?
          ORDER BY sp.user_id ASC`,
    args: [sessionId],
  });

  const isMember = playersRes.rows.some((r) => Number(r.user_id) === userId);
  if (!isMember) {
    throw new GameServiceError("Kamu tidak punya akses ke sesi ini", 403);
  }

  const themeMap = await getUserThemeMap(client);

  let me: PlayerView | null = null;
  let partner: PlayerView | null = null;

  for (const row of playersRes.rows) {
    const pUserId = Number(row.user_id);
    const lastSeenMs = row.last_seen_at
      ? Date.parse(String(row.last_seen_at))
      : 0;
    const isLeft = row.left_at !== null;
    const isOnline =
      !isLeft &&
      Number.isFinite(lastSeenMs) &&
      nowMs - lastSeenMs <= PARTNER_ONLINE_WINDOW_MS;

    const view: PlayerView = {
      userId: pUserId,
      nickname: String(row.nickname),
      theme: themeMap.get(pUserId) ?? "blue",
      ready: Number(row.ready) === 1,
      online: pUserId === userId ? true : isOnline,
      left: isLeft,
    };

    if (pUserId === userId) {
      me = view;
    } else {
      partner = view;
    }
  }

  if (!me) {
    throw new GameServiceError("Pemain tidak ditemukan", 403);
  }

  if (mode === "gambar") {
    const drawingData = await getDrawingSessionViewData({
      client,
      sessionId,
      userId,
      status,
      currentPosition,
      me,
      partner,
      nowMs,
    });

    return {
      session: {
        id: Number(sRow.id),
        mode,
        status,
        currentPosition,
        totalQuestions: drawingData.totalRounds,
        createdAt: String(sRow.created_at),
      },
      me,
      partner,
      currentQuestion: null,
      currentDrawingRound: drawingData.currentDrawingRound,
      skippedPositions: [],
      scores: {
        myScore: drawingData.myScore,
        partnerScore: drawingData.partnerScore,
        maxScore: drawingData.totalRounds,
      },
      history: [],
      drawingHistory: drawingData.drawingHistory,
    };
  }

  const sqRes = await client.execute({
    sql: `SELECT sq.question_id, sq.position, sq.skipped, q.text, q.options, q.level
          FROM session_questions sq
          JOIN questions q ON q.id = sq.question_id
          WHERE sq.session_id = ?
          ORDER BY sq.position ASC`,
    args: [sessionId],
  });

  const answersRes = await client.execute({
    sql: `SELECT a.question_id, a.user_id, a.answer, a.guess, a.done, sq.skipped
          FROM answers a
          JOIN session_questions sq
            ON sq.session_id = a.session_id AND sq.question_id = a.question_id
          WHERE a.session_id = ?`,
    args: [sessionId],
  });

  const answersByQuestion = new Map<
    number,
    {
      my?: { answer: string; guess: string | null; done: boolean };
      partner?: { answer: string; guess: string | null; done: boolean };
    }
  >();

  for (const row of answersRes.rows) {
    const qId = Number(row.question_id);
    const aUserId = Number(row.user_id);
    const entry = answersByQuestion.get(qId) ?? {};
    const parsed = {
      answer: String(row.answer),
      guess: row.guess !== null ? String(row.guess) : null,
      done: Number(row.done) === 1,
    };
    if (aUserId === userId) entry.my = parsed;
    else entry.partner = parsed;
    answersByQuestion.set(qId, entry);
  }

  const skippedPositions = sqRes.rows
    .filter((r) => Number(r.skipped) === 1)
    .map((r) => Number(r.position));

  const scoreResult =
    mode === "kenal"
      ? computeKenalScores(
        answersRes.rows.map((r) => ({
          questionId: Number(r.question_id),
          userId: Number(r.user_id),
          answer: String(r.answer),
          guess: r.guess !== null ? String(r.guess) : null,
          skipped: Number(r.skipped) === 1,
        })),
        userId,
        partner?.userId ?? null
      )
      : {
        myScore: 0,
        partnerScore: 0,
        revealedCount: 0,
        byQuestion: new Map<number, { myPoint: number; partnerPoint: number }>(),
      };

  let currentQuestion: ActiveQuestionView | null = null;
  if (status === "playing") {
    const activeRow = sqRes.rows.find(
      (r) => Number(r.position) === currentPosition
    );
    if (activeRow) {
      const qId = Number(activeRow.question_id);
      const isSkipped = Number(activeRow.skipped) === 1;
      const ans = answersByQuestion.get(qId);
      const bothAnswered = Boolean(!isSkipped && ans?.my && ans?.partner);

      currentQuestion = {
        position: currentPosition,
        questionId: qId,
        text: String(activeRow.text),
        options: activeRow.options ? (JSON.parse(String(activeRow.options)) as string[]) : null,
        level: activeRow.level !== null ? Number(activeRow.level) : null,
        phase: bothAnswered ? "revealed" : "answering",
        myAnswer: isSkipped ? null : (ans?.my?.answer ?? null),
        myGuess: isSkipped ? null : (ans?.my?.guess ?? null),
        myDone: ans?.my?.done ?? false,
        partnerAnswered: Boolean(!isSkipped && ans?.partner),
        partnerDone: ans?.partner?.done ?? false,
        // ATURAN PRIVASI WAJIB: null sebelum dua jawaban masuk atau jika skipped!
        partnerAnswer: bothAnswered ? ans!.partner!.answer : null,
        partnerGuess: bothAnswered ? ans!.partner!.guess : null,
      };
    }
  }

  // History hanya dibangun jika sesi sudah finished dan hanya membuka soal yang benar-benar revealed (2 jawaban & tidak di-skip)
  const history: SessionHistoryItem[] = [];
  if (status === "finished") {
    for (const r of sqRes.rows) {
      const qId = Number(r.question_id);
      const isSkipped = Number(r.skipped) === 1;
      const ans = answersByQuestion.get(qId);
      const bothAnswered = Boolean(!isSkipped && ans?.my && ans?.partner);
      const pts = scoreResult.byQuestion.get(qId) ?? {
        myPoint: 0,
        partnerPoint: 0,
      };

      history.push({
        position: Number(r.position),
        questionId: qId,
        text: String(r.text),
        options: r.options ? (JSON.parse(String(r.options)) as string[]) : null,
        level: r.level !== null ? Number(r.level) : null,
        skipped: isSkipped,
        myAnswer: bothAnswered ? ans!.my!.answer : null,
        myGuess: bothAnswered ? ans!.my!.guess : null,
        partnerAnswer: bothAnswered ? ans!.partner!.answer : null,
        partnerGuess: bothAnswered ? ans!.partner!.guess : null,
        myPoint: pts.myPoint,
        partnerPoint: pts.partnerPoint,
      });
    }
  }

  return {
    session: {
      id: Number(sRow.id),
      mode,
      status,
      currentPosition,
      totalQuestions: sqRes.rows.length,
      createdAt: String(sRow.created_at),
    },
    me,
    partner,
    currentQuestion,
    skippedPositions,
    scores: {
      myScore: scoreResult.myScore,
      partnerScore: scoreResult.partnerScore,
      maxScore: sqRes.rows.length,
    },
    history,
  };
}
