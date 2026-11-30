import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { SESSION_MAX_AGE_SECONDS } from "./constants";

const sessionPayloadSchema = z.object({
  userId: z.number().int().positive(),
  nickname: z.string().min(1).max(40),
});

export type SessionPayload = z.infer<typeof sessionPayloadSchema>;

function getEncodedSecret(): Uint8Array {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET harus diisi minimal 32 karakter");
  }
  return new TextEncoder().encode(secret);
}

export async function createSessionToken(
  payload: SessionPayload
): Promise<string> {
  const parsed = sessionPayloadSchema.parse(payload);
  return new SignJWT({
    userId: parsed.userId,
    nickname: parsed.nickname,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
    .sign(getEncodedSecret());
}

export async function verifySessionToken(
  token: string
): Promise<SessionPayload | null> {
  if (!token || token.length > 4096) return null;

  try {
    const { payload } = await jwtVerify(token, getEncodedSecret(), {
      algorithms: ["HS256"],
    });
    const parsed = sessionPayloadSchema.safeParse({
      userId: payload.userId,
      nickname: payload.nickname,
    });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
