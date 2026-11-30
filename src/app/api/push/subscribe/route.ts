import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import {
  NO_STORE_HEADERS,
  authenticateMutation,
  parseJsonBody,
} from "@/lib/api-helpers";
import {
  deleteAllPushSubscriptionsForUser,
  deletePushSubscriptionByEndpoint,
  getVapidConfig,
  hasUserPushSubscription,
  savePushSubscription,
} from "@/lib/push/service";

const subscribeSchema = z.object({
  endpoint: z
    .string()
    .trim()
    .url()
    .max(2000)
    .refine(
      (val) => val.startsWith("https://") || val.startsWith("http://localhost"),
      "Endpoint tidak valid"
    ),
  keys: z.object({
    p256dh: z.string().trim().min(10).max(500),
    auth: z.string().trim().min(8).max(500),
  }),
});

const unsubscribeSchema = z.object({
  endpoint: z.string().trim().max(2000).optional(),
});

export async function GET(request: Request) {
  const user = await requireAuth(request);
  if (!user) {
    return NextResponse.json(
      { error: "Belum login" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const vapid = getVapidConfig();
  const url = new URL(request.url);
  const endpoint = url.searchParams.get("endpoint") ?? undefined;
  const subscribed = await hasUserPushSubscription({
    userId: user.userId,
    endpoint,
  });

  return NextResponse.json(
    {
      enabled: vapid !== null,
      vapidPublicKey: vapid?.publicKey ?? null,
      subscribed,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: Request) {
  const authResult = await authenticateMutation(request);
  if ("errorResponse" in authResult) return authResult.errorResponse;

  const vapid = getVapidConfig();
  if (!vapid) {
    return NextResponse.json(
      { error: "Notifikasi push belum dikonfigurasi di server" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const bodyResult = await parseJsonBody(request);
  if ("errorResponse" in bodyResult) return bodyResult.errorResponse;

  const parsed = subscribeSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Data subscription push tidak valid" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  await savePushSubscription({
    userId: authResult.user.userId,
    endpoint: parsed.data.endpoint,
    p256dh: parsed.data.keys.p256dh,
    auth: parsed.data.keys.auth,
  });

  return NextResponse.json(
    { ok: true },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}

export async function DELETE(request: Request) {
  const authResult = await authenticateMutation(request);
  if ("errorResponse" in authResult) return authResult.errorResponse;

  let endpoint: string | undefined;
  try {
    const raw = await request.json();
    const parsed = unsubscribeSchema.safeParse(raw);
    if (parsed.success && parsed.data.endpoint) {
      endpoint = parsed.data.endpoint;
    }
  } catch {
    // Body opsional
  }

  if (endpoint) {
    await deletePushSubscriptionByEndpoint({
      userId: authResult.user.userId,
      endpoint,
    });
  } else {
    await deleteAllPushSubscriptionsForUser(authResult.user.userId);
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
