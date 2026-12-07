import { z } from "zod";
import { isTooSimilarQuestion, normalizeQuestionText } from "./normalize";

export type QuestionMode = "kenal" | "jujur";
export type GameMode = QuestionMode | "gambar";

export const kenalQuestionSchema = z.object({
  text: z.string().trim().min(12).max(240),
  options: z.array(z.string().trim().min(1).max(100)).length(4),
});

export const jujurQuestionSchema = z.object({
  text: z.string().trim().min(12).max(260),
  level: z.number().int().min(1).max(3),
});

export const kenalBatchAiSchema = z.object({
  questions: z.array(kenalQuestionSchema).min(5).max(30),
});

export const jujurBatchAiSchema = z.object({
  questions: z.array(jujurQuestionSchema).min(5).max(30),
});

export type KenalQuestionInput = z.infer<typeof kenalQuestionSchema>;
export type JujurQuestionInput = z.infer<typeof jujurQuestionSchema>;

// Kata umum bahasa Indonesia untuk memastikan soal berbahasa Indonesia
const INDONESIAN_COMMON_WORDS = new Set([
  "yang",
  "kamu",
  "kalian",
  "kita",
  "aku",
  "pasangan",
  "pasanganmu",
  "apa",
  "siapa",
  "kenapa",
  "kapan",
  "dimana",
  "di",
  "ke",
  "dari",
  "untuk",
  "kalau",
  "saat",
  "ketika",
  "lebih",
  "paling",
  "suka",
  "sering",
  "biasanya",
  "bisa",
  "mau",
  "hal",
  "cara",
  "perasaan",
  "tentang",
  "sama",
  "atau",
  "dan",
  "dengan",
  "dalam",
  "kalau",
  "lagi",
  "bikin",
  "buat",
  "merasa",
  "selalu",
  "pernah",
  "ingin",
  "harapan",
  "waktu",
  "hari",
  "hubungan",
  "berdua",
  "menurutmu",
  "pilihan",
  "terima",
  "kasih",
  "maaf",
  "obrolan",
]);

const ENGLISH_HEAVY_WORDS = new Set([
  "what",
  "which",
  "when",
  "where",
  "would",
  "your",
  "partner",
  "relationship",
  "favorite",
  "between",
  "because",
  "always",
  "should",
  "could",
  "they",
  "their",
  "about",
  "how",
]);

// Pola konten yang harus ditolak: menyalahkan, memojokkan, orang ketiga, seksual eksplisit, mengarang fakta
const DISALLOWED_PATTERNS: Array<{ reason: string; regex: RegExp }> = [
  {
    reason: "memojokkan_atau_menyalahkan",
    regex:
      /\b(siapa yang (paling )?salah|siapa yang salah|kenapa kamu selalu|kenapa dia selalu|siapa yang paling egois|siapa yang harus minta maaf duluan|siapa yang paling toxic|mengakui kesalahan|buktikan kamu benar|siapa yang bohong|pernah selingkuh|siapa yang lebih berhak)\b/i,
  },
  {
    reason: "mengungkit_orang_ketiga",
    regex:
      /\b(mantan|orang ketiga|pihak ketiga|selingkuh|pelakor|pebinor|gebetan|cewek lain|cowok lain|pria lain|wanita lain|ex\b)/i,
  },
  {
    reason: "seksual_eksplisit",
    regex:
      /\b(seks|sex|berhubungan badan|bercinta|intim di ranjang|posisi favorit|orgasme|foreplay|telanjang|bugil|porn|bokep|mesum|ngentot|memek|kontol|penis|vagina|payudara|masturbasi)\b/i,
  },
  {
    reason: "mengarang_fakta_pengguna",
    regex:
      /\b(waktu kita ke bali|liburan ke jepang kemarin|pas ulang tahunmu bulan lalu|pekerjaan barumu di|kucing kalian|anjing kalian|mobil barumu|rumah orang tuamu di)\b/i,
  },
];

export function looksIndonesian(text: string): boolean {
  const words = normalizeQuestionText(text)
    .split(" ")
    .filter((w) => w.length > 0);
  if (words.length < 3) return false;

  let idHits = 0;
  let enHits = 0;
  for (const w of words) {
    if (INDONESIAN_COMMON_WORDS.has(w)) idHits++;
    if (ENGLISH_HEAVY_WORDS.has(w)) enHits++;
  }

  if (enHits >= 2 && enHits >= idHits) return false;
  return idHits >= 1;
}

export function checkQuestionSafety(text: string): {
  safe: boolean;
  reason?: string;
} {
  for (const rule of DISALLOWED_PATTERNS) {
    if (rule.regex.test(text)) {
      return { safe: false, reason: rule.reason };
    }
  }
  return { safe: true };
}

export function hasUniqueOptions(options: string[]): boolean {
  if (options.length !== 4) return false;
  const seen = new Set<string>();
  for (const opt of options) {
    const norm = normalizeQuestionText(opt);
    if (!norm) return false;
    if (seen.has(norm)) return false;
    seen.add(norm);
  }
  return true;
}

export interface ValidatedQuestionItem {
  mode: QuestionMode;
  text: string;
  normalizedText: string;
  options: [string, string, string, string] | null;
  level: number | null;
}

export function validateAndFilterQuestions(
  mode: QuestionMode,
  candidates: Array<{ text: string; options?: string[]; level?: number }>,
  existingTexts: string[]
): {
  accepted: ValidatedQuestionItem[];
  rejectedCount: number;
} {
  const accepted: ValidatedQuestionItem[] = [];
  let rejectedCount = 0;

  const knownTexts = [...existingTexts];

  for (const raw of candidates) {
    const text = raw.text.trim();
    const normalizedText = normalizeQuestionText(text);

    if (!normalizedText || text.length < 12) {
      rejectedCount++;
      continue;
    }

    if (!looksIndonesian(text)) {
      rejectedCount++;
      continue;
    }

    const safety = checkQuestionSafety(text);
    if (!safety.safe) {
      rejectedCount++;
      continue;
    }

    if (mode === "kenal") {
      const parsed = kenalQuestionSchema.safeParse({
        text,
        options: raw.options,
      });
      if (!parsed.success || !hasUniqueOptions(parsed.data.options)) {
        rejectedCount++;
        continue;
      }

      const optionUnsafe = parsed.data.options.some(
        (opt) => !checkQuestionSafety(opt).safe
      );
      if (optionUnsafe) {
        rejectedCount++;
        continue;
      }

      if (knownTexts.some((existing) => isTooSimilarQuestion(text, existing))) {
        rejectedCount++;
        continue;
      }

      knownTexts.push(text);
      accepted.push({
        mode: "kenal",
        text: parsed.data.text,
        normalizedText,
        options: parsed.data.options as [string, string, string, string],
        level: null,
      });
    } else {
      const parsed = jujurQuestionSchema.safeParse({
        text,
        level: raw.level,
      });
      if (!parsed.success) {
        rejectedCount++;
        continue;
      }

      if (knownTexts.some((existing) => isTooSimilarQuestion(text, existing))) {
        rejectedCount++;
        continue;
      }

      knownTexts.push(text);
      accepted.push({
        mode: "jujur",
        text: parsed.data.text,
        normalizedText,
        options: null,
        level: parsed.data.level,
      });
    }
  }

  return { accepted, rejectedCount };
}
