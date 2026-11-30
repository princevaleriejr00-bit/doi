import "server-only";
import type { z } from "zod";
import {
  AUTH_ERROR_COOLDOWN_SECONDS,
  DEFAULT_429_COOLDOWN_SECONDS,
  MAX_RETRIES_TRANSIENT,
  MAX_TOTAL_ATTEMPTS_PER_REQUEST,
  PRIVACY_NOMATCH_COOLDOWN_SECONDS,
  getAllowedProvidersForTask,
  loadAiRuntimeConfig,
  type AiRuntimeConfig,
} from "./config";
import { invokeGeminiProvider } from "./providers/gemini";
import { invokeOpenRouterProvider } from "./providers/openrouter";
import {
  computeBackoffDelayMs,
  defaultSleep,
  extractJsonFromText,
} from "./retry";
import {
  buildKeyCooldownScope,
  buildModelCooldownScope,
  buildProviderCooldownScope,
  isScopeInCooldown,
  recordAiUsage,
  setScopeCooldown,
} from "./state";
import type {
  AiCallOptions,
  AiCallResult,
  AiKeySlot,
  AiProviderName,
  AiRuntimeDeps,
  ChatMessage,
  ProviderInvokeRequest,
  ProviderInvokeResult,
} from "./types";

export * from "./types";
export {
  getAllowedProvidersForTask,
  isFreeOpenRouterModel,
  loadAiRuntimeConfig,
  type AiRuntimeConfig,
} from "./config";

function invokeProvider(
  provider: AiProviderName,
  req: ProviderInvokeRequest,
  fetchImpl: typeof fetch
): Promise<ProviderInvokeResult> {
  if (provider === "gemini") {
    return invokeGeminiProvider(req, fetchImpl);
  }
  return invokeOpenRouterProvider(req, fetchImpl);
}

function isTransientFailure(res: ProviderInvokeResult): boolean {
  if (res.ok) return false;
  if (res.errorCode === -1 || res.errorCode === -2) return true;
  return res.httpStatus !== null && res.httpStatus >= 500 && res.httpStatus < 600;
}

async function getAvailableKeySlots(
  provider: AiProviderName,
  keys: AiKeySlot[],
  nowMs: number
): Promise<AiKeySlot[]> {
  const active: AiKeySlot[] = [];
  for (const k of keys) {
    const blocked = await isScopeInCooldown(
      buildKeyCooldownScope(provider, k.slot),
      nowMs
    );
    if (!blocked) active.push(k);
  }
  return active;
}

export interface CurhatAvailabilityStatus {
  available: boolean;
  reason?: string;
}

export async function checkCurhatAvailability(
  nowMs = Date.now(),
  configOverride?: AiRuntimeConfig
): Promise<CurhatAvailabilityStatus> {
  const cfg = configOverride ?? loadAiRuntimeConfig();
  if (cfg.openrouterKeys.length === 0 || cfg.openrouterModels.length === 0) {
    return {
      available: false,
      reason: "Curhat sedang tidak tersedia",
    };
  }

  const providerBlocked = await isScopeInCooldown(
    buildProviderCooldownScope("openrouter"),
    nowMs
  );
  if (providerBlocked) {
    return { available: false, reason: "Curhat sedang tidak tersedia" };
  }

  const activeKeys = await getAvailableKeySlots(
    "openrouter",
    cfg.openrouterKeys,
    nowMs
  );
  if (activeKeys.length === 0) {
    return { available: false, reason: "Curhat sedang tidak tersedia" };
  }

  let hasActiveModel = false;
  for (const model of cfg.openrouterModels) {
    const blocked = await isScopeInCooldown(
      buildModelCooldownScope("openrouter", model),
      nowMs
    );
    if (!blocked) {
      hasActiveModel = true;
      break;
    }
  }

  if (!hasActiveModel) {
    return { available: false, reason: "Curhat sedang tidak tersedia" };
  }

  return { available: true };
}

