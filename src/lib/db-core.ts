import { createClient, type Client } from "@libsql/client";

let cachedClient: Client | null = null;
let cachedUrl: string | null = null;
let testOverrideClient: Client | null = null;

export function createTursoClientFromEnv(): Client {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (!url) {
    throw new Error("TURSO_DATABASE_URL belum diatur");
  }

  const isLocal = url.startsWith("file:") || url === ":memory:";
  if (!isLocal && !authToken) {
    throw new Error("TURSO_AUTH_TOKEN belum diatur");
  }

  return createClient({
    url,
    authToken: authToken || undefined,
  });
}

export function getDb(): Client {
  if (testOverrideClient) {
    return testOverrideClient;
  }

  const currentUrl = process.env.TURSO_DATABASE_URL?.trim() ?? null;
  if (!cachedClient || cachedUrl !== currentUrl) {
    cachedClient = createTursoClientFromEnv();
    cachedUrl = currentUrl;
  }
  return cachedClient;
}

export function setTestDbClient(client: Client | null): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("setTestDbClient tidak diizinkan di production");
  }
  testOverrideClient = client;
}

export function resetDbClientCache(): void {
  cachedClient = null;
  cachedUrl = null;
}
