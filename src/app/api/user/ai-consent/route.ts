import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  parseJsonBody,
} from "@/lib/api-helpers";

const consentSchema = z
  .object({
    aiConsent: z.boolean().optional(),
    aiChatConsent: z.boolean().optional(),
  })
  .refine(
    (v) => v.aiConsent !== undefined || v.aiChatConsent !== undefined,
    "Minimal satu pengaturan izin AI harus dikirim"
  );

export async function GET(request: Request) {
  const user = await requireAuth(request);
  if (!user) {
    return NextResponse.json(
      { error: "Belum login" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      aiConsent: user.aiConsent,
      aiChatConsent: user.aiChatConsent,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: Request) {
  const auth = await authenticateMutation(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const body = await parseJsonBody(request);
  if ("errorResponse" in body) return body.errorResponse;

  const parsed = consentSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Nilai izin AI tidak valid" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const nowIso = new Date().toISOString();
  const nextGameConsent =
    parsed.data.aiConsent !== undefined
      ? parsed.data.aiConsent
      : auth.user.aiConsent;
  const nextChatConsent =
    parsed.data.aiChatConsent !== undefined
      ? parsed.data.aiChatConsent
      : auth.user.aiChatConsent;

  await db.execute({
    sql: `UPDATE users
          SET ai_consent = ?,
              ai_consent_at = CASE WHEN ? THEN ? ELSE ai_consent_at END,
              ai_chat_consent = ?
          WHERE id = ?`,
    args: [
      nextGameConsent ? 1 : 0,
      parsed.data.aiConsent !== undefined ? 1 : 0,
      nowIso,
      nextChatConsent ? 1 : 0,
      auth.user.userId,
    ],
  });

  return NextResponse.json(
    {
      aiConsent: nextGameConsent,
      aiChatConsent: nextChatConsent,
    },
    { headers: NO_STORE_HEADERS }
  );
}
