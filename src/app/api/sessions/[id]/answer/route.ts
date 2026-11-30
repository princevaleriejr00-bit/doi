import { NextResponse } from "next/server";
import { z } from "zod";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  handleGameError,
  parseJsonBody,
  parseSessionId,
} from "@/lib/api-helpers";
import { submitAnswer } from "@/lib/game/session-service";

const answerSchema = z.object({
  position: z.number().int().min(0).max(50),
  answer: z.string().trim().min(1, "Jawaban tidak boleh kosong").max(1500),
  guess: z.string().trim().max(10).nullable().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateMutation(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  const sessionId = parseSessionId(id);
  if (!sessionId) {
    return NextResponse.json(
      { error: "ID sesi tidak valid" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = await parseJsonBody(request);
  if ("errorResponse" in body) return body.errorResponse;

  const parsed = answerSchema.safeParse(body.data);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? "Input jawaban tidak valid";
    return NextResponse.json(
      { error: msg },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const state = await submitAnswer(sessionId, auth.user.userId, {
      position: parsed.data.position,
      answer: parsed.data.answer,
      guess: parsed.data.guess ?? null,
    });
    return NextResponse.json(state, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return handleGameError(err);
  }
}
