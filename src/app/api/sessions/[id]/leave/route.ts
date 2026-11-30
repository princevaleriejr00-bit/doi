import { NextResponse } from "next/server";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  handleGameError,
  parseSessionId,
} from "@/lib/api-helpers";
import { leaveSession } from "@/lib/game/session-service";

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

  try {
    const result = await leaveSession(sessionId, auth.user.userId);
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return handleGameError(err);
  }
}
