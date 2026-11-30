import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import {
  NO_STORE_HEADERS,
  handleGameError,
  parseSessionId,
} from "@/lib/api-helpers";
import { getSessionState } from "@/lib/game/session-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await requireAuth(request);
  if (!user) {
    return NextResponse.json(
      { error: "Belum login" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const { id } = await context.params;
  const sessionId = parseSessionId(id);
  if (!sessionId) {
    return NextResponse.json(
      { error: "ID sesi tidak valid" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const state = await getSessionState(sessionId, user.userId);
    return NextResponse.json(state, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return handleGameError(err);
  }
}
