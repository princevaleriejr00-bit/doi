import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { NO_STORE_HEADERS } from "@/lib/api-helpers";

export async function GET(request: Request) {
  void request.headers.get("accept");

  try {
    await db.execute("SELECT 1");
    return NextResponse.json(
      { status: "ok" },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch {
    // Jangan bocorkan detail internal/stack trace/DB URL
    return NextResponse.json(
      { status: "degraded" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}
