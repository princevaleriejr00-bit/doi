import type { z } from "zod";

export type AiTask = "question_generation" | "curhat";

export type AiProviderName = "gemini" | "openrouter";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiKeySlot {
  slot: number;
  apiKey: string;
}

export interface AiCallOptions<TSchema extends z.ZodType> {
  task: AiTask;
  schema: TSchema;
  systemPrompt: string;
  messages: ChatMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  geminiResponseSchema?: Record<string, unknown>;
}

export interface AiSuccessResult<T> {
  ok: true;
  data: T;
  provider: AiProviderName;
  model: string;
  keySlot: number;
  attemptsUsed: number;
}

export type AiFailureReason =
  | "curhat_privacy_unavailable"
  | "no_keys_configured"
  | "all_providers_failed"
  | "budget_exhausted";

export interface AiFailureResult {
  ok: false;
  reason: AiFailureReason;
  message: string;
  attemptsUsed: number;
}

export type AiCallResult<T> = AiSuccessResult<T> | AiFailureResult;

export interface ProviderInvokeRequest {
  model: string;
  apiKey: string;
  systemPrompt: string;
  messages: ChatMessage[];
  temperature: number;
  maxOutputTokens: number;
  timeoutMs: number;
  requireNoDataCollection: boolean;
  geminiResponseSchema?: Record<string, unknown>;
}

export interface ProviderInvokeSuccess {
  ok: true;
  rawText: string;
  actualModel: string;
}

export interface ProviderInvokeError {
  ok: false;
  httpStatus: number | null;
  errorCode: number; // >0 HTTP status, -1 timeout, -2 network/invalid response
  retryAfterSeconds: number | null;
  isPrivacyPolicyNoMatch?: boolean;
  isAccountRateLimit?: boolean;
}

export type ProviderInvokeResult = ProviderInvokeSuccess | ProviderInvokeError;

export interface AiRuntimeDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}
