import type { Client, Transaction } from "@libsql/client";

export interface DrawingPromptSeed {
  category: string;
  word: string;
}

export const FALLBACK_DRAWING_PROMPTS: DrawingPromptSeed[] = [
  // Makanan & Minuman
  { category: "Makanan & Minuman", word: "Kopi Susu" },
  { category: "Makanan & Minuman", word: "Es Krim" },
  { category: "Makanan & Minuman", word: "Pizza" },
  { category: "Makanan & Minuman", word: "Bakso" },
  { category: "Makanan & Minuman", word: "Kue Ulang Tahun" },
  { category: "Makanan & Minuman", word: "Burger" },
  { category: "Makanan & Minuman", word: "Donat" },
  { category: "Makanan & Minuman", word: "Semangka" },
  { category: "Makanan & Minuman", word: "Telur Mata Sapi" },
  { category: "Makanan & Minuman", word: "Sate Ayam" },
  { category: "Makanan & Minuman", word: "Teh Hangat" },
  { category: "Makanan & Minuman", word: "Mi Goreng" },

  // Benda Sehari-hari
  { category: "Benda", word: "Rumah" },
  { category: "Benda", word: "Payung" },
  { category: "Benda", word: "Kacamata" },
  { category: "Benda", word: "Jam Tangan" },
  { category: "Benda", word: "Kamera" },
  { category: "Benda", word: "Sepeda" },
  { category: "Benda", word: "Lampu Belajar" },
  { category: "Benda", word: "Buku" },
  { category: "Benda", word: "Gitar" },
  { category: "Benda", word: "Kunci" },
  { category: "Benda", word: "Balon" },
  { category: "Benda", word: "Lilin" },
  { category: "Benda", word: "Bantal" },
  { category: "Benda", word: "Topi" },
  { category: "Benda", word: "Cangkir" },
  { category: "Benda", word: "Televisi" },

  // Hewan
  { category: "Hewan", word: "Kucing" },
  { category: "Hewan", word: "Ikan" },
  { category: "Hewan", word: "Kupu-kupu" },
  { category: "Hewan", word: "Burung" },
  { category: "Hewan", word: "Kelinci" },
  { category: "Hewan", word: "Ular" },
  { category: "Hewan", word: "Gajah" },
  { category: "Hewan", word: "Bebek" },
  { category: "Hewan", word: "Kura-kura" },

  // Alam & Tempat
  { category: "Alam & Tempat", word: "Gunung" },
  { category: "Alam & Tempat", word: "Pelangi" },
  { category: "Alam & Tempat", word: "Pantai" },
  { category: "Alam & Tempat", word: "Matahari" },
  { category: "Alam & Tempat", word: "Pohon Kelapa" },
  { category: "Alam & Tempat", word: "Bulan Sabit" },
  { category: "Alam & Tempat", word: "Hujan" },
  { category: "Alam & Tempat", word: "Tenda Camping" },

  // Kendaraan & Aktivitas
  { category: "Aktivitas & Kendaraan", word: "Mobil" },
  { category: "Aktivitas & Kendaraan", word: "Pesawat" },
  { category: "Aktivitas & Kendaraan", word: "Kapal Layar" },
  { category: "Aktivitas & Kendaraan", word: "Roket" },
  { category: "Aktivitas & Kendaraan", word: "Layangan" },
  { category: "Aktivitas & Kendaraan", word: "Kereta Api" },
  { category: "Aktivitas & Kendaraan", word: "Nonton Bioskop" },
  { category: "Aktivitas & Kendaraan", word: "Bunga Mawar" },
  { category: "Aktivitas & Kendaraan", word: "Surat Cinta" },
];

/**
 * Menormalkan teks tebakan/kata agar perbandingan huruf besar-kecil,
 * tanda hubung, tanda baca ringan, dan spasi ganda tidak memicu false negative.
 */
export function normalizeGuessWord(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[-_]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function countWordLetters(word: string): number {
  let count = 0;
  for (const ch of Array.from(word)) {
    if (/[\p{L}\p{N}]/u.test(ch)) {
      count++;
    }
  }
  return count;
}

/**
 * Menghasilkan pola huruf tersamar (misal "_ _ _ _   _ _ _ _") sambil membuka huruf
 * pada `revealedIndices` dan menjaga spasi/tanda hubung tetap terlihat jelas.
 */
export function buildWordMask(
  word: string,
  revealedIndices: number[]
): string {
  const revealed = new Set(revealedIndices);
  const chars = Array.from(word);
  return chars
    .map((ch, idx) => {
      if (ch === " ") return "  ";
      if (!/[\p{L}\p{N}]/u.test(ch)) return ch;
      return revealed.has(idx) ? ch.toUpperCase() : "_";
    })
    .join(" ")
    .replace(/\s{4,}/g, "   ");
}

export async function seedDrawingPrompts(
  client: Client | Transaction
): Promise<number> {
  let inserted = 0;
  for (const prompt of FALLBACK_DRAWING_PROMPTS) {
    const normalized = normalizeGuessWord(prompt.word);
    if (!normalized) continue;

    const res = await client.execute({
      sql: `INSERT OR IGNORE INTO drawing_prompts (category, word, normalized_word, source)
            VALUES (?, ?, ?, 'seed')`,
      args: [prompt.category, prompt.word.trim(), normalized],
    });
    if (res.rowsAffected > 0) {
      inserted++;
    }
  }
  return inserted;
}
