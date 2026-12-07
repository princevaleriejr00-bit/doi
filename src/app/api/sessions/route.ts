import { NextResponse } from "next/server";
import { z } from "zod";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  handleGameError,
  parseJsonBody,
} from "@/lib/api-helpers";
import { joinOrCreateSession } from "@/lib/game/session-service";

const createSessionSchema = z.object({
  mode: z.enum(["kenal", "jujur", "gambar"]),
});

export async function POST(request: Request) {
  const auth = await authenticateMutation(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const body = await parseJsonBody(request);
  if ("errorResponse" in body) return body.errorResponse;

  const parsed = createSessionSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Mode permainan tidak valid" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const result = await joinOrCreateSession(auth.user.userId, parsed.data.mode);
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return handleGameError(err);
  }
}
