/**
 * Normalisasi teks soal/opsi untuk deteksi duplikat dan kemiripan tinggi.
 */
export function normalizeQuestionText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS_ID = new Set([
  "yang",
  "dan",
  "di",
  "ke",
  "dari",
  "untuk",
  "kalau",
  "jika",
  "saat",
  "lagi",
  "apa",
  "siapa",
  "bagaimana",
  "kenapa",
  "kamu",
  "kalian",
  "kita",
  "aku",
  "pasangan",
  "pasanganmu",
  "dia",
  "ini",
  "itu",
  "atau",
  "sama",
  "dengan",
  "lebih",
  "paling",
  "biasanya",
]);

function tokenize(normalized: string): string[] {
  return normalized
    .split(" ")
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS_ID.has(t));
}

function getBigrams(str: string): Set<string> {
  const compact = str.replace(/\s+/g, " ");
  const bigrams = new Set<string>();
  for (let i = 0; i < compact.length - 1; i++) {
    bigrams.add(compact.slice(i, i + 2));
  }
  return bigrams;
}

export function jaccardSimilarity(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const setA = new Set(aTokens);
  const setB = new Set(bTokens);
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function diceBigramSimilarity(a: string, b: string): number {
  const bigramsA = getBigrams(a);
  const bigramsB = getBigrams(b);
  if (bigramsA.size === 0 || bigramsB.size === 0) return 0;
  let overlap = 0;
  for (const bg of bigramsA) {
    if (bigramsB.has(bg)) overlap++;
  }
  return (2 * overlap) / (bigramsA.size + bigramsB.size);
}

/**
 * Mengembalikan true jika dua teks soal identik atau sangat mirip secara leksikal.
 */
export function isTooSimilarQuestion(aRaw: string, bRaw: string): boolean {
  const a = normalizeQuestionText(aRaw);
  const b = normalizeQuestionText(bRaw);
  if (!a || !b) return false;
  if (a === b) return true;

  const dice = diceBigramSimilarity(a, b);
  if (dice >= 0.84) return true;

  const tokensA = tokenize(a);
  const tokensB = tokenize(b);
  if (tokensA.length >= 3 && tokensB.length >= 3) {
    const jaccard = jaccardSimilarity(tokensA, tokensB);
    if (jaccard >= 0.72) return true;
  }

  return false;
}
