import type { Client, Transaction } from "@libsql/client";
import { z } from "zod";
import { db as defaultDb } from "@/lib/db";
import {
  GAMBAR_MAX_HINTS,
  GAMBAR_MAX_STROKE_POINTS,
  GAMBAR_MAX_STROKES,
  GAMBAR_MAX_STROKES_BYTES,
  GAMBAR_ROUNDS_PER_PLAYER,
  GAMBAR_ROUND_DURATION_SEC,
} from "@/lib/constants";
import {
  buildWordMask,
  countWordLetters,
  normalizeGuessWord,
  seedDrawingPrompts,
} from "@/lib/questions/drawing-bank";
import { GameServiceError } from "./errors";
import type {
  ActiveDrawingRoundView,
  DrawingGuessItem,
  DrawingHistoryItem,
  DrawingStroke,
  PlayerView,
  SessionStateView,
  SessionStatus,
} from "./types";

export const drawingPointSchema = z.object({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
});

export const drawingStrokeSchema = z.object({
  id: z.string().min(1).max(64),
  tool: z.enum(["pen", "eraser", "rect", "circle", "triangle"]),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  size: z.number().finite().min(1).max(40),
  points: z.array(drawingPointSchema).min(1).max(GAMBAR_MAX_STROKE_POINTS),
});

export const drawingStrokesArraySchema = z
  .array(drawingStrokeSchema)
  .max(GAMBAR_MAX_STROKES);

