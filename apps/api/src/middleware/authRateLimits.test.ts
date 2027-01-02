import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const {
  createAuthFailLimiter,
  createAuthIpBackstop,
  createAccessGuessLimiter,
  createPublicFormLimiters,
  createSignupLimiter,
} = await import("./authRateLimits.js");
const { env } = await import("../config/env.js");

/** A real Express app around the REAL limiters; only the handler is a stub. */
function authApp(limiters: express.RequestHandler[]) {
  const app = express();
  app.set("trust proxy", true);
  app.use(express.json());
  app.post("/login", ...limiters, (req, res) => {
    const password = (req.body as { password?: string }).password;
    if (password === "bad") return void res.status(401).json({ success: false });
    if (password === "dup") return void res.status(409).json({ success: false });
    if (password === "invalid") return void res.status(400).json({ success: false });
    res.json({ success: true });
  });
  return app;
}

const post = (app: express.Express, email: string, password: string, ip = "10.0.0.1") =>
  request(app).post("/login").set("X-Forwarded-For", ip).send({ email, password });

describe("authFailLimiter", () => {
  it("blocks the 11th wrong password for one email and still allows another email from the same IP", async () => {
    const app = authApp([createAuthFailLimiter(10)]);
    for (let i = 0; i < 10; i++) expect((await post(app, "a@x.com", "bad")).status).toBe(401);
    expect((await post(app, "a@x.com", "bad")).status).toBe(429);
    expect((await post(app, "b@x.com", "ok")).status).toBe(200);
  });

  it("counts only 401s: 409, 400 and successes never fill the bucket", async () => {
    const app = authApp([createAuthFailLimiter(10)]);
    for (let i = 0; i < 15; i++) expect((await post(app, "a@x.com", "dup")).status).toBe(409);
    for (let i = 0; i < 15; i++) expect((await post(app, "a@x.com", "invalid")).status).toBe(400);
    for (let i = 0; i < 15; i++) expect((await post(app, "a@x.com", "ok")).status).toBe(200);
    expect((await post(app, "a@x.com", "bad")).status).toBe(401);
  });

  it("treats the email case-insensitively", async () => {
    const app = authApp([createAuthFailLimiter(3)]);
    for (const e of ["A@x.com", "a@X.com", " a@x.com "]) await post(app, e, "bad");
    expect((await post(app, "a@x.com", "bad")).status).toBe(429);
  });

  it("shares one bucket across an IPv6 /56 so rotating the low bits does not help", async () => {
    const app = authApp([createAuthFailLimiter(3)]);
    for (let i = 1; i <= 3; i++) await post(app, "a@x.com", "bad", `2001:db8:1:2::${i}`);
    expect((await post(app, "a@x.com", "bad", "2001:db8:1:2::ff")).status).toBe(429);
    // A different /56 is a different bucket.
    expect((await post(app, "a@x.com", "bad", "2001:db8:9:9::1")).status).toBe(401);
  });
});

describe("authIpBackstop", () => {
  it("lets a shared campus IP try many distinct emails and only stops it at the backstop", async () => {
    const app = authApp([createAuthIpBackstop(300), createAuthFailLimiter(10)]);
    for (let i = 0; i < 300; i++) {
      const res = await post(app, `user${i}@x.com`, "bad");
      expect(res.status).toBe(401);
    }
    expect((await post(app, "user301@x.com", "bad")).status).toBe(429);
  }, 60_000);

  it("is not consumed by successful logins", async () => {
    const app = authApp([createAuthIpBackstop(5)]);
    for (let i = 0; i < 20; i++) expect((await post(app, `u${i}@x.com`, "ok")).status).toBe(200);
  });
});

describe("signupLimiter", () => {
  it("counts successful signups per IP per hour, not failures", async () => {
    const app = authApp([createSignupLimiter(5)]);
    for (let i = 0; i < 20; i++) expect((await post(app, `u${i}@x.com`, "dup")).status).toBe(409);
    for (let i = 0; i < 5; i++) expect((await post(app, `ok${i}@x.com`, "ok")).status).toBe(200);
    expect((await post(app, "late@x.com", "ok")).status).toBe(429);
  });

  it("defaults allow a 200-student single-NAT event", () => {
    expect(env.RESPONDENT_SIGNUP_LIMIT_PER_HOUR).toBeGreaterThanOrEqual(200);
  });
});

