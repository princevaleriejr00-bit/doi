import { NextResponse } from "next/server";
import { requireAuth, verifyCsrfOrigin, type AuthenticatedUser } from "./auth";
import { GameServiceError } from "./game/session-service";

export const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function authenticateMutation(
  request: Request
): Promise<{ user: AuthenticatedUser } | { errorResponse: NextResponse }> {
  if (!verifyCsrfOrigin(request)) {
    return {
      errorResponse: NextResponse.json(
        { error: "Permintaan ditolak (CSRF)" },
        { status: 403, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const user = await requireAuth(request);
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { error: "Belum login" },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }

  return { user };
}

export async function parseJsonBody(
  request: Request
): Promise<{ data: unknown } | { errorResponse: NextResponse }> {
  try {
    const data = await request.json();
    return { data };
  } catch {
    return {
      errorResponse: NextResponse.json(
        { error: "Format JSON tidak valid" },
        { status: 400, headers: NO_STORE_HEADERS }
      ),
    };
  }
}

export function parseSessionId(rawId: string): number | null {
  if (!/^\d+$/.test(rawId)) return null;
  const id = Number.parseInt(rawId, 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function handleGameError(err: unknown): NextResponse {
  if (err instanceof GameServiceError) {
    return NextResponse.json(
      { error: err.message },
      { status: err.status, headers: NO_STORE_HEADERS }
    );
  }
  console.error("Game API error:", err);
  return NextResponse.json(
    { error: "Terjadi kesalahan server" },
    { status: 500, headers: NO_STORE_HEADERS }
  );
}
