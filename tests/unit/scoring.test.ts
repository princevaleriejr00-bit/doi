import { describe, it, expect } from "vitest";
import { computeKenalScores } from "@/lib/game/scoring";

describe("computeKenalScores unit tests", () => {
  it("counts 1 point per exact guess match and ignores skipped or single answers", () => {
    const res = computeKenalScores(
      [
        // Soal 1: u1 tebak '2' (cocok jawaban u2 '2'), u2 tebak '0' (salah, jawaban u1 '1')
        { questionId: 10, userId: 1, answer: "1", guess: "2", skipped: false },
        { questionId: 10, userId: 2, answer: "2", guess: "0", skipped: false },
        // Soal 2: keduanya cocok
        { questionId: 11, userId: 1, answer: "3", guess: "0", skipped: false },
        { questionId: 11, userId: 2, answer: "0", guess: "3", skipped: false },
        // Soal 3: hanya u1 jawab -> tidak dihitung
        { questionId: 12, userId: 1, answer: "0", guess: "0", skipped: false },
        // Soal 4: skipped -> tidak dihitung
        { questionId: 13, userId: 1, answer: "1", guess: "1", skipped: true },
        { questionId: 13, userId: 2, answer: "1", guess: "1", skipped: true },
      ],
      1,
      2
    );

    expect(res.myScore).toBe(2);
    expect(res.partnerScore).toBe(1);
    expect(res.revealedCount).toBe(2);
    expect(res.byQuestion.get(10)).toEqual({ myPoint: 1, partnerPoint: 0 });
    expect(res.byQuestion.get(11)).toEqual({ myPoint: 1, partnerPoint: 1 });
    expect(res.byQuestion.has(12)).toBe(false);
    expect(res.byQuestion.has(13)).toBe(false);
  });
});