describe("public form limiters", () => {
  function publicApp(opts: { tokenLimit: number; anonLimit: number; ipLimit: number }) {
    const { primary, backstop } = createPublicFormLimiters(opts);
    const app = express();
    app.set("trust proxy", true);
    app.use("/api/forms/public", backstop, primary);
    app.get("/api/forms/public/:slug", (_req, res) => void res.json({ success: true }));
    return app;
  }
  const get = (app: express.Express, token?: string) => {
    const req = request(app).get("/api/forms/public/f").set("X-Forwarded-For", "10.0.0.1");
    return token ? req.set("Authorization", `Bearer ${token}`) : req;
  };

  it("anonymous requests from one IP get the high anonymous limit, then 429", async () => {
    const app = publicApp({ tokenLimit: 5, anonLimit: 60, ipLimit: 1000 });
    for (let i = 0; i < 60; i++) expect((await get(app)).status).toBe(200);
    expect((await get(app)).status).toBe(429);
  });

  it("a Bearer request has its own bucket and does not consume the anonymous one", async () => {
    const app = publicApp({ tokenLimit: 3, anonLimit: 10, ipLimit: 1000 });
    for (let i = 0; i < 3; i++) expect((await get(app, "tok-a")).status).toBe(200);
    expect((await get(app, "tok-a")).status).toBe(429);
    expect((await get(app, "tok-b")).status).toBe(200);
    for (let i = 0; i < 10; i++) expect((await get(app)).status).toBe(200);
  });

  it("rotating random tokens hits the IP backstop", async () => {
    const app = publicApp({ tokenLimit: 5, anonLimit: 5, ipLimit: 40 });
    let blocked = 0;
    for (let i = 0; i < 60; i++) if ((await get(app, `rotating-${i}`)).status === 429) blocked += 1;
    expect(blocked).toBe(20);
  });

  it("the documented defaults leave room for 200 respondents behind one IP", () => {
    // ~5 anonymous calls per respondent at an event: 200 x 7 = 1400 > the old 1000.
    expect(env.RATE_LIMIT_PUBLIC_ANON_IP_MAX).toBeGreaterThanOrEqual(1400);
    expect(env.RATE_LIMIT_PUBLIC_IP_MAX).toBeGreaterThanOrEqual(env.RATE_LIMIT_PUBLIC_ANON_IP_MAX);
  });
});
describe("accessGuessLimiter", () => {
  function guessApp(limit: number) {
    const app = express();
    app.set("trust proxy", true);
    app.use(express.json());
    app.post("/public/:slug/check", createAccessGuessLimiter(limit), (req, res) => {
      if ((req.body as { bad?: boolean }).bad) {
        res.locals["accessDenied"] = true;
        return void res.status(403).json({ success: false });
      }
      res.json({ success: true });
    });
    return app;
  }
  const send = (app: express.Express, slug: string, bad: boolean, ip = "10.1.1.1") =>
    request(app).post(`/public/${slug}/check`).set("X-Forwarded-For", ip).send({ bad });
  it("counts only access denials: successes never fill the bucket", async () => {
    const app = guessApp(3);
    for (let i = 0; i < 10; i++) expect((await send(app, "f", false)).status).toBe(200);
    for (let i = 0; i < 3; i++) expect((await send(app, "f", true)).status).toBe(403);
    expect((await send(app, "f", true)).status).toBe(429);
    expect((await send(app, "f", false)).status).toBe(429);
  });
  it("is keyed per IP and per form slug", async () => {
    const app = guessApp(2);
    await send(app, "one", true);
    await send(app, "one", true);
    expect((await send(app, "one", true)).status).toBe(429);
    expect((await send(app, "two", true)).status).toBe(403);
    expect((await send(app, "one", true, "10.9.9.9")).status).toBe(403);
  });
});
