import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { NO_STORE_HEADERS } from "@/lib/api-helpers";
import {
  listMessages,
  getUnreadCount,
  getPartnerLastRead,
  getMessageStateFlags,
} from "@/lib/chat/service";
import { getSessionState } from "@/lib/game/session-service";

/**
 * GET /api/sync?after_id=0&session_id=123
 *
 * Endpoint sinkronisasi gabungan untuk chat + game polling.
 */
export async function GET(request: Request) {
  const user = await requireAuth(request);
  if (!user) {
    return NextResponse.json(
      { error: "Belum login" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const url = new URL(request.url);
  const rawAfter = url.searchParams.get("after_id");
  const afterId =
    rawAfter && /^\d+$/.test(rawAfter) ? Number.parseInt(rawAfter, 10) : 0;
  const sessionIdParam = url.searchParams.get("session_id");

  const [{ messages }, unreadCount, lastReadByPartner, flags] =
    await Promise.all([
      listMessages({
        currentUserId: user.userId,
        afterId: afterId > 0 ? afterId : undefined,
        limit: 50,
      }),
      getUnreadCount({ userId: user.userId }),
      getPartnerLastRead({ userId: user.userId }),
      getMessageStateFlags(),
    ]);

  let gameState: unknown = null;
  if (sessionIdParam && /^\d+$/.test(sessionIdParam)) {
    try {
      gameState = await getSessionState(Number(sessionIdParam), user.userId);
    } catch {
      gameState = null;
    }
  }

  return NextResponse.json(
    {
      messages,
      unreadCount,
      lastReadByPartner,
      deletedIds: flags.deletedIds,
      rememberedIds: flags.rememberedIds,
      gameState,
    },
    { headers: NO_STORE_HEADERS }
  );
}
