import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  parseJsonBody,
} from "@/lib/api-helpers";
import {
  sendMessage,
  deleteMessage,
  toggleRemembered,
  listMessages,
  markRead,
  getUnreadCount,
  getPartnerLastRead,
  getMessageStateFlags,
} from "@/lib/chat/service";
import { sendPartnerPushNotification } from "@/lib/push/service";
import { consumeRateLimit } from "@/lib/rate-limit";

const SEND_RATE_LIMIT_MAX = 30;
const SEND_RATE_LIMIT_WINDOW_SEC = 60;

const chatMutationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("send"),
    clientId: z.string().trim().min(1).max(100),
    body: z.string().max(4000),
  }),
  z.object({
    action: z.literal("delete"),
    messageId: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("remember"),
    messageId: z.number().int().positive(),
    remembered: z.boolean(),
  }),
  z.object({
    action: z.literal("read"),
    lastReadMessageId: z.number().int().min(0),
  }),
]);

function parseOptionalPositiveInt(raw: string | null): number | undefined {
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const val = Number.parseInt(raw, 10);
  return Number.isSafeInteger(val) && val > 0 ? val : undefined;
}

/**
 * GET /api/chat/messages?before_id=&after_id=&limit=
 * Mengembalikan daftar pesan dengan cursor pagination atau delta sync.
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
  const beforeId = parseOptionalPositiveInt(url.searchParams.get("before_id"));
  const afterId = parseOptionalPositiveInt(url.searchParams.get("after_id"));
  const limit = parseOptionalPositiveInt(url.searchParams.get("limit"));

  const [{ messages, hasMore }, unreadCount, lastReadByPartner, flags] =
    await Promise.all([
      listMessages({
        currentUserId: user.userId,
        beforeId,
        afterId,
        limit,
      }),
      getUnreadCount({ userId: user.userId }),
      getPartnerLastRead({ userId: user.userId }),
      afterId !== undefined
        ? getMessageStateFlags()
        : Promise.resolve(undefined),
    ]);

  return NextResponse.json(
    {
      messages,
      hasMore,
      unreadCount,
      lastReadByPartner,
      ...(flags ? flags : {}),
    },
    { headers: NO_STORE_HEADERS }
  );
}

/**
 * POST /api/chat/messages
 * Aksi: "send" | "delete" | "remember" | "read"
 */
export async function POST(request: Request) {
  const authResult = await authenticateMutation(request);
  if ("errorResponse" in authResult) return authResult.errorResponse;
  const { user } = authResult;

  const bodyResult = await parseJsonBody(request);
  if ("errorResponse" in bodyResult) return bodyResult.errorResponse;

  const raw =
    typeof bodyResult.data === "object" && bodyResult.data !== null
      ? { action: "send", ...(bodyResult.data as Record<string, unknown>) }
      : bodyResult.data;

  const parsed = chatMutationSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Permintaan chat tidak valid" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const input = parsed.data;

  switch (input.action) {
    case "send": {
      const rate = await consumeRateLimit(
        `chat:send:${user.userId}`,
        SEND_RATE_LIMIT_MAX,
        SEND_RATE_LIMIT_WINDOW_SEC
      );
      if (!rate.allowed) {
        return NextResponse.json(
          {
            error: `Terlalu cepat mengirim pesan. Tunggu ${rate.retryAfterSeconds} detik.`,
          },
          { status: 429, headers: NO_STORE_HEADERS }
        );
      }

      const result = await sendMessage({
        senderId: user.userId,
        clientId: input.clientId,
        body: input.body,
      });

      if (!result.ok) {
        return NextResponse.json(
          { error: result.error },
          { status: result.status, headers: NO_STORE_HEADERS }
        );
      }

      if (!result.deduplicated) {
        // Kirim Web Push secara aman; gagal kirim tidak menggagalkan pesan
        await sendPartnerPushNotification({
          senderId: user.userId,
          senderNickname: user.nickname,
        }).catch(() => undefined);
      }

      return NextResponse.json(
        { message: result.message },
        { status: result.deduplicated ? 200 : 201, headers: NO_STORE_HEADERS }
      );
    }

    case "delete": {
      const result = await deleteMessage({
        messageId: input.messageId,
        userId: user.userId,
      });
      if (!result.ok) {
        return NextResponse.json(
          { error: result.error },
          { status: result.status, headers: NO_STORE_HEADERS }
        );
      }

      return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
    }

    case "remember": {
      const result = await toggleRemembered({
        messageId: input.messageId,
        userId: user.userId,
        remembered: input.remembered,
      });
      if (!result.ok) {
        return NextResponse.json(
          { error: result.error },
          { status: result.status, headers: NO_STORE_HEADERS }
        );
      }

      return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
    }

    case "read": {
      await markRead({
        userId: user.userId,
        lastReadMessageId: input.lastReadMessageId,
      });
      return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
    }
  }
}
