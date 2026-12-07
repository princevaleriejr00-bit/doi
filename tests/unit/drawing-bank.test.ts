import { describe, it, expect } from "vitest";
import {
  FALLBACK_DRAWING_PROMPTS,
  buildWordMask,
  countWordLetters,
  normalizeGuessWord,
} from "@/lib/questions/drawing-bank";

describe("drawing-bank helpers", () => {
  it("provides at least 40 unique Indonesian drawing prompts", () => {
    expect(FALLBACK_DRAWING_PROMPTS.length).toBeGreaterThanOrEqual(40);
    const unique = new Set(
      FALLBACK_DRAWING_PROMPTS.map((p) => normalizeGuessWord(p.word))
    );
    expect(unique.size).toBe(FALLBACK_DRAWING_PROMPTS.length);
  });

  it("normalizes guesses tolerantly across case, spacing, and punctuation", () => {
    expect(normalizeGuessWord("  Kopi   Susu!! ")).toBe("kopi susu");
    expect(normalizeGuessWord("Kupu-Kupu")).toBe("kupu kupu");
    expect(normalizeGuessWord("ES KRIM")).toBe("es krim");
  });

  it("masks secret words and opens only requested hint indices", () => {
    expect(countWordLetters("Kopi Susu")).toBe(8);
    expect(buildWordMask("Kopi Susu", [])).toBe("_ _ _ _   _ _ _ _");
    expect(buildWordMask("Kopi Susu", [0, 5])).toBe("K _ _ _   S _ _ _");
  });
});
