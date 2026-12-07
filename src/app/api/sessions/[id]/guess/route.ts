import { NextResponse } from "next/server";
import { z } from "zod";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  handleGameError,
  parseJsonBody,
  parseSessionId,
} from "@/lib/api-helpers";
import { submitGambarRoundAction } from "@/lib/game/session-service";

const guessActionSchema = z.discriminatedUnion("action", [
  z.object({
    position: z.number().int().min(0).max(50),
    action: z.literal("guess"),
    guess: z.string().trim().min(1).max(80),
  }),
  z.object({
    position: z.number().int().min(0).max(50),
    action: z.literal("hint"),
  }),
  z.object({
    position: z.number().int().min(0).max(50),
    action: z.literal("give_up"),
  }),
]);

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

  const parsed = guessActionSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Tebakan atau aksi ronde tidak valid" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const state = await submitGambarRoundAction(
      sessionId,
      auth.user.userId,
      auth.user.nickname,
      parsed.data
    );
    return NextResponse.json(state, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return handleGameError(err);
  }
}
