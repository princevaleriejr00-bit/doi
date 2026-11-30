import { NextResponse } from "next/server";
import { clearAuthCookie, verifyCsrfOrigin } from "@/lib/auth";

export async function POST(request: Request) {
  if (!verifyCsrfOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan ditolak (CSRF)" },
      { status: 403 }
    );
  }

  const response = NextResponse.json({ ok: true });
  clearAuthCookie(response);
  return response;
}
