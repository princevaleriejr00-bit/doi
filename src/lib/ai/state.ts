import "server-only";
import { db } from "@/lib/db";
import type { AiProviderName } from "./types";

export function formatUtcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function buildKeyCooldownScope(
  provider: AiProviderName,
  slot: number
): string {
  return `key:${provider}:${slot}`;
}

export function buildModelCooldownScope(
  provider: AiProviderName,
  model: string
): string {
  return `model:${provider}:${model}`;
}

export function buildProviderCooldownScope(provider: AiProviderName): string {
  return `provider:${provider}`;
}

export async function isScopeInCooldown(
  scope: string,
  nowMs = Date.now()
): Promise<boolean> {
  const res = await db.execute({
    sql: "SELECT cooldown_until FROM ai_cooldowns WHERE scope = ?",
    args: [scope],
  });
  if (res.rows.length === 0) return false;
  const untilMs = Date.parse(String(res.rows[0].cooldown_until));
  return Number.isFinite(untilMs) && untilMs > nowMs;
}

export async function setScopeCooldown(
  scope: string,
  durationSeconds: number,
  reason: string,
  nowMs = Date.now()
): Promise<void> {
  const safeSeconds = Math.max(1, Math.ceil(durationSeconds));
  const untilIso = new Date(nowMs + safeSeconds * 1000).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  await db.execute({
    sql: `INSERT INTO ai_cooldowns (scope, cooldown_until, reason, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(scope) DO UPDATE SET
            cooldown_until = CASE
              WHEN excluded.cooldown_until > ai_cooldowns.cooldown_until
              THEN excluded.cooldown_until
              ELSE ai_cooldowns.cooldown_until
            END,
            reason = excluded.reason,
            updated_at = excluded.updated_at`,
    args: [scope, untilIso, reason, nowIso],
  });
}

/**
 * Mencatat statistik pemakaian AI ke tabel `ai_usage`.
 * Hanya menyimpan metadata: provider, model aktual, slot key, tanggal, jumlah, dan kode error.
 * TIDAK PERNAH menyimpan prompt, respons, atau nilai key.
 */
export async function recordAiUsage(params: {
  provider: AiProviderName;
  model: string;
  keySlot: number;
  errorCode: number; // 0 = sukses
  nowMs?: number;
}): Promise<void> {
  const nowMs = params.nowMs ?? Date.now();
  const usageDate = formatUtcDate(nowMs);
  const nowIso = new Date(nowMs).toISOString();

  await db.execute({
    sql: `INSERT INTO ai_usage (provider, model, key_slot, usage_date, request_count, error_code, updated_at)
          VALUES (?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(provider, model, key_slot, usage_date, error_code) DO UPDATE SET
            request_count = ai_usage.request_count + 1,
            updated_at = excluded.updated_at`,
    args: [
      params.provider,
      params.model,
      params.keySlot,
      usageDate,
      params.errorCode,
      nowIso,
    ],
  });
}
