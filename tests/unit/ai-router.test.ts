import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { z } from "zod";
import { createTestDb } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import {
  callAiStructured,
  checkCurhatAvailability,
  isFreeOpenRouterModel,
  type AiRuntimeConfig,
} from "@/lib/ai";
import { parseRetryAfterSeconds, extractJsonFromText } from "@/lib/ai/retry";

const sampleSchema = z.object({
  ok: z.boolean(),
  text: z.string().min(1),
});

function makeConfig(overrides: Partial<AiRuntimeConfig> = {}): AiRuntimeConfig {
  return {
    geminiKeys: [
      { slot: 1, apiKey: "gem-secret-1" },
      { slot: 2, apiKey: "gem-secret-2" },
    ],
    geminiModels: ["gemini-2.5-flash", "gemini-2.5-flash-lite"],
    openrouterKeys: [
      { slot: 1, apiKey: "or-secret-1" },
      { slot: 2, apiKey: "or-secret-2" },
    ],
    openrouterModels: [
      "nvidia/nemotron-3-super-120b-a12b:free",
      "openrouter/free",
    ],
    timeoutMs: 5000,
    ...overrides,
  };
}

describe("AI layer: router, privacy, cooldowns, retries, and usage tracking", () => {
  let db: Client;
  const noSleep = async () => {};

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(() => {
    setTestDbClient(null);
    db.close();
  });

  it("filters only free OpenRouter models and parses Retry-After headers", () => {
    expect(isFreeOpenRouterModel("openrouter/free")).toBe(true);
    expect(isFreeOpenRouterModel("google/gemma-4-31b-it:free")).toBe(true);
    expect(isFreeOpenRouterModel("openai/gpt-4o")).toBe(false);

    expect(parseRetryAfterSeconds("45", 1000)).toBe(45);
    const futureDate = new Date(100_000 + 30_000).toUTCString();
    expect(parseRetryAfterSeconds(futureDate, 100_000)).toBe(30);
    expect(parseRetryAfterSeconds(null, 1000)).toBe(60);
  });

  it("extracts JSON from fenced markdown and noisy text", () => {
    expect(extractJsonFromText('```json\n{"ok":true,"text":"halo"}\n```')).toEqual({
      ok: true,
      text: "halo",
    });
    expect(extractJsonFromText('Berikut hasilnya: {"ok":true,"text":"oke"} selesai.')).toEqual({
      ok: true,
      text: "oke",
    });
  });

  it("curhat NEVER calls Gemini and strictly sends provider.data_collection: deny", async () => {
    const calledUrls: string[] = [];
    const sentBodies: Array<Record<string, unknown>> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      sentBodies.push(JSON.parse(String(init?.body ?? "{}")));

      return new Response(
        JSON.stringify({
          model: "nvidia/nemotron-3-super-120b-a12b:free",
          choices: [
            {
              message: {
                content: JSON.stringify({ ok: true, text: "Aku dengerin kamu." }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const res = await callAiStructured(
      {
        task: "curhat",
        schema: sampleSchema,
        systemPrompt: "Prompt rahasia",
        messages: [{ role: "user", content: "Cerita curhat pribadi sensitif" }],
      },
      { fetchImpl: mockFetch, sleep: noSleep },
      makeConfig()
    );

    expect(res.ok).toBe(true);
    expect(calledUrls).toHaveLength(1);
    expect(calledUrls[0]).toContain("openrouter.ai");
    expect(calledUrls.some((u) => u.includes("googleapis"))).toBe(false);
    expect(sentBodies[0].provider).toEqual({
      data_collection: "deny",
      allow_fallbacks: true,
    });
  });

  it("curhat fails closed with 'Curhat sedang tidak tersedia' when no privacy-compliant free endpoint exists", async () => {
    const calledUrls: string[] = [];
    const sentBodies: Array<Record<string, unknown>> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      calledUrls.push(String(input));
      sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(
        JSON.stringify({
          error: { message: "No endpoints found matching your data policy" },
        }),
        { status: 404, headers: { "content-type": "application/json" } }
      );
    };

    const res = await callAiStructured(
      {
        task: "curhat",
        schema: sampleSchema,
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Isi curhat" }],
      },
      { fetchImpl: mockFetch, sleep: noSleep },
      makeConfig()
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("curhat_privacy_unavailable");
      expect(res.message).toBe("Curhat sedang tidak tersedia");
    }
    // Pastikan tidak pernah memanggil Gemini maupun melonggarkan data_collection
    expect(calledUrls.every((u) => u.includes("openrouter.ai"))).toBe(true);
    expect(
      sentBodies.every(
        (b) =>
          (b.provider as { data_collection?: string } | undefined)
            ?.data_collection === "deny"
      )
    ).toBe(true);
  });

  it("switches to backup key on 401/403 and marks faulty key in cooldown", async () => {
    const usedApiKeys: string[] = [];

    const mockFetch: typeof fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      const apiKey = headers.get("x-goog-api-key") ?? "";
      usedApiKeys.push(apiKey);

      if (apiKey === "gem-secret-1") {
        return new Response("unauthorized", { status: 401 });
      }
      return new Response(
        JSON.stringify({
          modelVersion: "gemini-2.5-flash-001",
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ ok: true, text: "Sip" }) }],
              },
            },
          ],
        }),
        { status: 200 }
      );
    };

    const res = await callAiStructured(
      {
        task: "question_generation",
        schema: sampleSchema,
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Buat soal" }],
      },
      { fetchImpl: mockFetch, sleep: noSleep },
      makeConfig()
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.keySlot).toBe(2);
      expect(res.model).toBe("gemini-2.5-flash-001");
    }
    expect(usedApiKeys).toEqual(["gem-secret-1", "gem-secret-2"]);

    const cooldownRes = await db.execute(
      "SELECT scope, reason FROM ai_cooldowns WHERE scope = 'key:gemini:1'"
    );
    expect(cooldownRes.rows).toHaveLength(1);
    expect(String(cooldownRes.rows[0].reason)).toBe("http_401");
  });

  it("does NOT rotate keys on 429; obeys Retry-After cooldown and moves to next model/provider", async () => {
    const calls: Array<{ url: string; key: string; model: string }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body ?? "{}"));
      const isGemini = url.includes("googleapis");
      const key = isGemini
        ? headers.get("x-goog-api-key") ?? ""
        : headers.get("authorization") ?? "";
      const model = isGemini
        ? decodeURIComponent(url.split("/models/")[1].split(":")[0])
        : String(body.model);

      calls.push({ url, key, model });

      if (isGemini) {
        return new Response("rate limited", {
          status: 429,
          headers: { "retry-after": "120" },
        });
      }

      return new Response(
        JSON.stringify({
          model: "google/gemma-4-31b-it:free",
          choices: [
            {
              message: {
                content: JSON.stringify({ ok: true, text: "Fallback OpenRouter" }),
              },
            },
          ],
        }),
        { status: 200 }
      );
    };

    const res = await callAiStructured(
      {
        task: "question_generation",
        schema: sampleSchema,
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Buat soal" }],
      },
      { fetchImpl: mockFetch, sleep: noSleep, now: () => 1_700_000_000_000 },
      makeConfig()
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.provider).toBe("openrouter");
      expect(res.model).toBe("google/gemma-4-31b-it:free");
    }

    // Key slot 2 Gemini TIDAK BOLEH dipanggil untuk mengakali 429!
    const geminiCalls = calls.filter((c) => c.url.includes("googleapis"));
    expect(geminiCalls.every((c) => c.key === "gem-secret-1")).toBe(true);
    expect(geminiCalls.map((c) => c.model)).toEqual([
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
    ]);

    const cooldownRes = await db.execute(
      "SELECT scope FROM ai_cooldowns WHERE scope = 'model:gemini:gemini-2.5-flash'"
    );
    expect(cooldownRes.rows).toHaveLength(1);
  });

  it("retries max 2 times on 5xx/timeout with backoff, and caps total attempts", async () => {
    const sleepDurations: number[] = [];
    let callCount = 0;

    const mockFetch: typeof fetch = async () => {
      callCount++;
      return new Response("server error", { status: 503 });
    };

    const res = await callAiStructured(
      {
        task: "question_generation",
        schema: sampleSchema,
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Buat soal" }],
      },
      {
        fetchImpl: mockFetch,
        sleep: async (ms) => {
          sleepDurations.push(ms);
        },
        random: () => 0.5,
      },
      makeConfig({
        geminiModels: ["gemini-2.5-flash"],
        openrouterModels: ["openrouter/free"],
      })
    );

    expect(res.ok).toBe(false);
    // 1 initial + 2 retries on gemini (3) + 1 initial + 2 retries on openrouter (3) = 6 (budget cap)
    expect(callCount).toBe(6);
    expect(sleepDurations.length).toBe(4);
  });

  it("retries once on zod schema failure then falls back, and logs actual model without prompt/key in ai_usage", async () => {
    let attempt = 0;

    const mockFetch: typeof fetch = async (_input, init) => {
      attempt++;
      const body = JSON.parse(String(init?.body ?? "{}"));
      const requestedModel = String(body.model);

      if (requestedModel === "nvidia/nemotron-3-super-120b-a12b:free") {
        // Mengembalikan JSON yang tidak sesuai skema zod (text kosong)
        return new Response(
          JSON.stringify({
            model: requestedModel,
            choices: [
              { message: { content: JSON.stringify({ ok: true, text: "" }) } },
            ],
          }),
          { status: 200 }
        );
      }

      // openrouter/free memilih model aktual yang mengembalikan output valid
      return new Response(
        JSON.stringify({
          model: "liquid/lfm-2.5-2.6b:free",
          choices: [
            { message: { content: JSON.stringify({ ok: true, text: "Valid!" }) } },
          ],
        }),
        { status: 200 }
      );
    };

    const res = await callAiStructured(
      {
        task: "curhat",
        schema: sampleSchema,
        systemPrompt: "SECRET_SYSTEM_PROMPT",
        messages: [{ role: "user", content: "RAHASIA_CURHAT_PENGGUNA" }],
      },
      { fetchImpl: mockFetch, sleep: noSleep },
      makeConfig()
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.model).toBe("liquid/lfm-2.5-2.6b:free");
    }
    // 2 percobaan pada model pertama (1 awal + 1 ulang skema) + 1 sukses pada model kedua = 3
    expect(attempt).toBe(3);

    const usageRows = await db.execute(
      "SELECT provider, model, key_slot, request_count, error_code FROM ai_usage ORDER BY id ASC"
    );
    expect(usageRows.rows).toHaveLength(2);
    expect(Number(usageRows.rows[0].error_code)).toBe(-3);
    expect(Number(usageRows.rows[0].request_count)).toBe(2);
    expect(String(usageRows.rows[1].model)).toBe("liquid/lfm-2.5-2.6b:free");
    expect(Number(usageRows.rows[1].error_code)).toBe(0);

    // Pastikan tidak ada isi prompt/respons/API key di seluruh DB
    const allUsageStr = JSON.stringify(usageRows.rows);
    expect(allUsageStr).not.toContain("RAHASIA_CURHAT_PENGGUNA");
    expect(allUsageStr).not.toContain("SECRET_SYSTEM_PROMPT");
    expect(allUsageStr).not.toContain("or-secret-1");
  });

  it("reports curhat unavailable when OpenRouter keys are empty", async () => {
    const status = await checkCurhatAvailability(
      Date.now(),
      makeConfig({ openrouterKeys: [] })
    );
    expect(status.available).toBe(false);
    expect(status.reason).toBe("Curhat sedang tidak tersedia");
  });
});
