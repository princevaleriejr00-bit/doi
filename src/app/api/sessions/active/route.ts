import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { NO_STORE_HEADERS, handleGameError } from "@/lib/api-helpers";
import { getActiveSessionForUser } from "@/lib/game/session-service";

export async function GET(request: Request) {
  const user = await requireAuth(request);
  if (!user) {
    return NextResponse.json(
      { error: "Belum login" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const activeSession = await getActiveSessionForUser(user.userId);
    return NextResponse.json(
      { activeSession },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return handleGameError(err);
  }
}
