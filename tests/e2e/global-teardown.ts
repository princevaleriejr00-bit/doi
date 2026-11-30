import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";

function tryRm(path: string, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      if (existsSync(path)) rmSync(path, { force: true });
      return;
    } catch {
      // EBUSY on Windows — wait and retry
      if (i < retries - 1) {
        const ms = 500 * (i + 1);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      }
    }
  }
  // Best-effort: if still locked, just warn
  console.warn(`[teardown] Could not remove ${path} — file may be locked`);
}

export default async function globalTeardown() {
  const dbPath = resolve(process.cwd(), ".tmp-e2e.db");
  for (const suffix of ["", "-wal", "-shm"]) {
    tryRm(`${dbPath}${suffix}`);
  }
}
