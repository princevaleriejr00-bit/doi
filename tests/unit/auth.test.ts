import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SignJWT } from "jose";
import {
  createSessionToken,
  verifySessionToken,
} from "@/lib/session-token";
import { hashPin, verifyPin, verifyCsrfOrigin } from "@/lib/auth";

describe("auth unit tests", () => {
  const originalSecret = process.env.SESSION_SECRET;

  beforeEach(() => {
    process.env.SESSION_SECRET = "test-secret-yang-sangat-panjang-dan-aman-32ch";
  });

  afterEach(() => {
    process.env.SESSION_SECRET = originalSecret;
  });

  it("hashes and verifies 6-digit PIN with bcrypt", async () => {
    const hash = await hashPin("654321");
    expect(hash).toMatch(/^\$2[aby]\$12\$/);
    expect(await verifyPin("654321", hash)).toBe(true);
    expect(await verifyPin("123456", hash)).toBe(false);
  });

  it("creates and verifies HS256 JWT payload", async () => {
    const token = await createSessionToken({ userId: 1, nickname: "Satu" });
    const verified = await verifySessionToken(token);
    expect(verified).toEqual({ userId: 1, nickname: "Satu" });
  });

  it("rejects tampered tokens and malformed payloads", async () => {
    const token = await createSessionToken({ userId: 1, nickname: "Satu" });
    expect(await verifySessionToken(token + "x")).toBeNull();

    const secret = new TextEncoder().encode(process.env.SESSION_SECRET);
    const badPayloadToken = await new SignJWT({ userId: -5, nickname: "" })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("1h")
      .sign(secret);

    expect(await verifySessionToken(badPayloadToken)).toBeNull();
  });

  it("enforces CSRF same-origin verification", () => {
    const sameOriginReq = new Request("https://berdua.app/api/auth/login", {
      method: "POST",
      headers: {
        host: "berdua.app",
        origin: "https://berdua.app",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(verifyCsrfOrigin(sameOriginReq)).toBe(true);

    const crossOriginReq = new Request("https://berdua.app/api/auth/login", {
      method: "POST",
      headers: {
        host: "berdua.app",
        origin: "https://evil.example",
      },
    });
    expect(verifyCsrfOrigin(crossOriginReq)).toBe(false);

    const crossSiteFetchReq = new Request("https://berdua.app/api/auth/login", {
      method: "POST",
      headers: {
        host: "berdua.app",
        "sec-fetch-site": "cross-site",
      },
    });
    expect(verifyCsrfOrigin(crossSiteFetchReq)).toBe(false);
  });
});
