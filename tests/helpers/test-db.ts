import { createClient, type Client } from "@libsql/client";
import { runMigrations } from "@/lib/migrations";
import { setTestDbClient } from "@/lib/db-core";
import { hashPin } from "@/lib/auth";

export async function createTestDb(): Promise<Client> {
  const client = createClient({ url: ":memory:" });
  await runMigrations(client);
  setTestDbClient(client);
  return client;
}

export async function seedTestUsers(client: Client) {
  const pin1 = await hashPin("111111");
  const pin2 = await hashPin("222222");

  await client.execute({
    sql: "INSERT INTO users (nickname, pin_hash) VALUES (?, ?)",
    args: ["AkunBiru", pin1],
  });
  await client.execute({
    sql: "INSERT INTO users (nickname, pin_hash) VALUES (?, ?)",
    args: ["AkunPink", pin2],
  });

  const rows = await client.execute("SELECT id, nickname FROM users ORDER BY id ASC");
  return {
    user1: { id: Number(rows.rows[0].id), nickname: String(rows.rows[0].nickname), pin: "111111" },
    user2: { id: Number(rows.rows[1].id), nickname: String(rows.rows[1].nickname), pin: "222222" },
  };
}
