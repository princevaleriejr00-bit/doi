export interface AnswerPairRow {
  questionId: number;
  userId: number;
  answer: string;
  guess: string | null;
  skipped: boolean;
}

export interface KenalScoreResult {
  myScore: number;
  partnerScore: number;
  revealedCount: number;
  byQuestion: Map<number, { myPoint: number; partnerPoint: number }>;
}

/**
 * Menghitung skor Seberapa Kenal secara deterministik dari baris tabel `answers`.
 * Hanya soal yang tidak dilewati dan sudah dijawab oleh kedua pemain yang dihitung.
 */
export function computeKenalScores(
  rows: AnswerPairRow[],
  myUserId: number,
  partnerUserId: number | null
): KenalScoreResult {
  const byQuestion = new Map<number, { myPoint: number; partnerPoint: number }>();

  if (!partnerUserId) {
    return { myScore: 0, partnerScore: 0, revealedCount: 0, byQuestion };
  }

  const grouped = new Map<
    number,
    { skipped: boolean; my?: AnswerPairRow; partner?: AnswerPairRow }
  >();

  for (const row of rows) {
    const entry = grouped.get(row.questionId) ?? { skipped: row.skipped };
    if (row.skipped) entry.skipped = true;
    if (row.userId === myUserId) entry.my = row;
    if (row.userId === partnerUserId) entry.partner = row;
    grouped.set(row.questionId, entry);
  }

  let myScore = 0;
  let partnerScore = 0;
  let revealedCount = 0;

  for (const [questionId, pair] of grouped.entries()) {
    if (pair.skipped || !pair.my || !pair.partner) continue;

    revealedCount++;
    const myPoint =
      pair.my.guess !== null && pair.my.guess === pair.partner.answer ? 1 : 0;
    const partnerPoint =
      pair.partner.guess !== null && pair.partner.guess === pair.my.answer
        ? 1
        : 0;

    myScore += myPoint;
    partnerScore += partnerPoint;
    byQuestion.set(questionId, { myPoint, partnerPoint });
  }

  return { myScore, partnerScore, revealedCount, byQuestion };
}
