import "server-only";
import { parseRetryAfterSeconds } from "../retry";
import type { ProviderInvokeRequest, ProviderInvokeResult } from "../types";

export async function invokeGeminiProvider(
  req: ProviderInvokeRequest,
  fetchImpl: typeof fetch = fetch
): Promise<ProviderInvokeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    req.model
  )}:generateContent`;

  const contents = req.messages.map((msg) => ({
    role: msg.role === "assistant" ? "model" : "user",
    parts: [{ text: msg.content }],
  }));

  const generationConfig: Record<string, unknown> = {
    temperature: req.temperature,
    maxOutputTokens: req.maxOutputTokens,
    responseMimeType: "application/json",
  };

  if (req.geminiResponseSchema) {
    generationConfig.responseSchema = req.geminiResponseSchema;
  }

  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": req.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: req.systemPrompt }],
        },
        contents,
        generationConfig,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const retryAfterSeconds =
        response.status === 429
          ? parseRetryAfterSeconds(response.headers.get("retry-after"))
          : null;

      return {
        ok: false,
        httpStatus: response.status,
        errorCode: response.status,
        retryAfterSeconds,
      };
    }

    const payload = (await response.json()) as {
      modelVersion?: string;
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const parts = payload.candidates?.[0]?.content?.parts ?? [];
    const rawText = parts
      .map((p) => (typeof p.text === "string" ? p.text : ""))
      .join("")
      .trim();

    if (!rawText) {
      return {
        ok: false,
        httpStatus: 200,
        errorCode: -2,
        retryAfterSeconds: null,
      };
    }

    const actualModel =
      typeof payload.modelVersion === "string" && payload.modelVersion.trim()
        ? payload.modelVersion.trim()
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
