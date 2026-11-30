export type MessageSegment =
  | { type: "text"; value: string }
  | { type: "link"; value: string; href: string };

const URL_REGEX = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)/gi;

/**
 * Memecah teks pesan menjadi segmen teks biasa dan URL http/https yang aman
 * tanpa pernah merender HTML mentah (mencegah XSS).
 */
export function parseMessageSegments(text: string): MessageSegment[] {
  if (!text) return [];
  const segments: MessageSegment[] = [];
  const pushText = (val: string) => {
    if (!val) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.type === "text") {
      prev.value += val;
    } else {
      segments.push({ type: "text", value: val });
    }
  };
  let lastIndex = 0;

  for (const match of text.matchAll(URL_REGEX)) {
    const idx = match.index ?? 0;
    const rawUrl = match[0];

    if (idx > lastIndex) {
      pushText(text.slice(lastIndex, idx));
    }

    // Strip trailing punctuation often appended in prose (e.g. "cek https://a.com.")
    let cleanUrl = rawUrl;
    let trailing = "";
    const trailingMatch = cleanUrl.match(/([.,!?;:)]+)$/);
    if (trailingMatch) {
      trailing = trailingMatch[1];
      cleanUrl = cleanUrl.slice(0, -trailing.length);
    }

    let safeHref: string | null = null;
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        safeHref = parsed.toString();
      }
    } catch {
      safeHref = null;
    }

    if (safeHref) {
      segments.push({ type: "link", value: cleanUrl, href: safeHref });
      pushText(trailing);
    } else {
      pushText(rawUrl);
    }

    lastIndex = idx + rawUrl.length;
  }

  if (lastIndex < text.length) {
    pushText(text.slice(lastIndex));
  }

  return segments;
}

export function parseServerTimestamp(raw: string): Date {
  // SQLite CURRENT_TIMESTAMP berformat "YYYY-MM-DD HH:MM:SS" (UTC tanpa Z)
  const normalized =
    raw.includes("T") || raw.endsWith("Z")
      ? raw
      : `${raw.replace(" ", "T")}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) {
    return new Date();
  }
  return d;
}

/**
 * Menghasilkan kunci tanggal YYYY-MM-DD dalam zona waktu lokal perangkat pengguna.
 */
export function getLocalDateKey(rawTimestamp: string, now = new Date()): string {
  const d = rawTimestamp ? parseServerTimestamp(rawTimestamp) : now;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatLocalDateSeparator(
  rawTimestamp: string,
  now = new Date()
): string {
  const d = parseServerTimestamp(rawTimestamp);
  const key = getLocalDateKey(rawTimestamp, now);
  const todayKey = getLocalDateKey("", now);

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayKey = getLocalDateKey("", yesterday);

  if (key === todayKey) return "Hari ini";
  if (key === yesterdayKey) return "Kemarin";

  return d.toLocaleDateString("id-ID", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatLocalTime(rawTimestamp: string): string {
  const d = parseServerTimestamp(rawTimestamp);
  return d.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function countChars(text: string): number {
  return Array.from(text).length;
}
