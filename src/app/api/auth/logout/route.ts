import { NextResponse } from "next/server";
import {
  clearAuthCookie,
  getAuthFromRequest,
  verifyCsrfOrigin,
} from "@/lib/auth";
import {
  deleteAllPushSubscriptionsForUser,
  deletePushSubscriptionByEndpoint,
} from "@/lib/push/service";

export async function POST(request: Request) {
  if (!verifyCsrfOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan ditolak (CSRF)" },
      { status: 403 }
    );
  }

  try {
    const session = await getAuthFromRequest(request);
    if (session) {
      let endpoint: string | null = null;
      try {
        const body = (await request.json()) as { endpoint?: unknown };
        if (typeof body?.endpoint === "string" && body.endpoint.trim()) {
          endpoint = body.endpoint.trim();
        }
      } catch {
        // Logout tanpa body tetap valid
      }

      if (endpoint) {
        await deletePushSubscriptionByEndpoint({
          userId: session.userId,
          endpoint,
        });
      } else {
        await deleteAllPushSubscriptionsForUser(session.userId);
      }
    }
  } catch {
    // Gagal membersihkan subscription push tidak boleh menghalangi logout
  }

  const response = NextResponse.json({ ok: true });
  clearAuthCookie(response);
  return response;
}
