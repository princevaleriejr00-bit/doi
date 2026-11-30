import "server-only";
import { getAiEnvConfig } from "@/lib/env";
import type { AiKeySlot, AiProviderName, AiTask } from "./types";

export const MAX_RETRIES_TRANSIENT = 2;
export const MAX_TOTAL_ATTEMPTS_PER_REQUEST = 6;
export const DEFAULT_429_COOLDOWN_SECONDS = 60;
export const AUTH_ERROR_COOLDOWN_SECONDS = 24 * 60 * 60;
export const PRIVACY_NOMATCH_COOLDOWN_SECONDS = 5 * 60;

export interface AiRuntimeConfig {
  geminiKeys: AiKeySlot[];
  geminiModels: string[];
  openrouterKeys: AiKeySlot[];
  openrouterModels: string[];
  timeoutMs: number;
}

export function isFreeOpenRouterModel(model: string): boolean {
  return model === "openrouter/free" || model.endsWith(":free");
}

export function loadAiRuntimeConfig(): AiRuntimeConfig {
  const raw = getAiEnvConfig();
  return {
    geminiKeys: raw.geminiKeys,
    geminiModels: raw.geminiModels,
    openrouterKeys: raw.openrouterKeys,
    // Pastikan OpenRouter hanya memakai model gratis
    openrouterModels: raw.openrouterModels.filter(isFreeOpenRouterModel),
    timeoutMs: raw.timeoutMs,
  };
}

export function getAllowedProvidersForTask(task: AiTask): AiProviderName[] {
  if (task === "curhat") {
    // Aturan wajib: data pribadi TIDAK PERNAH dikirim ke Gemini free tier
    return ["openrouter"];
  }
  return ["gemini", "openrouter"];
}
