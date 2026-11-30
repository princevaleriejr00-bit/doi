import { DEFAULT_429_COOLDOWN_SECONDS } from "./config";

export function parseRetryAfterSeconds(
  headerValue: string | null,
  nowMs = Date.now()
): number {
  if (!headerValue) return DEFAULT_429_COOLDOWN_SECONDS;
  const trimmed = headerValue.trim();
  if (!trimmed) return DEFAULT_429_COOLDOWN_SECONDS;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return Math.min(Math.max(1, seconds), 24 * 60 * 60);
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const diffSec = Math.ceil((parsedDate - nowMs) / 1000);
    return Math.min(Math.max(1, diffSec), 24 * 60 * 60);
  }

  return DEFAULT_429_COOLDOWN_SECONDS;
}

export function computeBackoffDelayMs(
  retryIndex: number,
  randomFn: () => number = Math.random
): number {
  const baseMs = 400;
  const exponential = baseMs * Math.pow(2, retryIndex);
  const jitter = Math.floor(randomFn() * 250);
  return Math.min(exponential + jitter, 4000);
}

export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function extractJsonFromText(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Empty AI response");
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    // lanjut cek markdown code block atau substring JSON
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // lanjut cari batas kurung kurawal/siku
    }
  }

  const firstObj = trimmed.indexOf("{");
  const lastObj = trimmed.lastIndexOf("}");
  const firstArr = trimmed.indexOf("[");
  const lastArr = trimmed.lastIndexOf("]");

  const candidates: string[] = [];
  if (firstObj !== -1 && lastObj > firstObj) {
    candidates.push(trimmed.slice(firstObj, lastObj + 1));
  }
  if (firstArr !== -1 && lastArr > firstArr) {
    candidates.push(trimmed.slice(firstArr, lastArr + 1));
  }
  // Prioritaskan kandidat yang muncul lebih awal di string
  candidates.sort((a, b) => trimmed.indexOf(a) - trimmed.indexOf(b));

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // coba kandidat lain
    }
  }

  throw new Error("Invalid JSON output from AI");
}
