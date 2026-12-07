import type { Client } from "@libsql/client";

const LOCK_TTL_MS = 60_000;

export async function acquireGenLock(
  client: Client,
  lockKey: string,
  owner: string,
  nowMs = Date.now()
): Promise<boolean> {
  const nowIso = new Date(nowMs).toISOString();
  const lockUntilIso = new Date(nowMs + LOCK_TTL_MS).toISOString();

  const tx = await client.transaction("write");
  try {
    await tx.execute({
      sql: "DELETE FROM question_gen_locks WHERE mode = ? AND locked_until <= ?",
      args: [lockKey, nowIso],
    });

    const insertRes = await tx.execute({
      sql: "INSERT OR IGNORE INTO question_gen_locks (mode, locked_until, owner) VALUES (?, ?, ?)",
      args: [lockKey, lockUntilIso, owner],
    });
    await tx.commit();
    return insertRes.rowsAffected > 0;
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function releaseGenLock(
  client: Client,
  lockKey: string,
  owner: string
): Promise<void> {
  await client.execute({
    sql: "DELETE FROM question_gen_locks WHERE mode = ? AND owner = ?",
    args: [lockKey, owner],
  });
}
