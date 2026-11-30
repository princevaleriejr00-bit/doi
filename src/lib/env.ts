import "server-only";

export interface DatabaseEnv {
  url: string;
  authToken?: string;
}

export interface AiEnvConfig {
  geminiKeys: Array<{ slot: number; apiKey: string }>;
  geminiModels: string[];
  openrouterKeys: Array<{ slot: number; apiKey: string }>;
  openrouterModels: string[];
  timeoutMs: number;
}

function parseCommaList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function collectKeySlots(prefix: string): Array<{ slot: number; apiKey: string }> {
  const slots: Array<{ slot: number; apiKey: string }> = [];
  for (let slot = 1; slot <= 3; slot++) {
    const val = process.env[`${prefix}${slot}`]?.trim();
    if (val) {
      slots.push({ slot, apiKey: val });
    }
  }
  return slots;
}

export function getDatabaseEnv(): DatabaseEnv {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (!url) {
    throw new Error("TURSO_DATABASE_URL belum diatur");
  }

  const isLocalFileOrMemory = url.startsWith("file:") || url === ":memory:";
  if (!isLocalFileOrMemory && !authToken) {
    throw new Error("TURSO_AUTH_TOKEN belum diatur untuk koneksi Turso remote");
  }

  return {
    url,
    authToken: authToken || undefined,
  };
}

export function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET harus diisi minimal 32 karakter");
  }
  return secret;
}

export function getAiEnvConfig(): AiEnvConfig {
  const rawTimeout = process.env.AI_TIMEOUT_MS?.trim();
  const parsedTimeout = rawTimeout ? Number.parseInt(rawTimeout, 10) : 20000;
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 1000 && parsedTimeout <= 120000
      ? parsedTimeout
      : 20000;

  const geminiModels = parseCommaList(process.env.GEMINI_MODELS);
  const openrouterModels = parseCommaList(process.env.OPENROUTER_MODELS);

  return {
    geminiKeys: collectKeySlots("GEMINI_API_KEY_"),
    geminiModels:
      geminiModels.length > 0
        ? geminiModels
        : ["gemini-2.5-flash", "gemini-2.5-flash-lite"],
    openrouterKeys: collectKeySlots("OPENROUTER_API_KEY_"),
    openrouterModels:
      openrouterModels.length > 0
        ? openrouterModels
        : ["openrouter/free"],
    timeoutMs,
  };
}

export interface EnvValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function validateStartupEnv(): EnvValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  try {
    getDatabaseEnv();
  } catch (err) {
    errors.push(err instanceof Error ? err.message : "Database env tidak valid");
  }

  try {
    getSessionSecret();
  } catch (err) {
    errors.push(err instanceof Error ? err.message : "SESSION_SECRET tidak valid");
  }

  const ai = getAiEnvConfig();
  if (ai.geminiKeys.length === 0) {
    warnings.push("Tidak ada GEMINI_API_KEY_1..3 yang terisi; generator soal akan langsung fallback atau memakai stok lokal.");
  }
  if (ai.openrouterKeys.length === 0) {
    warnings.push("Tidak ada OPENROUTER_API_KEY_1..3 yang terisi; Curhat AI tidak akan tersedia.");
  }

  const rawTimeout = process.env.AI_TIMEOUT_MS?.trim();
  if (rawTimeout) {
    const parsed = Number.parseInt(rawTimeout, 10);
    if (!Number.isFinite(parsed) || parsed < 1000 || parsed > 120000) {
      warnings.push("AI_TIMEOUT_MS di luar rentang 1000-120000 ms, memakai default 20000 ms.");
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}
