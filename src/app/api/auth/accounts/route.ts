import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function GET(request: Request) {
  // Mengakses request.headers memastikan Next.js Cache Components merender route ini secara dinamis
  void request.headers.get("user-agent");

  try {
    const result = await db.execute(
      "SELECT nickname FROM users ORDER BY id ASC LIMIT 2"
    );

    const accounts = result.rows.map((row, index) => ({
      nickname: String(row.nickname),
      theme: index === 1 ? ("pink" as const) : ("blue" as const),
    }));

    return NextResponse.json(
      { accounts },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Failed to fetch accounts:", error);
    return NextResponse.json(
      { error: "Gagal memuat daftar akun" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
