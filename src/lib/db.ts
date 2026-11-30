import "server-only";
import type { Client } from "@libsql/client";
import { getDb } from "./db-core";

export { getDb, setTestDbClient, resetDbClientCache } from "./db-core";

/**
 * Lazy proxy ke instance Turso Client.
 * Tidak memanggil createClient saat module import agar `next build`
 * tidak gagal ketika env database belum di-set di lingkungan build.
 */
export const db: Client = new Proxy({} as Client, {
  get(_target, prop) {
    const client = getDb();
    const value = Reflect.get(client, prop, client);
    if (typeof value === "function") {
      return value.bind(client);
    }
    return value;
  },
});
