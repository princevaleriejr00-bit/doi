import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { createTestDb, seedTestUsers } from "../helpers/test-db";
import { setTestDbClient } from "@/lib/db-core";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as sessionsActiveGet } from "@/app/api/sessions/active/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { GET as curhatGet, POST as curhatPost } from "@/app/api/curhat/route";
import { consumeRateLimit } from "@/lib/rate-limit";
import robots from "@/app/robots";

describe("production hardening, health check, auth guards, and rate limits", () => {
  let db: Client;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(() => {
    setTestDbClient(null);
    db.close();
  });

  it("health endpoint returns { status: 'ok' } when DB healthy and leaks nothing when DB fails", async () => {
    const okRes = await healthGet(new Request("http://localhost:3000/api/health"));
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ status: "ok" });

    // Simulasikan DB bermasalah dengan URL tidak valid / closed client
    const brokenClient = createClient({ url: ":memory:" });
    brokenClient.close();
    setTestDbClient(brokenClient);

    const badRes = await healthGet(new Request("http://localhost:3000/api/health"));
    expect(badRes.status).toBe(503);
    const badBody = await badRes.text();
    expect(badBody).toBe('{"status":"degraded"}');
    expect(badBody).not.toContain("Error");
    expect(badBody).not.toContain("TURSO");
  });

  it("rejects unauthenticated requests on all protected APIs", async () => {
    const reqs = [
      sessionsActiveGet(new Request("http://localhost:3000/api/sessions/active")),
      sessionsPost(
        new Request("http://localhost:3000/api/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mode: "kenal" }),
        })
      ),
      curhatGet(new Request("http://localhost:3000/api/curhat")),
      curhatPost(
        new Request("http://localhost:3000/api/curhat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ actionMode: "chat", messages: [] }),
        })
      ),
    ];

    const responses = await Promise.all(reqs);
    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  it("enforces per-user rate limit in database", async () => {
    await seedTestUsers(db);
    for (let i = 0; i < 3; i++) {
      const r = await consumeRateLimit("test:user:1", 3, 60, db, 100_000);
      expect(r.allowed).toBe(true);
    }
    const blocked = await consumeRateLimit("test:user:1", 3, 60, db, 101_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // Setelah window lewat, reset lagi
    const reset = await consumeRateLimit("test:user:1", 3, 60, db, 170_000);
    expect(reset.allowed).toBe(true);
  });

  it("robots.txt disallows all indexing", () => {
    const r = robots();
    expect(r.rules).toEqual({
      userAgent: "*",
      disallow: "/",
    });
  });
});
