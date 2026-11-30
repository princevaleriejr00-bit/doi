import type { Client } from "@libsql/client";
import { db as defaultDb } from "@/lib/db";
import { callAiStructured, type AiRuntimeConfig } from "@/lib/ai";
import type { AiRuntimeDeps } from "@/lib/ai/types";
import { consumeRateLimit } from "@/lib/rate-limit";
import {
  buildCurhatPrompts,
  curhatAiOutputSchema,
  formatFactDateLabel,
} from "./prompt";
import { retrieveOpenFactsForUser } from "./retrieval";
import {
  buildCrisisInterventionReply,
  detectCrisisSignal,
} from "./safety";
import { saveCurhatMessage } from "./repository";
import type {
  CurhatActionMode,
  CurhatClientMessage,
  CurhatTurnError,
  CurhatTurnResult,
  VerifiedCitation,
} from "./types";

const CURHAT_RATE_LIMIT_MAX = 20;
const CURHAT_RATE_LIMIT_WINDOW_SEC = 10 * 60;
const MAX_CHAT_HISTORY_MESSAGES = 12;

export async function runCurhatTurn(params: {
  userId: number;
  userNickname: string;
  messages: CurhatClientMessage[];
  actionMode: CurhatActionMode;
  deps?: AiRuntimeDeps;
  configOverride?: AiRuntimeConfig;
  client?: Client;
}): Promise<CurhatTurnResult | CurhatTurnError> {
  const client = params.client ?? defaultDb;
  const boundedMessages = params.messages.slice(-MAX_CHAT_HISTORY_MESSAGES);
  const latestUserMsg = [...boundedMessages]
    .reverse()
    .find((m) => m.role === "user");

  if (!latestUserMsg && params.actionMode === "chat") {
    return {
      ok: false,
      status: 400,
      error: "Pesan tidak boleh kosong",
    };
  }

  const lastInputMsg = boundedMessages[boundedMessages.length - 1];
  const userMessageToSave =
    lastInputMsg?.role === "user"
      ? lastInputMsg.content
      : params.actionMode === "draft_message"
        ? "Bantu aku nyusun draf pesan untuk ngomong ke pasanganku."
        : null;

  // 1. Deteksi tanda bahaya / krisis secara deterministik terlebih dahulu
  const allUserText = boundedMessages
    .filter((m) => m.role === "user")
    .map((m) => m.content)
    .join("\n");
  const crisisSignal = detectCrisisSignal(
    latestUserMsg?.content ?? allUserText
  );
  if (crisisSignal) {
    const crisisReply = buildCrisisInterventionReply(crisisSignal);
    const savedUserMessage = userMessageToSave
      ? await saveCurhatMessage({
          userId: params.userId,
          role: "user",
          content: userMessageToSave,
          client,
        })
      : null;
    const savedAssistantMessage = await saveCurhatMessage({
      userId: params.userId,
      role: "assistant",
      content: crisisReply,
      citations: [],
      isCrisisIntervention: true,
      isDraft: false,
      client,
    });
    return {
      ok: true,
      reply: crisisReply,
      citations: [],
      isCrisisIntervention: true,
      userMessage: savedUserMessage,
      assistantMessage: savedAssistantMessage,
    };
  }

  // 2. Rate limit per user
  const rate = await consumeRateLimit(
    `curhat:user:${params.userId}`,
    CURHAT_RATE_LIMIT_MAX,
    CURHAT_RATE_LIMIT_WINDOW_SEC,
    client
  );
  if (!rate.allowed) {
    return {
      ok: false,
      status: 429,
      error: `Terlalu banyak pesan dalam waktu singkat. Coba lagi ${rate.retryAfterSeconds} detik lagi.`,
    };
  }

  // 3. Simpan curhatan user secara privat per user_id agar tidak hilang walau AI gangguan
  const savedUserMessage = userMessageToSave
    ? await saveCurhatMessage({
        userId: params.userId,
        role: "user",
        content: userMessageToSave,
        client,
      })
    : null;

  // 4. Retrieval fakta terbuka & ber-consent dari database server
  const queryText =
    latestUserMsg?.content ??
    boundedMessages.map((m) => m.content).join(" ");
  const facts = await retrieveOpenFactsForUser({
    userId: params.userId,
    query: queryText,
    client,
  });

  const factMap = new Map(facts.map((f) => [f.factId, f]));

  // 5. Bangun prompt aman & panggil OpenRouter (dengan data_collection: "deny")
  const effectiveMessages: CurhatClientMessage[] =
    boundedMessages.length > 0
      ? boundedMessages
      : [
          {
            role: "user",
            content: "Tolong buatkan draf pesan yang baik untuk pasanganku.",
          },
        ];

  const { systemPrompt, messages } = buildCurhatPrompts({
    userNickname: params.userNickname,
    facts,
    history: effectiveMessages,
    actionMode: params.actionMode,
  });

  const aiResult = await callAiStructured(
    {
      task: "curhat",
      schema: curhatAiOutputSchema,
      systemPrompt,
      messages,
      temperature: 0.25,
      maxOutputTokens: 1200,
    },
    params.deps,
    params.configOverride
  );

  if (!aiResult.ok) {
    return {
      ok: false,
      status: 503,
      error: "Curhat sedang tidak tersedia",
    };
  }

  // 6. Server menolak ID yang tidak ada di konteks, lalu susun sitasi dari data asli DB
  const seenIds = new Set<string>();
  const citations: VerifiedCitation[] = [];

  for (const rawId of aiResult.data.used_fact_ids) {
    if (seenIds.has(rawId)) continue;
    const fact = factMap.get(rawId);
    if (!fact) continue; // tolak ID fiktif / di luar konteks
    seenIds.add(rawId);
    citations.push({
      factId: fact.factId,
      sourceType: fact.sourceType,
      questionText: fact.questionText,
      respondentNickname: fact.respondentNickname,
      isCurrentUser: fact.isCurrentUser,
      answerText: fact.answerText,
      dateLabel: formatFactDateLabel(fact.createdAt),
    });
  }

  // 7. Simpan balasan AI beserta sitasi terverifikasi ke database
  const savedAssistantMessage = await saveCurhatMessage({
    userId: params.userId,
    role: "assistant",
    content: aiResult.data.reply,
    citations,
    isCrisisIntervention: false,
    isDraft: params.actionMode === "draft_message",
    client,
  });

  return {
    ok: true,
    reply: aiResult.data.reply,
    citations,
    isCrisisIntervention: false,
    userMessage: savedUserMessage,
    assistantMessage: savedAssistantMessage,
  };
}