function safeParseJsonArray<T>(raw: unknown): T[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function shuffleIds(ids: number[]): number[] {
  const arr = [...ids];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function addSecondsIso(iso: string, seconds: number): string {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString();
}

/**
 * Menginisialisasi ronde Tebak Gambar secara dinamis mengikuti jumlah pemain aktif
 * (masing-masing mendapat giliran menggambar secara bergantian).
 */
export async function initDrawingRoundsForSession(
  tx: Transaction,
  sessionId: number,
  activePlayerIds: number[],
  nowIso: string
): Promise<void> {
  const existingRes = await tx.execute({
    sql: "SELECT COUNT(*) AS cnt FROM drawing_rounds WHERE session_id = ?",
    args: [sessionId],
  });
  if (Number(existingRes.rows[0]?.cnt ?? 0) > 0) {
    return;
  }

  const promptCountRes = await tx.execute(
    "SELECT COUNT(*) AS cnt FROM drawing_prompts"
  );
  if (Number(promptCountRes.rows[0]?.cnt ?? 0) === 0) {
    await seedDrawingPrompts(tx);
  }

  const playerCount = Math.max(2, activePlayerIds.length);
  const totalRounds = playerCount * GAMBAR_ROUNDS_PER_PLAYER;

  // Kumpulkan semua kata yang SUDAH pernah dipakai di sesi sebelumnya agar tidak terulang
  const usedWordsRes = await tx.execute(
    "SELECT DISTINCT word FROM drawing_rounds"
  );
  const usedNormalizedWords = new Set(
    usedWordsRes.rows.map((r) => normalizeGuessWord(String(r.word ?? "")))
  );

  const unusedCandidatesRes = await tx.execute({
    sql: `SELECT dp.id, dp.word, dp.category, dp.normalized_word,
                 COALESCE(dp.source, 'seed') AS source
          FROM drawing_prompts dp
          WHERE dp.id NOT IN (
            SELECT DISTINCT prompt_id FROM drawing_rounds WHERE prompt_id IS NOT NULL
          )
          ORDER BY CASE WHEN COALESCE(dp.source, 'seed') = 'ai' THEN 0 ELSE 1 END, RANDOM()`,
  });

  const picked: Array<{ id: number; word: string; category: string }> = [];
  for (const r of unusedCandidatesRes.rows) {
    if (picked.length >= totalRounds) break;
    const word = String(r.word);
    const norm = r.normalized_word
      ? String(r.normalized_word)
      : normalizeGuessWord(word);
    if (usedNormalizedWords.has(norm)) continue;
    picked.push({
      id: Number(r.id),
      word,
      category: String(r.category),
    });
    usedNormalizedWords.add(norm);
  }

  // Fallback hanya jika seluruh stok habis DAN AI sedang mati/rate-limited
  if (picked.length < totalRounds) {
    const pickedIds = picked.map((p) => p.id);
    const placeholders =
      pickedIds.length > 0 ? pickedIds.map(() => "?").join(",") : null;
    const extraRes = await tx.execute({
      sql: `SELECT dp.id, dp.word, dp.category
            FROM drawing_prompts dp
            LEFT JOIN drawing_rounds dr ON dr.prompt_id = dp.id
            ${placeholders ? `WHERE dp.id NOT IN (${placeholders})` : ""}
            GROUP BY dp.id
            ORDER BY COUNT(dr.session_id) ASC, COALESCE(MAX(dr.updated_at), '') ASC, RANDOM()
            LIMIT ?`,
      args: [...pickedIds, totalRounds - picked.length],
    });
    for (const r of extraRes.rows) {
      picked.push({
        id: Number(r.id),
        word: String(r.word),
        category: String(r.category),
      });
    }
  }

  if (picked.length === 0) {
    throw new GameServiceError(
      "Bank kata Tebak Gambar belum tersedia.",
      503
    );
  }

  const turnOrder = shuffleIds(activePlayerIds);

  for (let pos = 0; pos < totalRounds; pos++) {
    const prompt = picked[pos % picked.length];
    const drawerId = turnOrder[pos % turnOrder.length];
    const guesserId = turnOrder[(pos + 1) % turnOrder.length];
    const isFirstRound = pos === 0;
    const startedAt = isFirstRound ? nowIso : null;
    const deadlineAt = isFirstRound
      ? addSecondsIso(nowIso, GAMBAR_ROUND_DURATION_SEC)
      : null;

    await tx.execute({
      sql: `INSERT OR IGNORE INTO drawing_rounds (
              session_id, position, prompt_id, drawer_user_id, guesser_user_id,
              word, category, strokes_json, strokes_version, guesses_json,
              revealed_indices_json, status, solved, timed_out,
              drawer_done, guesser_done, started_at, deadline_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 0, '[]', '[]', 'drawing', 0, 0, 0, 0, ?, ?, ?)`,
      args: [
        sessionId,
        pos,
        prompt.id,
        drawerId,
        guesserId,
        prompt.word,
        prompt.category,
        startedAt,
        deadlineAt,
        nowIso,
      ],
    });
  }
}

async function expireTimedOutRoundIfNeeded(
  client: Client | Transaction,
  sessionId: number,
  position: number,
  nowIso: string
): Promise<boolean> {
  const res = await client.execute({
    sql: `UPDATE drawing_rounds
          SET status = 'revealed', timed_out = 1, solved = 0, updated_at = ?
          WHERE session_id = ?
            AND position = ?
            AND status = 'drawing'
            AND deadline_at IS NOT NULL
            AND deadline_at <= ?`,
    args: [nowIso, sessionId, position, nowIso],
  });
  return res.rowsAffected > 0;
}

export async function getDrawingSessionViewData(params: {
  client: Client;
  sessionId: number;
  userId: number;
  status: SessionStatus;
  currentPosition: number;
  me: PlayerView;
  partner: PlayerView | null;
  nowMs: number;
}): Promise<{
  totalRounds: number;
  myScore: number;
  partnerScore: number;
  currentDrawingRound: ActiveDrawingRoundView | null;
  drawingHistory: DrawingHistoryItem[];
}> {
  const {
    client,
    sessionId,
    userId,
    status,
    currentPosition,
    me,
    partner,
    nowMs,
  } = params;
  const nowIso = new Date(nowMs).toISOString();

  if (status === "playing") {
    const checkActive = await client.execute({
      sql: `SELECT status, deadline_at
            FROM drawing_rounds
            WHERE session_id = ? AND position = ?`,
      args: [sessionId, currentPosition],
    });
    const activeCheck = checkActive.rows[0];
    if (
      activeCheck &&
      String(activeCheck.status) === "drawing" &&
      activeCheck.deadline_at &&
      nowMs >= Date.parse(String(activeCheck.deadline_at))
    ) {
      await expireTimedOutRoundIfNeeded(client, sessionId, currentPosition, nowIso);
    }
  }

  const roundsRes = await client.execute({
    sql: `SELECT session_id, position, drawer_user_id, guesser_user_id,
                 word, category, strokes_json, strokes_version,
                 guesses_json, revealed_indices_json, status,
                 solved, solved_by_user_id, timed_out,
                 drawer_done, guesser_done, deadline_at
          FROM drawing_rounds
          WHERE session_id = ?
          ORDER BY position ASC`,
    args: [sessionId],
  });

  // Skor HANYA diberikan ke penebak yang berhasil menebak benar
  let myScore = 0;
  let partnerScore = 0;
  for (const row of roundsRes.rows) {
    if (Number(row.solved) === 1 && row.solved_by_user_id !== null) {
      const winnerId = Number(row.solved_by_user_id);
      if (winnerId === userId) myScore++;
      else if (partner && winnerId === partner.userId) partnerScore++;
    }
  }

  const nicknameById = new Map<number, string>([[me.userId, me.nickname]]);
  if (partner) {
    nicknameById.set(partner.userId, partner.nickname);
  }

  let currentDrawingRound: ActiveDrawingRoundView | null = null;
  if (status === "playing") {
    const activeRow = roundsRes.rows.find(
      (r) => Number(r.position) === currentPosition
    );
    if (activeRow) {
      const drawerUserId = Number(activeRow.drawer_user_id);
      const guesserUserId = Number(activeRow.guesser_user_id);
      const isDrawer = drawerUserId === userId;
      const phase = String(activeRow.status) as "drawing" | "revealed";
      const word = String(activeRow.word);
      const revealedIndices = safeParseJsonArray<number>(
        activeRow.revealed_indices_json
      );

      // PRIVASI WAJIB: kata rahasia tidak pernah dikirim ke penebak sebelum ronde revealed!
      const canSeeSecretWord = isDrawer || phase === "revealed";

      currentDrawingRound = {
        position: Number(activeRow.position),
        drawerUserId,
        guesserUserId,
        isDrawer,
        category: String(activeRow.category),
        phase,
        secretWord: canSeeSecretWord ? word : null,
        wordMask: buildWordMask(word, revealedIndices),
        wordLength: countWordLetters(word),
        strokes: safeParseJsonArray<DrawingStroke>(activeRow.strokes_json),
        strokesVersion: Number(activeRow.strokes_version ?? 0),
        guesses: safeParseJsonArray<DrawingGuessItem>(activeRow.guesses_json),
        hintsUsed: revealedIndices.length,
        maxHints: GAMBAR_MAX_HINTS,
        solved: Number(activeRow.solved) === 1,
        solvedByUserId:
          activeRow.solved_by_user_id !== null
            ? Number(activeRow.solved_by_user_id)
            : null,
        timedOut: Number(activeRow.timed_out) === 1,
        myDone: isDrawer
          ? Number(activeRow.drawer_done) === 1
          : Number(activeRow.guesser_done) === 1,
        partnerDone: isDrawer
          ? Number(activeRow.guesser_done) === 1
          : Number(activeRow.drawer_done) === 1,
        deadlineAt: activeRow.deadline_at
          ? String(activeRow.deadline_at)
          : null,
        serverNow: nowIso,
      };
    }
  }

  const drawingHistory: DrawingHistoryItem[] = [];
  if (status === "finished") {
    for (const r of roundsRes.rows) {
      const drawerId = Number(r.drawer_user_id);
      const guesserId = Number(r.guesser_user_id);
      const solved = Number(r.solved) === 1;
      drawingHistory.push({
        position: Number(r.position),
        drawerUserId: drawerId,
        drawerNickname: nicknameById.get(drawerId) ?? "Pelukis",
        guesserUserId: guesserId,
        guesserNickname: nicknameById.get(guesserId) ?? "Penebak",
        category: String(r.category),
        word: String(r.word),
        strokes: safeParseJsonArray<DrawingStroke>(r.strokes_json),
        solved,
        timedOut: Number(r.timed_out) === 1,
        guesserPoint: solved ? 1 : 0,
      });
    }
  }

  return {
    totalRounds: roundsRes.rows.length,
    myScore,
    partnerScore,
    currentDrawingRound,
    drawingHistory,
  };
}

export async function saveDrawingStrokes(
  sessionId: number,
  userId: number,
  params: { position: number; strokes: DrawingStroke[]; revision: number },
  client: Client = defaultDb
): Promise<{ ok: true; strokesVersion: number; timedOut: boolean }> {
  const parsedStrokes = drawingStrokesArraySchema.safeParse(params.strokes);
  if (!parsedStrokes.success) {
    throw new GameServiceError("Data gambar tidak valid", 400);
  }

  const strokesJson = JSON.stringify(parsedStrokes.data);
  if (Buffer.byteLength(strokesJson, "utf8") > GAMBAR_MAX_STROKES_BYTES) {
    throw new GameServiceError(
      "Gambar terlalu padat. Hapus sebagian goresan lalu lanjutkan.",
      400
    );
  }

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

    if (String(sessRes.rows[0].mode) !== "gambar") {
      await tx.rollback();
      throw new GameServiceError("Endpoint ini khusus mode Tebak Gambar", 400);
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
    const currentPos = Number(sessRes.rows[0].current_position);
    if (status !== "playing" || currentPos !== params.position) {
      await tx.rollback();
      return { ok: true, strokesVersion: params.revision, timedOut: true };
    }

    const roundRes = await tx.execute({
      sql: `SELECT drawer_user_id, status, strokes_version, deadline_at
            FROM drawing_rounds
            WHERE session_id = ? AND position = ?`,
      args: [sessionId, params.position],
    });
    if (roundRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Ronde tidak ditemukan", 404);
    }

    const round = roundRes.rows[0];
    if (Number(round.drawer_user_id) !== userId) {
      await tx.rollback();
      throw new GameServiceError("Bukan giliranmu menggambar pada ronde ini", 403);
    }

    const currentVersion = Number(round.strokes_version ?? 0);
    if (
      String(round.status) === "drawing" &&
      round.deadline_at &&
      nowIso >= String(round.deadline_at)
    ) {
      await expireTimedOutRoundIfNeeded(tx, sessionId, params.position, nowIso);
      await tx.commit();
      return { ok: true, strokesVersion: currentVersion, timedOut: true };
    }

    if (String(round.status) !== "drawing") {
      await tx.commit();
      return { ok: true, strokesVersion: currentVersion, timedOut: false };
    }

    const nextVersion =
      params.revision > currentVersion ? params.revision : currentVersion;

    if (params.revision > currentVersion || currentVersion === 0) {
      const effectiveVersion = Math.max(currentVersion + 1, params.revision);
      await tx.execute({
        sql: `UPDATE drawing_rounds
              SET strokes_json = ?, strokes_version = ?, updated_at = ?
              WHERE session_id = ? AND position = ? AND status = 'drawing'`,
        args: [strokesJson, effectiveVersion, nowIso, sessionId, params.position],
      });

      await tx.execute({
        sql: "UPDATE session_players SET last_seen_at = ? WHERE session_id = ? AND user_id = ?",
        args: [nowIso, sessionId, userId],
      });

      await tx.commit();
      return { ok: true, strokesVersion: effectiveVersion, timedOut: false };
    }

    await tx.commit();
    return { ok: true, strokesVersion: nextVersion, timedOut: false };
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }
}

export type DrawingGuessAction =
  | { position: number; action: "guess"; guess: string }
  | { position: number; action: "hint" }
  | { position: number; action: "give_up" };

export async function submitDrawingAction(
  sessionId: number,
  userId: number,
  userNickname: string,
  params: DrawingGuessAction,
  getStateFn: (
    sessionId: number,
    userId: number,
    client: Client,
    touchHeartbeat: boolean
  ) => Promise<SessionStateView>,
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

    if (String(sessRes.rows[0].mode) !== "gambar") {
      await tx.rollback();
      throw new GameServiceError("Aksi ini khusus mode Tebak Gambar", 400);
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
    const currentPos = Number(sessRes.rows[0].current_position);

    if (status !== "playing" || currentPos !== params.position) {
      await tx.commit();
      return getStateFn(sessionId, userId, client, false);
    }

    const roundRes = await tx.execute({
      sql: `SELECT guesser_user_id, word, guesses_json, revealed_indices_json,
                   status, deadline_at
            FROM drawing_rounds
            WHERE session_id = ? AND position = ?`,
      args: [sessionId, params.position],
    });
    if (roundRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Ronde tidak ditemukan", 404);
    }

    const round = roundRes.rows[0];
    if (
      String(round.status) === "drawing" &&
      round.deadline_at &&
      nowIso >= String(round.deadline_at)
    ) {
      await expireTimedOutRoundIfNeeded(tx, sessionId, params.position, nowIso);
      await tx.commit();
      return getStateFn(sessionId, userId, client, false);
    }

    if (String(round.status) !== "drawing") {
      await tx.commit();
      return getStateFn(sessionId, userId, client, false);
    }

    if (Number(round.guesser_user_id) !== userId) {
      await tx.rollback();
      throw new GameServiceError(
        "Hanya penebak yang dapat mengirim tebakan atau petunjuk",
        403
      );
    }

    const word = String(round.word);

    if (params.action === "guess") {
      const trimmed = params.guess.trim();
      if (!trimmed || trimmed.length > 80) {
        await tx.rollback();
        throw new GameServiceError("Tebakan harus 1 sampai 80 karakter", 400);
      }

      const guesses = safeParseJsonArray<DrawingGuessItem>(round.guesses_json);
      const correct = normalizeGuessWord(trimmed) === normalizeGuessWord(word);
      const nextGuesses = [
        ...guesses,
        {
          userId,
          nickname: userNickname,
          text: trimmed,
          correct,
          createdAt: nowIso,
        },
      ].slice(-40);

      if (correct) {
        await tx.execute({
          sql: `UPDATE drawing_rounds
                SET guesses_json = ?, status = 'revealed', solved = 1,
                    solved_by_user_id = ?, updated_at = ?
                WHERE session_id = ? AND position = ? AND status = 'drawing'`,
          args: [
            JSON.stringify(nextGuesses),
            userId,
            nowIso,
            sessionId,
            params.position,
          ],
        });
      } else {
        await tx.execute({
          sql: `UPDATE drawing_rounds
                SET guesses_json = ?, updated_at = ?
                WHERE session_id = ? AND position = ? AND status = 'drawing'`,
          args: [
            JSON.stringify(nextGuesses),
            nowIso,
            sessionId,
            params.position,
          ],
        });
      }
    } else if (params.action === "hint") {
      const revealedIndices = safeParseJsonArray<number>(
        round.revealed_indices_json
      );
      if (revealedIndices.length >= GAMBAR_MAX_HINTS) {
        await tx.rollback();
        throw new GameServiceError(
          "Batas petunjuk huruf pada ronde ini sudah habis",
          409
        );
      }

      const chars = Array.from(word);
      const revealedSet = new Set(revealedIndices);
      const unrevealedIndices: number[] = [];
      for (let i = 0; i < chars.length; i++) {
        if (/[\p{L}\p{N}]/u.test(chars[i]) && !revealedSet.has(i)) {
          unrevealedIndices.push(i);
        }
      }

      if (unrevealedIndices.length <= 1) {
        await tx.rollback();
        throw new GameServiceError(
          "Huruf yang tersisa terlalu sedikit untuk dibuka",
          409
        );
      }

      const randomIdx =
        unrevealedIndices[Math.floor(Math.random() * unrevealedIndices.length)];
      const nextRevealed = [...revealedIndices, randomIdx];

      await tx.execute({
        sql: `UPDATE drawing_rounds
              SET revealed_indices_json = ?, updated_at = ?
              WHERE session_id = ? AND position = ? AND status = 'drawing'`,
        args: [
          JSON.stringify(nextRevealed),
          nowIso,
          sessionId,
          params.position,
        ],
      });
    } else if (params.action === "give_up") {
      await tx.execute({
        sql: `UPDATE drawing_rounds
              SET status = 'revealed', solved = 0, timed_out = 0, updated_at = ?
              WHERE session_id = ? AND position = ? AND status = 'drawing'`,
        args: [nowIso, sessionId, params.position],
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

  return getStateFn(sessionId, userId, client, false);
}

export async function advanceDrawingRound(
  sessionId: number,
  userId: number,
  position: number,
  getStateFn: (
    sessionId: number,
    userId: number,
    client: Client,
    touchHeartbeat: boolean
  ) => Promise<SessionStateView>,
  client: Client = defaultDb
): Promise<SessionStateView> {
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
    const currentPos = Number(sessRes.rows[0].current_position);
    if (status !== "playing" || currentPos !== position) {
      await tx.commit();
      return getStateFn(sessionId, userId, client, false);
    }

    await expireTimedOutRoundIfNeeded(tx, sessionId, position, nowIso);

    const roundRes = await tx.execute({
      sql: `SELECT drawer_user_id, guesser_user_id, status, drawer_done, guesser_done
            FROM drawing_rounds
            WHERE session_id = ? AND position = ?`,
      args: [sessionId, position],
    });
    if (roundRes.rows.length === 0) {
      await tx.rollback();
      throw new GameServiceError("Ronde tidak ditemukan", 404);
    }

    const round = roundRes.rows[0];
    if (String(round.status) !== "revealed") {
      await tx.rollback();
      throw new GameServiceError("Ronde masih berlangsung", 409);
    }

    const isDrawer = Number(round.drawer_user_id) === userId;
    const updateCol = isDrawer ? "drawer_done" : "guesser_done";

    await tx.execute({
      sql: `UPDATE drawing_rounds SET ${updateCol} = 1, updated_at = ? WHERE session_id = ? AND position = ?`,
      args: [nowIso, sessionId, position],
    });

    const doneRes = await tx.execute({
      sql: `SELECT drawer_done, guesser_done
            FROM drawing_rounds
            WHERE session_id = ? AND position = ?`,
      args: [sessionId, position],
    });
    const bothDone =
      Number(doneRes.rows[0]?.drawer_done ?? 0) === 1 &&
      Number(doneRes.rows[0]?.guesser_done ?? 0) === 1;

    if (bothDone) {
      const totalRes = await tx.execute({
        sql: "SELECT COUNT(*) AS cnt FROM drawing_rounds WHERE session_id = ?",
        args: [sessionId],
      });
      const totalRounds = Number(totalRes.rows[0]?.cnt ?? 0);
      const nextPosition = position + 1;

      if (nextPosition >= totalRounds) {
        await tx.execute({
          sql: `UPDATE sessions
                SET status = 'finished', updated_at = ?
                WHERE id = ? AND status = 'playing' AND current_position = ?`,
          args: [nowIso, sessionId, position],
        });
      } else {
        const nextDeadline = addSecondsIso(nowIso, GAMBAR_ROUND_DURATION_SEC);
        await tx.execute({
          sql: `UPDATE drawing_rounds
                SET started_at = COALESCE(started_at, ?),
                    deadline_at = COALESCE(deadline_at, ?),
                    updated_at = ?
                WHERE session_id = ? AND position = ?`,
          args: [nowIso, nextDeadline, nowIso, sessionId, nextPosition],
        });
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

  return getStateFn(sessionId, userId, client, false);
}
