import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import { checkCurhatAvailability } from "@/lib/ai";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  parseJsonBody,
} from "@/lib/api-helpers";
import { runCurhatTurn } from "@/lib/curhat/service";
import {
  clearCurhatMessages,
  listCurhatMessages,
} from "@/lib/curhat/repository";

const curhatRequestSchema = z.object({
  actionMode: z.enum(["chat", "draft_message"]).default("chat"),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(1500),
      })
    )
    .max(20),
});

export async function GET(request: Request) {
  const user = await requireAuth(request);
  if (!user) {
    return NextResponse.json(
      { error: "Belum login" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const [availability, partnerRes, history] = await Promise.all([
    checkCurhatAvailability(),
    db.execute({
      sql: "SELECT nickname, ai_consent, ai_chat_consent FROM users WHERE id != ? ORDER BY id ASC LIMIT 1",
      args: [user.userId],
    }),
    listCurhatMessages(user.userId),
  ]);
  const partner = partnerRes.rows[0];

  return NextResponse.json(
    {
      available: availability.available,
      unavailableMessage: availability.available
        ? null
        : availability.reason ?? "Curhat sedang tidak tersedia",
      user: {
        nickname: user.nickname,
        theme: user.theme,
        aiConsent: user.aiConsent,
        aiChatConsent: user.aiChatConsent,
      },
      partner: partner
        ? {
            nickname: String(partner.nickname),
            aiConsent: Number(partner.ai_consent ?? 0) === 1,
            aiChatConsent: Number(partner.ai_chat_consent ?? 0) === 1,
          }
        : null,
      history,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: Request) {
  const auth = await authenticateMutation(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const body = await parseJsonBody(request);
  if ("errorResponse" in body) return body.errorResponse;

  const parsed = curhatRequestSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Format pesan curhat tidak valid" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Jangan pernah log isi pesan curhat ke server logs!
  try {
    const result = await runCurhatTurn({
      userId: auth.user.userId,
      userNickname: auth.user.nickname,
      messages: parsed.data.messages,
      actionMode: parsed.data.actionMode,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        reply: result.reply,
        citations: result.citations,
        isCrisisIntervention: result.isCrisisIntervention,
        userMessage: result.userMessage ?? null,
        assistantMessage: result.assistantMessage ?? null,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch {
    // Sengaja tidak mencetak error payload agar isi curhat tidak bocor ke log
    return NextResponse.json(
      { error: "Curhat sedang tidak tersedia" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(request: Request) {
  const auth = await authenticateMutation(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  try {
    await clearCurhatMessages(auth.user.userId);
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch {
    return NextResponse.json(
      { error: "Gagal menghapus riwayat curhat" },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
