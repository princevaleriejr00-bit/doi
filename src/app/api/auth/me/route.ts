import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";

export async function GET(request: Request) {
  const user = await requireAuth(request);

  if (!user) {
    return NextResponse.json(
      { error: "Belum login" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    {
      userId: user.userId,
      nickname: user.nickname,
      aiConsent: user.aiConsent,
      theme: user.theme,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
