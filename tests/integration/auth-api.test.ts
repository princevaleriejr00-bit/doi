import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Client } from "@libsql/client";
import { createTestDb, seedTestUsers } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { GET as accountsGet } from "@/app/api/auth/accounts/route";

describe("auth API routes integration", () => {
  let db: Client;
  let u1: { id: number; nickname: string; pin: string };
  let u2: { id: number; nickname: string; pin: string };
  const originalSecret = process.env.SESSION_SECRET;

  beforeEach(async () => {
    process.env.SESSION_SECRET = "integration-test-session-secret-32chars!";
    db = await createTestDb();
    const seeded = await seedTestUsers(db);
    u1 = seeded.user1;
    u2 = seeded.user2;
  });

  afterEach(() => {
    setTestDbClient(null);
    db.close();
    process.env.SESSION_SECRET = originalSecret;
  });

  it("returns registered accounts without secrets", async () => {
    const res = await accountsGet(
      new Request("http://localhost:3000/api/auth/accounts")
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.accounts).toEqual([
      { nickname: u1.nickname, theme: "blue" },
      { nickname: u2.nickname, theme: "pink" },
    ]);
  });

  it("logs in, sets httpOnly cookie, reads /me, and logs out", async () => {
    const loginReq = new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify({ nickname: u1.nickname, pin: u1.pin }),
    });

    const loginRes = await loginPost(loginReq);
    expect(loginRes.status).toBe(200);
    const loginBody = await loginRes.json();
    expect(loginBody).toEqual({ nickname: u1.nickname });

    const setCookie = loginRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("session=");
    expect(setCookie.toLowerCase()).toContain("httponly");

    const cookiePair = setCookie.split(";")[0];
    const meReq = new Request("http://localhost:3000/api/auth/me", {
      headers: { cookie: cookiePair },
    });
    const meRes = await meGet(meReq);
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toEqual({
      userId: u1.id,
      nickname: u1.nickname,
      aiConsent: false,
      theme: "blue",
    });

    const logoutReq = new Request("http://localhost:3000/api/auth/logout", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000" },
    });
    const logoutRes = await logoutPost(logoutReq);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("locks account after 5 failed attempts and properly resets counter after lock expires", async () => {
    const attemptWrong = () =>
      loginPost(
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:3000",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ nickname: u2.nickname, pin: "999999" }),
        })
      );

    for (let i = 1; i <= 4; i++) {
      const res = await attemptWrong();
      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data.attemptsLeft).toBe(5 - i);
    }

    const fifth = await attemptWrong();
    expect(fifth.status).toBe(423);

    // Simulasikan lock sudah kedaluwarsa di masa lalu
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    await db.execute({
      sql: "UPDATE users SET locked_until = ? WHERE id = ?",
      args: [pastIso, u2.id],
    });

    // Salah 1x setelah kunci habis harus mulai dari attemptsLeft = 4 (bukan langsung terkunci lagi!)
    const afterExpiry = await attemptWrong();
    expect(afterExpiry.status).toBe(401);
    const afterData = await afterExpiry.json();
    expect(afterData.attemptsLeft).toBe(4);
  });

  it("rejects malformed JSON with 400 and cross-origin CSRF with 403", async () => {
    const badJsonReq = new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "http://localhost:3000",
      },
      body: "{bad-json",
    });
    const badRes = await loginPost(badJsonReq);
    expect(badRes.status).toBe(400);

    const csrfReq = new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "https://attacker.example",
      },
      body: JSON.stringify({ nickname: u1.nickname, pin: u1.pin }),
    });
    const csrfRes = await loginPost(csrfReq);
    expect(csrfRes.status).toBe(403);
  });
});
