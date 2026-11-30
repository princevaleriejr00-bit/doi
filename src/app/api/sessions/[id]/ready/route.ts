import { NextResponse } from "next/server";
import { z } from "zod";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  handleGameError,
  parseJsonBody,
  parseSessionId,
} from "@/lib/api-helpers";
import { setPlayerReady } from "@/lib/game/session-service";

const readySchema = z.object({
  ready: z.boolean(),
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

  const parsed = readySchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Status siap tidak valid" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const state = await setPlayerReady(
      sessionId,
      auth.user.userId,
      parsed.data.ready
    );
    return NextResponse.json(state, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return handleGameError(err);
  }
}