/**
 * Satu pintu masuk AI untuk seluruh aplikasi.
 * Mengatur routing provider berdasarkan sensitivitas data, key cadangan, cooldown 429,
 * retry 5xx/timeout, pencatatan `ai_usage`, dan validasi skema zod.
 */
export async function callAiStructured<TSchema extends z.ZodType>(
  options: AiCallOptions<TSchema>,
  deps: AiRuntimeDeps = {},
  configOverride?: AiRuntimeConfig
): Promise<AiCallResult<z.infer<TSchema>>> {
  const cfg = configOverride ?? loadAiRuntimeConfig();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;

  const allowedProviders = getAllowedProvidersForTask(options.task);
  const requireNoDataCollection = options.task === "curhat";

  let attemptsUsed = 0;
  let anyKeyConfigured = false;
  let sawPrivacyPolicyNoMatch = false;

  for (const provider of allowedProviders) {
    const keys = provider === "gemini" ? cfg.geminiKeys : cfg.openrouterKeys;
    const models =
      provider === "gemini" ? cfg.geminiModels : cfg.openrouterModels;

    if (keys.length > 0) anyKeyConfigured = true;
    if (keys.length === 0 || models.length === 0) continue;

    if (await isScopeInCooldown(buildProviderCooldownScope(provider), now())) {
      continue;
    }

    const activeKeys = await getAvailableKeySlots(provider, keys, now());
    if (activeKeys.length === 0) continue;

    // Gunakan key slot aktif terendah sebagai key utama (bukan round-robin kuota)
    let keyCursor = 0;

    modelLoop: for (const model of models) {
      if (attemptsUsed >= MAX_TOTAL_ATTEMPTS_PER_REQUEST) break;
      if (keyCursor >= activeKeys.length) break;

      if (
        await isScopeInCooldown(buildModelCooldownScope(provider, model), now())
      ) {
        continue;
      }

      let transientRetries = 0;
      let schemaRetries = 0;
      let currentMessages: ChatMessage[] = options.messages;

      while (attemptsUsed < MAX_TOTAL_ATTEMPTS_PER_REQUEST) {
        if (keyCursor >= activeKeys.length) break modelLoop;
        const currentKey = activeKeys[keyCursor];

        attemptsUsed++;
        const result = await invokeProvider(
          provider,
          {
            model,
            apiKey: currentKey.apiKey,
            systemPrompt: options.systemPrompt,
            messages: currentMessages,
            temperature: options.temperature ?? 0.4,
            maxOutputTokens: options.maxOutputTokens ?? 2048,
            timeoutMs: cfg.timeoutMs,
            requireNoDataCollection,
            geminiResponseSchema:
              provider === "gemini" ? options.geminiResponseSchema : undefined,
          },
          fetchImpl
        );

        if (!result.ok) {
          await recordAiUsage({
            provider,
            model,
            keySlot: currentKey.slot,
            errorCode: result.errorCode,
            nowMs: now(),
          });

          // 401/403: tandai key bermasalah dan pindah ke key cadangan berikutnya
          if (result.httpStatus === 401 || result.httpStatus === 403) {
            await setScopeCooldown(
              buildKeyCooldownScope(provider, currentKey.slot),
              AUTH_ERROR_COOLDOWN_SECONDS,
              `http_${result.httpStatus}`,
              now()
            );
            keyCursor++;
            continue;
          }

          // 429: patuhi Retry-After, beri cooldown model/provider, JANGAN putar key
          if (result.httpStatus === 429) {
            const cooldownSec =
              result.retryAfterSeconds ?? DEFAULT_429_COOLDOWN_SECONDS;
            await setScopeCooldown(
              buildModelCooldownScope(provider, model),
              cooldownSec,
              "rate_limit_429",
              now()
            );
            if (result.isAccountRateLimit) {
              await setScopeCooldown(
                buildProviderCooldownScope(provider),
                cooldownSec,
                "account_rate_limit_429",
                now()
              );
              break modelLoop;
            }
            continue modelLoop;
          }

          // OpenRouter data_collection: "deny" tidak tersedia di model gratis ini
          if (result.isPrivacyPolicyNoMatch) {
            sawPrivacyPolicyNoMatch = true;
            await setScopeCooldown(
              buildModelCooldownScope(provider, model),
              PRIVACY_NOMATCH_COOLDOWN_SECONDS,
              "privacy_policy_no_match",
              now()
            );
            continue modelLoop;
          }

          // 5xx atau timeout: retry max 2x dengan exponential backoff + jitter
          if (
            isTransientFailure(result) &&
            transientRetries < MAX_RETRIES_TRANSIENT &&
            attemptsUsed < MAX_TOTAL_ATTEMPTS_PER_REQUEST
          ) {
            const delayMs = computeBackoffDelayMs(transientRetries, random);
            transientRetries++;
            await sleep(delayMs);
            continue;
          }

          // Error lain (mis. 400 non-retryable atau retry habis): lanjut ke model/provider fallback
          continue modelLoop;
        }

        // Sukses HTTP -> validasi JSON + Zod
        try {
          const parsedJson = extractJsonFromText(result.rawText);
          const validated = options.schema.safeParse(parsedJson);

          if (!validated.success) {
            await recordAiUsage({
              provider,
              model: result.actualModel,
              keySlot: currentKey.slot,
              errorCode: -3, // schema validation error
              nowMs: now(),
            });

            if (
              schemaRetries < 1 &&
              attemptsUsed < MAX_TOTAL_ATTEMPTS_PER_REQUEST
            ) {
              schemaRetries++;
              currentMessages = [
                ...options.messages,
                {
                  role: "user",
                  content:
                    "Output sebelumnya tidak sesuai format JSON yang diminta. Ulangi dan berikan HANYA JSON valid sesuai skema tanpa teks tambahan.",
                },
              ];
              continue;
            }
            continue modelLoop;
          }

          await recordAiUsage({
            provider,
            model: result.actualModel,
            keySlot: currentKey.slot,
            errorCode: 0,
            nowMs: now(),
          });

          return {
            ok: true,
            data: validated.data,
            provider,
            model: result.actualModel,
            keySlot: currentKey.slot,
            attemptsUsed,
          };
        } catch {
          await recordAiUsage({
            provider,
            model: result.actualModel,
            keySlot: currentKey.slot,
            errorCode: -3,
            nowMs: now(),
          });

          if (
            schemaRetries < 1 &&
            attemptsUsed < MAX_TOTAL_ATTEMPTS_PER_REQUEST
          ) {
            schemaRetries++;
            currentMessages = [
              ...options.messages,
              {
                role: "user",
                content:
                  "Balas HANYA dengan JSON valid sesuai skema tanpa markdown atau penjelasan lain.",
              },
            ];
            continue;
          }
          continue modelLoop;
        }
      }
    }
  }

  if (options.task === "curhat") {
    return {
      ok: false,
      reason: sawPrivacyPolicyNoMatch
        ? "curhat_privacy_unavailable"
        : anyKeyConfigured
        ? "all_providers_failed"
        : "no_keys_configured",
      message: "Curhat sedang tidak tersedia",
      attemptsUsed,
    };
  }

  if (!anyKeyConfigured) {
    return {
      ok: false,
      reason: "no_keys_configured",
      message: "Kunci API AI belum diatur",
      attemptsUsed,
    };
  }

  if (attemptsUsed >= MAX_TOTAL_ATTEMPTS_PER_REQUEST) {
    return {
      ok: false,
      reason: "budget_exhausted",
      message: "Percobaan panggilan AI mencapai batas maksimum",
      attemptsUsed,
    };
  }

  return {
    ok: false,
    reason: "all_providers_failed",
    message: "Semua provider AI sedang tidak tersedia",
    attemptsUsed,
  };
}
