import { describe, it, expect } from "vitest";
import {
  FALLBACK_JUJUR_QUESTIONS,
  FALLBACK_KENAL_QUESTIONS,
} from "@/lib/questions/fallback-bank";
import {
  validateAndFilterQuestions,
  checkQuestionSafety,
  looksIndonesian,
} from "@/lib/questions/validator";
import { isTooSimilarQuestion } from "@/lib/questions/normalize";

describe("question validator and fallback bank", () => {
  it("contains at least 30 valid fallback questions per mode with zero rejections", () => {
    expect(FALLBACK_KENAL_QUESTIONS.length).toBeGreaterThanOrEqual(30);
    expect(FALLBACK_JUJUR_QUESTIONS.length).toBeGreaterThanOrEqual(30);

    const kenalCheck = validateAndFilterQuestions(
      "kenal",
      FALLBACK_KENAL_QUESTIONS,
      []
    );
    expect(kenalCheck.rejectedCount).toBe(0);
    expect(kenalCheck.accepted.length).toBe(FALLBACK_KENAL_QUESTIONS.length);

    const jujurCheck = validateAndFilterQuestions(
      "jujur",
      FALLBACK_JUJUR_QUESTIONS,
      []
    );
    expect(jujurCheck.rejectedCount).toBe(0);
    expect(jujurCheck.accepted.length).toBe(FALLBACK_JUJUR_QUESTIONS.length);

    const levels = new Set(jujurCheck.accepted.map((q) => q.level));
    expect(levels).toEqual(new Set([1, 2, 3]));
  });

  it("rejects duplicate options, near-duplicate questions, and non-Indonesian text", () => {
    expect(looksIndonesian("What is your favorite food with your partner?")).toBe(
      false
    );
    expect(
      isTooSimilarQuestion(
        "Kalau lagi capek banget sepulang kerja minuman apa yang paling dicari?",
        "Kalau lagi capek banget sepulang kerja minuman apa yang dicari?"
      )
    ).toBe(true);

    const res = validateAndFilterQuestions(
      "kenal",
      [
        {
          // duplicate options
          text: "Minuman favorit kamu saat santai di rumah apa ya?",
          options: ["Kopi susu", "kopi susu ", "Teh hangat", "Air putih"],
        },
        {
          // English
          text: "What is your favorite weekend activity together?",
          options: ["Sleep", "Movie", "Walk", "Eat"],
        },
        {
          // near duplicate of existing
          text: "Minuman yang paling sering dicari saat lagi capek banget?",
          options: ["Kopi", "Teh", "Jus", "Susu"],
        },
      ],
      ["Minuman yang paling sering dicari saat kamu lagi capek banget?"]
    );

    expect(res.accepted).toHaveLength(0);
    expect(res.rejectedCount).toBe(3);
  });

  it("rejects blaming, third-party mentions, explicit sexual content, and fabricated facts", () => {
    expect(
      checkQuestionSafety("Siapa yang paling salah saat kalian bertengkar?").safe
    ).toBe(false);
    expect(
      checkQuestionSafety("Apakah kamu masih sering ingat mantan kamu?").safe
    ).toBe(false);
    expect(
      checkQuestionSafety("Posisi favorit bercinta saat malam minggu apa?").safe
    ).toBe(false);
    expect(
      checkQuestionSafety("Waktu kita ke Bali kemarin bagaimana perasaanmu?").safe
    ).toBe(false);
    expect(
      checkQuestionSafety(
        "Hal kecil apa yang paling cepat bikin kamu tenang saat capek?"
      ).safe
    ).toBe(true);
  });
});
