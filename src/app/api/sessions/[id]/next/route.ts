import { NextResponse } from "next/server";
import { z } from "zod";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  handleGameError,
  parseJsonBody,
  parseSessionId,
} from "@/lib/api-helpers";
import { markQuestionDoneAndAdvance } from "@/lib/game/session-service";

const nextSchema = z.object({
  position: z.number().int().min(0).max(50),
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

  const parsed = nextSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Posisi soal tidak valid" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const state = await markQuestionDoneAndAdvance(
      sessionId,
      auth.user.userId,
      parsed.data.position
    );
    return NextResponse.json(state, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return handleGameError(err);
  }
}
