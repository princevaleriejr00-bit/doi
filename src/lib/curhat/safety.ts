export type CrisisType = "self_harm" | "abuse_or_violence" | null;

const SELF_HARM_PATTERNS: RegExp[] = [
  /\b(bunuh diri|ingin mati|pengen mati|mau mati aja|lebih baik mati|akhiri hidup|mengakhiri hidup|suicid|self[\s-]?harm|melukai diri|menyakiti diri|nyakitin diri|sayat tangan|silet tangan|minum racun|gantung diri|loncat dari)\b/i,
];

const VIOLENCE_ABUSE_PATTERNS: RegExp[] = [
  /\b(dipukul|memukuliku|ditampar|dicekik|ditendang|diserang fisik|kekerasan fisik|kdrt|ancaman bunuh|mengancam membunuh|takut dibunuh|dipaksa berhubungan|kekerasan seksual)\b/i,
];

export function detectCrisisSignal(text: string): CrisisType {
  for (const regex of SELF_HARM_PATTERNS) {
    if (regex.test(text)) return "self_harm";
  }
  for (const regex of VIOLENCE_ABUSE_PATTERNS) {
    if (regex.test(text)) return "abuse_or_violence";
  }
  return null;
}

export function buildCrisisInterventionReply(type: Exclude<CrisisType, null>): string {
  if (type === "self_harm") {
    return [
      "Aku mendengarkan kamu, dan keselamatanmu adalah hal yang paling penting sekarang. Kamu tidak perlu menghadapi beban seberat ini sendirian.",
      "Karena situasimu terdengar sangat berat, tolong segera hubungi orang terdekat yang paling kamu percaya (keluarga atau sahabat) agar ada yang menemanimu saat ini.",
      "Kamu juga sangat dianjurkan untuk menghubungi tenaga profesional atau layanan darurat segera:",
      "- Layanan Darurat Nasional / Medis: 112 atau 119",
      "- Layanan Konseling / Puskesmas atau IGD rumah sakit terdekat",
      "Aku di sini hanya program komputer dan bukan pengganti bantuan profesional. Tolong jangkau seseorang yang bisa menolongmu secara langsung sekarang.",
    ].join("\n\n");
  }

  return [
    "Keselamatan fisik dan mentalmu adalah prioritas utama. Tidak ada seorang pun yang pantas mengalami kekerasan atau ancaman fisik.",
    "Jika kamu sedang berada dalam bahaya langsung, segera menjauh ke tempat yang aman dan hubungi orang terpercaya di sekitarmu.",
    "Tolong pertimbangkan untuk menghubungi pihak berwenang atau tenaga profesional:",
    "- Layanan Darurat Kepolisian / Nasional: 110 atau 112",
    "- Layanan SAPA 129 (KemenPPPA / pendampingan kekerasan): 129 atau WhatsApp 08111-129-129",
    "- Tenaga profesional (dokter, psikolog, konselor, atau pendamping hukum)",
    "Aku hanya AI dan tidak dapat menggantikan perlindungan atau bantuan profesional. Pastikan dirimu aman terlebih dahulu.",
  ].join("\n\n");
}
