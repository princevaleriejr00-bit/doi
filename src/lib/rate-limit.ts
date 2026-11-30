import type { Client } from "@libsql/client";
import { db as defaultDb } from "@/lib/db";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export async function consumeRateLimit(
  rateKey: string,
  maxRequests: number,
  windowSeconds: number,
  client: Client = defaultDb,
  nowMs = Date.now()
): Promise<RateLimitResult> {
  const tx = await client.transaction("write");
  try {
    const res = await tx.execute({
      sql: "SELECT window_start, count FROM rate_limits WHERE rate_key = ?",
      args: [rateKey],
    });

    const windowMs = windowSeconds * 1000;
    const nowIso = new Date(nowMs).toISOString();

    if (res.rows.length === 0) {
      await tx.execute({
        sql: "INSERT INTO rate_limits (rate_key, window_start, count) VALUES (?, ?, 1)",
        args: [rateKey, nowIso],
      });
      await tx.commit();
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - 1),
        retryAfterSeconds: 0,
      };
    }

    const row = res.rows[0];
    const startMs = Date.parse(String(row.window_start));
    const currentCount = Number(row.count ?? 0);

    if (!Number.isFinite(startMs) || nowMs - startMs >= windowMs) {
      await tx.execute({
        sql: "UPDATE rate_limits SET window_start = ?, count = 1 WHERE rate_key = ?",
        args: [nowIso, rateKey],
      });
      await tx.commit();
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - 1),
        retryAfterSeconds: 0,
      };
    }

    if (currentCount >= maxRequests) {
      await tx.commit();
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((startMs + windowMs - nowMs) / 1000)
      );
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    const nextCount = currentCount + 1;
    await tx.execute({
      sql: "UPDATE rate_limits SET count = ? WHERE rate_key = ?",
      args: [nextCount, rateKey],
    });
    await tx.commit();

    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - nextCount),
      retryAfterSeconds: 0,
    };
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }
}
