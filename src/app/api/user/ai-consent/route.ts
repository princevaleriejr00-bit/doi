import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  parseJsonBody,
} from "@/lib/api-helpers";

const consentSchema = z.object({
  aiConsent: z.boolean(),
});

export async function GET(request: Request) {
  const user = await requireAuth(request);
  if (!user) {
    return NextResponse.json(
      { error: "Belum login" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { aiConsent: user.aiConsent },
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
  await db.execute({
    sql: "UPDATE users SET ai_consent = ?, ai_consent_at = ? WHERE id = ?",
    args: [parsed.data.aiConsent ? 1 : 0, nowIso, auth.user.userId],
  });

  return NextResponse.json(
    { aiConsent: parsed.data.aiConsent },
    { headers: NO_STORE_HEADERS }
  );
}
