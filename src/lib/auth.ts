import "server-only";
import bcrypt from "bcrypt";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { db } from "./db";
import {
  BCRYPT_SALT_ROUNDS,
  COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
} from "./constants";
import {
  createSessionToken,
  verifySessionToken,
  type SessionPayload,
} from "./session-token";

export { createSessionToken, verifySessionToken, type SessionPayload };

export type UserTheme = "blue" | "pink";

export interface AuthenticatedUser {
  userId: number;
  nickname: string;
  aiConsent: boolean;
  aiChatConsent: boolean;
  theme: UserTheme;
}

export async function hashPin(pin: string): Promise<string> {
  return bcrypt.hash(pin, BCRYPT_SALT_ROUNDS);
}

export async function verifyPin(
  pin: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(pin, hash);
}

function cookieAttributes(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

export function applyAuthCookie(response: NextResponse, token: string): void {
  response.cookies.set(COOKIE_NAME, token, cookieAttributes(SESSION_MAX_AGE_SECONDS));
}

export function clearAuthCookie(response: NextResponse): void {
  response.cookies.set(COOKIE_NAME, "", cookieAttributes(0));
}

function parseCookieHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const val = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

export async function getAuthFromRequest(
  request?: Request
): Promise<SessionPayload | null> {
  let token: string | undefined | null;

  if (request) {
    token = parseCookieHeader(request.headers.get("cookie"), COOKIE_NAME);
  }

  if (!token) {
    try {
      const cookieStore = await cookies();
      token = cookieStore.get(COOKIE_NAME)?.value;
    } catch {
      // Outside Next.js request context (e.g., direct unit/integration test)
      token = null;
    }
  }

  if (!token) return null;
  return verifySessionToken(token);
}

export async function getAuthFromCookies(): Promise<SessionPayload | null> {
  return getAuthFromRequest();
}

export async function resolveUserTheme(userId: number): Promise<UserTheme> {
  const usersRes = await db.execute("SELECT id FROM users ORDER BY id ASC");
  const idx = usersRes.rows.findIndex((r) => Number(r.id) === userId);
  return idx === 1 ? "pink" : "blue";
}

/**
 * Verifikasi token JWT dari cookie AND pastikan akun masih ada di database.
 */
export async function requireAuth(
  request?: Request
): Promise<AuthenticatedUser | null> {
  const session = await getAuthFromRequest(request);
  if (!session) return null;

  const result = await db.execute({
    sql: "SELECT id, nickname, ai_consent, ai_chat_consent FROM users WHERE id = ? AND nickname = ?",
    args: [session.userId, session.nickname],
  });

  if (result.rows.length === 0) return null;

  const row = result.rows[0];
  const userId = Number(row.id);
  const theme = await resolveUserTheme(userId);

  return {
    userId,
    nickname: String(row.nickname),
    aiConsent: Number(row.ai_consent ?? 0) === 1,
    aiChatConsent: Number(row.ai_chat_consent ?? 0) === 1,
    theme,
  };
}

/**
 * Perlindungan CSRF untuk endpoint mutasi: tolak permintaan cross-site.
 */
export function verifyCsrfOrigin(request: Request): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    return false;
  }

  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originUrl = new URL(origin);
      if (host) {
        return originUrl.host === host;
      }
      const reqUrl = new URL(request.url);
      return originUrl.origin === reqUrl.origin;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const refUrl = new URL(referer);
      if (host) {
        return refUrl.host === host;
      }
      const reqUrl = new URL(request.url);
      return refUrl.origin === reqUrl.origin;
    } catch {
      return false;
    }
  }

  return true;
}
