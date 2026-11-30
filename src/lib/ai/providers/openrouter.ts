import "server-only";
import { parseRetryAfterSeconds } from "../retry";
import type { ProviderInvokeRequest, ProviderInvokeResult } from "../types";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

function parseOpenRouterResetHeader(
  headers: Headers,
  nowMs = Date.now()
): number | null {
  const retryAfter = headers.get("retry-after");
  if (retryAfter) {
    return parseRetryAfterSeconds(retryAfter, nowMs);
  }

  const resetRaw = headers.get("x-ratelimit-reset");
  if (resetRaw && /^\d+$/.test(resetRaw.trim())) {
    const num = Number.parseInt(resetRaw.trim(), 10);
    // Bisa dalam epoch ms atau detik
    const resetMs = num > 1_000_000_000_000 ? num : num * 1000;
    const diffSec = Math.ceil((resetMs - nowMs) / 1000);
    if (diffSec > 0) {
      return Math.min(diffSec, 24 * 60 * 60);
    }
  }

  return null;
}

export async function invokeOpenRouterProvider(
  req: ProviderInvokeRequest,
  fetchImpl: typeof fetch = fetch
): Promise<ProviderInvokeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);

  const messages = [
    { role: "system" as const, content: req.systemPrompt },
    ...req.messages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
  ];

  const body: Record<string, unknown> = {
    model: req.model,
    messages,
    temperature: req.temperature,
    max_tokens: req.maxOutputTokens,
  };

  if (req.requireNoDataCollection) {
    // Wajib: tidak boleh dilonggarkan untuk data pribadi/curhat
    body.provider = {
      data_collection: "deny",
      allow_fallbacks: true,
    };
  }

  try {
    const response = await fetchImpl(OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${req.apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "Berdua",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      let errMsg = "";
      try {
        const errJson = (await response.json()) as {
          error?: { message?: string };
        };
        errMsg = (errJson?.error?.message ?? "").toLowerCase();
      } catch {
        errMsg = "";
      }

      const isPrivacyPolicyNoMatch =
        req.requireNoDataCollection &&
        (response.status === 404 || response.status === 400) &&
        (errMsg.includes("data policy") ||
          errMsg.includes("no allowed providers") ||
          errMsg.includes("no endpoints found") ||
          response.status === 404);

      const remainingHeader = response.headers.get("x-ratelimit-remaining");
      const isAccountRateLimit =
        response.status === 429 &&
        (remainingHeader === "0" ||
          errMsg.includes("free-models-per-day") ||
          errMsg.includes("free-models-per-min"));

      const retryAfterSeconds =
        response.status === 429
          ? parseOpenRouterResetHeader(response.headers) ?? 60
          : null;

      return {
        ok: false,
        httpStatus: response.status,
        errorCode: response.status,
        retryAfterSeconds,
        isPrivacyPolicyNoMatch,
        isAccountRateLimit,
      };
    }

    const payload = (await response.json()) as {
      model?: string;
      choices?: Array<{
        message?: {
          content?:
            | string
            | Array<{ type?: string; text?: string }>;
        };
      }>;
    };

    const content = payload.choices?.[0]?.message?.content;
    let rawText = "";
    if (typeof content === "string") {
      rawText = content.trim();
    } else if (Array.isArray(content)) {
      rawText = content
        .map((part) => (typeof part.text === "string" ? part.text : ""))
        .join("")
        .trim();
    }

    if (!rawText) {
      return {
        ok: false,
        httpStatus: 200,
        errorCode: -2,
        retryAfterSeconds: null,
      };
    }

    const actualModel =
      typeof payload.model === "string" && payload.model.trim()
        ? payload.model.trim()
        : req.model;

    return {
      ok: true,
      rawText,
      actualModel,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      httpStatus: null,
      errorCode: isTimeout ? -1 : -2,
      retryAfterSeconds: null,
    };
  } finally {
    clearTimeout(timer);
  }
}
